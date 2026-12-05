import { api } from "./api.js";
import { BED_DUCK_DB, BED_RAMP } from "../shared/project.js";

/**
 * Client-side sequencer. Each line is fetched as its own clip (cached on disk by the backend and
 * streamed while it is still being synthesised), pauses are timers, and the next clips are
 * requested ahead of time so that playback never waits for synthesis once it has started.
 */
const PREFETCH = 3;
const clipCache = new Map();

function estimateSeconds(segment) {
  if (segment.type === "silence") return (Number(segment.duration) || 0) / 1000;
  if (segment.type === "beep" && !segment.mediaId) return (Number(segment.duration) || 420) / 1000;
  if (segment.type !== "speech") {
    const trimmed = Number(segment.trimDuration) || Math.max(0, (Number(segment.sourceDuration) || 3) - (Number(segment.trimStart) || 0));
    return trimmed || 3;
  }
  const text = String(segment.text || "");
  const cjk = (text.match(/[㐀-鿿]/g) || []).length;
  const words = (text.match(/[A-Za-z0-9']+/g) || []).length;
  const rate = Math.max(.4, 1 + (Number(segment.rate) || 0) / 100);
  return Math.max(.6, (words / 2.55 + cjk / 4.4) / rate + .25);
}

export class Player extends EventTarget {
  constructor({ resolve }) {
    super();
    // resolve(segment) → { settings, segment, voice } request for /api/clip
    this.resolve = resolve;
    this.audios = [new Audio(), new Audio()];
    for (const audio of this.audios) { audio.preload = "auto"; audio.preservesPitch = true; }
    this.active = 0;
    this.items = [];
    this.index = 0;
    this.state = "idle";
    this.token = 0;
    this.speed = 1;
    this.timer = null;
    this.scope = "";
    this.bedConfig = null; // { url, volume, duck } — background music under whole-script playback
    this.bedAudio = null;
    this.bedDucked = false;
    this.bedTimer = null;
  }

  // ---- background music bed (mirrors the export: loops, dips while someone speaks) ----
  setBed(config) {
    this.bedConfig = config || null;
    this.syncBed();
  }
  bedActive() { return Boolean(this.bedConfig) && this.scope === "project"; }
  syncBed() {
    if (!this.bedActive() || this.state === "idle") { this.rampBed(0, 0.5, () => { this.bedAudio?.pause(); if (this.bedAudio) this.bedAudio.currentTime = 0; }); return; }
    if (this.state === "paused") { this.bedAudio?.pause(); return; }
    const { url } = this.bedConfig;
    if (!this.bedAudio) { this.bedAudio = new Audio(); this.bedAudio.loop = true; this.bedAudio.volume = 0; }
    if (this.bedAudio.dataset.url !== url) { this.bedAudio.src = url; this.bedAudio.dataset.url = url; this.bedAudio.volume = 0; }
    if (this.bedAudio.paused) this.bedAudio.play().catch(() => {});
    this.rampBed(this.bedTarget(), this.bedAudio.volume < 0.01 ? 1.5 : BED_RAMP.up);
  }
  bedTarget() {
    const base = Math.max(0, Math.min(1, this.bedConfig?.volume || 0));
    return this.bedDucked && this.bedConfig?.duck ? base * 10 ** (-BED_DUCK_DB / 20) : base;
  }
  duckBed(on) {
    if (this.bedDucked === on) return;
    this.bedDucked = on;
    if (this.bedActive() && this.bedAudio && !this.bedAudio.paused) this.rampBed(this.bedTarget(), on ? BED_RAMP.down : BED_RAMP.up);
  }
  rampBed(target, seconds, done = null) {
    clearInterval(this.bedTimer);
    const audio = this.bedAudio;
    if (!audio) { done?.(); return; }
    const from = audio.volume, steps = Math.max(1, Math.round(seconds * 1000 / 30));
    let n = 0;
    this.bedTimer = setInterval(() => {
      n += 1;
      audio.volume = Math.max(0, Math.min(1, from + (target - from) * n / steps));
      if (n >= steps) { clearInterval(this.bedTimer); this.bedTimer = null; done?.(); }
    }, 30);
  }

  get audio() { return this.audios[this.active]; }

  emitEvent(type, detail = {}) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  setState(value) { if (this.state !== value) { this.state = value; this.syncBed(); this.emitEvent("state", { state: value, scope: this.scope }); } }

  buildItems(segments, { gaps = true } = {}) {
    const items = [];
    for (const segment of segments) {
      if (segment.enabled === false) continue;
      const repeat = Math.max(1, Math.min(20, Number(segment.repeat) || 1));
      if (segment.type === "silence") {
        if (gaps) items.push({ kind: "gap", id: segment.id, segment, ms: (Number(segment.duration) || 0) * repeat, seconds: (Number(segment.duration) || 0) * repeat / 1000 });
        continue;
      }
      if (segment.type === "speech" && !String(segment.text || "").trim()) continue;
      for (let r = 0; r < repeat; r += 1) {
        items.push({
          kind: "clip", id: segment.id, segment, pass: r,
          before: gaps && segment.type === "speech" ? Number(segment.pauseBefore) || 0 : 0,
          after: gaps && segment.type === "speech" ? Number(segment.pauseAfter) || 0 : 0,
          seconds: estimateSeconds(segment),
        });
      }
    }
    // The last pause of a selection is not worth waiting for.
    const last = items.at(-1);
    if (last?.kind === "clip") last.after = 0;
    return items;
  }

  /** Play a list of segments. options: { start: segment id, scope, gaps } */
  play(segments, { start = null, scope = "project", gaps = true } = {}) {
    this.stop(true);
    this.scope = scope;
    this.bedDucked = false;
    this.items = this.buildItems(segments, { gaps });
    if (!this.items.length) { this.emitEvent("empty"); return false; }
    const index = start ? this.items.findIndex((item) => item.id === start) : 0;
    this.index = Math.max(0, index);
    this.emitEvent("queue", { items: this.items, scope });
    this.run(++this.token);
    return true;
  }

  totalSeconds() { return this.items.reduce((sum, item) => sum + item.seconds + ((item.before || 0) + (item.after || 0)) / 1000, 0); }
  elapsedSeconds() {
    let total = 0;
    for (let i = 0; i < this.index && i < this.items.length; i += 1) total += this.items[i].seconds + ((this.items[i].before || 0) + (this.items[i].after || 0)) / 1000;
    const item = this.items[this.index];
    if (item?.kind === "clip" && this.playingItem === item) total += (item.before || 0) / 1000 + Math.min(item.seconds, this.audio.currentTime || 0);
    return total;
  }

  requestFor(segment, wait) {
    const request = this.resolve(segment);
    const key = JSON.stringify([request.settings.speechMode, request.settings.speechQuality === "standard" ? 0 : 1, request.segment.type, request.segment.text, request.segment.voice, request.segment.rate, request.segment.pitch, request.segment.volume, request.segment.pattern, request.segment.duration, request.segment.frequency, request.segment.gain, request.segment.mediaId, request.segment.trimStart, request.segment.trimDuration, request.segment.fadeIn, request.segment.fadeOut]);
    const known = clipCache.get(key);
    if (known && (wait === "none" || known.settled)) return known.promise;
    const entry = { settled: false };
    entry.promise = api.clip({ ...request, wait }).then((reply) => { entry.settled = true; return reply; }, (error) => { clipCache.delete(key); throw error; });
    clipCache.set(key, entry);
    if (clipCache.size > 400) clipCache.delete(clipCache.keys().next().value);
    return entry.promise;
  }

  prefetch(from) {
    let count = 0;
    for (let i = from; i < this.items.length && count < PREFETCH; i += 1) {
      const item = this.items[i];
      if (item.kind !== "clip" || item.pass > 0) continue;
      count += 1;
      if (!item.reply) item.reply = this.requestFor(item.segment, "none").catch(() => null);
    }
  }

  async run(token) {
    while (token === this.token && this.index < this.items.length) {
      const item = this.items[this.index];
      this.emitEvent("item", { item, index: this.index });
      try {
        if (item.kind === "gap") {
          this.duckBed(false);
          this.setState("playing");
          await this.wait(item.ms, token);
        } else {
          this.setState("loading");
          const replyPromise = item.pass > 0 ? (this.items.find((other) => other.id === item.id && other.pass === 0)?.replyFinal || this.requestFor(item.segment, "first")) : this.requestFor(item.segment, "first");
          const [reply] = await Promise.all([replyPromise, this.wait(item.before, token)]);
          if (token !== this.token) return;
          item.replyFinal = Promise.resolve(reply);
          if (Number.isFinite(reply.duration) && reply.duration > 0) item.seconds = reply.duration;
          this.prefetch(this.index + 1);
          this.duckBed(item.segment.type === "speech");
          await this.playUrl(reply.url, item, token);
          if (token !== this.token) return;
          // Like the export, lines closer than the bridge gap keep the music down.
          const next = this.items[this.index + 1];
          if (item.after / 1000 >= BED_RAMP.bridge || next?.kind !== "clip" || next.segment.type !== "speech" || (next.before || 0) + item.after >= BED_RAMP.bridge * 1000) this.duckBed(false);
          await this.wait(item.after, token);
        }
      } catch (error) {
        if (token !== this.token || error?.name === "AbortError" || error?.cancelled) return;
        this.setState("idle");
        this.emitEvent("error", { error, item });
        this.token += 1;
        return;
      }
      if (token !== this.token) return;
      this.index += 1;
    }
    if (token === this.token) {
      this.playingItem = null;
      this.setState("idle");
      this.emitEvent("end", { scope: this.scope });
    }
  }

  playUrl(url, item, token) {
    // Prefer the element that already preloaded this url.
    const other = 1 - this.active;
    if (this.audios[other].dataset.url === url) this.active = other;
    const audio = this.audio;
    if (audio.dataset.url !== url) { audio.src = url; audio.dataset.url = url; }
    audio.playbackRate = this.speed;
    this.playingItem = item;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        audio.removeEventListener("ended", onEnd); audio.removeEventListener("error", onError);
        audio.removeEventListener("playing", onPlaying); this.cancelPending = null;
      };
      const onEnd = () => {
        cleanup();
        if (Number.isFinite(audio.duration) && audio.duration > 0) item.seconds = audio.duration;
        audio.removeAttribute("src"); audio.dataset.url = ""; audio.load();
        resolve();
      };
      const onError = async () => {
        cleanup();
        // The stream failed (e.g. synthesis error). Ask again and surface the real message.
        try { await api.clip({ ...this.resolve(item.segment), wait: "first" }); reject(new Error("音频播放失败，请重试")); }
        catch (error) { reject(error); }
      };
      const onPlaying = () => { if (token === this.token) this.setState("playing"); this.preloadNext(); };
      this.cancelPending = () => { cleanup(); resolve(); };
      audio.addEventListener("ended", onEnd);
      audio.addEventListener("error", onError);
      audio.addEventListener("playing", onPlaying);
      audio.currentTime = 0;
      audio.play().catch((error) => { if (error.name !== "AbortError") onError(); });
    });
  }

  async preloadNext() {
    const next = this.items.slice(this.index + 1).find((item) => item.kind === "clip");
    if (!next) return;
    const reply = await (next.reply || null);
    if (!reply || this.state === "idle") return;
    const spare = this.audios[1 - this.active];
    if (spare.dataset.url !== reply.url) { spare.src = reply.url; spare.dataset.url = reply.url; spare.load(); }
  }

  wait(ms, token) {
    ms = Math.max(0, Number(ms) || 0) / this.speed;
    if (!ms) return Promise.resolve();
    return new Promise((resolve) => {
      const started = performance.now();
      this.timer = { resolve, remaining: ms, started, handle: setTimeout(() => { this.timer = null; resolve(); }, ms), token };
    });
  }

  pause() {
    if (this.state === "idle" || this.state === "paused") return;
    if (this.timer?.handle) {
      clearTimeout(this.timer.handle);
      this.timer.remaining -= performance.now() - this.timer.started;
      this.timer.handle = null;
    }
    this.audio.pause();
    this.resumeState = this.state;
    this.setState("paused");
  }
  resume() {
    if (this.state !== "paused") return;
    if (this.timer && !this.timer.handle) {
      const timer = this.timer;
      timer.started = performance.now();
      timer.handle = setTimeout(() => { this.timer = null; timer.resolve(); }, Math.max(0, timer.remaining));
    }
    if (this.playingItem && this.audio.dataset.url && !this.audio.ended) this.audio.play().catch(() => {});
    this.setState(this.resumeState === "loading" ? "loading" : "playing");
  }
  toggle() { if (this.state === "paused") this.resume(); else if (this.state !== "idle") this.pause(); }

  stop(silent = false) {
    this.token += 1;
    if (this.timer?.handle) clearTimeout(this.timer.handle);
    this.timer?.resolve?.();
    this.timer = null;
    this.cancelPending?.();
    for (const audio of this.audios) { audio.pause(); audio.removeAttribute("src"); audio.dataset.url = ""; audio.load(); }
    this.playingItem = null;
    if (!silent) { this.items = []; this.emitEvent("queue", { items: [], scope: "" }); }
    this.setState("idle");
  }

  jump(index) {
    if (!this.items.length) return;
    index = Math.max(0, Math.min(this.items.length - 1, index));
    const wasPaused = this.state === "paused";
    this.token += 1;
    if (this.timer?.handle) clearTimeout(this.timer.handle);
    this.timer = null;
    this.cancelPending?.();
    this.audio.pause();
    this.index = index;
    this.playingItem = null;
    this.run(++this.token);
    if (wasPaused) this.setState("loading");
  }
  step(direction) {
    if (!this.items.length) return;
    let index = this.index + direction;
    // Skip pauses and the repeated passes when stepping.
    while (index > 0 && index < this.items.length && this.items[index].kind !== "clip") index += direction;
    this.jump(index);
  }

  setSpeed(value) {
    this.speed = value;
    for (const audio of this.audios) audio.playbackRate = value;
  }
}
