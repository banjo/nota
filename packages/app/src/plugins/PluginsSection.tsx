import type { PluginInfo } from "@nota/client";
import { Button } from "@nota/ui/button";
import { cn } from "@nota/ui/utils";
import { useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { fail } from "../actions.ts";
import { useClient } from "../context.ts";
import { usePlugins } from "../queries.ts";
import { reloadPlugins } from "./control.ts";
import { enablePlugin, openEnable } from "./enable.ts";
import { permissionText } from "./permissions.ts";
import { usePluginStatus } from "./status.ts";
import type { PluginState } from "./trust.ts";
import { useTrusted, useTrustStore } from "./useTrust.ts";

// Settings › Plugins (AC9): every plugin of the vault, themes-only ones
// too, with its state on this device and what to do about it.

/** A row's state as shown: "themes" is a plugin without code (nothing to enable). */
export type RowState = PluginState | "themes";

const BADGE: Record<RowState, { text: string; tone: string }> = {
  on: { text: "On", tone: "bg-ink/12 text-ink" },
  off: { text: "Off", tone: "bg-chip text-muted-foreground" },
  changed: { text: "Changed", tone: "bg-warning/15 text-warning" },
  broken: { text: "Broken", tone: "bg-danger/12 text-danger" },
  themes: { text: "Themes", tone: "bg-chip text-muted-foreground" },
};

export function rowState(p: PluginInfo, state: PluginState): RowState {
  return state === "on" && (!p.main || !p.hash) && !p.error ? "themes" : state;
}

export interface RowActions {
  enable: () => void;
  review: () => void;
  disable: () => void;
  reload: () => void;
}

export function PluginRow({
  plugin: p,
  state,
  error,
  actions,
}: {
  plugin: PluginInfo;
  state: RowState;
  /** Why it stopped in this window (it threw, hung or crashed). */
  error?: string;
  actions: RowActions;
}) {
  const badge = BADGE[state];
  const perms = p.permissions ?? [];
  const problem = p.error ?? error;
  return (
    <li className="flex flex-col gap-1.5 py-3 [li+&]:border-t [li+&]:border-divider">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 truncate font-medium text-foreground">{p.name || p.id}</span>
        {p.version ? <span className="shrink-0 text-small text-faint">{p.version}</span> : null}
        <span
          className={cn(
            "ml-auto shrink-0 rounded-full px-2 py-px text-micro font-medium",
            badge.tone,
          )}
        >
          {badge.text}
        </span>
      </div>
      {p.description ? <p className="text-small text-muted-foreground">{p.description}</p> : null}
      {state === "themes" ? (
        <p className="text-small text-faint">
          {p.contributes.themes.length === 1 ? "1 theme" : `${p.contributes.themes.length} themes`},
          no code
        </p>
      ) : perms.length && state !== "broken" ? (
        <p className="text-small text-faint">
          {[
            ...perms.map(permissionText),
            ...(p.activation === "startup" ? ["Starts with the app"] : []),
          ].join(" · ")}
        </p>
      ) : null}
      {state === "changed" ? (
        <p className="text-small text-foreground">Changed since you enabled it.</p>
      ) : null}
      {problem ? (
        <p className="flex gap-1.5 text-small text-muted-foreground">
          <TriangleAlert className="mt-px size-3.5 shrink-0 text-danger" aria-hidden />
          <span className="min-w-0 break-words">
            {p.error ? (
              <>
                <code className="font-mono">{p.dir}</code> did not load: {p.error}
              </>
            ) : (
              <>Stopped: {problem}</>
            )}
          </span>
        </p>
      ) : null}
      {state === "themes" ? null : (
        <div className="mt-1 flex flex-wrap gap-2">
          {state === "off" ? (
            <Button size="sm" variant="outline" onClick={actions.review}>
              Enable…
            </Button>
          ) : null}
          {state === "changed" ? (
            <>
              <Button size="sm" variant="outline" onClick={actions.review}>
                Review…
              </Button>
              <Button size="sm" variant="outline" onClick={actions.enable}>
                Enable
              </Button>
            </>
          ) : null}
          {state === "on" || state === "changed" ? (
            <Button size="sm" variant="ghost" onClick={actions.disable}>
              Disable
            </Button>
          ) : null}
          {state !== "off" ? (
            <Button size="sm" variant="ghost" onClick={actions.reload}>
              Reload
            </Button>
          ) : null}
        </div>
      )}
    </li>
  );
}

export function PluginsList() {
  const client = useClient();
  const qc = useQueryClient();
  const plugins = usePlugins();
  const trust = useTrustStore();
  useTrusted(trust);
  const errors = usePluginStatus((s) => s.errors);
  const list = plugins.data ?? [];

  if (plugins.isError)
    return (
      <p className="text-ui text-muted-foreground">
        Couldn't read the plugins: {String(plugins.error)}
      </p>
    );
  if (!plugins.isPending && list.length === 0)
    return (
      <p className="text-ui text-muted-foreground">
        No plugins in this vault yet. A plugin is a folder in{" "}
        <code className="font-mono">.nota/plugins/</code> with a{" "}
        <code className="font-mono">manifest.json</code>; the Plugins page of the docs has the
        format and an example.
      </p>
    );

  const actions = (p: PluginInfo): RowActions => ({
    review: () => openEnable(p),
    enable: () => {
      if (!trust) return;
      void enablePlugin(client, qc, trust, p)
        .then((r) => {
          if (r.kind === "changed") openEnable(r.plugin, undefined, true);
          else if (r.kind === "gone")
            fail(`Couldn't enable ${p.name}`, new Error("it no longer loads"));
        })
        .catch((e: unknown) => fail(`Couldn't enable ${p.name}`, e));
    },
    disable: () => {
      trust?.revoke(p.id);
      usePluginStatus.getState().clear(p.id);
    },
    reload: () => void reloadPlugins(client, qc, p.id),
  });

  return (
    <ul className="flex flex-col text-ui">
      {list.map((p) => (
        <PluginRow
          key={p.dir}
          plugin={p}
          state={rowState(p, trust ? trust.state(p) : p.error ? "broken" : "off")}
          error={errors[p.id]}
          actions={actions(p)}
        />
      ))}
    </ul>
  );
}
