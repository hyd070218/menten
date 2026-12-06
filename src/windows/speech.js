import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { EdgeEngine, fetchEdgeVoiceList, DEFAULT_FORMAT, getClientVersion, setClientVersion, BUILTIN_CLIENT_VERSION } from "./edge-engine.js";
import { buildRoutes, compareVersions, isNetworkError, latestEdgeVersion } from "./online-recovery.js";
import { LineWorker } from "./line-worker.js";
import { mp3Duration, pcmToWav, resamplePcm } from "./audio-utils.js";
import { normalizeVoice } from "../shared/ssml.js";
import { beepPatternPcm } from "../shared/beeps.js";
import snapshot from "./voices-snapshot.json" with { type: "json" };

export const SAMPLE_RATE = 24000;
const FORMAT_96 = "audio-24khz-96kbitrate-mono-mp3";
const NATIVE_RETRY_AFTER_MS = 10 * 60 * 1000;

export const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const tmpName = (file) => `${file}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;

export function writeAtomic(file, data) {
  const temporary = tmpName(file);
  fs.writeFileSync(temporary, data);
  try { fs.renameSync(temporary, file); }
  catch (error) {
    if (fs.existsSync(file)) fs.rmSync(temporary, { force: true });
    else throw error;
  }
}

export class Semaphore {
  constructor(limit) { this.limit = limit; this.active = 0; this.waiters = []; }
  async use(fn, signal) {
    if (this.active >= this.limit) {
      await new Promise((resolve, reject) => {
        const entry = { resolve, reject };
        this.waiters.push(entry);
        signal?.addEventListener("abort", () => {
          const index = this.waiters.indexOf(entry);
          if (index >= 0) { this.waiters.splice(index, 1); reject(Object.assign(new Error("任务已取消"), { cancelled: true })); }
        }, { once: true });
      });
    }
    this.active += 1;
    try { return await fn(); }
    finally { this.active -= 1; this.waiters.shift()?.resolve(); }
  }
}

export class SpeechError extends Error {
  constructor(message, code = "", cause) { super(message); this.code = code; if (cause) this.cause = cause; }
}

const cancelled = () => Object.assign(new Error("任务已取消"), { cancelled: true });

// Split long passages at sentence boundaries so that pieces are synthesized in parallel
// and the first piece can be heard while later pieces are still on their way.
const CJK_EDGE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]/;

export function splitLongText(text, maxBytes = 1800) {
  const source = String(text || "").replace(/\r\n?/g, "\n").trim();
  if (!source) return [];
  const size = (value) => Buffer.byteLength(value, "utf8");
  if (size(source) <= maxBytes) return [source];
  const sentences = source.match(/[^。！？!?.\n]+[。！？!?.]*["'”’）)]?|\n+/g) || [source];
  const chunks = [];
  let current = "";
  const push = () => { if (current.trim()) chunks.push(current.trim()); current = ""; };
  for (const sentence of sentences) {
    const glue = !current || /\n/.test(sentence) || /^\s/.test(sentence) || CJK_EDGE.test(current.slice(-1)) || CJK_EDGE.test(sentence[0]) ? "" : " ";
    const candidate = `${current}${glue}${sentence}`;
    if (size(candidate) <= maxBytes) { current = candidate; continue; }
    push();
    if (size(sentence) <= maxBytes) { current = sentence; continue; }
    let part = "";
    for (const char of sentence) {
      if (size(part + char) > maxBytes) { chunks.push(part); part = char; } else part += char;
    }
    current = part;
  }
  push();
  return chunks;
}

function friendlyOnline(error) {
  const original = error instanceof Error ? error.message : String(error || "未知错误");
  if (error?.code === "ONLINE_REJECTED") return error;
  if (/\b403\b|forbidden/i.test(original)) return new SpeechError(`微软在线语音拒绝了请求（403）。已自动校准时间、检查客户端版本并换用备用通道，仍未成功。可稍后点左下角状态里的“重新连接”，或先用离线校听。`, "ONLINE_REJECTED", error);
  if (/timeout|timed out|ETIMEDOUT|超时/i.test(original)) return new SpeechError(`在线语音连接超时，请检查网络或代理。（${original}）`, "ONLINE_NETWORK", error);
  if (/ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|getaddrinfo|network|socket|关闭/i.test(original)) return new SpeechError(`在线语音网络连接失败，请检查网络、代理或防火墙。（${original}）`, "ONLINE_NETWORK", error);
  return new SpeechError(`在线语音合成失败：${original}`, "ONLINE_FAILED", error);
}

function prosody(value, unit) {
  const n = Math.round(Number(value) || 0);
  return `${n >= 0 ? "+" : ""}${n}${unit}`;
}

// Live clip: audio that is still arriving. Readers get what is there and then follow along.
class LiveClip extends EventEmitter {
  constructor(key, mime) { super(); this.key = key; this.mime = mime; this.pieces = []; this.done = false; this.error = null; this.firstAudio = null; this.setMaxListeners(50); }
  piece(index) { return (this.pieces[index] ||= { chunks: [], done: false }); }
  push(index, chunk) {
    this.piece(index).chunks.push(chunk);
    if (!this.firstAudio) { this.firstAudio = Date.now(); this.emit("first"); }
    this.emit("data");
  }
  reset(index) { if (this.piece(index).chunks.length) this.tainted = true; this.piece(index).chunks = []; }
  finishPiece(index) { this.piece(index).done = true; this.emit("data"); }
  finish(error = null) { this.done = true; this.error = error; this.emit("data"); this.emit("end", error); }
}

export function createSpeechService({ dataRoot, appRoot, log = () => {}, azure = null, proxy, pythonPath, ffmpeg }) {
  const clipRoot = path.join(dataRoot, "cache", "clips");
  const chunkRoot = path.join(dataRoot, "cache", "chunks");
  const voiceCacheFile = path.join(dataRoot, "voices-cache-v3.json");
  for (const dir of [clipRoot, chunkRoot]) fs.mkdirSync(dir, { recursive: true });

  const engine = new EdgeEngine({ proxy });
  // ---- self-healing state: network route and client version ------------------------------
  const clientFile = path.join(dataRoot, "online-client.json");
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(clientFile, "utf8")) || {}; } catch { /* first run */ }
  // A newer version learned earlier is kept only once it has worked.
  if (saved.verified && compareVersions(saved.version, BUILTIN_CLIENT_VERSION) > 0) setClientVersion(saved.version);
  const configuredProxy = proxy || "";
  let currentProxy = configuredProxy;
  let routes = null, routesReady = null, routeIndex = 0, routeEpoch = 0, versionEpoch = 0;
  let versionCheckedAt = 0, refreshing = null;
  const routeFailures = new Set();
  const health = { lastOkAt: 0, lastError: "", lastErrorAt: 0, events: [] };
  const persist = (changes) => { saved = { ...saved, ...changes }; try { writeAtomic(clientFile, JSON.stringify(saved, null, 2)); } catch { /* optional */ } };
  const note = (text, code) => {
    health.events = [{ at: Date.now(), text }, ...health.events].slice(0, 6);
    log(`ONLINE_RECOVERY ${code} ${text}`);
  };
  function useRoute(index, announce = true) {
    routeIndex = index;
    routeEpoch += 1;
    currentProxy = routes[index].proxy;
    engine.setProxy(currentProxy || undefined);
    if (announce) note(`网络线路切换到「${routes[index].label}」`, "ROUTE");
    persist({ route: routes[index].id });
  }
  function ensureRoutes() {
    routesReady ||= buildRoutes(configuredProxy).catch(() => [{ id: configuredProxy ? "proxy" : "direct", label: configuredProxy ? "代理" : "直连", proxy: configuredProxy }]).then((list) => {
      routes = list;
      const current = list.findIndex((route) => route.proxy === currentProxy);
      const preferred = list.findIndex((route) => route.id === saved.route);
      if (preferred >= 0 && preferred !== current) useRoute(preferred, false);
      else routeIndex = Math.max(0, current);
      return list;
    });
    return routesReady;
  }
  /** After a connection failure: move to the next untried route. True means "try again". */
  async function switchRoute(epoch) {
    if (epoch !== routeEpoch) return true;
    await ensureRoutes();
    if (epoch !== routeEpoch) return true;
    routeFailures.add(routes[routeIndex].id);
    const next = routes.findIndex((route) => !routeFailures.has(route.id));
    if (next < 0) { routeFailures.clear(); return false; }
    useRoute(next);
    return true;
  }
  /** After a refusal (403): move to the current Edge release if it is newer. True means "try again". */
  function refreshVersion(epoch) {
    if (epoch !== versionEpoch) return Promise.resolve(true);
    if (refreshing) return refreshing;
    if (Date.now() - versionCheckedAt < 30 * 60 * 1000) return Promise.resolve(false);
    versionCheckedAt = Date.now();
    refreshing = (async () => {
      try {
        const latest = await latestEdgeVersion({ proxy: currentProxy || undefined });
        const from = getClientVersion();
        if (compareVersions(latest, from) <= 0) { log(`CLIENT_VERSION_CURRENT ${from} latest=${latest}`); return false; }
        setClientVersion(latest);
        versionEpoch += 1;
        engine.reset();
        persist({ version: latest, verified: false, checkedAt: new Date().toISOString() });
        note(`客户端版本从 ${from} 更新到 ${latest}`, "VERSION");
        return true;
      } catch (error) {
        log(`CLIENT_VERSION_CHECK_FAILED ${error?.message || error}`);
        return false;
      } finally { refreshing = null; }
    })();
    return refreshing;
  }
  function markOk() {
    health.lastOkAt = Date.now();
    routeFailures.clear();
    if (saved.version && saved.version === getClientVersion() && !saved.verified) persist({ verified: true });
  }
  function markFailed(error) {
    health.lastError = error?.message || String(error || "");
    health.lastErrorAt = Date.now();
  }
  const online = new Semaphore(Math.max(2, Math.min(8, Number(process.env.MVS_ONLINE_CONCURRENCY) || 6)));
  const live = new Map();
  const unsupportedFormats = new Set();
  let nativeBlockedUntil = 0;
  let compatAnnounced = false;
  const stats = { native: 0, compat: 0, offline: 0, cacheHits: 0 };
  const forceNative403 = process.env.MVS_TEST_NATIVE_403 === "1";
  const forceCompatFail = process.env.MVS_TEST_COMPAT_FAIL === "1";

  const compat = new LineWorker({
    name: "兼容客户端", command: pythonPath, args: [path.join(appRoot, "edge-online.py")],
    env: { PYTHONIOENCODING: "utf-8", PYTHONDONTWRITEBYTECODE: "1" }, log,
  });
  // The compatibility client follows the same route and client version (restarted when idle).
  let compatKey = null;
  function syncCompat() {
    const key = `${currentProxy}|${getClientVersion()}`;
    if (key === compatKey || (compat.child && compat.pending.size)) return;
    compat.env = { ...compat.env, MVS_PROXY: currentProxy, MVS_EDGE_VERSION: getClientVersion() };
    compat.stop();
    compatKey = key;
  }
  const offline = new LineWorker({
    name: "离线校听引擎", command: process.execPath, args: [path.join(appRoot, "offline-worker.mjs")],
    env: { ELECTRON_RUN_AS_NODE: "1" }, log,
  });

  // ---- voices -------------------------------------------------------------
  function loadVoiceCache() {
    try {
      const payload = JSON.parse(fs.readFileSync(voiceCacheFile, "utf8"));
      return Array.isArray(payload.voices) && payload.voices.length >= 50 ? payload : null;
    } catch { return null; }
  }
  async function fetchVoiceList() {
    let lastError;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const epochs = { route: routeEpoch, version: versionEpoch };
      try { const raw = await fetchEdgeVoiceList({ proxy: currentProxy || undefined }); markOk(); return raw; }
      catch (error) {
        lastError = error;
        if (error.status === 403 && await refreshVersion(epochs.version)) continue;
        if (isNetworkError(error) && await switchRoute(epochs.route)) continue;
        break;
      }
    }
    throw lastError;
  }
  async function voices() {
    if (azure) return azure.voices();
    try {
      const raw = await fetchVoiceList();
      const list = raw.map(normalizeVoice).filter((voice) => voice.shortName && voice.locale);
      if (list.length < 50) throw new Error(`返回的声音数量异常：${list.length}`);
      try { writeAtomic(voiceCacheFile, JSON.stringify({ updatedAt: new Date().toISOString(), voices: list })); } catch { /* diagnostics only */ }
      log(`VOICE_FETCH_OK count=${list.length}`);
      return { voices: list, source: "online" };
    } catch (error) {
      log(`VOICE_FETCH_FAILED ${error?.message || error}`);
      const cache = loadVoiceCache();
      const warning = friendlyOnline(error).message;
      if (cache) return { voices: cache.voices, source: "cache", warning, cacheUpdatedAt: cache.updatedAt || "" };
      return { voices: snapshot.voices, source: "snapshot", warning, cacheUpdatedAt: snapshot.updatedAt };
    }
  }

  // ---- online pieces --------------------------------------------------------
  function formatsFor(quality) {
    const wanted = quality === "standard" ? [DEFAULT_FORMAT] : [FORMAT_96, DEFAULT_FORMAT];
    return wanted.filter((format) => format === DEFAULT_FORMAT || !unsupportedFormats.has(format));
  }

  async function compatPiece(text, params, signal) {
    if (forceCompatFail) throw new Error("HTTP 403");
    syncCompat();
    if (!compatAnnounced) { compatAnnounced = true; log("COMPAT_CLIENT edge-tts-7.4.2 source=24kHz/48kbps"); }
    const reply = await compat.request({ text, voice: params.voice, rate: prosody(params.rate, "%"), volume: prosody(params.volume, "%"), pitch: prosody(params.pitch, "Hz") }, { signal, timeoutMs: 100000 });
    const audio = Buffer.from(reply.audio, "base64");
    if (audio.length < 128) throw new Error("兼容客户端未返回音频");
    stats.compat += 1;
    return audio;
  }

  async function nativePiece(text, params, quality, signal, onAudio) {
    const formats = formatsFor(quality);
    for (let index = 0; index < formats.length; index += 1) {
      const format = formats[index];
      const started = Date.now();
      try {
        if (forceNative403) throw Object.assign(new Error("HTTP 403"), { status: 403 });
        const audio = await engine.synthesize({ text, voice: params.voice, rate: params.rate, pitch: params.pitch, volume: params.volume, format, signal, onAudio });
        stats.native += 1;
        return audio;
      } catch (error) {
        if (error.cancelled || signal?.aborted) throw cancelled();
        // A refusal or a connection that never opened says nothing about the format.
        if (error.status === 403 || error.connect) throw error;
        const last = index === formats.length - 1;
        if (!last && !error.audioStarted) {
          // The service closes the socket at once for an output format it does not offer. A slow
          // close is a transient service hiccup for this voice, so only a quick one is remembered.
          const quick = Date.now() - started < 1200;
          if (quick) unsupportedFormats.add(format);
          log(`FORMAT_FALLBACK from=${format} remembered=${quick ? 1 : 0} ms=${Date.now() - started} reason=${error.message}`);
          continue;
        }
        throw error;
      }
    }
    throw new Error("没有可用的在线音频格式");
  }

  // Native client first; on 403 the bundled edge-tts 7.4.2 client retries the same voice.
  async function onlinePiece(text, params, quality, { signal, onAudio, restart }) {
    const chunkKey = sha256(JSON.stringify({ v: 6, p: azure?.cacheScope || "edge", text, ...params, quality }));
    const chunkFile = path.join(chunkRoot, `${chunkKey}.mp3`);
    if (fs.existsSync(chunkFile)) { const audio = fs.readFileSync(chunkFile); onAudio?.(audio); stats.cacheHits += 1; return audio; }
    const audio = await online.use(async () => {
      if (azure) {
        const result = await azure.audio({ text, rate: params.rate, pitch: params.pitch, volume: params.volume }, { shortName: params.voice, locale: params.locale }, quality === "standard" ? DEFAULT_FORMAT : FORMAT_96);
        onAudio?.(result);
        return result;
      }
      // Recovery order: retry; on a refusal move to the current Edge version, then to the bundled
      // edge-tts client; on a connection failure try the other network routes.
      let lastError;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (signal?.aborted) throw cancelled();
        if (Date.now() >= nativeBlockedUntil) {
          const epochs = { route: routeEpoch, version: versionEpoch };
          try { const audio = await nativePiece(text, params, quality, signal, onAudio); markOk(); return audio; }
          catch (error) {
            if (error.cancelled) throw error;
            lastError = error;
            if (error.audioStarted) restart?.();
            if (error.status === 403) {
              if (await refreshVersion(epochs.version)) continue;
              if (Date.now() >= nativeBlockedUntil) note("主通道被拒绝（403），改用备用通道", "COMPAT");
              nativeBlockedUntil = Date.now() + NATIVE_RETRY_AFTER_MS;
              log(`NATIVE_403 voice=${params.voice} switching=edge-tts-7.4.2`);
            } else {
              if (attempt >= 1 && isNetworkError(error) && await switchRoute(epochs.route)) continue;
              await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
              continue;
            }
          }
        }
        const compatEpoch = routeEpoch;
        try {
          const result = await compatPiece(text, params, signal);
          markOk();
          onAudio?.(result);
          return result;
        } catch (error) {
          if (error.cancelled) throw error;
          log(`COMPAT_FAILED voice=${params.voice} ${error.message}`);
          const network = isNetworkError(error);
          if (network && attempt < 3 && await switchRoute(compatEpoch)) { lastError = error; continue; }
          const friendly = friendlyOnline(/403/.test(error.message) || (lastError?.status === 403 && !network) ? new Error("HTTP 403") : error);
          markFailed(friendly);
          throw friendly;
        }
      }
      const friendly = friendlyOnline(lastError);
      markFailed(friendly);
      throw friendly;
    }, signal);
    try { writeAtomic(chunkFile, audio); } catch { /* cache is optional */ }
    return audio;
  }

  // ---- offline ---------------------------------------------------------------
  async function offlinePcm(text, segment, signal) {
    const clamp = (n, min, max) => Math.max(min, Math.min(max, Number(n) || 0));
    const language = /[㐀-鿿]/.test(text) ? "cmn" : "en-us";
    const rate = clamp(segment.rate, -60, 100), pitch = clamp(segment.pitch, -50, 50);
    const gain = 1 + clamp(segment.volume, -80, 50) / 100;
    const raw = path.join(clipRoot, `offline-${crypto.randomBytes(6).toString("hex")}.pcm`);
    try {
      await offline.request({ text, language, rate, pitch, output: raw }, { signal, timeoutMs: 120000 });
      const bytes = fs.readFileSync(raw);
      const input = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2));
      stats.offline += 1;
      return resamplePcm(input, 22050, SAMPLE_RATE, gain);
    } finally { fs.rmSync(raw, { force: true }); }
  }

  // ---- clips -------------------------------------------------------------------
  // A clip is the audio of one segment as heard in previews; exports decode the same file.
  function describe(request) {
    const segment = request.segment || {};
    const settings = request.settings || {};
    if (segment.type === "beep" && !segment.mediaId) {
      return { kind: "beep", ext: "wav", descriptor: { v: 6, t: "beep", pattern: segment.pattern || "classic", duration: Math.min(10000, Math.max(120, Number(segment.duration) || 420)), frequency: Number(segment.frequency) || 880, gain: Number(segment.gain) || -12 } };
    }
    if (segment.type === "music" || segment.type === "beep") {
      return { kind: "media", ext: "wav", descriptor: { v: 6, t: "media", mediaId: String(segment.mediaId || ""), trimStart: Number(segment.trimStart) || 0, trimDuration: Number(segment.trimDuration) || 0, gain: Number(segment.gain) || 0, fadeIn: Number(segment.fadeIn) || 0, fadeOut: Number(segment.fadeOut) || 0, sourceDuration: Number(segment.sourceDuration) || 0 } };
    }
    if (segment.type !== "speech") throw new SpeechError("该段落不需要生成音频");
    const text = String(segment.text || "").trim();
    if (!text) throw new SpeechError("语音段没有文字");
    if (text.length > 120000) throw new SpeechError("单段文字超过 12 万字，请拆分后再合成");
    const base = { text, rate: Math.round(Number(segment.rate) || 0), pitch: Math.round(Number(segment.pitch) || 0), volume: Math.round(Number(segment.volume) || 0) };
    if (settings.speechMode === "offline") return { kind: "offline", ext: "wav", descriptor: { v: 6, t: "offline", engine: "espeak-0.3.5", ...base } };
    const voice = normalizeVoice(request.voice || {});
    const voiceName = voice.shortName || segment.voice || settings.defaultVoice;
    if (!voiceName) throw new SpeechError("尚未为这段选择声音");
    const quality = settings.speechQuality === "standard" ? "standard" : "high";
    return { kind: "online", ext: "mp3", descriptor: { v: 6, t: "online", p: azure?.cacheScope || "edge", voice: voiceName, locale: voice.locale || "", quality, ...base } };
  }

  function clipPath(key, ext) { return path.join(clipRoot, `${key}.${ext}`); }

  function clipInfo(key, ext) {
    const file = clipPath(key, ext);
    if (!fs.existsSync(file)) return null;
    const metaFile = `${file}.json`;
    let meta = null;
    try { meta = JSON.parse(fs.readFileSync(metaFile, "utf8")); } catch { /* computed below */ }
    if (!meta) {
      const size = fs.statSync(file).size;
      meta = { duration: ext === "mp3" ? mp3Duration(fs.readFileSync(file)).seconds : Math.max(0, (size - 44) / 2 / SAMPLE_RATE) };
      try { writeAtomic(metaFile, JSON.stringify(meta)); } catch { /* optional */ }
    }
    return { key, file, ext, mime: ext === "mp3" ? "audio/mpeg" : "audio/wav", duration: meta.duration, engine: meta.engine || "" };
  }

  async function produce(spec, clip, signal, renderMedia) {
    const { descriptor } = spec;
    if (spec.kind === "beep") {
      const pcm = beepPatternPcm(descriptor.pattern, descriptor.duration, descriptor.frequency, descriptor.gain, SAMPLE_RATE);
      const wav = pcmToWav(pcm, SAMPLE_RATE);
      clip.push(0, wav); clip.finishPiece(0);
      return { data: wav, duration: pcm.length / SAMPLE_RATE, engine: "beep" };
    }
    if (spec.kind === "media") {
      const data = await renderMedia(descriptor, signal);
      clip.push(0, data); clip.finishPiece(0);
      return { data, duration: Math.max(0, (data.length - 44) / 2 / SAMPLE_RATE), engine: "media" };
    }
    const pieces = splitLongText(descriptor.text, spec.kind === "offline" ? 4000 : 1800);
    if (spec.kind === "offline") {
      const parts = [];
      for (const piece of pieces) parts.push(await offlinePcm(piece, descriptor, signal));
      const total = parts.reduce((sum, part) => sum + part.length, 0);
      const pcm = new Int16Array(total);
      let offset = 0;
      for (const part of parts) { pcm.set(part, offset); offset += part.length; }
      const wav = pcmToWav(pcm, SAMPLE_RATE);
      clip.push(0, wav); clip.finishPiece(0);
      return { data: wav, duration: total / SAMPLE_RATE, engine: "offline" };
    }
    const params = { voice: descriptor.voice, locale: descriptor.locale, rate: descriptor.rate, pitch: descriptor.pitch, volume: descriptor.volume };
    const before = { ...stats };
    const buffers = await Promise.all(pieces.map((piece, index) => onlinePiece(piece, params, descriptor.quality, {
      signal,
      onAudio: (chunk) => clip.push(index, chunk),
      restart: () => clip.reset(index),
    }).then((audio) => {
      // Readers that joined late get the complete piece even if streaming restarted.
      const streamed = clip.piece(index).chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      if (streamed !== audio.length) { clip.reset(index); clip.push(index, audio); }
      clip.finishPiece(index);
      return audio;
    })));
    const data = Buffer.concat(buffers);
    const engineUsed = stats.compat > before.compat ? "compat" : stats.native > before.native ? "native" : azure ? "azure" : "cache";
    return { data, duration: mp3Duration(data).seconds, engine: engineUsed };
  }

  // Start (or join) synthesis of a clip. Resolves when the clip is ready, or with the live clip.
  function clip(request, { signal, renderMedia } = {}) {
    const spec = describe(request);
    const key = sha256(JSON.stringify(spec.descriptor));
    const ready = clipInfo(key, spec.ext);
    if (ready) { stats.cacheHits += 1; return { key, ready, live: null, spec }; }
    if (live.has(key)) return { key, ready: null, live: live.get(key), spec };
    const current = new LiveClip(key, spec.ext === "mp3" ? "audio/mpeg" : "audio/wav");
    current.ext = spec.ext;
    live.set(key, current);
    const controller = new AbortController();
    current.controller = controller;
    current.waiters = 0;
    produce(spec, current, controller.signal, renderMedia).then((result) => {
      const file = clipPath(key, spec.ext);
      writeAtomic(file, result.data);
      try { writeAtomic(`${file}.json`, JSON.stringify({ duration: result.duration, engine: result.engine })); } catch { /* optional */ }
      current.duration = result.duration;
      current.engine = result.engine;
      live.delete(key);
      current.finish(null);
    }, (error) => {
      live.delete(key);
      current.finish(error);
    });
    current.on("error", () => {});
    return { key, ready: null, live: current, spec };
  }

  // Wait for a clip to finish and return its file information.
  async function clipFile(request, options = {}) {
    const started = clip(request, options);
    if (started.ready) return { ...started.ready, cached: true };
    const current = started.live;
    if (!current.done) await new Promise((resolve) => current.once("end", resolve));
    if (current.error) throw current.error;
    return clipInfo(started.key, started.spec.ext);
  }

  function liveClip(key) { return live.get(key) || null; }
  function findClip(key) {
    if (!/^[a-f0-9]{64}$/.test(key)) return null;
    return clipInfo(key, "mp3") || clipInfo(key, "wav");
  }

  function status() {
    return {
      native: Date.now() >= nativeBlockedUntil ? "ready" : "blocked",
      compat: compat.child ? "running" : "idle",
      unsupportedFormats: [...unsupportedFormats],
      stats: { ...stats },
      online: {
        provider: azure ? "azure" : "edge",
        route: routes?.[routeIndex]?.label || (currentProxy ? "代理" : "直连"),
        routes: (routes || []).map((route) => route.label),
        clientVersion: getClientVersion(), builtinVersion: BUILTIN_CLIENT_VERSION,
        lastOkAt: health.lastOkAt, lastError: health.lastError, lastErrorAt: health.lastErrorAt,
        events: health.events,
      },
    };
  }

  /** "重新连接": forget every remembered failure, re-read the system proxy and prove the service answers. */
  async function reconnect() {
    if (azure) return { ok: true, message: "正在使用 Azure Speech", ...status() };
    nativeBlockedUntil = 0;
    unsupportedFormats.clear();
    routeFailures.clear();
    versionCheckedAt = 0;
    engine.reset();
    compatKey = null;
    routesReady = null;
    await ensureRoutes();
    const probe = { text: "Hello.", voice: "en-US-AriaNeural", rate: 0, pitch: 0, volume: 0 };
    let lastError;
    for (let attempt = 0; attempt < (routes?.length || 1) + 2; attempt += 1) {
      const epochs = { route: routeEpoch, version: versionEpoch };
      try {
        if (forceNative403) throw Object.assign(new Error("HTTP 403"), { status: 403 });
        await engine.synthesize({ ...probe, format: DEFAULT_FORMAT, timeout: 12000 });
        markOk();
        note(`已重新连接（${routes[routeIndex]?.label || "直连"}）`, "OK");
        return { ok: true, message: "在线语音已重新连接", ...status() };
      } catch (error) {
        lastError = error;
        if (error.status === 403) { if (await refreshVersion(epochs.version)) continue; break; }
        if (isNetworkError(error) && await switchRoute(epochs.route)) continue;
        break;
      }
    }
    let compatError;
    for (let attempt = 0; attempt < (routes?.length || 1); attempt += 1) {
      const epoch = routeEpoch;
      try {
        await compatPiece(probe.text, probe, undefined);
        markOk();
        nativeBlockedUntil = Date.now() + NATIVE_RETRY_AFTER_MS;
        note("主通道不可用，已改用备用通道", "COMPAT");
        return { ok: true, message: "已通过备用通道连接在线语音", ...status() };
      } catch (error) {
        compatError = error;
        if (isNetworkError(error) && await switchRoute(epoch)) continue;
        break;
      }
    }
    const refused = /403/.test(compatError?.message || "") || (lastError?.status === 403 && !isNetworkError(compatError));
    const friendly = friendlyOnline(refused ? new Error("HTTP 403") : compatError || lastError);
    markFailed(friendly);
    return { ok: false, message: friendly.message, ...status() };
  }

  return {
    voices, clip, clipFile, liveClip, findClip, status, describe, reconnect,
    warm: () => (azure ? Promise.resolve() : (ensureRoutes(), engine.warm())),
    close() { engine.close(); compat.stop(); offline.stop(); },
    sha256,
  };
}
