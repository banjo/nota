import type { NotesClient, PluginInfo } from "@nota/client";
import { BOOTSTRAP_SOURCE } from "@nota/plugin-api/bootstrap";
import {
  createHeartbeat,
  type Heartbeat,
  type HeartbeatConfig,
  type VisibilitySource,
} from "./heartbeat.ts";
import { createMeter, type Meter, type PerfSnapshot } from "./meter.ts";
import { createRpc, PluginError, type PortLike, type Rpc, RPC_TIMEOUT } from "./rpc.ts";
import { createSandbox } from "./sandbox.ts";

// Loads, boots and stops plugins (docs/plugins.md). Lazy all the way:
// this module is imported the first time a plugin command runs, and a
// plugin's sandbox is made the first time one of its commands runs.
//
// Before anything runs the host reads the code and its hash in one call
// and compares the hash with the one enabled on this device, so files
// swapped between the check and the run can't slip through.

/** What a call of a plugin knows about the moment it is made. */
export interface CallInfo {
  /** One of the plugin's commands is running (pick and input need one). */
  active: boolean;
  /** The note on screen when that command started. */
  notePath?: string;
}

/** Makes a sandbox for code; the default is the real iframe + Worker one. */
export type SandboxFactory = (
  code: string,
  opts: { network: boolean },
  onFail: (message: string) => void,
) => { port: PortLike; destroy(): void };

export interface HostOptions {
  client: Pick<NotesClient, "pluginCode">;
  /** The hash enabled for a plugin on this device, if any. */
  trusted(id: string): string | undefined;
  /** Answers an API call of a plugin (permission checks live there). */
  handle(plugin: PluginInfo, method: string, args: unknown[], call: CallInfo): Promise<unknown>;
  /** A plugin crashed, hung, threw or sent garbage: it has been stopped. */
  onError(plugin: PluginInfo, message: string): void;
  /** A plugin stopped (for any reason): what it added to the app goes. */
  onStop?(id: string): void;
  /** A plugin started (again): an error from an earlier run is history. */
  onStart?(plugin: PluginInfo): void;
  /** A line for a plugin's log (log.ts): its own, refused calls, starts and stops. */
  onLog?(id: string, level: string, text: string): void;
  sandbox?: SandboxFactory;
  /** For a call or run, and for the code to start. */
  timeout?: number;
  rate?: number;
  /** The heartbeat's timings (heartbeat.ts); tests shrink them. */
  heartbeat?: Partial<HeartbeatConfig>;
  /** Where visibility comes from; defaults to `document`. */
  visibility?: VisibilitySource | null;
  /** A running plugin stopped or started answering pings. */
  onBusy?(id: string, busy: boolean): void;
  /** A plugin's measurements or warnings changed (meter.ts). */
  onPerf?(id: string, snap: PerfSnapshot): void;
}

interface Running {
  plugin: PluginInfo;
  hash: string;
  rpc: Rpc;
  destroy(): void;
  /** Commands running now, with the note each started on. */
  runs: (string | undefined)[];
  /** ms its commands spent waiting on the user (a pick or input step). */
  waited: number;
}

/** API calls that wait on the user: not counted in a command's time. */
const ASKS = new Set(["ui.pick", "ui.input"]);

const clock = () => performance.now();

/** Lines of the Worker's script before the plugin's first line (see start()). */
export const CODE_OFFSET = (BOOTSTRAP_SOURCE.match(/\n/g)?.length ?? 0) + 1;

/**
 * Makes a stack in a log line point at the plugin's file: the Worker runs
 * the bootstrap and the code as one blob: script, so "blob:null/…:20:39"
 * becomes "main.js:18:39".
 */
export function pluginStack(text: string, main: string, offset = CODE_OFFSET): string {
  return text.replace(/blob:[^\s)]*?:(\d+):(\d+)/g, (m, l: string, c: string) => {
    const line = Number(l) - offset;
    if (line < 1) return m;
    // The first line of the code follows a ";" in the script.
    return `${main}:${line}:${line === 1 ? Math.max(1, Number(c) - 1) : c}`;
  });
}

const defaultSandbox: SandboxFactory = (code, opts, onFail) => createSandbox(code, opts, onFail);

export class PluginHost {
  private running = new Map<string, Running>();
  private booting = new Map<string, Promise<Running>>();
  private readonly o: HostOptions;
  private readonly beat: Heartbeat;
  private readonly meter: Meter;

  constructor(o: HostOptions) {
    this.o = o;
    this.meter = createMeter({
      onChange: (id, snap) => this.o.onPerf?.(id, snap),
      onWarn: (id, text) => this.o.onLog?.(id, "warn", text),
    });
    this.beat = createHeartbeat({
      ping: (id) => this.running.get(id)?.rpc.ping(),
      onBusy: (id) => {
        this.meter.busy(id, true);
        this.o.onBusy?.(id, true);
      },
      onRecover: (id) => {
        this.o.onLog?.(id, "info", "Answering again");
        this.meter.busy(id, false);
        this.o.onBusy?.(id, false);
      },
      onTick: () => this.meter.tick(),
      onStuck: (id, reason) => {
        const r = this.running.get(id);
        if (r) this.fail(r, reason);
      },
      config: o.heartbeat,
      doc: o.visibility,
    });
  }

  /** The plugin is running but did not answer the last ping in time. */
  isBusy(id: string): boolean {
    return this.beat.isBusy(id);
  }

  /** The app spent `ms` on the main thread showing what a running plugin set. */
  measureApply(id: string, ms: number) {
    if (this.running.has(id)) this.meter.apply(id, ms);
  }

  /** A plugin's measurements, while it runs and after it stopped. */
  perf(id: string): PerfSnapshot | undefined {
    return this.meter.snapshot(id);
  }

  /** Runs one of a plugin's commands, booting the plugin first if needed. */
  async run(plugin: PluginInfo, cmd: string, ctx: { notePath?: string }): Promise<unknown> {
    const r = await this.boot(plugin);
    r.runs.push(ctx.notePath);
    const t0 = clock();
    const w0 = r.waited;
    let done = true;
    try {
      return await r.rpc.run(cmd, ctx);
    } catch (err) {
      done = (err as PluginError)?.code !== "Stopped";
      const e = err as PluginError;
      // A plugin that throws is stopped like one that crashes (AC8);
      // "Stopped" means it already was, and has been reported.
      if (e?.code !== "Stopped") this.fail(r, `${cmd}: ${e?.message ?? String(err)}`);
      throw err;
    } finally {
      r.runs.splice(r.runs.indexOf(ctx.notePath), 1);
      if (done && this.running.get(plugin.id) === r)
        this.meter.command(plugin.id, Math.max(0, clock() - t0 - (r.waited - w0)));
    }
  }

  /** Boots a plugin without running a command (manifest activation "startup"). */
  async activate(plugin: PluginInfo): Promise<void> {
    await this.boot(plugin);
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  /** Sends an event to a running plugin (events.ts decides what and when). */
  emit(id: string, name: string, data: unknown) {
    this.running.get(id)?.rpc.emit(name, data);
  }

  /** Stops a plugin (its sandbox goes away); the next command boots it again. */
  stop(id: string, reason = "the plugin was stopped", level: "info" | "error" = "info") {
    const r = this.running.get(id);
    if (!r) return;
    this.running.delete(id);
    if (this.beat.isBusy(id)) this.o.onBusy?.(id, false);
    this.beat.remove(id);
    this.meter.stopped(id);
    this.o.onLog?.(id, level, `Stopped: ${reason}`);
    r.rpc.close(reason);
    r.destroy();
    this.o.onStop?.(id);
  }

  stopAll(reason?: string) {
    for (const id of this.running.keys()) this.stop(id, reason);
  }

  /**
   * Stops every running plugin that is gone, whose files changed, or
   * that is no longer enabled here (also from another window). Call it
   * whenever the plugin list or the trust store changes.
   */
  sync(plugins: PluginInfo[]) {
    for (const [id, r] of this.running) {
      const p = plugins.find((x) => x.id === id);
      if (!p || p.error || p.hash !== r.hash || this.o.trusted(id) !== r.hash)
        this.stop(id, "the plugin changed or was disabled");
    }
  }

  private boot(plugin: PluginInfo): Promise<Running> {
    const r = this.running.get(plugin.id);
    if (r) return Promise.resolve(r);
    let b = this.booting.get(plugin.id);
    if (!b) {
      b = this.start(plugin).finally(() => this.booting.delete(plugin.id));
      this.booting.set(plugin.id, b);
    }
    return b;
  }

  private async start(plugin: PluginInfo): Promise<Running> {
    if (plugin.error) throw new PluginError("Broken", plugin.error);
    const code = await this.o.client.pluginCode(plugin.id);
    const enabled = this.o.trusted(plugin.id);
    if (!enabled || enabled !== code.hash)
      throw new PluginError(
        "NotEnabled",
        enabled ? `${plugin.name} changed since you enabled it` : `${plugin.name} is not enabled`,
      );
    const timeout = this.o.timeout ?? RPC_TIMEOUT;
    let ready!: (mainMs?: number) => void;
    let failed!: (e: PluginError) => void;
    let mainMs: number | undefined;
    const started = new Promise<void>((res, rej) => {
      ready = (ms) => {
        mainMs = ms;
        res();
      };
      failed = rej;
    });
    let r: Running | null = null;
    const onFail = (message: string) => {
      failed(new PluginError("Crashed", message));
      if (r) this.fail(r, message);
    };
    // connect-src https: with `network`, else 'none' (sandbox.ts).
    const bootStart = clock();
    const sb = (this.o.sandbox ?? defaultSandbox)(
      `${BOOTSTRAP_SOURCE}\n;${code.code}\n`,
      { network: (plugin.permissions ?? []).includes("network") },
      onFail,
    );
    const rpc = createRpc(sb.port, {
      handle: async (m, a) => {
        const runs = r?.runs ?? [];
        const call = this.o.handle(plugin, m, a, {
          active: runs.length > 0,
          notePath: runs[runs.length - 1],
        });
        if (!ASKS.has(m) || !r) return call;
        const t = clock();
        const running = r;
        try {
          return await call;
        } finally {
          running.waited += clock() - t;
        }
      },
      onCall: () => {
        if (r && this.running.get(plugin.id) === r) this.meter.call(plugin.id);
      },
      onFatal: (e) => {
        failed(e);
        if (r) this.fail(r, e.message);
      },
      onReady: (_commands, ms) => ready(ms),
      onPong: () => this.beat.pong(plugin.id),
      onLog: (level, text) =>
        this.o.onLog?.(plugin.id, level, pluginStack(text, plugin.main ?? "main.js")),
      timeout,
      rate: this.o.rate,
    });
    r = { plugin, hash: code.hash, rpc, destroy: () => sb.destroy(), runs: [], waited: 0 };
    const timer = setTimeout(
      () =>
        failed(new PluginError("Timeout", `did not start within ${Math.round(timeout / 1000)} s`)),
      timeout,
    );
    try {
      await started;
    } catch (err) {
      rpc.close("the plugin did not start");
      sb.destroy();
      this.o.onLog?.(plugin.id, "error", `Did not start: ${(err as Error).message}`);
      this.o.onError(plugin, (err as Error).message);
      throw err;
    } finally {
      clearTimeout(timer);
    }
    const bootEnd = clock();
    this.running.set(plugin.id, r);
    this.beat.add(plugin.id);
    this.meter.boot(plugin.id, bootEnd - bootStart, mainMs, { start: bootStart, end: bootEnd });
    this.o.onStart?.(plugin);
    const version = plugin.version ? `${plugin.version}, ` : "";
    this.o.onLog?.(plugin.id, "info", `Started (${version}hash ${code.hash.slice(0, 12)})`);
    return r;
  }

  private fail(r: Running, message: string) {
    if (this.running.get(r.plugin.id) !== r) return;
    this.stop(r.plugin.id, message, "error");
    this.o.onError(r.plugin, message);
  }
}
