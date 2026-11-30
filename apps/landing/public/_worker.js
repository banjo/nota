// Cloudflare Pages advanced mode: one deploy serves the landing page at
// / and the web app at /app/.
//
// Pages answers a missing path with the site's index.html (the landing)
// rather than a 404, so the worker cannot key on the status. Every path
// under /app is a screen of the web app and gets app/index.html, dots and
// all (a note is /app/n/Möte%20v1.2), except the app's real files: the
// Vite bundle in /app/assets/ and /app/favicon.svg (apps/web/public),
// which are served as uploaded. (_redirects cannot express this: a /app/*
// rewrite also catches /app/assets/*.)

/** Whether the web app's shell answers this path (not exported: a Worker exports handlers). */
function isAppRoute(pathname) {
  if (pathname !== "/app" && !pathname.startsWith("/app/")) return false;
  return !pathname.startsWith("/app/assets/") && pathname !== "/app/favicon.svg";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!isAppRoute(url.pathname)) return env.ASSETS.fetch(request);
    const index = await env.ASSETS.fetch(new URL("/app/", url).toString());
    return new Response(request.method === "HEAD" ? null : index.body, {
      status: index.status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=0, must-revalidate",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin",
      },
    });
  },
};
