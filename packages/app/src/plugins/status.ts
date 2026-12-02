import { create } from "zustand";

// What went wrong with a plugin in this window, for Settings › Plugins
// (AC8): the last error of a plugin that was stopped. Cleared by
// Reload, Enable and Disable.

interface PluginStatus {
  errors: Readonly<Record<string, string>>;
  /** Bumped by Reload: plugins that start with the app start again. */
  reloads: number;
  /** The plugin whose log Settings › Plugins shows open (⌘K "Plugins: Show log…"). */
  logOpen: string | null;
  showLog(id: string | null): void;
  setError(id: string, message: string): void;
  clear(id?: string): void;
}

export const usePluginStatus = create<PluginStatus>()((set) => ({
  errors: {},
  reloads: 0,
  logOpen: null,
  showLog: (id) => set({ logOpen: id }),
  setError: (id, message) => set((s) => ({ errors: { ...s.errors, [id]: message } })),
  clear: (id) =>
    set((s) => {
      if (id === undefined) return { errors: {} };
      if (!(id in s.errors)) return {};
      const errors = { ...s.errors };
      delete errors[id];
      return { errors };
    }),
}));
