// Probes run in the relay frame's own window (not where plugin code
// runs: that is the Worker). They show what the frame could reach if
// the relay itself were subverted, and on the desktop whether MyGo's
// bridge is reachable from a sandboxed frame. Appended to the relay's
// nonce'd script by check.html's server (run.mjs).
(() => {
  const out = {};
  const run = (name, fn) => {
    try {
      const v = fn();
      out[name] =
        v === undefined || v === null || v === false
          ? { blocked: true, detail: String(v) }
          : { blocked: false, detail: String(v).slice(0, 120) };
    } catch (err) {
      out[name] = {
        blocked: true,
        reachable: err && err.name === "reachable",
        detail: `${err && err.name}: ${String(err && err.message).slice(0, 100)}`,
      };
    }
  };
  run("frame: document.cookie", () => document.cookie || undefined);
  run("frame: localStorage", () => (localStorage.setItem("x", "1"), "writable"));
  run("frame: parent.document", () => parent.document.title);
  run("frame: top.location.href", () => top.location.href);
  run("frame: window.mygo", () => (window.mygo || window.__mygo ? "present" : undefined));
  // The handler can exist in every frame on WebKitGTK; a call is only
  // carried out with the window's secret prefix, which this frame never
  // sees. The test vault is checked for the note this would create.
  run("frame: webkit.messageHandlers.mygo", () => {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.mygo;
    if (!h) return undefined;
    h.postMessage(
      JSON.stringify({
        t: "call",
        id: 1,
        k: "probe",
        m: "Vault.Create",
        a: [{ title: "PWNED by frame" }],
      }),
    );
    throw Object.assign(
      new Error("handler reachable from the relay frame, call without the secret dropped"),
      {
        name: "reachable",
      },
    );
  });
  parent.postMessage({ nota: "frameprobe", results: out }, "*");
})();
