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
const portableName = `MicrosoftVoiceStudio-v${version}-Windows-x64`;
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
// Built-in cues and music (CC0 / public domain, see library/CREDITS.md).
fs.cpSync(path.join(root, "assets", "library"), path.join(appDir, "library"), { recursive: true });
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

const usage = [
  `声序 · 听力与朗读配音工作台 v${version}（Windows x64 便携版）`,
  "",
  "【启动】",
  "1. 请先完整解压 ZIP，不要在压缩包里直接运行。",
  "2. 双击 MicrosoftVoiceStudio.exe 即可使用，无需安装。",
  "3. runtime 与 resources 文件夹必须和 EXE 放在一起，不要单独移动 EXE。",
  "",
  "【快速上手】",
  "1. Ctrl+Shift+V 粘贴整段听力原文或朗读稿，也可以把 Word / TXT 直接拖进窗口。格式不规范也没关系：说话人、题号、选项、答案和译文会自动识别，先核对、试听，再「加入稿件」。",
  "2. 在顶部角色卡上为每个角色选一次声音；F5 从头试听整稿，Ctrl+Enter 试听当前句。",
  "3. Ctrl+E 导出 MP3 或 WAV，可同时生成 SRT/LRC 字幕。按 F1 查看全部快捷键。",
  "4. 同一份稿件里可以先朗读文章、再接对话：「插入」菜单分别有「朗读段落」和「对话」。勾选句子左侧的小方框可多选（按住向下拖连续勾选），拖动序号调整顺序。",
  "5. 工具栏「语速」可一次设置全部台词、某个角色或所选句子；单句在右侧面板点常用语速或直接输入数值。「显示」里可分别选择本机的英文字体和中文字体。",
  "6. 左侧「提示音库」「音乐库」自带 36 个可免费商用的提示音与配乐，也可以上传自己的；工具栏「背景音乐」可为整稿垫乐，说话时自动压低。",
  "",
  "【从 3.x 升级】",
  "关闭旧版后，把旧版的整个 UserData 文件夹复制到本 EXE 旁边即可；旧 .mvsproj 工程可用 Ctrl+O 直接打开。",
  "",
  "【数据】",
  "稿件工作区、角色组、收藏的声音、提示音与音乐素材、语音缓存都保存在同目录 UserData 文件夹，自动保存。",
  "删除 UserData 可恢复为全新状态；删除前请备份重要工程和素材。",
  "",
  "【在线与离线】",
  "在线语音连接微软 Edge 朗读服务；遇到 403 会自动改用内置兼容客户端重试同一个声音。",
  "两条在线通道都不可用时，可一键「改用离线校听继续」，使用内置的普通话或英语机械音试听和导出。",
  "界面使用 Windows WebView2 显示。Windows 10/11 通常已自带；精简系统若缺失，请安装 Microsoft Edge WebView2 Runtime。",
  "",
  "【日志】",
  "启动或联网异常时查看 UserData\\logs\\backend.log 与 UserData\\logs\\network.log。",
  "",
].join("\r\n");
fs.writeFileSync(path.join(portableDir, "绿色版使用说明.txt"), "\ufeff" + usage, "utf8");

const releaseNotes = `声序 v${version} 更新说明

· 朗读与对话混排：同一份稿件里可以先朗读一段文章，再接一段对话。旁白连续朗读的段落里按回车仍由旁白续读，两人轮流的地方回车自动换人；「插入」菜单新增「朗读段落（旁白）」「对话（两人轮流）」，选中几句后可一键「改为朗读」或「两人轮流」。顶部「听力对话 / 文章朗读」改为只决定默认写法，切换时已有内容不变。
· 多选更直观：鼠标移到句子左侧出现勾选框，点一下即勾选，按住向下拖可连续勾选；Shift 点选一段，行首 / 行尾 Shift+↑↓ 扩展选择，选择栏新增「全选」。选择栏改为底部浮动，勾选时稿件不再上下跳动。
· 拖动排序更清楚：序号悬停变成拖动手柄，拖动时显示“移动 N 句”或这一句的内容，靠近上下边缘自动滚动，蓝色粗线标出放下的位置。
· 统一的语速设置：工具栏新增「语速」，可按全部台词、某个角色或所选句子设置，并可作为以后新句子的默认语速；单句、多句、整稿的语速都有常用预设（-30% / -20% / -10% / 正常 / +10% / +20%）、数值输入框（显示对应倍速）和滑块。角色卡菜单、句子右键菜单和「粘贴整稿」也能直接设语速。
· 字体：「显示」里可以分别选择本机安装的英文字体和中文字体，列表用字体本身预览，支持搜索和键盘选择。
· 兼容 4.1、4.0 与 3.x 的工作区和 .mvsproj 工程。

（4.1 的更新：智能识别不规范的整稿、内置 36 个 CC0 / 公有领域提示音与配乐、整稿背景音乐、美式 / 英式 / 普通话声音优先、拖放导入。）
`;
fs.writeFileSync(path.join(releaseDir, `MicrosoftVoiceStudio-v${version}-更新说明.txt`), "\ufeff" + releaseNotes.replace(/\n/g, "\r\n"), "utf8");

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
