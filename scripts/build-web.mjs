import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "dist", "web");
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

const result = await build({
  entryPoints: [path.join(root, "src", "web", "main.js")],
  outfile: path.join(output, "app.js"),
  bundle: true,
  minify: true,
  sourcemap: false,
  platform: "browser",
  format: "iife",
  target: ["chrome110"],
  legalComments: "none",
  logLevel: "warning",
  define: { "process.env.NODE_ENV": "\"production\"" },
});
if (result.warnings.length) console.warn(`${result.warnings.length} bundle warning(s)`);

const sourceDir = path.join(root, "src", "web");
fs.copyFileSync(path.join(sourceDir, "index.html"), path.join(output, "index.html"));
await build({
  entryPoints: [path.join(sourceDir, "app.css")],
  outfile: path.join(output, "app.css"),
  bundle: false,
  minify: true,
  target: ["chrome110"],
  logLevel: "warning",
});

// Runtime helpers that live next to the server bundle.
fs.copyFileSync(path.join(root, "src", "windows", "offline-worker.mjs"), path.join(root, "dist", "offline-worker.mjs"));
fs.copyFileSync(path.join(root, "src", "windows", "edge-online.py"), path.join(root, "dist", "edge-online.py"));

const sizes = Object.fromEntries(["index.html", "app.css", "app.js"].map((name) => [name, fs.statSync(path.join(output, name)).size]));
console.log(`Web bundle ready: ${JSON.stringify(sizes)}`);
