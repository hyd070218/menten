import { azureSpeech } from "./azure-speech.js";
import { installedFonts } from "./fonts.js";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import WordExtractor from "word-extractor";
import { createSpeechService, SAMPLE_RATE, SpeechError, writeAtomic } from "./speech.js";
import { createRenderer, runFfmpeg } from "./export.js";

export const VERSION = "5.0.1";
const APP_ROOT = path.resolve(process.env.MVS_APP_ROOT || process.cwd());
const DATA_ROOT = path.resolve(process.env.MVS_DATA_ROOT || path.join(process.env.LOCALAPPDATA || os.tmpdir(), "MicrosoftVoiceStudio"));
const MEDIA_ROOT = path.join(DATA_ROOT, "media");
const WORKSPACE_FILE = path.join(DATA_ROOT, "workspace-v3.json");
const NETWORK_LOG_FILE = path.join(DATA_ROOT, "logs", "network.log");
const MAX_JSON = 35 * 1024 * 1024;
const MAX_MEDIA = 500 * 1024 * 1024;
const MAX_DOCUMENT = 40 * 1024 * 1024;
const azure = azureSpeech(process.env.MVS_AZURE_REGION, process.env.MVS_AZURE_KEY);

for (const dir of [MEDIA_ROOT, path.dirname(NETWORK_LOG_FILE)]) fs.mkdirSync(dir, { recursive: true });

function log(message) {
  try { fs.appendFileSync(NETWORK_LOG_FILE, `[${new Date().toISOString()}] ${message}\n`, "utf8"); } catch { /* diagnostics only */ }
}

function edgeProxy() {
  const value = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy || "";
  return String(value).trim() || undefined;
}

function ffmpegPath() {
  const candidates = [process.env.MVS_FFMPEG, path.join(APP_ROOT, "bin", "ffmpeg.exe"), path.join(APP_ROOT, "..", "bin", "ffmpeg.exe"), "/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || "ffmpeg";
}

function pythonPath() {
  if (process.env.MVS_PYTHON) return process.env.MVS_PYTHON;
  if (process.platform === "win32") return path.resolve(APP_ROOT, "../../runtime/edge-python/python.exe");
  return "python3";
}

const FFMPEG = ffmpegPath();

// ---- media library ---------------------------------------------------------------
function safeHeaderFilename(request) {
  const encoded = String(request.headers["x-file-name"] || "file.bin");
  try { return decodeURIComponent(encoded); } catch { return encoded; }
}
function mediaExtension(filename, mime = "") {
  const ext = path.extname(filename).toLowerCase();
  if ([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".wma", ".webm", ".opus"].includes(ext)) return ext;
  return { "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/mp4": ".m4a", "audio/aac": ".aac", "audio/ogg": ".ogg", "audio/flac": ".flac", "audio/webm": ".webm" }[mime] || ".bin";
}
const mediaMetaPath = (id) => path.join(MEDIA_ROOT, `${id}.json`);

// Built-in library: curated CC0 / public-domain cues and music shipped next to the app (library/manifest.json).
// Ids look like "lib:ding-dong" so they can never collide with uploaded files (24 hex characters).
const LIBRARY_ROOT = [process.env.MVS_LIBRARY_ROOT, path.join(APP_ROOT, "library"), path.join(APP_ROOT, "..", "assets", "library")]
  .filter(Boolean).map((dir) => path.resolve(dir)).find((dir) => fs.existsSync(path.join(dir, "manifest.json"))) || "";
let libraryCache = null;
function library() {
  if (libraryCache) return libraryCache;
  libraryCache = new Map();
  if (!LIBRARY_ROOT) return libraryCache;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(LIBRARY_ROOT, "manifest.json"), "utf8"));
    for (const item of manifest.items || []) {
      const file = path.resolve(LIBRARY_ROOT, String(item.file || ""));
      if (!/^lib:[a-z0-9-]{1,60}$/.test(item.id) || !file.startsWith(LIBRARY_ROOT + path.sep) || !fs.existsSync(file)) continue;
      const extension = path.extname(file).toLowerCase();
      libraryCache.set(item.id, {
        id: item.id, builtin: true, filename: item.title, title: item.title, group: item.group || "", hint: item.hint || "",
        category: item.category === "cue" ? "cue" : "music", duration: Number(item.duration) || 0, loudness: Number(item.loudness) || null, extension,
        mime: extension === ".mp3" ? "audio/mpeg" : extension === ".ogg" ? "audio/ogg" : "audio/wav", size: fs.statSync(file).size,
        credit: { source: item.source || "", author: item.author || "", license: item.license || "", url: item.url || "", originalTitle: item.originalTitle || "" },
        file,
      });
    }
  } catch (error) { log(`LIBRARY_LOAD_FAILED ${error.message}`); }
  return libraryCache;
}
const publicLibraryItem = ({ file, ...item }) => item;
function listLibrary(category = "all") {
  return [...library().values()].filter((item) => category === "all" || item.category === category).map(publicLibraryItem);
}

function readMediaMeta(id) {
  if (String(id).startsWith("lib:")) {
    const item = library().get(id);
    if (!item) throw Object.assign(new Error("内置素材不存在，可能是旧版本的素材编号"), { status: 404 });
    return item;
  }
  if (!/^[a-f0-9]{24}$/.test(id)) throw Object.assign(new Error("音频素材编号无效"), { status: 400 });
  const metaFile = mediaMetaPath(id);
  if (!fs.existsSync(metaFile)) throw Object.assign(new Error("音频素材不存在，可能已被清理"), { status: 404 });
  const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
  const file = path.join(MEDIA_ROOT, `${id}${meta.extension}`);
  if (!fs.existsSync(file)) throw Object.assign(new Error("音频素材文件缺失，请重新导入"), { status: 404 });
  return { ...meta, file };
}
function listMedia(category = "all") {
  const entries = [];
  for (const name of fs.readdirSync(MEDIA_ROOT)) {
    if (!name.endsWith(".json")) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(MEDIA_ROOT, name), "utf8"));
      if (category !== "all" && meta.category !== category) continue;
      if (fs.existsSync(path.join(MEDIA_ROOT, `${meta.id}${meta.extension}`))) entries.push(meta);
    } catch { /* ignore broken metadata */ }
  }
  return entries.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
// Duration plus integrated loudness (first 5 minutes), so uploads can be levelled as background music.
function probeAudio(file) {
  return new Promise((resolve) => {
    const child = spawn(FFMPEG, ["-hide_banner", "-nostdin", "-nostats", "-i", file, "-t", "300", "-vn", "-af", "ebur128", "-f", "null", "-"], { windowsHide: true });
    let head = "", tail = "";
    child.stderr.on("data", (chunk) => { const text = chunk.toString(); if (head.length < 8000) head += text; tail = (tail + text).slice(-3000); });
    child.on("error", () => resolve({ duration: 0, loudness: null }));
    child.on("close", () => {
      const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(head);
      const loud = /I:\s+(-?[\d.]+) LUFS/.exec(tail.slice(tail.lastIndexOf("Summary")));
      const loudness = loud ? Number(loud[1]) : null;
      resolve({ duration: match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0, loudness: Number.isFinite(loudness) && loudness < 0 && loudness > -70 ? loudness : null });
    });
  });
}
async function handleMediaUpload(request, response, category = "music") {
  const original = safeHeaderFilename(request).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 180) || "audio";
  const mime = String(request.headers["content-type"] || "application/octet-stream").split(";")[0];
  const extension = mediaExtension(original, mime);
  if (extension === ".bin" && !mime.startsWith("audio/")) throw new Error("请选择常见音频文件：MP3、WAV、M4A、AAC、OGG、FLAC、WMA 等");
  const id = crypto.randomBytes(12).toString("hex");
  const target = path.join(MEDIA_ROOT, `${id}${extension}`);
  const temporary = `${target}.${process.pid}.tmp`;
  let size = 0;
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(temporary, { flags: "wx" });
    request.on("data", (chunk) => { size += chunk.length; if (size > MAX_MEDIA) request.destroy(new Error("单个音频文件不能超过 500 MB")); });
    request.on("error", reject); output.on("error", reject); output.on("finish", resolve); request.pipe(output);
  }).catch((error) => { fs.rmSync(temporary, { force: true }); throw error; });
  if (size < 16) { fs.rmSync(temporary, { force: true }); throw new Error("音频文件为空或无效"); }
  fs.renameSync(temporary, target);
  const { duration, loudness } = await probeAudio(target);
  const meta = { id, filename: original, mime, size, extension, duration, loudness, category: category === "cue" ? "cue" : "music", createdAt: new Date().toISOString() };
  fs.writeFileSync(mediaMetaPath(id), JSON.stringify(meta, null, 2));
  sendJson(response, 201, meta);
}

function serveFile(request, response, file, type, extra = {}) {
  const stat = fs.statSync(file);
  const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-store", ...extra };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || "");
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2] || 0));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start <= end && start < stat.size) {
      response.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(response);
    }
  }
  response.writeHead(200, { ...headers, "Content-Length": stat.size });
  fs.createReadStream(file).pipe(response);
}

// Trim / gain / fade a library file into a mono 24 kHz WAV for previews and exports.
async function renderMedia(descriptor, signal) {
  const meta = readMediaMeta(String(descriptor.mediaId || ""));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-media-"));
  const output = path.join(dir, "media.wav");
  const job = { children: new Set(), cancelled: false };
  const onAbort = () => { job.cancelled = true; for (const child of job.children) child.kill(); };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const args = ["-y"];
    const start = Math.max(0, Number(descriptor.trimStart) || 0);
    const duration = Math.max(0, Number(descriptor.trimDuration) || 0);
    if (start) args.push("-ss", String(start));
    args.push("-i", meta.file);
    if (duration) args.push("-t", String(duration));
    const selected = duration || Math.max(0, (Number(descriptor.sourceDuration) || meta.duration || 0) - start);
    const filters = [];
    const gain = Math.max(-40, Math.min(18, Number(descriptor.gain) || 0));
    if (gain) filters.push(`volume=${gain}dB`);
    const fadeIn = Math.max(0, Number(descriptor.fadeIn) || 0) / 1000;
    const fadeOut = Math.max(0, Number(descriptor.fadeOut) || 0) / 1000;
    if (fadeIn) filters.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
    if (fadeOut && selected > fadeOut) filters.push(`afade=t=out:st=${Math.max(0, selected - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
    if (filters.length) args.push("-af", filters.join(","));
    args.push("-ar", String(SAMPLE_RATE), "-ac", "1", "-c:a", "pcm_s16le", "-fflags", "+bitexact", "-map_metadata", "-1", output);
    await runFfmpeg(FFMPEG, args, job);
    return fs.readFileSync(output);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const speech = createSpeechService({ dataRoot: DATA_ROOT, appRoot: APP_ROOT, log, azure, proxy: edgeProxy(), pythonPath: pythonPath(), ffmpeg: FFMPEG });
const renderer = createRenderer({ speech, dataRoot: DATA_ROOT, ffmpeg: FFMPEG, renderMedia, mediaFile: (id) => readMediaMeta(String(id || "")).file, log });

// ---- documents --------------------------------------------------------------------
async function readBuffer(request, limit) {
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > limit) throw new Error("文件过大"); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
async function readJson(request, limit = MAX_JSON) {
  const buffer = await readBuffer(request, limit);
  if (!buffer.length) return {};
  try { return JSON.parse(buffer.toString("utf8")); } catch { throw new Error("请求 JSON 格式无效"); }
}
function decodeTxt(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString("utf16le");
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.alloc(buffer.length - 2);
    for (let i = 2; i + 1 < buffer.length; i += 2) { swapped[i - 2] = buffer[i + 1]; swapped[i - 1] = buffer[i]; }
    return swapped.toString("utf16le");
  }
  const utf8 = buffer.toString("utf8").replace(/^﻿/, "");
  // Chinese Windows often saves TXT as GBK; fall back when UTF-8 decoding produced replacement characters.
  if (utf8.includes("�")) { try { return new TextDecoder("gbk").decode(buffer); } catch { /* keep utf8 */ } }
  return utf8;
}
async function extractDocument(request) {
  const filename = safeHeaderFilename(request);
  const ext = path.extname(filename).toLowerCase();
  const buffer = await readBuffer(request, MAX_DOCUMENT);
  if (![".txt", ".doc", ".docx", ".md"].includes(ext)) throw new Error("目前支持 TXT、DOC、DOCX 文档");
  let text;
  if (ext === ".txt" || ext === ".md") text = decodeTxt(buffer);
  else {
    const document = await new WordExtractor().extract(buffer);
    text = [document.getBody(), document.getTextboxes?.({ includeHeadersAndFooters: false }) || ""].filter(Boolean).join("\n");
  }
  text = String(text || "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").replace(/\n{4,}/g, "\n\n").trim();
  if (!text) throw new Error("没有从文档中解析出可朗读文字");
  return { filename, text, characters: text.length };
}

// ---- system helpers -------------------------------------------------------------
function defaultExportDirectory() {
  const home = os.homedir();
  for (const base of [path.join(home, "Music"), path.join(home, "Documents"), home]) {
    if (fs.existsSync(base)) return path.join(base, "声序导出");
  }
  return path.join(DATA_ROOT, "exports");
}
/** Run a Windows Forms dialog in PowerShell and return what it printed (UTF-8), trimmed; "" when cancelled. */
function windowsDialog(lines, env = {}) {
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    ...lines,
  ].join("; ");
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script], { windowsHide: true, env: { ...process.env, ...env } });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk.toString("utf8"); });
    child.on("error", reject);
    child.on("close", () => resolve(out.trim()));
  });
}
const DIALOG_OWNER = "$owner = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}";
const UTF8_OUT = "[Console]::OutputEncoding = [Text.Encoding]::UTF8";
const PROJECT_FILE = /\.(mvsproj|json)$/i;

function pickFolder(initial) {
  if (process.platform !== "win32") return Promise.resolve({ supported: false });
  return windowsDialog([
    "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
    "$d.Description = '选择导出文件夹'",
    "$d.ShowNewFolderButton = $true",
    "$d.SelectedPath = [Environment]::GetEnvironmentVariable('VS_INITIAL')",
    DIALOG_OWNER,
    `if ($d.ShowDialog($owner) -eq 'OK') { ${UTF8_OUT}; Write-Output $d.SelectedPath }`,
  ], { VS_INITIAL: initial || "" }).then((picked) => ({ supported: true, path: picked }));
}
function projectFolder(previous) {
  return previous && fs.existsSync(path.dirname(previous)) ? path.dirname(previous) : path.join(os.homedir(), "Documents");
}
/**
 * 保存: with direct and the file it was saved to or opened from, writes that file in place, as Word does.
 * 另存为 (or a draft never saved, or a file whose folder is gone): asks where with the Windows save dialog.
 */
async function saveProjectAs({ filename = "听力稿件.mvsproj", content = "", path: previous = "", direct = false } = {}) {
  if (typeof content !== "string" || !content.trim().startsWith("{")) throw new Error("工程内容无效");
  previous = typeof previous === "string" ? previous.trim() : "";
  if (direct && previous && path.isAbsolute(previous) && PROJECT_FILE.test(previous) && fs.existsSync(path.dirname(previous))) {
    writeAtomic(previous, content);
    return { supported: true, path: previous, direct: true };
  }
  if (process.platform !== "win32") return { supported: false };
  let target = await windowsDialog([
    "$d = New-Object System.Windows.Forms.SaveFileDialog",
    "$d.Filter = '声序工程 (*.mvsproj)|*.mvsproj|JSON (*.json)|*.json'",
    "$d.FileName = [Environment]::GetEnvironmentVariable('VS_NAME')",
    "$d.InitialDirectory = [Environment]::GetEnvironmentVariable('VS_DIR')",
    "$d.OverwritePrompt = $true",
    DIALOG_OWNER,
    `if ($d.ShowDialog($owner) -eq 'OK') { ${UTF8_OUT}; Write-Output $d.FileName }`,
  ], { VS_NAME: path.basename(previous || filename), VS_DIR: projectFolder(previous) });
  if (!target) return { supported: true, path: "" };
  if (!PROJECT_FILE.test(target)) target += ".mvsproj";
  writeAtomic(target, content);
  return { supported: true, path: target };
}
/** 打开工程文件 with the Windows open dialog, so that 保存 can later write back to the same file. */
async function openProjects({ near = "" } = {}) {
  if (process.platform !== "win32") return { supported: false, files: [] };
  const picked = await windowsDialog([
    "$d = New-Object System.Windows.Forms.OpenFileDialog",
    "$d.Filter = '声序工程 (*.mvsproj)|*.mvsproj|JSON (*.json)|*.json|所有文件 (*.*)|*.*'",
    "$d.Multiselect = $true",
    "$d.InitialDirectory = [Environment]::GetEnvironmentVariable('VS_DIR')",
    DIALOG_OWNER,
    `if ($d.ShowDialog($owner) -eq 'OK') { ${UTF8_OUT}; $d.FileNames | ForEach-Object { Write-Output $_ } }`,
  ], { VS_DIR: projectFolder(typeof near === "string" ? near : "") });
  const files = [];
  for (const file of picked.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 30)) {
    try {
      if (fs.statSync(file).size > 64 * 1024 * 1024) throw new Error("文件过大，不像是声序工程");
      files.push({ path: file, name: path.basename(file), content: fs.readFileSync(file, "utf8") });
    } catch (error) { files.push({ path: file, name: path.basename(file), error: error.message }); }
  }
  return { supported: true, files };
}
function reveal(target) {
  if (!target || !fs.existsSync(target)) throw new Error("文件不存在，可能已被移动");
  if (process.platform === "win32") spawn("explorer.exe", ["/select,", target], { windowsHide: false, detached: true }).unref();
  else spawn("xdg-open", [path.dirname(target)], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}

// ---- clips ---------------------------------------------------------------------------
function clipReply(started) {
  if (started.ready) return { key: started.key, url: `/api/clip/${started.key}`, state: "ready", duration: started.ready.duration, engine: started.ready.engine, mime: started.ready.mime };
  return { key: started.key, url: `/api/clip/${started.key}`, state: "live", duration: null, mime: started.live.mime };
}

async function startClip(payload) {
  const started = speech.clip(payload, { renderMedia });
  if (started.ready || payload.wait === "none") return clipReply(started);
  const live = started.live;
  // Wait for the first audio (or a failure) so that errors such as 403 reach the caller directly.
  if (!live.firstAudio && !live.done) {
    await new Promise((resolve) => {
      const done = () => { live.off("first", done); live.off("end", done); resolve(); };
      live.on("first", done); live.on("end", done);
    });
  }
  if (live.error) throw live.error;
  if (live.done) return clipReply({ key: started.key, ready: speech.findClip(started.key) });
  return clipReply(started);
}

function streamClip(request, response, key) {
  const live = speech.liveClip(key);
  if (!live) {
    const ready = speech.findClip(key);
    if (!ready) return sendError(response, new Error("试听音频已过期，请重新试听"), 404);
    return serveFile(request, response, ready.file, ready.mime);
  }
  // Stream the pieces in order while they are still arriving.
  response.writeHead(200, { "Content-Type": live.mime, "Cache-Control": "no-store", "X-Clip-State": "live" });
  let piece = 0, chunk = 0, closed = false;
  const pump = () => {
    if (closed) return;
    if (live.tainted) { closed = true; live.off("data", pump); return response.destroy(); }
    while (live.pieces[piece]) {
      const current = live.pieces[piece];
      while (chunk < current.chunks.length) response.write(current.chunks[chunk++]);
      if (!current.done) break;
      piece += 1; chunk = 0;
    }
    if (live.done) {
      closed = true;
      live.off("data", pump);
      if (live.error) response.destroy(live.error); else response.end();
    }
  };
  live.on("data", pump);
  request.on("close", () => { closed = true; live.off("data", pump); });
  pump();
}

// ---- HTTP plumbing ---------------------------------------------------------------
function sendJson(response, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(body);
}
function sendError(response, error, status = 400) {
  if (response.headersSent) return response.destroy();
  sendJson(response, status, { error: error instanceof Error ? error.message : String(error || "未知错误"), code: error?.code || "" });
}

const WEB_TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };
const webCache = new Map();
function serveWeb(response, pathname) {
  const name = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) || name.includes("..")) return false;
  const file = path.join(APP_ROOT, "web", name);
  const type = WEB_TYPES[path.extname(name)];
  if (!type || !fs.existsSync(file)) return false;
  let body = webCache.get(file);
  if (!body || process.env.MVS_DEV) { body = fs.readFileSync(file); webCache.set(file, body); }
  response.writeHead(200, {
    "Content-Type": type, "Content-Length": body.length, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'self' blob: data:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; media-src 'self' blob: data:; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  });
  response.end(body);
  return true;
}

async function handleApi(request, response, url) {
  const route = `${request.method} ${url.pathname}`;
  if (route === "GET /api/info") {
    return sendJson(response, 200, {
      platform: "windows-portable", version: VERSION, provider: azure ? "azure" : "edge", engines: [azure ? "azure" : "edge", "espeak-ng"],
      dataRoot: DATA_ROOT, defaultExportDirectory: defaultExportDirectory(), os: process.platform,
      features: { streaming: true, folderExport: true, pickFolder: process.platform === "win32", saveDialog: process.platform === "win32", openDialog: process.platform === "win32", subtitles: true },
    });
  }
  if (route === "POST /api/voices") return sendJson(response, 200, await speech.voices());
  if (route === "GET /api/status") return sendJson(response, 200, speech.status());
  if (route === "POST /api/online/reconnect") return sendJson(response, 200, await speech.reconnect());
  if (route === "POST /api/warm") { void speech.warm(); return sendJson(response, 200, { ok: true }); }
  if (route === "GET /api/workspace") {
    if (!fs.existsSync(WORKSPACE_FILE)) return sendJson(response, 200, {});
    try { return sendJson(response, 200, JSON.parse(fs.readFileSync(WORKSPACE_FILE, "utf8"))); } catch { return sendJson(response, 200, {}); }
  }
  if (route === "PUT /api/workspace") {
    const payload = await readJson(request);
    if (!Array.isArray(payload.tabs) || payload.tabs.length > 30) throw new Error("工作区数据无效");
    const temporary = `${WORKSPACE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(payload));
    fs.renameSync(temporary, WORKSPACE_FILE);
    return sendJson(response, 200, { saved: true });
  }
  if (route === "POST /api/documents/extract") return sendJson(response, 200, await extractDocument(request));
  if (route === "GET /api/fonts") return sendJson(response, 200, installedFonts({ refresh: url.searchParams.get("refresh") === "1" }));
  if (route === "GET /api/media") { const category = url.searchParams.get("category") || "all"; return sendJson(response, 200, { items: listMedia(category), builtin: listLibrary(category) }); }
  if (route === "POST /api/media") return handleMediaUpload(request, response, url.searchParams.get("category") || "music");
  const mediaPath = url.pathname.startsWith("/api/media/") ? decodeURIComponent(url.pathname.slice(11)) : "";
  const media = /^(lib:[a-z0-9-]{1,60}|[a-f0-9]{24})$/.test(mediaPath) ? [url.pathname, mediaPath] : null;
  // The background-music preview plays the same gap-free loop the export mixes in.
  const loopMatch = /^(lib:[a-z0-9-]{1,60}|[a-f0-9]{24})\/loop$/.exec(mediaPath);
  if (loopMatch && request.method === "GET") { const meta = readMediaMeta(loopMatch[1]); return serveFile(request, response, await renderer.seamlessLoop(meta.file), "audio/wav"); }
  if (media && request.method === "GET") { const meta = readMediaMeta(media[1]); return serveFile(request, response, meta.file, meta.mime || "application/octet-stream", meta.builtin ? { "Cache-Control": "max-age=86400" } : {}); }
  if (media && request.method === "DELETE" && media[1].startsWith("lib:")) return sendError(response, new Error("内置素材不能删除"), 400);
  if (media && request.method === "DELETE") { const meta = readMediaMeta(media[1]); fs.rmSync(meta.file, { force: true }); fs.rmSync(mediaMetaPath(media[1]), { force: true }); return sendJson(response, 200, { deleted: true }); }

  if (route === "POST /api/clip") return sendJson(response, 200, await startClip(await readJson(request)));
  const clip = url.pathname.match(/^\/api\/clip\/([a-f0-9]{64})$/);
  if (clip && request.method === "GET") return streamClip(request, response, clip[1]);
  // 3.x preview endpoint: whole clip in one response.
  if (route === "POST /api/preview") {
    const payload = await readJson(request);
    const info = await speech.clipFile(payload, { renderMedia });
    return serveFile(request, response, info.file, info.mime);
  }

  if (route === "POST /api/jobs") {
    if (renderer.running() >= 2) return sendError(response, new Error("已有两个导出任务正在运行，请稍后再试"), 429);
    const job = renderer.start(await readJson(request));
    return sendJson(response, 202, { jobId: job.id });
  }
  const job = url.pathname.match(/^\/api\/jobs\/([a-f0-9]{24})(?:\/(download|audio|cancel))?$/);
  if (job) {
    const current = renderer.get(job[1]);
    if (!current) return sendError(response, new Error("任务不存在或已经过期"), 404);
    if (request.method === "GET" && !job[2]) return sendJson(response, 200, renderer.publicJob(current));
    if (request.method === "POST" && job[2] === "cancel") { renderer.cancel(current); return sendJson(response, 200, renderer.publicJob(current)); }
    if (request.method === "GET" && (job[2] === "download" || job[2] === "audio")) {
      if (current.status !== "done" || !current.output || !fs.existsSync(current.output)) return sendError(response, new Error("文件尚未生成"), 409);
      const type = current.filename.endsWith(".wav") ? "audio/wav" : "audio/mpeg";
      const disposition = job[2] === "download" ? `attachment; filename="${current.filename.replace(/[^A-Za-z0-9._-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(current.filename)}` : "inline";
      return serveFile(request, response, current.output, type, { "Content-Disposition": disposition });
    }
  }
  if (route === "POST /api/system/pick-folder") { const payload = await readJson(request); return sendJson(response, 200, await pickFolder(payload.initial)); }
  if (route === "POST /api/system/save-project") return sendJson(response, 200, await saveProjectAs(await readJson(request)));
  if (route === "POST /api/system/open-project") return sendJson(response, 200, await openProjects(await readJson(request)));
  if (route === "POST /api/system/reveal") { const payload = await readJson(request); reveal(String(payload.path || "")); return sendJson(response, 200, { ok: true }); }
  if (route === "POST /api/system/check-folder") {
    const payload = await readJson(request);
    const target = String(payload.path || "").trim();
    if (!target || !path.isAbsolute(target)) throw new Error("请填写完整的文件夹路径");
    fs.mkdirSync(target, { recursive: true });
    fs.accessSync(target, fs.constants.W_OK);
    return sendJson(response, 200, { path: target });
  }
  return sendError(response, new Error("接口不存在"), 404);
}

export function startServer({ host = "127.0.0.1", port = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (request, response) => {
      try {
        // Only the embedded window may call the local API.
        const authority = `${host}:${request.socket.localPort}`;
        const localhostAuthority = `localhost:${request.socket.localPort}`;
        if (request.headers.host !== authority && request.headers.host !== localhostAuthority) return sendError(response, new Error("仅接受本机工作台请求"), 403);
        if (request.headers.origin && !["http://" + authority, "http://" + localhostAuthority].includes(request.headers.origin)) return sendError(response, new Error("仅接受本机工作台请求"), 403);
        const url = new URL(request.url, `http://${host}`);
        if (url.pathname.startsWith("/api/")) return await handleApi(request, response, url);
        if (request.method === "GET" && serveWeb(response, url.pathname)) return;
        sendError(response, new Error("页面不存在"), 404);
      } catch (error) {
        if (!error.cancelled) log(`API_ERROR ${request.method} ${request.url} ${error.code || ""} ${error.message}`);
        sendError(response, error, error.status && error.status < 600 ? error.status : error instanceof SpeechError ? 502 : 500);
      }
    });
    server.keepAliveTimeout = 30000;
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      const close = server.close.bind(server);
      server.close = (callback) => { speech.close(); return close(callback); };
      resolve({ server, url: `http://${host}:${address.port}/`, dataRoot: DATA_ROOT });
    });
  });
}
