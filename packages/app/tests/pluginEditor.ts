import type { OpenNote } from "../src/plugins/openNote.ts";

/** The open note's editor, as NoteEditor attaches it (a plain string here). */
export function fakeEditor(path = "Projects/Plan.md", doc = "First draft", mode = "live") {
  const state = { doc, from: 0, to: 5 };
  const handle: OpenNote & { state: typeof state } = {
    path,
    state,
    write: async () => {},
    flush: async () => {},
    text: () =>
      mode === "reading"
        ? null
        : {
            selection: () => ({
              text: state.doc.slice(state.from, state.to),
              from: state.from,
              to: state.to,
            }),
            edit: (t, replace) => {
              const at = replace ? state.from : state.to;
              state.doc = state.doc.slice(0, at) + t + state.doc.slice(state.to);
              state.from = state.to = at + t.length;
            },
          },
  };
  return handle;
}
