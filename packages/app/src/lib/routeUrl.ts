import type { Route } from "../state.ts";

// Screens as paths, for the web app's URLs (the desktop app has none).
// The paths are relative to the app's base (/app on the web):
//
//   /                 home
//   /n/<path>         a note, ".md" dropped
//   /f/<folder>       a folder's notes
//   /tag/<tag>        a tag's notes
//   /view/<id>        a saved view
//   /html/<path>      an HTML file, full screen
//   /recent /inbox /trash /attachments /replace /settings
//
// Every segment of a path is percent-encoded on its own (after NFC), so
// "/" keeps separating folders while "#", "?", "%" and spaces survive a
// round trip. What a URL can't name (a heading to scroll to, the find
// bar, an outside file) is left out.

const SIMPLE = ["recent", "inbox", "trash", "attachments", "replace", "settings"] as const;

const encodePath = (path: string) =>
  path.normalize("NFC").split("/").map(encodeURIComponent).join("/");

/** "a/b.md" → "a/b"; a name that ends in another case of .md keeps it. */
const notePath = (path: string) => (path.endsWith(".md") ? path.slice(0, -3) : path);

/** The path that names `route`, starting with a slash. */
export function routeToPath(route: Route): string {
  switch (route.kind) {
    case "home":
      return "/";
    case "note":
      return `/n/${encodePath(notePath(route.path))}`;
    case "list":
      switch (route.list.type) {
        case "recent":
          return "/recent";
        case "tag":
          return `/tag/${encodePath(route.list.tag)}`;
        case "view":
          return `/view/${encodeURIComponent(route.list.id)}`;
        case "folder":
          return route.list.path ? `/f/${encodePath(route.list.path)}` : "/f";
      }
      break;
    case "html":
      return `/html/${encodePath(route.path)}`;
    case "external":
      // Outside files are the desktop's; they have no address.
      return "/";
    default:
      return `/${route.kind}`;
  }
}

/** The segments of a path, decoded; null for "..", "." or bad escapes. */
function segments(rest: string[]): string[] | null {
  const out: string[] = [];
  for (const raw of rest) {
    let s: string;
    try {
      s = decodeURIComponent(raw).normalize("NFC");
    } catch {
      return null;
    }
    if (s === "" || s === "." || s === ".." || s.includes("/")) return null;
    out.push(s);
  }
  return out;
}

/**
 * The screen a path names, or null when it names none (then the app
 * keeps the screen it had). A trailing slash is ignored.
 */
export function pathToRoute(path: string): Route | null {
  const parts = path.split("/").slice(1);
  if (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
  const [head = "", ...rest] = parts;
  if (head === "" && rest.length === 0) return { kind: "home" };
  if ((SIMPLE as readonly string[]).includes(head)) {
    if (rest.length) return null;
    return head === "recent"
      ? { kind: "list", list: { type: "recent" } }
      : ({ kind: head } as Route);
  }
  const segs = segments(rest);
  if (!segs) return null;
  switch (head) {
    case "n": {
      if (!segs.length) return null;
      const last = segs[segs.length - 1]!;
      // "x.MD" was kept whole; anything else lost its ".md".
      const keep = /\.md$/i.test(last) && !last.endsWith(".md");
      return { kind: "note", path: segs.join("/") + (keep ? "" : ".md") };
    }
    case "f":
      return { kind: "list", list: { type: "folder", path: segs.join("/") } };
    case "html":
      return segs.length ? { kind: "html", path: segs.join("/") } : null;
    case "tag":
      return segs.length ? { kind: "list", list: { type: "tag", tag: segs.join("/") } } : null;
    case "view":
      // The name is looked up from the vault's views when the list shows.
      return segs.length === 1
        ? { kind: "list", list: { type: "view", id: segs[0]!, name: "" } }
        : null;
    default:
      return null;
  }
}

/** Whether two routes name the same screen (same path). */
export const sameScreen = (a: Route, b: Route) => routeToPath(a) === routeToPath(b);
