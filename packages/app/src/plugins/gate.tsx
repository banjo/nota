import { usePlugins } from "../queries.ts";
import { PluginRuntime } from "./runtime.tsx";

/**
 * The main window's plugin runtime, mounted only when the vault has a
 * plugin with code. The plugin list is read for themes anyway.
 */
export function PluginRuntimeGate() {
  const any = usePlugins().data?.some((p) => p.main && !p.error) ?? false;
  return any ? <PluginRuntime /> : null;
}
