// Builds the Windows installer (声序-vX.Y.Z-Setup.exe) from the portable folder made by build-portable.mjs.
// Needs NSIS 3 (makensis) on Linux / WSL: `sudo apt-get install nsis`.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const releaseDir = path.join(root, "dist", "releases");
const source = path.join(releaseDir, `MicrosoftVoiceStudio-v${version}-Windows-x64`);
if (!fs.existsSync(path.join(source, "MicrosoftVoiceStudio.exe"))) {
  console.error(`Portable folder missing: ${source}\nRun "npm run build" first.`);
  process.exit(1);
}
const out = path.join(releaseDir, `MicrosoftVoiceStudio-v${version}-Windows-x64-Setup.exe`);
fs.rmSync(out, { force: true });
const result = spawnSync("makensis", ["-V2", "-INPUTCHARSET", "UTF8", `-DVERSION=${version}`, `-DSRC=${source}`, `-DOUT=${out}`, `-DROOT=${root}`, path.join(root, "scripts", "installer.nsi")], { stdio: "inherit", env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } }); // non-UTF-8 locales crash makensis on Chinese file names
if (result.error || result.status !== 0) {
  console.error(result.error?.code === "ENOENT" ? "makensis not found: install NSIS 3 (apt-get install nsis)." : "makensis failed");
  process.exit(1);
}
const hash = crypto.createHash("sha256").update(fs.readFileSync(out)).digest("hex");
fs.writeFileSync(`${out}.sha256.txt`, `${hash}  ${path.basename(out)}\n`);
console.log(`Installer ready: ${out} (${(fs.statSync(out).size / 1024 / 1024).toFixed(1)} MiB)`);
