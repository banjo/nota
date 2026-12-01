import type { PluginInfo } from "@nota/client";
import { Button } from "@nota/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@nota/ui/dialog";
import { useQueryClient } from "@tanstack/react-query";
import { Check, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";
import { fail } from "../actions.ts";
import { useClient } from "../context.ts";
import { keys } from "../queries.ts";
import { permissionText, shortHash } from "./permissions.ts";
import { useTrustStore } from "./useTrust.ts";
import { usePluginStatus } from "./status.ts";

// "Enable <plugin>?" (AC3): what the plugin is and may do, before any
// of its code runs. Enabling pins the hash read together with the code
// right now; when that differs from the hash the dialog showed, the
// plugin changed while the user was looking, and the dialog shows the
// new version instead of enabling it.

interface EnableState {
  plugin: PluginInfo | null;
  /** Runs once the plugin is enabled (the command that asked). */
  after?: () => void;
  /** The plugin changed while the dialog was open. */
  changed: boolean;
}

const useEnable = create<EnableState>()(() => ({ plugin: null, changed: false }));

export const openEnable = (plugin: PluginInfo, after?: () => void) =>
  useEnable.setState({ plugin, after, changed: false });

const close = () => useEnable.setState({ plugin: null, after: undefined, changed: false });

/** The dialog's body, without the Dialog around it (tests render it). */
export function EnableBody({ plugin: p, changed }: { plugin: PluginInfo; changed?: boolean }) {
  const perms = p.permissions ?? [];
  const by = [p.author ? `by ${p.author}` : "", p.version ? `version ${p.version}` : ""]
    .filter(Boolean)
    .join(", ");
  return (
    <div className="flex flex-col gap-3 text-ui">
      {changed ? (
        <p className="flex gap-1.5 rounded-md bg-chip px-2.5 py-2 text-foreground" role="alert">
          <TriangleAlert className="mt-px size-4 shrink-0 text-warning" aria-hidden />
          This plugin changed while you were looking. Check it again before you enable it.
        </p>
      ) : null}
      {p.description ? <p className="text-foreground">{p.description}</p> : null}
      <div>
        <p className="text-muted-foreground">
          {perms.length ? "It will be able to:" : "It asks for no permissions:"}
        </p>
        <ul className="mt-1.5 flex flex-col gap-1">
          {perms.length ? (
            perms.map((x) => (
              <li key={x} className="flex gap-1.5 text-foreground">
                <Check className="mt-px size-4 shrink-0 text-ink" aria-hidden />
                {permissionText(x)}
              </li>
            ))
          ) : (
            <li className="text-foreground">Add commands to ⌘K, without reading your notes.</li>
          )}
        </ul>
      </div>
      <p className="text-small text-muted-foreground">
        Its code runs in a sandbox, on this device only. If its files change, it is turned off until
        you enable it again.
      </p>
      <p className="text-small text-faint">
        {by ? `${by} · ` : ""}
        <span className="font-mono">{shortHash(p.hash)}</span>
      </p>
    </div>
  );
}

export function EnableDialog() {
  const p = useEnable((s) => s.plugin);
  const changed = useEnable((s) => s.changed);
  const client = useClient();
  const qc = useQueryClient();
  const trust = useTrustStore();
  const [busy, setBusy] = useState(false);

  const enable = async () => {
    if (!p || !trust) return;
    setBusy(true);
    try {
      const code = await client.pluginCode(p.id);
      if (code.hash !== p.hash) {
        await qc.invalidateQueries({ queryKey: keys.plugins });
        const list = await qc.fetchQuery({
          queryKey: keys.plugins,
          queryFn: () => client.plugins(),
        });
        const fresh = list.find((x) => x.id === p.id && !x.error && x.hash);
        if (fresh) useEnable.setState({ plugin: fresh, changed: true });
        else {
          close();
          fail(`Couldn't enable ${p.name}`, new Error("it changed and no longer loads"));
        }
        return;
      }
      const after = useEnable.getState().after;
      trust.trust(p.id, code.hash);
      usePluginStatus.getState().clear(p.id);
      close();
      after?.();
    } catch (e) {
      fail(`Couldn't enable ${p.name}`, e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!p} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Enable {p?.name}?</DialogTitle>
          <DialogDescription className="sr-only">
            What the plugin may do, before it runs on this device.
          </DialogDescription>
        </DialogHeader>
        {p ? <EnableBody plugin={p} changed={changed} /> : null}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button onClick={() => void enable()} disabled={busy || !trust}>
            Enable
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
