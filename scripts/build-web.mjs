import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "dist", "web");
fs.mkdirSync(output, { recursive: true });

await build({
  entryPoints: [path.join(root, "src", "web", "app.js")],
  outfile: path.join(output, "app.js"),
  bundle: true,
  minify: true,
  sourcemap: false,
  platform: "browser",
  format: "iife",
  target: ["chrome100"],
  legalComments: "none",
  define: { "process.env.NODE_ENV": "\"production\"" },
});

const sourceDir = path.join(root, "src", "web");
fs.copyFileSync(path.join(sourceDir, "index.html"), path.join(output, "index.html"));
const stylesheets = ["styles.css", "studio.css", "arrangement.css", "transport.css", "voices-ui.css", "writing-desk.css"];
const css = stylesheets.map(name => fs.readFileSync(path.join(sourceDir, name), "utf8")).join("\n");
fs.writeFileSync(path.join(output, "styles.css"), css);

fs.copyFileSync(path.join(root, "src", "windows", "offline-worker.mjs"), path.join(root, "dist", "offline-worker.mjs"));

const sizes = Object.fromEntries(["index.html", "styles.css", "app.js"].map((name) => [name, fs.statSync(path.join(output, name)).size]));
console.log(`Web bundle ready: ${JSON.stringify(sizes)}`);


fs.copyFileSync(path.join(root, "src/windows/edge-online.py"), path.join(root, "dist/edge-online.py"));
