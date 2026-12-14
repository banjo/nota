import { ClientContext } from "../src/context.ts";
import type { NotesClient } from "@nota/client";
import { TooltipProvider } from "@nota/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vite-plus/test";
import { registerBuiltins } from "../src/builtins/index.tsx";
import { FoldersHeaderActions } from "../src/components/FoldersHeader.tsx";
import { createRegistry, RegistryContext } from "../src/registry.ts";

describe("Folders header buttons", () => {
  const r = createRegistry();
  registerBuiltins(r);

  const render = () =>
    renderToStaticMarkup(
      <RegistryContext.Provider value={r}>
        <ClientContext.Provider value={{} as NotesClient}>
          <QueryClientProvider client={new QueryClient()}>
            <TooltipProvider>
              <FoldersHeaderActions />
            </TooltipProvider>
          </QueryClientProvider>
        </ClientContext.Provider>
      </RegistryContext.Provider>,
    );

  test("four labelled icon buttons, always shown (no hover-only class)", () => {
    const out = render();
    expect(out).toContain('aria-label="Reveal open note in folders"');
    expect(out).toContain('aria-label="Collapse all folders"');
    expect(out).toContain('aria-label="New note"');
    expect(out).toContain('aria-label="New folder"');
    expect(out).not.toMatch(/opacity-0|group-hover/);
  });

  // A server render reads the store's initial state: home, no note open.
  // (The playwright check covers it enabled with a note open.)
  test("Reveal is disabled without an open note", () => {
    expect(render()).toMatch(
      /<button[^>]*aria-label="Reveal open note in folders"[^>]*disabled=""/,
    );
  });

  test("they run commands that exist in ⌘K", () => {
    expect(r.command("note.new")).toBeDefined();
    expect(r.command("folder.add")).toBeDefined();
    expect(r.command("note.reveal")).toBeDefined();
    expect(r.command("folders.collapseAll")).toBeDefined();
  });
});
