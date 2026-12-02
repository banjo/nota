import type { NotesClient, PluginInfo } from "@nota/client";
import type { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { keys } from "../queries.ts";
import { usePluginStatus } from "./status.ts";
import type { TrustStore } from "./trust.ts";

// Enabling a plugin on this device (AC3, AC4). The hash that gets
// pinned is the one read together with the code right now; when it is
// not the one the user was shown, the plugin changed while they were
// looking, and they see the new version instead of enabling it.

interface EnableState {
  plugin: PluginInfo | null;
  /** Runs once the plugin is enabled (the command that asked). */
  after?: () => void;
  /** The plugin changed while the dialog was open. */
  changed: boolean;
}

/** The enable dialog's state (EnableDialog.tsx). */
export const useEnable = create<EnableState>()(() => ({ plugin: null, changed: false }));

export const openEnable = (plugin: PluginInfo, after?: () => void, changed = false) =>
  useEnable.setState({ plugin, after, changed });

export const closeEnable = () =>
  useEnable.setState({ plugin: null, after: undefined, changed: false });

export type EnableResult =
  | { kind: "enabled" }
  /** Its files changed since `p` was read: here it is as it is now. */
  | { kind: "changed"; plugin: PluginInfo }
  /** It changed and no longer loads. */
  | { kind: "gone" };

/** Enables `p` at the hash it was shown with, unless its files changed since. */
export async function enablePlugin(
  client: Pick<NotesClient, "pluginCode" | "plugins">,
  qc: QueryClient,
  trust: TrustStore,
  p: PluginInfo,
): Promise<EnableResult> {
  const code = await client.pluginCode(p.id);
  if (code.hash !== p.hash) {
    const list = await qc.fetchQuery({
      queryKey: keys.plugins,
      queryFn: () => client.plugins(),
      staleTime: 0,
    });
    const fresh = list.find((x) => x.id === p.id && !x.error && x.hash);
    return fresh ? { kind: "changed", plugin: fresh } : { kind: "gone" };
  }
  trust.trust(p.id, code.hash);
  usePluginStatus.getState().clear(p.id);
  return { kind: "enabled" };
}
