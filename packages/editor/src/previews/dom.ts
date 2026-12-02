/** An element with a class, for the preview bodies. */
export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = className;
  return e;
};

/** 1234 as "1,234". */
export const count = (n: number) => n.toLocaleString("en-US");

/** A footer line under a body, with an optional button. */
export function foot(text: string, action?: { label: string; run: () => void }): HTMLElement {
  const bar = el("span", "cm-preview-foot");
  if (action) {
    const b = el("button", "cm-preview-more");
    b.type = "button";
    b.textContent = action.label;
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.preventDefault();
      action.run();
    });
    bar.append(b);
  }
  if (text) {
    const note = el("span", "cm-preview-foot-note");
    note.textContent = text;
    bar.append(note);
  }
  return bar;
}
