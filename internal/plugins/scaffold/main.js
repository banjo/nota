// Your plugin's code. It runs in a sandbox in the Nota app, with one
// global: `nota`, the whole plugin API. nota-plugin.d.ts next to this
// file has its types, and jsconfig.json makes your editor check this
// file against them.
//
// After an edit, run "Plugins: Reload" in ⌘K. Any change to a file here
// turns the plugin off until you enable it again on this device.
// Guide: https://github.com/banjo/nota/blob/main/docs/plugins.md

// The handler of the "hello" command in manifest.json. It runs when you
// pick the command in ⌘K.
nota.command("hello", async ({ notePath }) => {
  // Turns ⌘K into a text field; null when you press Esc.
  const name = await nota.ui.input({ placeholder: "Your name" });
  if (name === null) return;

  // Shows in Settings › Plugins › Log (and console.log does too).
  nota.log.info("hello ran", { name, notePath });

  await nota.ui.toast(`Hello, ${name || "there"}!`);
});
