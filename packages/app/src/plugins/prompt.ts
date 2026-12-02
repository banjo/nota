import { create } from "zustand";
import { useUI } from "../state.ts";
import type { Prompt } from "./api.ts";

// A plugin's pick or input step in ⌘K (AC7). The palette opens in mode
// "plugin" and renders the pending prompt (PluginStep.tsx); choosing
// resolves it, and Esc or closing the palette resolves it with null. A
// new prompt while one is open rejects the old one.

export type PendingPrompt = Prompt & {
  /** Each prompt is its own palette step (the palette's `path`). */
  seq: number;
  /** The plugin's name, as the step's heading. */
  from: string;
};

interface PromptState {
  prompt: PendingPrompt | null;
}

export const usePluginPrompt = create<PromptState>()(() => ({ prompt: null }));

let settle: { resolve(v: string | null): void; reject(e: unknown): void } | null = null;
let seq = 0;

/** Shows a step in ⌘K and resolves with the choice, or null on Esc. */
export function ask(p: Prompt, from: string): Promise<string | null> {
  const prev = settle;
  settle = null;
  prev?.reject(
    Object.assign(new Error("another pick or input replaced this one"), { code: "Cancelled" }),
  );
  return new Promise((resolve, reject) => {
    settle = { resolve, reject };
    const s = ++seq;
    usePluginPrompt.setState({ prompt: { ...p, seq: s, from } });
    useUI.getState().openPalette("plugin", String(s));
  });
}

/** The step's answer (null: dismissed); closes the palette. */
export function answer(v: string | null) {
  const s = settle;
  settle = null;
  usePluginPrompt.setState({ prompt: null });
  s?.resolve(v);
  const pal = useUI.getState().palette;
  if (pal.open && pal.mode === "plugin") useUI.getState().closePalette();
}

/** The text an input step starts with. */
export const promptValue = () => {
  const p = usePluginPrompt.getState().prompt;
  return p?.kind === "input" ? (p.value ?? "") : "";
};

/** ⌘K's footer hint for Enter in a plugin step: a pick selects, an input is done. */
export const pluginEnterHint = () =>
  usePluginPrompt.getState().prompt?.kind === "input" ? "↵ done" : "↵ select";

// Esc, a click outside, or another palette mode: the step is dismissed.
useUI.subscribe((s) => {
  const p = usePluginPrompt.getState().prompt;
  if (!p) return;
  if (!s.palette.open || s.palette.mode !== "plugin" || s.palette.path !== String(p.seq))
    answer(null);
});
