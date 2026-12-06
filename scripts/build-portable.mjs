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
  "3. Ctrl+E 导出 MP3 或 WAV，可同时生成 SRT/LRC 字幕。",
  "第一次打开时会出现「快速上手」指引，手把手带你做完一段听力音频；以后点左下角「关于与帮助」（F1）可查看版本信息、重新学习使用指引、翻看使用手册和快捷键。",
  "4. 同一份稿件里可以随时在朗读和对话之间切换：工具栏「听力对话 / 文章朗读」决定接下来新加的句子怎么写。勾选句子左侧的小方框可多选（按住向下拖连续勾选），拖动序号调整顺序。",
  "5. 工具栏「语速」可一次设置全部台词、某个角色或所选句子的语速、音调、音量；单句在右侧面板点常用值或直接输入数值。角色区右上角可切换美音 / 英音 / 普通话。「显示」里可分别选择本机的英文字体和中文字体，并调整稿件宽度。",
  "6. 「插入」菜单顶部可选插在上方或下方（第一句前也能插），最近用过的提示音和音乐（各 3 个）直接列在菜单里；Alt+Shift+Enter 在当前句上方插入一句。Ctrl+H 查找与替换；Ctrl+B / Ctrl+Alt+B 收起左侧栏 / 右侧属性栏。导出时可选标准 / 高清 / 极高 / 无损四档音质，并可同时生成听力原文 TXT。",
  "7. 左侧「提示音库」「音乐库」自带 36 个可免费商用的提示音与配乐，也可以上传自己的；工具栏「背景音乐」可为整稿垫乐，说话时自动压低。",
  "",
  "【从 3.x 升级】",
  "关闭旧版后，把旧版的整个 UserData 文件夹复制到本 EXE 旁边即可；旧 .mvsproj 工程可用 Ctrl+O 直接打开。",
  "",
  "【数据】",
  "稿件工作区、角色组、收藏的声音、提示音与音乐素材、语音缓存都保存在同目录 UserData 文件夹，自动保存。",
  "想把稿件备份或拷到别的电脑：点右上角「保存」（Ctrl+S）存成 .mvsproj 工程文件，之后再点「保存」会直接存回这个文件；「另存为…」（Ctrl+Shift+S）存成新文件。",
  "删除 UserData 可恢复为全新状态；删除前请备份重要工程和素材。",
  "",
  "【在线与离线】",
  "在线语音连接微软 Edge 朗读服务。断线会自动重连；网络线路不通时自动在代理、直连、系统代理之间切换；服务拒绝（403）时自动校准时间、更新客户端版本，再改用内置兼容客户端重试同一个声音。",
  "左下角的状态点可以点开查看连接情况，也可以手动「重新连接在线语音」。",
  "两条在线通道都不可用时，可一键「改用离线校听继续」，使用内置的普通话或英语机械音试听和导出。",
  "界面使用 Windows WebView2 显示。Windows 10/11 通常已自带；精简系统若缺失，请安装 Microsoft Edge WebView2 Runtime。",
  "",
  "【日志】",
  "启动或联网异常时查看 UserData\\logs\\backend.log 与 UserData\\logs\\network.log。",
  "",
].join("\r\n");
fs.writeFileSync(path.join(portableDir, "绿色版使用说明.txt"), "\ufeff" + usage, "utf8");

const releaseNotes = `声序 v${version} 更新说明

v5.1.1
· 给角色设语速终于管用了：角色卡「⋯」→「设置这个角色的语速」以前对还没有台词的角色点了没反应，而且只改已有的句子、之后新写的句子又变回默认语速。现在每个角色可以有自己的语速、音调、音量：设好后这个角色已有的句子立刻改过来，以后新写、粘贴进来的句子也自动沿用；还没有台词的新角色也能先设好。角色卡的声音名旁边会显示一个小标签（如 -20%），点它可以再改。
· 新图标：程序、任务栏、桌面快捷方式和安装程序的图标换成软件里的橙色声波标志，和界面一致。

v5.1.0
· 功能和以前一样，新增使用指引，动画和交互更顺滑。
· 使用指引（手把手）：第一次打开时，「快速上手」用一份练习稿件带你做完一段听力音频：写稿、生成、试听、插入提示音、导出、保存。每一步都会把要点的按钮或区域高亮圈出，旁边写明做什么；照着点就会自动进入下一步，也可以点「帮我做」「帮我打开」让软件演示。按 → / ← 翻页，Esc 随时退出。练习稿件结束时可保留或关闭，不会改动你自己的稿件。从旧版本升级的用户不会被打断，只在底部提示一次「开始指引」。
· 关于与帮助（F1）：左下角「关于与帮助」重新设计，分四页。「使用指引」可重新走一遍快速上手，或单独学 6 个专题（界面导览、粘贴整稿、停顿 / 提示音与音乐、角色声音与语速、多选与批量修改、导出保存与在线语音），学过的会打勾；「使用手册」18 篇说明，可以搜索，每篇都有「带我操作一遍」；「快捷键」全部快捷键一览；「关于」显示版本号、稿件保存位置（可一键打开）、默认导出位置、在线语音状态和素材许可说明。
· 动画和交互：对话框、菜单和粘贴整稿面板打开、关闭都有柔和的淡入淡出；「在线 / 离线校听」「美音 / 英音 / 普通话」「听力对话 / 文章朗读」等切换按钮的选中块会平滑滑过去；新加的句子轻轻浮现；按钮按下有细微回弹。Windows 关闭了动画效果时，这些动画自动关闭。

v5.0.2
· 稿件往下滑时，固定在顶部的工具栏（听力对话 / 文章朗读、插入、语速、查找等）完整显示，不再被切掉上半截；下面滚动的台词不再从工具栏底部透出来，工具栏下方改为一条细分隔线。

v5.0.1
· 新增「保存」按钮：右上角「导出」旁边。第一次保存时选择位置，存成 .mvsproj 工程文件；之后点「保存」或按 Ctrl+S 直接存回同一个文件，不再每次都问。左侧栏「另存为…」（Ctrl+Shift+S）可存成新文件。有改动还没存进文件时，「保存」按钮和左侧稿件名旁会出现小圆点。
· 「打开工程文件」（Ctrl+O）使用 Windows 打开对话框，打开后再保存会直接存回原文件；已经打开的文件不会重复打开。
· 导出、帮助、素材库、选声音等所有对话框在小屏幕或 125% / 150% 缩放下不再缺字缺按钮：标题和底部按钮始终可见，中间内容可以上下滑动。左侧栏在窗口很矮时也可以滑动。
· 「插入」菜单里最近用过的提示音和音乐各只保留 3 个。

v5.0.0
· 插入可以往上插了：工具栏「插入」菜单顶部新增「插在上方 / 插在下方」，没有选中句子时就是稿件开头 / 末尾，第一句前面也能插；选择会记住。Alt+Shift+Enter 在当前句上方插入一句，每句右侧「⋯」菜单里也有「在上方插入一句」「在下方插入一句」。
· 提示音和音乐记住上次的选择：最近用过的提示音、音乐（各 3 个）直接列在「插入」菜单里，点一下就插入，不用再到右侧面板去换；Ctrl+Shift+B 插入上次用的提示音。
· 不再自动播放预览：在右侧面板换提示音、在素材库里单击某个声音，都不会自己出声；点「试听」或 ▶ 才播放。
· 导出音质四档：标准（MP3 128k）/ 高清（MP3 192k，推荐）/ 极高（MP3 320k）/ 无损（WAV 48 kHz），一键选择，下次自动沿用。微软免费在线语音的原声是 24 kHz / 96 kbps，程序始终取最高音源；「极高」「无损」保证导出时不再损失音质。
· 在线语音自动恢复：断线自动重连；网络线路不通时在代理、直连、Windows 系统代理之间自动切换并记住能用的线路；服务拒绝（403）时自动校准时间、从微软官方更新信息获取最新版本号重新连接，仍不行再换内置备用通道。左下角状态点可以点开查看线路、版本和自动处理记录，也能手动「重新连接在线语音」。
· 窗口：第一次打开时铺满屏幕（最大化），以后按上次关闭时的大小和位置打开。
· 兼容 4.x 及更早版本的工作区和 .mvsproj 工程。

（4.4 的更新：不再弹出提示框、Windows 安装程序、右侧属性栏可收起、查找替换、听力原文。）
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
