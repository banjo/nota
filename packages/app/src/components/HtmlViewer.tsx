import {
  HTML_LIMIT,
  htmlDocument,
  htmlFrameAttrs,
  htmlHash,
  htmlNavigate,
  htmlNavState,
  type HtmlNavState,
  htmlSource,
} from "@nota/editor";
import { Button } from "@nota/ui/button";
import {
  Fullscreen,
  FullscreenClose,
  FullscreenContent,
  FullscreenTitle,
} from "@nota/ui/fullscreen";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  ExternalLink,
  House,
  Play,
  Square,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { openVaultFile } from "../actions.ts";
import { useClient } from "../context.ts";
import { canGoBack } from "../lib/history.ts";
import { htmlTrustFor } from "../lib/htmlTrust.ts";
import { useUI } from "../state.ts";

/**
 * Closes the full screen page: back to the note it was opened from when
 * there is something to go back to, else straight to that note (or home).
 * Desktop has no history and a restart can land here first, where Back
 * would only show the sidebar and leave the page open.
 */
export function closeHtml() {
  const ui = useUI.getState();
  const r = ui.route;
  if (r.kind !== "html") return;
  if (r.from && canGoBack()) ui.back();
  else ui.navigate(r.from ? { kind: "note", path: r.from } : { kind: "home" }, { replace: true });
}

/**
 * An HTML file of the vault full screen (route "html"), in the same
 * sandboxed frame as its card in a note: scripts run only when allowed on
 * this device for its bytes. A route, so Back closes it on a phone.
 */
export function HtmlViewer() {
  const route = useUI((s) => s.route);
  const open = route.kind === "html";
  const close = closeHtml;
  return (
    <Fullscreen open={open} onOpenChange={(o) => !o && close()}>
      {open ? (
        <FullscreenContent
          aria-describedby={undefined}
          data-slot="html-viewer"
          className="fixed inset-0 z-[60] flex flex-col bg-background outline-none"
        >
          <Viewer key={route.path} path={route.path} />
        </FullscreenContent>
      ) : null}
    </Fullscreen>
  );
}

function Viewer({ path }: { path: string }) {
  const client = useClient();
  const qc = useQueryClient();
  const trust = useMemo(() => htmlTrustFor(client, qc), [client, qc]);
  const name = path.split("/").pop() ?? path;
  const page = useQuery({
    queryKey: ["html", path],
    queryFn: async () => {
      if (!client.readFile) throw new Error("no reader");
      const buf = await client.readFile(path, { limit: HTML_LIMIT + 1 });
      const html = htmlSource(buf);
      if (html === undefined) throw new Error("not a page");
      return { html, hash: await htmlHash(buf) };
    },
    gcTime: 0,
    retry: false,
  });
  const [override, setOverride] = useState<boolean | null>(null);
  const scripts = page.data ? (override ?? trust.allowed(path, page.data.hash)) : false;
  const toggle = () => {
    if (!page.data) return;
    trust.set(path, page.data.hash, !scripts);
    setOverride(!scripts);
    restart();
  };
  const attrs = htmlFrameAttrs(scripts);
  const frame = useRef<HTMLIFrameElement>(null);
  // A new key loads the page afresh: Start page, and scripts on or off.
  const [load, setLoad] = useState(0);
  const [nav, setNav] = useState<HtmlNavState>({ back: false, forward: false });
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const s = htmlNavState(e.data);
      if (s) setNav(s);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  const restart = () => {
    setNav({ back: false, forward: false });
    setLoad((n) => n + 1);
  };
  const go = (step: -1 | 1) => {
    if (frame.current) htmlNavigate(frame.current, step);
  };
  const desktop = client.kind === "desktop";
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-hairline pt-[calc(var(--safe-top)+6px)] pr-[calc(var(--safe-right)+8px)] pb-1.5 pl-[calc(var(--safe-left)+16px)]">
        <FullscreenTitle className="min-w-0 flex-1 truncate text-ui font-medium">
          {name}
        </FullscreenTitle>
        {page.data && scripts ? (
          <>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => go(-1)}
              disabled={!nav.back}
              aria-label="Back"
              title="Back"
            >
              <ArrowLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => go(1)}
              disabled={!nav.forward}
              aria-label="Forward"
              title="Forward"
            >
              <ArrowRight />
            </Button>
          </>
        ) : null}
        {page.data ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={restart}
            aria-label="Start page"
            title="Start page"
          >
            <House />
          </Button>
        ) : null}
        {page.data ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={toggle}
            aria-pressed={scripts}
            title={scripts ? "Stop the page's scripts" : "Run the page's scripts on this device"}
          >
            {scripts ? <Square /> : <Play />}
            {scripts ? "Stop scripts" : "Run scripts"}
          </Button>
        ) : null}
        {client.openFile ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void openVaultFile(client, path)}
            aria-label={desktop ? "Open file" : "Download file"}
            title={desktop ? "Open" : "Download"}
          >
            {desktop ? <ExternalLink /> : <Download />}
          </Button>
        ) : null}
        <FullscreenClose asChild>
          <Button variant="ghost" size="icon" aria-label="Close" title="Close (Esc)">
            <X />
          </Button>
        </FullscreenClose>
      </div>
      <div className="relative min-h-0 flex-1 pb-(--safe-bottom)">
        {page.data ? (
          <iframe
            key={load}
            ref={frame}
            title={name}
            className="block size-full border-0 bg-white"
            sandbox={attrs.sandbox}
            referrerPolicy="no-referrer"
            allow={attrs.allow}
            srcDoc={htmlDocument(page.data.html, scripts)}
          />
        ) : page.isError ? (
          <p className="p-6 text-ui text-muted-foreground">Couldn't show {name}.</p>
        ) : null}
      </div>
    </>
  );
}
