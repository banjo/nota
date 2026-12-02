import { create } from "zustand";

/** One image the viewer can show. */
export interface ViewerItem {
  url: string;
  /** The file name, shown in the top bar. */
  name: string;
  /** The note's alt text, shown as a caption when it says more than the name. */
  alt?: string;
  /** The vault path, when the image is a vault file (it can then be opened or downloaded). */
  path?: string;
}

interface ViewerState {
  /** The images being looked at and which one is on screen; null when closed. */
  current: { items: ViewerItem[]; index: number } | null;
  open: (items: ViewerItem[], index?: number) => void;
  close: () => void;
  /** Moves by `by` images, stopping at the ends. */
  step: (by: number) => void;
  goTo: (index: number) => void;
}

const clampIndex = (i: number, n: number) => Math.min(Math.max(i, 0), n - 1);

/** Its own small store (not state.ts): the viewer is one overlay for the whole app. */
export const useViewer = create<ViewerState>()((set) => ({
  current: null,
  open: (items, index = 0) =>
    set(items.length ? { current: { items, index: clampIndex(index, items.length) } } : {}),
  close: () => set({ current: null }),
  step: (by) =>
    set((s) =>
      s.current
        ? {
            current: {
              ...s.current,
              index: clampIndex(s.current.index + by, s.current.items.length),
            },
          }
        : s,
    ),
  goTo: (index) =>
    set((s) =>
      s.current
        ? { current: { ...s.current, index: clampIndex(index, s.current.items.length) } }
        : s,
    ),
}));

/** Opens the viewer from outside React. */
export const openViewer = (items: ViewerItem[], index = 0) =>
  useViewer.getState().open(items, index);
