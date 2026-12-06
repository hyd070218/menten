// In-process Microsoft Edge online voice client.
// Handshake, headers and message framing follow edge-tts 7.4.2, so the service treats it the
// same way as the bundled Python client. Keeping it in Node avoids starting a process per line.
import crypto from "node:crypto";
import WebSocket from "ws";
import { HttpsProxyAgent } from "https-proxy-agent";
import { secMsGecV2, SEC_MS_GEC_VERSION, TRUSTED_CLIENT_TOKEN, CHROMIUM_FULL_VERSION } from "./edge-drm.js";

const BASE = "speech.platform.bing.com/consumer/speech/synthesize/readaloud";
const WSS_URL = `wss://${BASE}/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}`;
const VOICES_URL = `https://${BASE}/voices/list?trustedclienttoken=${TRUSTED_CLIENT_TOKEN}`;
// The browser version the client presents. It starts at the version edge-tts 7.4.2 ships with and
// can be moved to the current Edge release when the service starts refusing an old one.
let clientVersion = CHROMIUM_FULL_VERSION;
export const BUILTIN_CLIENT_VERSION = CHROMIUM_FULL_VERSION;
export function getClientVersion() { return clientVersion; }
export function setClientVersion(version) {
  if (!/^\d{2,4}\.\d+\.\d+\.\d+$/.test(String(version || ""))) return false;
  clientVersion = String(version);
  return true;
}
const major = () => clientVersion.split(".")[0];
const baseHeaders = () => ({
  "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major()}.0.0.0 Safari/537.36 Edg/${major()}.0.0.0`,
  "Accept-Encoding": "gzip, deflate, br, zstd",
  "Accept-Language": "en-US,en;q=0.9",
});
const wssHeaders = () => ({
  Pragma: "no-cache", "Cache-Control": "no-cache",
  Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
  ...baseHeaders(),
});
const voiceHeaders = () => ({
  Authority: "speech.platform.bing.com",
  "Sec-CH-UA": `" Not;A Brand";v="99", "Microsoft Edge";v="${major()}", "Chromium";v="${major()}"`,
  "Sec-CH-UA-Mobile": "?0", Accept: "*/*", "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty",
  ...baseHeaders(),
});
const gecVersion = () => (clientVersion === CHROMIUM_FULL_VERSION ? SEC_MS_GEC_VERSION : SEC_MS_GEC_VERSION.replace(CHROMIUM_FULL_VERSION, clientVersion));
export const DEFAULT_FORMAT = "audio-24khz-48kbitrate-mono-mp3";

let clockSkew = 0;
const now = () => Date.now() / 1000 + clockSkew;
const muid = () => crypto.randomBytes(16).toString("hex").toUpperCase();
const connectId = () => crypto.randomUUID().replace(/-/g, "");
const jsDate = () => new Date().toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) /, "$1 $3 $2 $4 ") + "+0000 (Coordinated Universal Time)";

export class EdgeHttpError extends Error {
  constructor(status, detail = "") {
    super(`HTTP ${status}${detail ? " " + detail : ""}`);
    this.status = status;
  }
}

function adjustSkew(dateHeader) {
  const server = Date.parse(dateHeader || "");
  if (Number.isFinite(server)) clockSkew += server / 1000 - now();
}

let agentCache = { proxy: "", agent: undefined };
export function proxyAgent(proxy) {
  if (!proxy) return undefined;
  if (agentCache.proxy !== proxy) agentCache = { proxy, agent: new HttpsProxyAgent(proxy, { keepAlive: true }) };
  return agentCache.agent;
}

export function escapeText(text) {
  // Control characters the service rejects become spaces, as in edge-tts.
  return String(text || "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function prosody(value, unit) {
  const n = Math.round(Number(value) || 0);
  return `${n >= 0 ? "+" : ""}${n}${unit}`;
}

export function buildSsml({ text, voice, rate, pitch, volume }) {
  return "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>"
    + `<voice name='${voice}'><prosody pitch='${prosody(pitch, "Hz")}' rate='${prosody(rate, "%")}' volume='${prosody(volume, "%")}'>`
    + `${escapeText(text)}</prosody></voice></speak>`;
}

function headerBlock(text) {
  const headers = {};
  for (const line of text.split("\r\n")) {
    const index = line.indexOf(":");
    if (index > 0) headers[line.slice(0, index)] = line.slice(index + 1);
  }
  return headers;
}

// One WebSocket can carry several synthesis turns. Idle sockets are kept briefly so that a
// burst of lines (a dialogue preview) pays for the TLS and upgrade handshake only once.
class Connection {
  constructor(socket) {
    this.socket = socket;
    this.busy = false;
    this.closed = false;
    this.format = "";
    this.handler = null;
    this.lastUsed = Date.now();
    socket.on("message", (data, binary) => this.handler?.(data, binary));
    socket.on("close", () => { this.closed = true; this.handler?.(null, false, new Error("语音连接已关闭")); });
    socket.on("error", (error) => { this.closed = true; this.handler?.(null, false, error); });
  }
  close() { this.closed = true; try { this.socket.terminate(); } catch { /* already closed */ } }
}

function openSocket({ proxy, timeout = 15000 }) {
  return new Promise((resolve, reject) => {
    const url = `${WSS_URL}&ConnectionId=${connectId()}&Sec-MS-GEC=${secMsGecV2(now())}&Sec-MS-GEC-Version=${gecVersion()}`;
    const socket = new WebSocket(url, {
      headers: { ...wssHeaders(), Cookie: `muid=${muid()};` },
      agent: proxyAgent(proxy), handshakeTimeout: timeout, perMessageDeflate: true,
    });
    let settled = false;
    // Failures before the socket opens are marked, so the caller can try another network route.
    const fail = (error) => { if (!settled) { settled = true; if (!error.status) error.connect = true; reject(error); } try { socket.terminate(); } catch { /* noop */ } };
    socket.once("unexpected-response", (request, response) => {
      adjustSkew(response.headers.date);
      response.resume();
      fail(new EdgeHttpError(response.statusCode));
    });
    socket.once("open", () => { if (!settled) { settled = true; resolve(new Connection(socket)); } });
    socket.once("error", (error) => fail(error));
    socket.once("close", () => fail(new Error("语音连接在握手完成前已关闭")));
  });
}

export class EdgeEngine {
  constructor({ proxy, idleMs = 25000, maxIdle = 6 } = {}) {
    this.proxy = proxy;
    this.idleMs = idleMs;
    this.maxIdle = maxIdle;
    this.idle = [];
    this.timer = setInterval(() => this.sweep(), 5000);
    this.timer.unref?.();
  }
  sweep() {
    const cutoff = Date.now() - this.idleMs;
    this.idle = this.idle.filter((connection) => {
      if (!connection.closed && connection.lastUsed >= cutoff) return true;
      connection.close();
      return false;
    });
  }
  async acquire() {
    while (this.idle.length) {
      const connection = this.idle.pop();
      if (!connection.closed && connection.socket.readyState === WebSocket.OPEN && Date.now() - connection.lastUsed < this.idleMs) return { connection, reused: true };
      connection.close();
    }
    try { return { connection: await openSocket({ proxy: this.proxy }), reused: false }; }
    catch (error) {
      // edge-tts retries once after correcting the clock from the server's Date header.
      if (error.status !== 403) throw error;
      return { connection: await openSocket({ proxy: this.proxy }), reused: false };
    }
  }
  /** Drop every idle socket, e.g. after the network changed or the client version moved. */
  reset() { for (const connection of this.idle) connection.close(); this.idle = []; }
  setProxy(proxy) { if (proxy === this.proxy) return; this.proxy = proxy; this.reset(); }
  release(connection) {
    connection.busy = false;
    connection.handler = null;
    connection.lastUsed = Date.now();
    if (connection.closed || this.idle.length >= this.maxIdle) return connection.close();
    this.idle.push(connection);
  }
  // Warm a socket so that the first audition after opening the picker starts quickly.
  async warm() {
    if (this.idle.length) return;
    try { const { connection } = await this.acquire(); this.release(connection); } catch { /* reported on use */ }
  }
  async synthesize(options) {
    // A reused socket may have been closed by the server between turns; retry once on a fresh one.
    const first = await this.acquire();
    try { return await this.turn(first.connection, options); }
    catch (error) {
      if (!first.reused || error.audioStarted || options.signal?.aborted || error.status) throw error;
      const second = await this.acquire();
      return await this.turn(second.connection, options);
    }
  }
  turn(connection, { text, voice, rate = 0, pitch = 0, volume = 0, format = DEFAULT_FORMAT, signal, onAudio, timeout = 30000 }) {
    connection.busy = true;
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0, done = false, timer;
      const finish = (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (error) {
          error.audioStarted = size > 0;
          connection.close();
          connection.handler = null;
          return reject(error);
        }
        this.release(connection);
        resolve(Buffer.concat(chunks, size));
      };
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(new Error("等待在线语音数据超时")), timeout); };
      const onAbort = () => finish(Object.assign(new Error("任务已取消"), { cancelled: true }));
      if (signal?.aborted) return onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });
      connection.handler = (data, binary, error) => {
        if (error) return finish(error);
        arm();
        if (binary) {
          if (data.length < 2) return finish(new Error("在线语音返回了无效数据"));
          const length = data.readUInt16BE(0);
          const headers = headerBlock(data.subarray(2, 2 + length).toString("utf8"));
          const audio = data.subarray(2 + length);
          if (headers.Path !== "audio" || !audio.length) return;
          if (headers["Content-Type"] && headers["Content-Type"] !== "audio/mpeg" && !/riff|pcm|wav/i.test(format)) return;
          chunks.push(audio); size += audio.length;
          onAudio?.(audio);
          return;
        }
        const text = data.toString("utf8");
        const split = text.indexOf("\r\n\r\n");
        const headers = headerBlock(split >= 0 ? text.slice(0, split) : text);
        if (headers.Path === "turn.end") {
          if (!size) return finish(new Error("在线语音服务没有返回音频"));
          finish();
        }
      };
      arm();
      try {
        if (connection.format !== format) {
          connection.socket.send(`X-Timestamp:${jsDate()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n`
            + `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"${format}"}}}}\r\n`);
          connection.format = format;
        }
        connection.socket.send(`X-RequestId:${connectId()}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${jsDate()}Z\r\nPath:ssml\r\n\r\n`
          + buildSsml({ text, voice, rate, pitch, volume }));
      } catch (error) { finish(error); }
    });
  }
  close() { clearInterval(this.timer); for (const connection of this.idle) connection.close(); this.idle = []; }
}

export async function fetchEdgeVoiceList({ proxy, timeout = 15000 } = {}) {
  const https = await import("node:https");
  const get = () => new Promise((resolve, reject) => {
    const url = `${VOICES_URL}&Sec-MS-GEC=${secMsGecV2(now())}&Sec-MS-GEC-Version=${gecVersion()}`;
    const request = https.get(url, { headers: { ...voiceHeaders(), "Accept-Encoding": "gzip, deflate", Cookie: `muid=${muid()};` }, agent: proxyAgent(proxy), timeout }, (response) => {
      if (response.statusCode !== 200) { adjustSkew(response.headers.date); response.resume(); return reject(new EdgeHttpError(response.statusCode)); }
      import("node:zlib").then((zlib) => {
        const encoding = response.headers["content-encoding"];
        const stream = encoding === "gzip" ? response.pipe(zlib.createGunzip()) : encoding === "deflate" ? response.pipe(zlib.createInflate()) : response;
        const parts = [];
        stream.on("data", (chunk) => parts.push(chunk));
        stream.on("end", () => { try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch (error) { reject(error); } });
        stream.on("error", reject);
      }, reject);
    });
    request.on("timeout", () => request.destroy(new Error("获取声音清单超时")));
    request.on("error", reject);
  });
  try { return await get(); }
  catch (error) { if (error.status !== 403) throw error; return await get(); }
}
