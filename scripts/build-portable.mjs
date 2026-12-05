import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import * as ResEdit from "resedit";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const version = pkg.version;
const dist = path.join(root, "dist");
const appDir = path.join(dist, "portable-app");
const releaseDir = path.join(dist, "releases");
const portableName = `MicrosoftVoiceStudio-v${version}-Portable`;
const portableDir = path.join(releaseDir, portableName);
const cacheDir = path.join(root, ".cache", "portable-build");
const webDir = path.join(dist, "web");

fs.rmSync(appDir, { recursive: true, force: true });
fs.rmSync(portableDir, { recursive: true, force: true });
fs.mkdirSync(appDir, { recursive: true });
fs.mkdirSync(releaseDir, { recursive: true });
fs.mkdirSync(cacheDir, { recursive: true });
if (!fs.existsSync(path.join(webDir, "app.js"))) throw new Error("请先运行 npm run build:web");

await build({
  entryPoints: [path.join(root, "src", "windows", "node-main.js")],
  outfile: path.join(appDir, "main.cjs"),
  bundle: true,
  minify: true,
  platform: "node",
  format: "cjs",
  target: ["node22"],
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
});
fs.copyFileSync(path.join(root, "src", "windows", "offline-worker.mjs"), path.join(appDir, "offline-worker.mjs"));
const enginePackage = "@echogarden/espeak-ng-emscripten";
fs.cpSync(path.join(root, "node_modules", enginePackage), path.join(appDir, "node_modules", enginePackage), { recursive: true });
fs.cpSync(webDir, path.join(appDir, "web"), { recursive: true });
fs.copyFileSync(path.join(root, "assets", "icons", "app.ico"), path.join(appDir, "app.ico"));
fs.writeFileSync(path.join(appDir, "package.json"), JSON.stringify({ name: "microsoft-voice-studio-portable-core", version, private: true }, null, 2));

const runtimeDir = path.join(portableDir, "runtime");
const resourcesApp = path.join(portableDir, "resources", "app");
const binDir = path.join(portableDir, "resources", "bin");
fs.mkdirSync(runtimeDir, { recursive: true });
fs.mkdirSync(binDir, { recursive: true });
fs.cpSync(appDir, resourcesApp, { recursive: true });
fs.copyFileSync(ensureNode(), path.join(runtimeDir, "node.exe"));
fs.copyFileSync(ensureFfmpeg(), path.join(binDir, "ffmpeg.exe"));

fs.copyFileSync(path.join(root, "scripts", "Start-Azure.cmd"), path.join(portableDir, "Start-Azure.cmd"));
fs.copyFileSync(path.join(root, "src/windows/edge-online.py"), path.join(resourcesApp, "edge-online.py"));
run("python3", [path.join(root, "scripts/build-edge-runtime.py"), path.join(runtimeDir, "edge-python"), path.join(cacheDir, "edge-python")]);
const launcherExe = path.join(portableDir, "MicrosoftVoiceStudio.exe");
buildLauncher(launcherExe);
customizeWindowsResources(launcherExe, path.join(root, "assets", "icons", "app.ico"));

for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md", "README.md", "SOURCE_AND_REDISTRIBUTION_NOTICE.txt"]) {
  if (fs.existsSync(path.join(root, file))) fs.copyFileSync(path.join(root, file), path.join(portableDir, file));
}
if (fs.existsSync(path.join(root, "licenses"))) fs.cpSync(path.join(root, "licenses"), path.join(portableDir, "licenses"), { recursive: true });

fs.writeFileSync(path.join(portableDir, "绿色版使用说明.txt"), `微软语音合成工作台 v${version}\r\n\r\n【启动】\r\n1. 请先完整解压 ZIP。\r\n2. 双击 MicrosoftVoiceStudio.exe 即可运行，无需安装。\r\n3. 不要把 EXE 单独移走，runtime 与 resources 文件夹必须和它放在一起。\r\n\r\n【数据】\r\n工程工作区、角色组、在线声音缓存、提示音、音乐和合成缓存均保存在同目录 UserData 文件夹。\r\n删除 UserData 可恢复为全新状态；删除前请备份重要工程和素材。\r\n\r\n【运行方式】\r\n在线模式由内置 Node 语音核心连接微软 Edge 兼容在线语音服务；离线校听使用自带的普通话或英语机械音色，不会启动或弹出 Edge 浏览器窗口，也不需要 Azure 密钥。\r\n软件界面使用 Windows WebView2 内嵌显示。Windows 10/11 通常已自带 WebView2 Runtime；精简系统若缺失，需要安装微软 WebView2 Runtime。\r\n\r\n【日志】\r\n启动或联网异常时查看 UserData\\logs\\backend.log 与 UserData\\logs\\network.log。\r\n`, "utf8");

const releaseNotes = `微软语音合成工作台 v${version}
新版提供听力对话与朗读编稿、草稿试听、说话人配音、常用发音和大区筛选，以及可折叠的编排时间线。完整操作说明见 README.md。
`;
fs.writeFileSync(path.join(releaseDir, `MicrosoftVoiceStudio-v${version}-更新说明.txt`), releaseNotes, "utf8");

const zipFile = path.join(releaseDir, `${portableName}.zip`);
fs.rmSync(zipFile, { force: true });
const entries = fs.readdirSync(portableDir).filter(name => name !== "MicrosoftVoiceStudio.exe");
run("zip", ["-qr", zipFile, "MicrosoftVoiceStudio.exe", ...entries], portableDir);
const hash = crypto.createHash("sha256").update(fs.readFileSync(zipFile)).digest("hex");
const hashFile = `${zipFile}.sha256.txt`;
fs.writeFileSync(hashFile, `${hash}  ${path.basename(zipFile)}\n`);
console.log(`Portable ZIP ready: ${zipFile} (${(fs.statSync(zipFile).size / 1024 / 1024).toFixed(1)} MiB)`);

function run(command, args, cwd = root, extraEnv = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}):\n${result.stdout || ""}\n${result.stderr || ""}`);
  if (result.stdout?.trim()) console.log(result.stdout.trim());
}

function npmPack(spec, destination) {
  fs.mkdirSync(destination, { recursive: true });
  const result = spawnSync("npm", ["pack", spec, "--pack-destination", destination, "--silent"], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`npm pack ${spec} 失败：${result.stderr || result.stdout}`);
  return path.join(destination, result.stdout.trim().split(/\r?\n/).at(-1));
}

function ensureNode() {
  const extracted = path.join(cacheDir, "node", "package", "bin", "node.exe");
  if (fs.existsSync(extracted)) return extracted;
  const destination = path.join(cacheDir, "node");
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  const archive = npmPack("node-win-x64@22.16.0", destination);
  run("tar", ["-xzf", archive, "-C", destination]);
  if (!fs.existsSync(extracted)) throw new Error("Windows Node 运行时解包失败");
  return extracted;
}

function ensureFfmpeg() {
  const extracted = path.join(cacheDir, "ffmpeg", "package", "ffmpeg.exe");
  if (fs.existsSync(extracted)) return extracted;
  const destination = path.join(cacheDir, "ffmpeg");
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  const archive = npmPack("@ffmpeg-installer/win32-x64@4.1.0", destination);
  run("tar", ["-xzf", archive, "-C", destination]);
  if (!fs.existsSync(extracted)) throw new Error("Windows FFmpeg 解包失败");
  return extracted;
}

function buildLauncher(output) {
  const launcherDir = path.join(root, "launcher");
  run("go", ["build", "-buildvcs=false", "-trimpath", "-ldflags", "-H windowsgui -s -w", "-o", output, "."], launcherDir, {
    GOOS: "windows",
    GOARCH: "amd64",
    CGO_ENABLED: "0",
  });
  if (!fs.existsSync(output)) throw new Error("Windows 启动器编译失败");
}

function customizeWindowsResources(file, iconPath) {
  stripAuthenticode(file);
  const executable = ResEdit.NtExecutable.from(fs.readFileSync(file));
  const resources = ResEdit.NtExecutableResource.from(executable);
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(iconPath));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(resources.entries, groups[0]?.id || 1, groups[0]?.lang || 1033, iconFile.icons.map((item) => item.data));
  const manifest = fs.readFileSync(path.join(root, "launcher", "app.manifest"), "utf8");
  resources.replaceResourceEntryFromString(24, 1, 0, manifest); // RT_MANIFEST, process manifest, neutral language
  resources.outputResource(executable);
  fs.writeFileSync(file, Buffer.from(executable.generate()));
}

function stripAuthenticode(file) {
  let image = fs.readFileSync(file);
  if (image.toString("ascii", 0, 2) !== "MZ") return;
  const pe = image.readUInt32LE(0x3c); const optional = pe + 24; const magic = image.readUInt16LE(optional);
  const dataDirectory = optional + (magic === 0x20b ? 112 : magic === 0x10b ? 96 : -1); if (dataDirectory < optional) return;
  const securityEntry = dataDirectory + 4 * 8; const offset = image.readUInt32LE(securityEntry); const size = image.readUInt32LE(securityEntry + 4);
  image.writeUInt32LE(0, securityEntry); image.writeUInt32LE(0, securityEntry + 4);
  if (offset > 0 && size > 0 && offset + size === image.length) image = image.subarray(0, offset);
  fs.writeFileSync(file, image);
}
