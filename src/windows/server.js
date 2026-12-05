import { azureSpeech } from "./azure-speech.js";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { Communicate as EdgeCommunicate, listVoices as getEdgeVoices } from "../vendor/edge-tts-quality.js";
import WordExtractor from "word-extractor";
import { normalizeVoice, safeFilename } from "../shared/ssml.js";
import { beepPatternPcm } from "../shared/beeps.js";

const MODULE_ROOT = path.resolve(process.env.MVS_APP_ROOT || process.cwd());
const APP_ROOT = path.resolve(process.env.MVS_APP_ROOT || MODULE_ROOT);
const DATA_ROOT = path.resolve(process.env.MVS_DATA_ROOT || path.join(process.env.LOCALAPPDATA || os.tmpdir(), "MicrosoftVoiceStudio"));
const MEDIA_ROOT = path.join(DATA_ROOT, "media");
const CACHE_ROOT = path.join(DATA_ROOT, "cache");
const SPEECH_CACHE_ROOT = path.join(CACHE_ROOT, "speech");
const CHUNK_CACHE_ROOT = path.join(CACHE_ROOT, "chunks");
const PREVIEW_CACHE_ROOT = path.join(CACHE_ROOT, "previews");
const RENDER_CACHE_ROOT = path.join(CACHE_ROOT, "renders");
const WORKSPACE_FILE = path.join(DATA_ROOT, "workspace-v3.json");
const VOICE_CACHE_FILE = path.join(DATA_ROOT, "voices-cache-v3.json");
const NETWORK_LOG_FILE = path.join(DATA_ROOT, "logs", "network.log");
const jobs = new Map();
const chunkInFlight = new Map();
const speechInFlight = new Map();
const previewInFlight = new Map();
const MAX_JSON = 35 * 1024 * 1024;
const MAX_MEDIA = 500 * 1024 * 1024;
const MAX_DOCUMENT = 40 * 1024 * 1024;
const BASE_SAMPLE_RATE = 24000;
const VERSION = "3.6.0";
const azure = azureSpeech(process.env.MVS_AZURE_REGION, process.env.MVS_AZURE_KEY);
const providerCache = azure ? { provider: azure.cacheScope } : {};
const QUALITY_FORMATS = Object.freeze({
  standard: "audio-24khz-48kbitrate-mono-mp3",
  high: "audio-24khz-96kbitrate-mono-mp3",
  ultra: "audio-24khz-160kbitrate-mono-mp3",
  master: "audio-48khz-192kbitrate-mono-mp3",
});

for (const dir of [MEDIA_ROOT, SPEECH_CACHE_ROOT, CHUNK_CACHE_ROOT, PREVIEW_CACHE_ROOT, RENDER_CACHE_ROOT, path.dirname(NETWORK_LOG_FILE)]) fs.mkdirSync(dir, { recursive: true });

function appendNetworkLog(message) {
  try { fs.appendFileSync(NETWORK_LOG_FILE, `[${new Date().toISOString()}] ${message}\n`, "utf8"); } catch { /* diagnostics only */ }
}

function edgeProxy() {
  const value = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy || "";
  return String(value).trim() || undefined;
}

function edgeProsody(value, unit) {
  const number = Math.round(Number(value) || 0);
  return `${number >= 0 ? "+" : ""}${number}${unit}`;
}

function qualityFormat(value) { return QUALITY_FORMATS[value] || QUALITY_FORMATS.ultra; }
function qualityFormats(value) {
  if (value === "master") return [QUALITY_FORMATS.master, QUALITY_FORMATS.ultra, QUALITY_FORMATS.high, QUALITY_FORMATS.standard];
  if (value === "ultra") return [QUALITY_FORMATS.ultra, QUALITY_FORMATS.high, QUALITY_FORMATS.standard];
  if (value === "high") return [QUALITY_FORMATS.high, QUALITY_FORMATS.standard];
  return [QUALITY_FORMATS.standard];
}
function qualityBitrate(value) { return value === "master" ? 192 : value === "ultra" ? 160 : value === "standard" ? 48 : 96; }
function qualitySampleRate(value) { return value === "master" ? 48000 : BASE_SAMPLE_RATE; }

function loadVoiceCache() {
  try {
    const payload = JSON.parse(fs.readFileSync(VOICE_CACHE_FILE, "utf8"));
    if (!Array.isArray(payload.voices) || payload.voices.length < 50) return null;
    return payload;
  } catch { return null; }
}

function atomicWriteJson(file, payload) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(payload, null, 2), "utf8");
  try { fs.renameSync(temporary, file); }
  catch (error) {
    if (!["EEXIST", "EPERM"].includes(error.code)) throw error;
    fs.rmSync(file, { force: true }); fs.renameSync(temporary, file);
  }
}

function saveVoiceCache(voices) {
  try { atomicWriteJson(VOICE_CACHE_FILE, { updatedAt: new Date().toISOString(), voices }); }
  catch (error) { appendNetworkLog(`VOICE_CACHE_WRITE_FAILED ${error?.message || error}`); }
}

function friendlyEdgeError(error) {
  const original = error instanceof Error ? error.message : String(error || "未知错误");
  if (/\b403\b|forbidden/i.test(original)) return new Error(`微软在线语音服务拒绝了请求（403）。可在「声音与角色」选择离线校听，或更换网络后重试。原始信息：${original}`);
  if (/timeout|timed out|ETIMEDOUT/i.test(original)) return new Error(`在线语音连接超时，请检查网络或代理。原始信息：${original}`);
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|network|socket|websocket/i.test(original)) return new Error(`在线语音网络连接失败，请检查网络、代理或防火墙。原始信息：${original}`);
  return new Error(`在线语音合成失败：${original}`);
}

async function fetchEdgeVoices() {
  const proxy = edgeProxy();
  appendNetworkLog(`VOICE_FETCH_START node=${process.version} proxy=${proxy ? "yes" : "no"}`);
  try {
    const raw = await getEdgeVoices(proxy);
    const voices = raw.map(normalizeVoice).filter((voice) => voice.shortName && voice.locale);
    if (voices.length < 50) throw new Error(`返回的声音数量异常：${voices.length}`);
    saveVoiceCache(voices);
    const zh = voices.filter((v) => /^(zh|yue)-/i.test(v.locale)).length;
    const en = voices.filter((v) => /^en-/i.test(v.locale)).length;
    appendNetworkLog(`VOICE_FETCH_OK count=${voices.length} zh=${zh} en=${en}`);
    return { voices, source: "online", route: "内置 Node 在线引擎", method: "动态完整声音清单", counts: { total: voices.length, zh, en, other: voices.length - zh - en }, warning: "" };
  } catch (error) {
    appendNetworkLog(`VOICE_FETCH_FAILED ${error?.stack || error}`);
    const cache = loadVoiceCache();
    if (cache) return { voices: cache.voices, source: "cache", route: "本机缓存", method: "cache", counts: {}, warning: friendlyEdgeError(error).message, cacheUpdatedAt: cache.updatedAt || "" };
    throw new Error(`${friendlyEdgeError(error).message}\n诊断日志：${NETWORK_LOG_FILE}`);
  }
}

function textByteLength(value) { return Buffer.byteLength(String(value || ""), "utf8"); }

function splitLongText(text, maxBytes = 3400) {
  const source = String(text || "").replace(/\r\n?/g, "\n").trim();
  if (!source) return [];
  if (textByteLength(source) <= maxBytes) return [source];
  const sentences = source.match(/[^。！？!?\.\n]+[。！？!?\.]?|\n+|[^。！？!?\.\n]+$/g) || [source];
  const chunks = [];
  let current = "";
  const push = () => { if (current.trim()) chunks.push(current.trim()); current = ""; };
  for (const sentence of sentences) {
    const candidate = current ? `${current}${/\n/.test(sentence) ? "" : " "}${sentence}` : sentence;
    if (textByteLength(candidate) <= maxBytes) { current = candidate; continue; }
    push();
    if (textByteLength(sentence) <= maxBytes) { current = sentence; continue; }
    let part = "";
    for (const char of sentence) {
      if (textByteLength(part + char) > maxBytes) { if (part) chunks.push(part); part = char; }
      else part += char;
    }
    current = part;
  }
  push();
  return chunks;
}

function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function cacheKey(segment, voice, quality, text = segment.text) {
  return sha256(JSON.stringify({ v: 5, ...providerCache, text, voice: voice.shortName, rate: Number(segment.rate) || 0, pitch: Number(segment.pitch) || 0, volume: Number(segment.volume) || 0, quality }));
}

class Semaphore {
  constructor(limit = 3) { this.limit = limit; this.active = 0; this.waiters = []; }
  async acquire() {
    if (this.active < this.limit) { this.active += 1; return; }
    await new Promise((resolve) => this.waiters.push(resolve));
    this.active += 1;
  }
  release() { this.active -= 1; this.waiters.shift()?.(); }
  async use(fn) { await this.acquire(); try { return await fn(); } finally { this.release(); } }
}

async function retry(operation, job, attempts = 3) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (job?.cancelled) throw new Error("任务已取消");
    try { return await operation(); }
    catch (error) {
      last = error;
      if (attempt === attempts || /\b(?:401|403|407)\b/.test(String(error?.message))) break;
      if (job) job.message = `网络波动，正在第 ${attempt + 1}/${attempts} 次重试……`;
      await new Promise((resolve) => setTimeout(resolve, 900 * attempt));
    }
  }
  throw last;
}

async function legacyEdgeAudio(text, segment, voice, format, job) {
  const communicate = new EdgeCommunicate(text, {
    voice: voice.shortName,
    rate: edgeProsody(segment.rate, "%"),
    pitch: edgeProsody(segment.pitch, "Hz"),
    volume: edgeProsody(segment.volume, "%"),
    outputFormat: format,
    proxy: edgeProxy(),
    connectionTimeout: 25000,
  });
  const chunks = [];
  try {
    for await (const chunk of communicate.stream()) {
      if (job?.cancelled) throw new Error("任务已取消");
      if (chunk.type === "audio" && chunk.data?.length) chunks.push(Buffer.from(chunk.data));
    }
  } catch (error) { throw friendlyEdgeError(error); }
  return Buffer.concat(chunks);
}

// Prefer the requested source quality where the existing transport is accepted.
let preferUpstreamEdge = false;
async function edgeAudio(text, segment, voice, format, job) {
  if (!preferUpstreamEdge) {
    try { return await legacyEdgeAudio(text, segment, voice, format, job); }
    catch (error) {
      if (!/\b403\b/.test(error.message) || job?.cancelled) throw error;
    }
  }
  if (job?.cancelled) throw new Error("任务已取消");
  const python = process.platform === "win32" ? path.resolve(APP_ROOT, "../../runtime/edge-python/python.exe") : "python3";
  const data = await new Promise((resolve, reject) => {
    const child = spawn(python, [path.join(APP_ROOT, "edge-online.py")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    job?.children.add(child);
    const audio = [];
    let diagnostic = "";
    const timer = setTimeout(() => child.kill(), 100000);
    child.stdout.on("data", chunk => audio.push(chunk));
    child.stderr.on("data", chunk => { if (diagnostic.length < 2000) diagnostic += chunk.toString(); });
    child.on("error", reject);
    child.stdin.on("error", () => {});
    child.on("close", code => {
      clearTimeout(timer);
      job?.children.delete(child);
      if (job?.cancelled) return reject(new Error("任务已取消"));
      if (code !== 0) return reject(new Error("Edge 在线语音连接失败：" + (diagnostic.trim() || "进程超时或中断")));
      resolve(Buffer.concat(audio));
    });
    child.stdin.end(JSON.stringify({ text, voice: voice.shortName, rate: edgeProsody(segment.rate, "%"),
      volume: edgeProsody(segment.volume, "%"), pitch: edgeProsody(segment.pitch, "Hz") }));
  });
  if (data.length < 128) throw new Error("Edge 在线服务未返回音频");
  if (!preferUpstreamEdge) appendNetworkLog("EDGE_ONLINE_OK transport=edge-tts-7.4.2 source=24kHz/48kbps");
  preferUpstreamEdge = true;
  return data;
}

async function synthesizeChunkWithFormat(text, segment, voice, format, semaphore, job = null) {
  const key = sha256(JSON.stringify({ v: 5, ...providerCache, text, voice: voice.shortName, rate: Number(segment.rate) || 0, pitch: Number(segment.pitch) || 0, volume: Number(segment.volume) || 0, format }));
  const cached = path.join(CHUNK_CACHE_ROOT, `${key}.mp3`);
  if (fs.existsSync(cached) && fs.statSync(cached).size > 128) return cached;
  if (chunkInFlight.has(key)) return chunkInFlight.get(key);
  const pending = semaphore.use(async () => {
    if (fs.existsSync(cached) && fs.statSync(cached).size > 128) return cached;
    if (job?.cancelled) throw new Error("任务已取消");
    const audio = azure ? await azure.audio({ ...segment, text }, voice, format) : await edgeAudio(text, segment, voice, format, job);
    if (audio.length < 128) throw new Error("微软服务没有返回有效音频数据");
    const temporary = `${cached}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
    fs.writeFileSync(temporary, audio);
    try { fs.renameSync(temporary, cached); } catch { fs.rmSync(temporary, { force: true }); }
    return cached;
  }).finally(() => chunkInFlight.delete(key));
  chunkInFlight.set(key, pending);
  return pending;
}

async function synthesizeChunk(text, segment, voice, quality, semaphore, job = null) {
  const formats = qualityFormats(quality);
  let lastError = null;
  for (let index = 0; index < formats.length; index += 1) {
    try {
      const file = await synthesizeChunkWithFormat(text, segment, voice, formats[index], semaphore, job);
      if (index > 0 && job) {
        job.qualityFallbacks = (job.qualityFallbacks || 0) + 1;
        job.message = `当前线路不支持所选最高码率，已自动降级并继续合成`;
        appendNetworkLog(`QUALITY_FALLBACK requested=${qualityFormat(quality)} actual=${formats[index]} voice=${voice.shortName}`);
      }
      return file;
    } catch (error) {
      lastError = error;
      const message = String(error?.message || error);
      // 只有服务端拒绝/格式不兼容时才降低码率；普通断网继续交给外层重试。
      if (!/format|invalid argument|unsupported audio/i.test(message) || index === formats.length - 1) throw error;
    }
  }
  throw lastError || new Error("语音合成失败");
}

function ffmpegPath() {
  const candidates = [process.env.MVS_FFMPEG, path.join(APP_ROOT, "bin", "ffmpeg.exe"), "/usr/bin/ffmpeg"].filter(Boolean);
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("找不到 FFmpeg 音频引擎");
  return found;
}

function runFfmpeg(args, job = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-nostdin", ...args], { windowsHide: true });
    if (job) job.children.add(child);
    const stderr = []; let stderrSize = 0;
    child.stderr.on("data", (chunk) => { if (stderrSize < 12000) { stderr.push(chunk); stderrSize += chunk.length; } });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (job) job.children.delete(child);
      if (job?.cancelled) return reject(new Error("任务已取消"));
      if (code === 0) resolve();
      else reject(new Error(`音频处理失败${stderr.length ? `：${Buffer.concat(stderr).toString("utf8").trim()}` : ""}`));
    });
  });
}

function concatLine(file) { return `file '${path.resolve(file).replace(/\\/g, "/").replace(/'/g, "'\\''")}'`; }

async function synthesizeSpeechToWav(segment, voice, quality, semaphore, job, workDir) {
  const sampleRate = qualitySampleRate(quality);
  const key = cacheKey(segment, voice, quality);
  const cachedWav = path.join(SPEECH_CACHE_ROOT, `${key}.wav`);
  if (fs.existsSync(cachedWav) && fs.statSync(cachedWav).size > 1000) {
    job.cacheHits += 1;
    updateJobProgress(job, Math.max(20, String(segment.text).length), `缓存命中：${segment.title || "语音段"}`);
    return cachedWav;
  }
  if (speechInFlight.has(key)) {
    const file = await speechInFlight.get(key);
    job.cacheHits += 1;
    updateJobProgress(job, Math.max(20, String(segment.text).length), `复用并行任务：${segment.title || "语音段"}`);
    return file;
  }
  const pending = (async () => {
    const parts = splitLongText(segment.text);
    if (!parts.length) throw new Error("语音段没有可合成的文字");
    // 长文本分块后并发请求；全局 Semaphore 会限制总并发，既提速又避免把服务打爆。
    const mp3s = await Promise.all(parts.map(async (part, index) => {
      if (job.cancelled) throw new Error("任务已取消");
      const message = `并行合成：${segment.title || "语音段"}（${index + 1}/${parts.length}）`;
      job.message = message;
      const file = await retry(() => synthesizeChunk(part, segment, voice, quality, semaphore, job), job, 3);
      updateJobProgress(job, part.length, message);
      return file;
    }));
    const temporary = path.join(workDir, `speech-${key}-${crypto.randomBytes(3).toString("hex")}.wav`);
    if (mp3s.length === 1) {
      await runFfmpeg(["-y", "-i", mp3s[0], "-ar", String(sampleRate), "-ac", "1", "-c:a", "pcm_s16le", temporary], job);
    } else {
      const listFile = path.join(workDir, `chunks-${key}-${crypto.randomBytes(3).toString("hex")}.txt`);
      fs.writeFileSync(listFile, mp3s.map(concatLine).join("\n"), "utf8");
      await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-ar", String(sampleRate), "-ac", "1", "-c:a", "pcm_s16le", temporary], job);
    }
    if (!fs.existsSync(temporary) || fs.statSync(temporary).size < 1000) throw new Error("语音缓存生成失败");
    const cacheTemp = `${cachedWav}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
    try {
      fs.copyFileSync(temporary, cacheTemp);
      try { fs.renameSync(cacheTemp, cachedWav); } catch { fs.rmSync(cacheTemp, { force: true }); }
    } catch { fs.rmSync(cacheTemp, { force: true }); }
    return fs.existsSync(cachedWav) ? cachedWav : temporary;
  })().finally(() => speechInFlight.delete(key));
  speechInFlight.set(key, pending);
  return pending;
}

async function synthesizeSpeechPreview(segment, voice, quality, concurrency = 3) {
  const key = `${cacheKey(segment, voice, quality)}-direct-${qualityBitrate(quality)}`;
  const cached = path.join(PREVIEW_CACHE_ROOT, `${key}.mp3`);
  if (fs.existsSync(cached) && fs.statSync(cached).size > 128) return fs.readFileSync(cached);
  if (previewInFlight.has(key)) return fs.readFileSync(await previewInFlight.get(key));
  const pending = (async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mvs-preview-"));
    const sem = new Semaphore(Math.max(1, Math.min(5, Number(concurrency) || Number(process.env.MVS_PREVIEW_CONCURRENCY) || 3)));
    const fakeJob = { cancelled: false, children: new Set(), cacheHits: 0, qualityFallbacks: 0, totalUnits: Math.max(1, String(segment.text || "").length + 100), completedUnits: 0, percent: 0, startedAt: Date.now(), message: "" };
    try {
      const parts = splitLongText(segment.text);
      if (!parts.length) throw new Error("语音段没有可合成的文字");
      const mp3s = await Promise.all(parts.map((part) => retry(() => synthesizeChunk(part, segment, voice, quality, sem, fakeJob), fakeJob, 3)));
      const temporary = path.join(dir, "preview.mp3");
      if (mp3s.length === 1) fs.copyFileSync(mp3s[0], temporary);
      else {
        const listFile = path.join(dir, "preview-chunks.txt");
        fs.writeFileSync(listFile, mp3s.map(concatLine).join("\n"), "utf8");
        try { await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", temporary]); }
        catch { await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-ar", String(qualitySampleRate(quality)), "-ac", "1", "-c:a", "libmp3lame", "-b:a", `${qualityBitrate(quality)}k`, temporary]); }
      }
      if (!fs.existsSync(temporary) || fs.statSync(temporary).size < 128) throw new Error("角色试听音频生成失败");
      const cacheTemp = `${cached}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
      fs.copyFileSync(temporary, cacheTemp);
      try { fs.renameSync(cacheTemp, cached); } catch { fs.rmSync(cacheTemp, { force: true }); }
      return fs.existsSync(cached) ? cached : temporary;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  })().finally(() => previewInFlight.delete(key));
  previewInFlight.set(key, pending);
  return fs.readFileSync(await pending);
}

async function offlineSpeech(segment, quality, job = null) {
  const text = String(segment.text || "").trim();
  if (!text || text.length > 120000) throw new Error("离线朗读每段需要 1 至 120000 个字符");
  const clamp = (n, min, max) => Math.max(min, Math.min(max, Number(n) || 0));
  const language = /[\u3400-\u9fff]/.test(text) ? "cmn" : "en-us";
  const rate = clamp(segment.rate, -60, 100), pitch = clamp(segment.pitch, -50, 50);
  const gain = 1 + clamp(segment.volume, -80, 50) / 100;
  const key = sha256(JSON.stringify(["espeak-0.3.5", text, language, rate, pitch, gain, quality]));
  const cache = path.join(SPEECH_CACHE_ROOT, key + ".wav");
  if (fs.existsSync(cache)) {
    if (job) job.cacheHits++;
    return cache;
  }
  const dir = fs.mkdtempSync(path.join(SPEECH_CACHE_ROOT, "offline-"));
  const raw = path.join(dir, "speech.pcm"), wav = path.join(dir, "speech.wav");
  try {
    if (job?.cancelled) throw new Error("任务已取消");
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(APP_ROOT, "offline-worker.mjs")], {
        windowsHide: true, stdio: ["pipe", "ignore", "pipe"]
      });
      job?.children.add(child);
      let detail = "";
      child.stderr.on("data", data => { if (detail.length < 2000) detail += data.toString(); });
      child.on("error", reject);
      child.stdin.on("error", () => {}); // Startup failures are reported on close/error.
      child.on("close", code => {
        job?.children.delete(child);
        if (job?.cancelled) return reject(new Error("任务已取消"));
        code === 0 ? resolve() : reject(new Error("离线合成失败：" + detail.slice(-500)));
      });
      child.stdin.end(JSON.stringify({ text, language, rate, pitch, output: raw }));
    });
    if (job?.cancelled) throw new Error("任务已取消");
    await runFfmpeg(["-y", "-f", "s16le", "-ar", "22050", "-ac", "1", "-i", raw, "-af", "volume=" + gain,
      "-ar", String(qualitySampleRate(quality)), "-c:a", "pcm_s16le", wav], job);
    if (!fs.existsSync(cache)) {
      try { fs.renameSync(wav, cache); }
      catch (error) { if (!fs.existsSync(cache)) throw error; }
    }
    return cache;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function pcmWav(pcm, sampleRate = BASE_SAMPLE_RATE) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.byteLength, 4); header.write("WAVE", 8); header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]);
}
function writePcmWav(file, pcm, sampleRate = BASE_SAMPLE_RATE) {
  fs.writeFileSync(file, pcmWav(pcm, sampleRate));
}

function createSilence(milliseconds, sampleRate = BASE_SAMPLE_RATE) { return new Int16Array(Math.max(0, Math.round(sampleRate * Math.max(0, Number(milliseconds) || 0) / 1000))); }

function safeHeaderFilename(request) {
  const encoded = String(request.headers["x-file-name"] || "file.bin");
  try { return decodeURIComponent(encoded); } catch { return encoded; }
}
function mediaExtension(filename, mime = "") {
  const ext = path.extname(filename).toLowerCase();
  const allowed = new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".wma", ".webm", ".opus"]);
  if (allowed.has(ext)) return ext;
  const byMime = { "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/mp4": ".m4a", "audio/aac": ".aac", "audio/ogg": ".ogg", "audio/flac": ".flac", "audio/webm": ".webm" };
  return byMime[mime] || ".bin";
}
function mediaMetaPath(id) { return path.join(MEDIA_ROOT, `${id}.json`); }
function readMediaMeta(id) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Error("音频素材编号无效");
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
      if (!fs.existsSync(path.join(MEDIA_ROOT, `${meta.id}${meta.extension}`))) continue;
      entries.push(meta);
    } catch { /* ignore broken metadata */ }
  }
  return entries.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
async function handleMediaUpload(request, response, category = "music") {
  const original = safeHeaderFilename(request).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 180) || "audio";
  const mime = String(request.headers["content-type"] || "application/octet-stream").split(";")[0];
  const extension = mediaExtension(original, mime);
  if (extension === ".bin" && !mime.startsWith("audio/")) throw new Error("请选择常见音频文件：MP3、WAV、M4A、AAC、OGG、FLAC、WMA 等");
  const id = crypto.randomBytes(12).toString("hex");
  const target = path.join(MEDIA_ROOT, `${id}${extension}`); const temporary = `${target}.${process.pid}.tmp`;
  let size = 0;
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(temporary, { flags: "wx" });
    request.on("data", (chunk) => { size += chunk.length; if (size > MAX_MEDIA) request.destroy(new Error("单个音频文件不能超过 500 MB")); });
    request.on("error", reject); output.on("error", reject); output.on("finish", resolve); request.pipe(output);
  }).catch((error) => { fs.rmSync(temporary, { force: true }); throw error; });
  if (size < 16) { fs.rmSync(temporary, { force: true }); throw new Error("音频文件为空或无效"); }
  fs.renameSync(temporary, target);
  const meta = { id, filename: original, mime, size, extension, category: category === "cue" ? "cue" : "music", createdAt: new Date().toISOString() };
  atomicWriteJson(mediaMetaPath(id), meta); sendJson(response, 201, meta);
}
function serveMedia(request, response, id) {
  const meta = readMediaMeta(id); const stat = fs.statSync(meta.file); const range = request.headers.range;
  const headers = { "Content-Type": meta.mime || "application/octet-stream", "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(meta.filename)}` };
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0; const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start <= end && start < stat.size) { response.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 }); return fs.createReadStream(meta.file, { start, end }).pipe(response); }
    }
  }
  response.writeHead(200, { ...headers, "Content-Length": stat.size }); fs.createReadStream(meta.file).pipe(response);
}
function deleteMedia(id) {
  const meta = readMediaMeta(id);
  fs.rmSync(meta.file, { force: true }); fs.rmSync(mediaMetaPath(id), { force: true });
}

function musicFilter(segment) {
  const filters = [];
  const gain = Math.max(-40, Math.min(18, Number(segment.gain) || 0)); if (gain) filters.push(`volume=${gain}dB`);
  const selectedDuration = Number(segment.trimDuration) > 0 ? Number(segment.trimDuration) : Math.max(0, Number(segment.sourceDuration) - Number(segment.trimStart || 0));
  const fadeIn = Math.max(0, Number(segment.fadeIn) || 0) / 1000; const fadeOut = Math.max(0, Number(segment.fadeOut) || 0) / 1000;
  if (fadeIn) filters.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
  if (fadeOut && selectedDuration > fadeOut) filters.push(`afade=t=out:st=${Math.max(0, selectedDuration - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
  return filters;
}
async function renderMediaToWav(segment, output, job = null, sampleRate = BASE_SAMPLE_RATE) {
  const meta = readMediaMeta(String(segment.mediaId || "")); const args = ["-y"];
  const start = Math.max(0, Number(segment.trimStart) || 0); const duration = Math.max(0, Number(segment.trimDuration) || 0);
  if (start) args.push("-ss", String(start)); args.push("-i", meta.file); if (duration) args.push("-t", String(duration));
  const filters = musicFilter(segment); if (filters.length) args.push("-af", filters.join(","));
  args.push("-ar", String(sampleRate), "-ac", "1", "-c:a", "pcm_s16le", output); await runFfmpeg(args, job);
}
async function previewMedia(segment) {
  const key = `media-${sha256(JSON.stringify({ v: 2, mediaId: segment.mediaId || "", trimStart: Number(segment.trimStart) || 0, trimDuration: Number(segment.trimDuration) || 0, gain: Number(segment.gain) || 0, fadeIn: Number(segment.fadeIn) || 0, fadeOut: Number(segment.fadeOut) || 0 }))}`;
  const cached = path.join(PREVIEW_CACHE_ROOT, `${key}.mp3`);
  if (fs.existsSync(cached) && fs.statSync(cached).size > 128) return fs.readFileSync(cached);
  if (previewInFlight.has(key)) return fs.readFileSync(await previewInFlight.get(key));
  const pending = (async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mvs-media-preview-")); const wav = path.join(dir, "media.wav"); const mp3 = path.join(dir, "media.mp3");
    try {
      await renderMediaToWav(segment, wav); await runFfmpeg(["-y", "-i", wav, "-threads", "0", "-c:a", "libmp3lame", "-b:a", "160k", mp3]);
      const temporary = `${cached}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
      fs.copyFileSync(mp3, temporary); try { fs.renameSync(temporary, cached); } catch { fs.rmSync(temporary, { force: true }); }
      return cached;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  })().finally(() => previewInFlight.delete(key));
  previewInFlight.set(key, pending);
  return fs.readFileSync(await pending);
}

function calculateTotalUnits(project) {
  let units = 1200;
  for (const segment of project.segments || []) {
    if (!segment.enabled) continue;
    if (segment.type === "speech") units += Math.max(50, String(segment.text || "").length);
    else units += 250;
  }
  return Math.max(1, units);
}
function updateJobProgress(job, delta, message) {
  job.completedUnits = Math.min(job.totalUnits * .9, job.completedUnits + Math.max(0, Number(delta) || 0));
  job.percent = Math.min(90, 2 + job.completedUnits / job.totalUnits * 86);
  job.message = message || job.message; job.updatedAt = Date.now();
}
function publicJob(job) {
  const elapsedSeconds = Math.max(0, (Date.now() - job.startedAt) / 1000);
  let etaSeconds = null;
  if (job.status === "running" && job.percent >= 2.5) etaSeconds = Math.max(0, Math.round(elapsedSeconds * (100 - job.percent) / job.percent));
  return {
    id: job.id, status: job.status, percent: Math.round(job.percent || 0), message: job.message, error: job.error,
    filename: job.filename, elapsedSeconds: Math.round(elapsedSeconds), etaSeconds, cacheHits: job.cacheHits || 0, qualityFallbacks: job.qualityFallbacks || 0, renderCacheHit: Boolean(job.renderCacheHit),
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length); let cursor = 0;
  async function run() { while (true) { const index = cursor++; if (index >= items.length) return; results[index] = await worker(items[index], index); } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run)); return results;
}

function audioRelevantSegment(segment) {
  const common = { type: segment.type, enabled: segment.enabled !== false, repeat: Number(segment.repeat) || 1 };
  if (segment.type === "speech") return { ...common, text: String(segment.text || ""), voice: segment.voice || "", rate: Number(segment.rate) || 0, pitch: Number(segment.pitch) || 0, volume: Number(segment.volume) || 0, pauseBefore: Number(segment.pauseBefore) || 0, pauseAfter: Number(segment.pauseAfter) || 0 };
  if (segment.type === "silence") return { ...common, duration: Number(segment.duration) || 0 };
  if (segment.type === "beep" && !segment.mediaId) return { ...common, pattern: segment.pattern || "classic", duration: Number(segment.duration) || 0, frequency: Number(segment.frequency) || 0, gain: Number(segment.gain) || 0 };
  return { ...common, mediaId: segment.mediaId || "", trimStart: Number(segment.trimStart) || 0, trimDuration: Number(segment.trimDuration) || 0, gain: Number(segment.gain) || 0, fadeIn: Number(segment.fadeIn) || 0, fadeOut: Number(segment.fadeOut) || 0 };
}

function renderCacheInfo(project, purpose) {
  const preview = purpose === "preview";
  const format = preview ? "mp3" : project.settings.outputFormat === "wav" ? "wav" : "mp3";
  const filename = preview ? `预览-${safeFilename(project.settings.outputName)}.mp3` : `${safeFilename(project.settings.outputName)}.${format}`;
  const descriptor = {
    v: format === "mp3" && !preview && Number(project.settings.mp3Bitrate || 192) > 160 ? 3 : 2,
    purpose,
    ...(project.settings.speechMode === "offline" ? {} : providerCache),
    settings: {
      ...(project.settings.speechMode === "offline" ? { speechMode: "espeak-0.3.5" } : {}),
      defaultVoice: project.settings.defaultVoice || "",
      speechQuality: project.settings.speechQuality || "ultra",
      outputFormat: format,
      mp3Bitrate: preview ? Math.max(128, qualityBitrate(project.settings.speechQuality)) : Number(project.settings.mp3Bitrate) || 192,
      leadingSilence: Number(project.settings.leadingSilence) || 0,
      trailingSilence: Number(project.settings.trailingSilence) || 0,
      normalizeAudio: project.settings.normalizeAudio !== false,
    },
    segments: (project.segments || []).filter((segment) => segment.enabled !== false).map(audioRelevantSegment),
  };
  const key = sha256(JSON.stringify(descriptor));
  return { preview, format, filename, key, file: path.join(RENDER_CACHE_ROOT, `${key}.${format}`) };
}

function storeRenderCache(source, target) {
  if (!source || !target || !fs.existsSync(source)) return;
  const temporary = `${target}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  try {
    fs.copyFileSync(source, temporary);
    try { fs.renameSync(temporary, target); } catch { fs.rmSync(temporary, { force: true }); }
  } catch { fs.rmSync(temporary, { force: true }); }
}

async function renderJob(job, request) {
  const { project, voices: suppliedVoices, purpose = "export" } = request;
  const active = (project?.segments || []).filter((segment) => segment.enabled);
  if (!active.length) throw new Error("没有启用的段落");
  if (active.length > 500) throw new Error("单个工程最多支持 500 个启用段落");
  const voiceMap = new Map((suppliedVoices || []).map((voice) => [voice.shortName || voice.ShortName, normalizeVoice(voice)]));
  const quality = ["standard", "high", "ultra", "master"].includes(project.settings.speechQuality) ? project.settings.speechQuality : "ultra";
  const sampleRate = qualitySampleRate(quality);
  const concurrency = Math.max(1, Math.min(5, Number(project.settings.synthesisConcurrency) || 3));
  const semaphore = new Semaphore(concurrency);
  const renderCache = renderCacheInfo(project, purpose);
  fs.mkdirSync(job.directory, { recursive: true });
  job.totalUnits = calculateTotalUnits(project); job.message = "正在分析工程并检查双层缓存……";
  if (fs.existsSync(renderCache.file) && fs.statSync(renderCache.file).size > 100) {
    job.status = "done"; job.percent = 100; job.filename = renderCache.filename; job.output = renderCache.file; job.renderCacheHit = true;
    job.cacheHits = active.filter((segment) => segment.type === "speech").length;
    job.message = renderCache.preview ? "完整预览已从整工程缓存秒开" : `已从整工程缓存生成：${renderCache.filename}`;
    job.updatedAt = Date.now();
    return;
  }

  const prepared = new Map();
  const speechItems = active.map((segment, index) => ({ segment, index })).filter(({ segment }) => segment.type === "speech");
  const offline = project.settings.speechMode === "offline";
  await mapLimit(speechItems, offline ? Math.min(2, concurrency) : concurrency, async ({ segment, index }) => {
    if (!String(segment.text || "").trim()) throw new Error(`“${segment.title || `第 ${index + 1} 段`}”没有文字`);
    if (String(segment.text).length > 120000) throw new Error(`“${segment.title}”文字超过 12 万字，请拆分后再合成`);
    if (offline) {
      job.message = "正在离线合成：" + segment.title;
      prepared.set(segment.id, await offlineSpeech(segment, quality, job));
      updateJobProgress(job, String(segment.text).length, job.message);
      return;
    }
    const voiceName = segment.voice || project.settings.defaultVoice; const voice = voiceMap.get(voiceName);
    if (!voice) throw new Error(`“${segment.title}”没有有效声音`);
    const file = await synthesizeSpeechToWav(segment, voice, quality, semaphore, job, job.directory);
    prepared.set(segment.id, file);
  });

  const mediaItems = active.map((segment, index) => ({ segment, index })).filter(({ segment }) => segment.type === "music" || (segment.type === "beep" && segment.mediaId));
  await mapLimit(mediaItems, 2, async ({ segment, index }) => {
    const output = path.join(job.directory, `media-${index}.wav`);
    job.message = `正在处理本地音频：${segment.title || segment.fileName || `第 ${index + 1} 段`}`;
    await renderMediaToWav(segment, output, job, sampleRate); prepared.set(segment.id, output); updateJobProgress(job, 250, job.message);
  });

  const sequence = []; const silenceCache = new Map();
  const getSilenceFile = (milliseconds) => {
    const duration = Math.max(0, Math.min(600000, Math.round(Number(milliseconds) || 0))); if (!duration) return null;
    if (!silenceCache.has(duration)) { const file = path.join(job.directory, `silence-${duration}.wav`); writePcmWav(file, createSilence(duration, sampleRate), sampleRate); silenceCache.set(duration, file); }
    return silenceCache.get(duration);
  };
  const leading = getSilenceFile(project.settings.leadingSilence); if (leading) sequence.push(leading);
  for (let index = 0; index < active.length; index += 1) {
    const segment = active[index]; const repeatCount = Math.max(1, Math.min(20, Number(segment.repeat) || 1)); let contentFile;
    if (segment.type === "speech" || segment.type === "music" || (segment.type === "beep" && segment.mediaId)) contentFile = prepared.get(segment.id);
    else if (segment.type === "beep") { contentFile = path.join(job.directory, `beep-${index}.wav`); writePcmWav(contentFile, beepPatternPcm(segment.pattern, segment.duration, segment.frequency, segment.gain, sampleRate), sampleRate); updateJobProgress(job, 120, `正在生成提示音：${segment.title}`); }
    else { contentFile = getSilenceFile(segment.duration); updateJobProgress(job, 80, `正在生成静音：${segment.title}`); }
    if (!contentFile) continue;
    for (let repeat = 0; repeat < repeatCount; repeat += 1) {
      if (segment.type === "speech") { const before = getSilenceFile(segment.pauseBefore); if (before) sequence.push(before); }
      sequence.push(contentFile);
      if (segment.type === "speech") { const after = getSilenceFile(segment.pauseAfter); if (after) sequence.push(after); }
    }
  }
  const trailing = getSilenceFile(project.settings.trailingSilence); if (trailing) sequence.push(trailing);
  if (!sequence.length) throw new Error("没有可输出的音频内容");
  const listFile = path.join(job.directory, "concat.txt"); fs.writeFileSync(listFile, sequence.map(concatLine).join("\n"), "utf8");
  const { preview, format, filename } = renderCache;
  const output = path.join(job.directory, filename);
  job.percent = 92; job.message = preview ? "正在快速拼接完整预览……" : "正在渲染最终音频……";
  const args = ["-y", "-f", "concat", "-safe", "0", "-i", listFile];
  if (project.settings.normalizeAudio) args.push("-af", "loudnorm=I=-16:TP=-1.5:LRA=11");
  if (format === "wav") {
    args.push("-ar", String(sampleRate), "-ac", "1", "-c:a", "pcm_s16le");
  } else {
    const requested = Number(project.settings.mp3Bitrate) || 192;
    const bitrate = preview ? Math.max(128, qualityBitrate(quality)) : [128, 192, 256, 320].includes(requested) ? requested : 192;
    // MPEG-2 at 24 kHz supports at most 160 kbps. Use MPEG-1 for higher output rates.
    const encodeRate = bitrate > 160 ? 48000 : sampleRate;
    args.push("-ar", String(encodeRate), "-ac", "1", "-c:a", "libmp3lame", "-b:a", bitrate + "k");
  }
  args.push("-threads", "0", output); await runFfmpeg(args, job);
  if (!fs.existsSync(output) || fs.statSync(output).size < 100) throw new Error("最终音频文件生成失败");
  storeRenderCache(output, renderCache.file);
  job.status = "done"; job.percent = 100; job.message = preview ? `完整预览已生成（缓存命中 ${job.cacheHits} 段）` : `合成完成：${filename}（缓存命中 ${job.cacheHits} 段）`;
  job.filename = filename; job.output = fs.existsSync(renderCache.file) ? renderCache.file : output; job.updatedAt = Date.now();
}

function createJob(payload) {
  const id = crypto.randomBytes(12).toString("hex");
  const job = { id, status: "running", percent: 1, message: "任务已创建", error: null, filename: null, output: null, cancelled: false, children: new Set(), directory: path.join(os.tmpdir(), "MicrosoftVoiceStudio", id), createdAt: Date.now(), startedAt: Date.now(), updatedAt: Date.now(), totalUnits: 1, completedUnits: 0, cacheHits: 0, qualityFallbacks: 0 };
  jobs.set(id, job);
  renderJob(job, payload).catch((error) => {
    if (job.status === "done") return;
    job.status = job.cancelled ? "cancelled" : "failed"; job.error = error.message; job.message = job.cancelled ? "任务已取消" : `合成失败：${error.message}`; job.updatedAt = Date.now();
  });
  return job;
}

async function readJson(request, limit = MAX_JSON) {
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > limit) throw new Error("请求内容过大"); chunks.push(chunk); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new Error("请求 JSON 格式无效"); }
}
async function readBuffer(request, limit) {
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > limit) throw new Error("文件过大"); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
function decodeTxt(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString("utf16le");
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.alloc(buffer.length - 2); for (let i = 2; i + 1 < buffer.length; i += 2) { swapped[i - 2] = buffer[i + 1]; swapped[i - 1] = buffer[i]; } return swapped.toString("utf16le");
  }
  return buffer.toString("utf8").replace(/^\uFEFF/, "");
}
async function extractDocument(request) {
  const filename = safeHeaderFilename(request); const ext = path.extname(filename).toLowerCase(); const buffer = await readBuffer(request, MAX_DOCUMENT);
  if (![".txt", ".doc", ".docx"].includes(ext)) throw new Error("目前支持 TXT、DOC、DOCX 文档");
  let text;
  if (ext === ".txt") text = decodeTxt(buffer);
  else {
    const extractor = new WordExtractor();
    const document = await extractor.extract(buffer);
    text = [document.getBody(), document.getTextboxes?.({ includeHeadersAndFooters: false }) || ""].filter(Boolean).join("\n");
  }
  text = String(text || "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").replace(/\n{4,}/g, "\n\n").trim();
  if (!text) throw new Error("没有从文档中解析出可朗读文字");
  return { filename, text, characters: text.length };
}

function sendJson(response, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); response.end(body);
}
function sendError(response, error, status = 400) { sendJson(response, status, { error: error instanceof Error ? error.message : String(error || "未知错误") }); }

const WEB_FILES = { "/": ["index.html", "text/html; charset=utf-8"], "/index.html": ["index.html", "text/html; charset=utf-8"], "/styles.css": ["styles.css", "text/css; charset=utf-8"], "/app.js": ["app.js", "text/javascript; charset=utf-8"] };
function readAsset(name) { return fs.readFileSync(path.join(APP_ROOT, "web", name)); }
function serveWeb(response, pathname) {
  const entry = WEB_FILES[pathname]; if (!entry) return false; const [name, type] = entry; const body = readAsset(name);
  response.writeHead(200, { "Content-Type": type, "Content-Length": body.length, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Content-Security-Policy": "default-src 'self' blob: data:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; media-src 'self' blob: data:; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" }); response.end(body); return true;
}

async function handleApi(request, response, url) {
  if (request.method === "GET" && url.pathname === "/api/info") return sendJson(response, 200, { platform: "windows-portable", version: VERSION, provider: azure ? "azure" : "edge", engines: [azure ? "azure" : "edge", "espeak-ng"], dataRoot: DATA_ROOT, qualityFormats: Object.keys(QUALITY_FORMATS) });
  if (request.method === "POST" && url.pathname === "/api/voices") return sendJson(response, 200, azure ? await azure.voices() : await fetchEdgeVoices());
  if (request.method === "GET" && url.pathname === "/api/workspace") {
    if (!fs.existsSync(WORKSPACE_FILE)) return sendJson(response, 200, {});
    try { return sendJson(response, 200, JSON.parse(fs.readFileSync(WORKSPACE_FILE, "utf8"))); } catch { return sendJson(response, 200, {}); }
  }
  if (request.method === "PUT" && url.pathname === "/api/workspace") {
    const payload = await readJson(request); if (!Array.isArray(payload.tabs) || payload.tabs.length > 20) throw new Error("工作区数据无效"); atomicWriteJson(WORKSPACE_FILE, payload); return sendJson(response, 200, { saved: true });
  }
  if (request.method === "POST" && url.pathname === "/api/documents/extract") return sendJson(response, 200, await extractDocument(request));
  if (request.method === "GET" && url.pathname === "/api/media") return sendJson(response, 200, { items: listMedia(url.searchParams.get("category") || "all") });
  if (request.method === "POST" && url.pathname === "/api/media") return handleMediaUpload(request, response, url.searchParams.get("category") || "music");
  const mediaMatch = url.pathname.match(/^\/api\/media\/([a-f0-9]{24})$/);
  if (mediaMatch && request.method === "GET") return serveMedia(request, response, mediaMatch[1]);
  if (mediaMatch && request.method === "DELETE") { deleteMedia(mediaMatch[1]); return sendJson(response, 200, { deleted: true }); }
  if (request.method === "POST" && url.pathname === "/api/preview") {
    const payload = await readJson(request); let audio;
    if (payload.segment?.type === "beep" && !payload.segment.mediaId) {
      const cue = payload.segment;
      const duration = Math.min(10000, Math.max(120, Number(cue.duration) || 420));
      const audio = pcmWav(beepPatternPcm(cue.pattern, duration, cue.frequency, cue.gain));
      response.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": audio.length });
      return response.end(audio);
    }
    if (payload.segment?.type === "speech" && payload.settings?.speechMode === "offline") {
      const wav = await offlineSpeech(payload.segment, payload.settings.speechQuality);
      const stat = fs.statSync(wav);
      response.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": stat.size, "Cache-Control": "no-store" });
      return fs.createReadStream(wav).pipe(response);
    }
    if (payload.segment?.type === "music" || (payload.segment?.type === "beep" && payload.segment.mediaId)) audio = await previewMedia(payload.segment);
    else if (payload.segment?.type === "speech") audio = await synthesizeSpeechPreview(payload.segment, normalizeVoice(payload.voice), payload.settings?.speechQuality || "ultra", payload.settings?.synthesisConcurrency || 3);
    else throw new Error("该类型的预览由客户端生成");
    response.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": audio.length, "Cache-Control": "no-store" }); return response.end(audio);
  }
  if (request.method === "POST" && url.pathname === "/api/jobs") {
    if ([...jobs.values()].filter((job) => job.status === "running").length >= 2) return sendError(response, new Error("已有两个合成任务正在运行，请稍后再试"), 429);
    const payload = await readJson(request); const job = createJob(payload); return sendJson(response, 202, { jobId: job.id });
  }
  const match = url.pathname.match(/^\/api\/jobs\/([a-f0-9]{24})(?:\/(download|audio|cancel))?$/);
  if (match) {
    const job = jobs.get(match[1]); if (!job) return sendError(response, new Error("任务不存在或已经过期"), 404);
    if (request.method === "GET" && !match[2]) return sendJson(response, 200, publicJob(job));
    if (request.method === "POST" && match[2] === "cancel") { job.cancelled = true; job.message = "正在取消任务……"; for (const child of job.children) try { child.kill("SIGTERM"); } catch { /* noop */ } return sendJson(response, 200, publicJob(job)); }
    if (request.method === "GET" && ["download", "audio"].includes(match[2])) {
      if (job.status !== "done" || !job.output || !fs.existsSync(job.output)) return sendError(response, new Error("文件尚未生成"), 409);
      const stat = fs.statSync(job.output); const type = job.filename.endsWith(".wav") ? "audio/wav" : "audio/mpeg";
      const disposition = match[2] === "download" ? `attachment; filename="${job.filename.replace(/[^A-Za-z0-9._-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(job.filename)}` : "inline";
      response.writeHead(200, { "Content-Type": type, "Content-Length": stat.size, "Content-Disposition": disposition, "Cache-Control": "no-store" }); return fs.createReadStream(job.output).pipe(response);
    }
  }
  return sendError(response, new Error("接口不存在"), 404);
}

function cleanupJobs() {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, job] of jobs) if (job.status !== "running" && job.updatedAt < cutoff) { jobs.delete(id); fs.rm(job.directory, { recursive: true, force: true }, () => {}); }
}

export function startServer({ host = "127.0.0.1", port = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (request, response) => {
      try {
        if (azure) {
          const authority = "127.0.0.1:" + request.socket.localPort;
          if (request.headers.host !== authority || (request.headers.origin && request.headers.origin !== "http://" + authority)) {
            return sendError(response, new Error("Azure 模式仅接受工作台本机请求"), 403);
          }
        }
        const url = new URL(request.url, `http://${host}`);
        if (url.pathname.startsWith("/api/")) return await handleApi(request, response, url);
        if (request.method === "GET" && serveWeb(response, url.pathname)) return;
        sendError(response, new Error("页面不存在"), 404);
      } catch (error) { sendError(response, error, error.status && error.status < 600 ? error.status : 500); }
    });
    server.once("error", reject);
    server.listen(port, host, () => {
      setInterval(cleanupJobs, 20 * 60 * 1000).unref();
      const address = server.address(); resolve({ server, url: `http://${host}:${address.port}/`, dataRoot: DATA_ROOT });
    });
  });
}
