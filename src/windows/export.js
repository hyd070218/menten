import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { SAMPLE_RATE, sha256 } from "./speech.js";
import { wavHeader } from "./audio-utils.js";
import { normalizeVoice, safeFilename } from "../shared/ssml.js";

export function runFfmpeg(ffmpeg, args, job = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", ...args], { windowsHide: true });
    job?.children.add(child);
    const stderr = [];
    let size = 0;
    child.stderr.on("data", (chunk) => { if (size < 12000) { stderr.push(chunk); size += chunk.length; } });
    child.on("error", reject);
    child.on("close", (code) => {
      job?.children.delete(child);
      if (job?.cancelled) return reject(Object.assign(new Error("任务已取消"), { cancelled: true }));
      if (code === 0) resolve();
      else reject(new Error(`音频处理失败${stderr.length ? "：" + Buffer.concat(stderr).toString("utf8").trim().slice(-600) : ""}`));
    });
  });
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() { while (cursor < items.length) { const index = cursor++; results[index] = await worker(items[index], index); } }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, run));
  return results;
}

function wavPcm(buffer) {
  // Our clip WAVs are canonical; still walk the chunks so any WAV works.
  if (buffer.toString("ascii", 0, 4) !== "RIFF") return buffer;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "data") return buffer.subarray(offset + 8, Math.min(buffer.length, offset + 8 + size));
    offset += 8 + size + (size % 2);
  }
  return Buffer.alloc(0);
}

function srtTime(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}
function lrcTime(seconds) {
  const cs = Math.max(0, Math.round(seconds * 100));
  return `[${String(Math.floor(cs / 6000)).padStart(2, "0")}:${String(Math.floor(cs / 100) % 60).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}]`;
}

export function uniquePath(directory, filename) {
  const ext = path.extname(filename);
  const stem = filename.slice(0, filename.length - ext.length);
  for (let index = 1; index < 10000; index += 1) {
    const candidate = path.join(directory, index === 1 ? filename : `${stem} (${index})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(directory, `${stem}-${Date.now()}${ext}`);
}

export function createRenderer({ speech, dataRoot, ffmpeg, renderMedia, log = () => {} }) {
  const pcmRoot = path.join(dataRoot, "cache", "pcm");
  const renderRoot = path.join(dataRoot, "cache", "renders");
  for (const dir of [pcmRoot, renderRoot]) fs.mkdirSync(dir, { recursive: true });
  const jobs = new Map();

  function outputOptions(settings, purpose) {
    const format = settings.outputFormat === "wav" ? "wav" : "mp3";
    const requested = Number(settings.mp3Bitrate) || 192;
    const bitrate = [128, 192, 256, 320].includes(requested) ? requested : 192;
    const sampleRate = format === "wav" ? (Number(settings.sampleRate) === 48000 ? 48000 : SAMPLE_RATE) : bitrate > 160 ? 48000 : SAMPLE_RATE;
    let base = safeFilename(settings.outputName || "听力音频");
    // As in 3.x, mark mechanical proof-listening renders so they are not mistaken for the final audio.
    if (settings.speechMode === "offline" && !base.endsWith("离线校听")) base = `${base}-离线校听`;
    return { format, bitrate, sampleRate, normalize: settings.normalizeAudio !== false, filename: `${purpose === "preview" ? "预览-" : ""}${base}.${format}` };
  }

  function updateProgress(job, percent, message) {
    job.percent = Math.max(job.percent, Math.min(99, percent));
    if (message) job.message = message;
    job.updatedAt = Date.now();
  }

  async function decodeToPcm(clips, job) {
    // One FFmpeg process decodes a batch of clips; spawning is the slow part on Windows.
    const missing = clips.filter((clip) => clip.ext === "mp3" && !fs.existsSync(path.join(pcmRoot, `${clip.key}.pcm`)));
    const unique = [...new Map(missing.map((clip) => [clip.key, clip])).values()];
    const batches = [];
    for (let index = 0; index < unique.length; index += 24) batches.push(unique.slice(index, index + 24));
    let done = 0;
    await mapLimit(batches, 2, async (batch) => {
      const args = ["-y"];
      for (const clip of batch) args.push("-i", clip.file);
      const temporaries = batch.map((clip) => path.join(pcmRoot, `${clip.key}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`));
      batch.forEach((clip, index) => args.push("-map", `${index}:a`, "-ac", "1", "-ar", String(SAMPLE_RATE), "-f", "s16le", temporaries[index]));
      await runFfmpeg(ffmpeg, args, job);
      batch.forEach((clip, index) => {
        const target = path.join(pcmRoot, `${clip.key}.pcm`);
        try { fs.renameSync(temporaries[index], target); } catch { fs.rmSync(temporaries[index], { force: true }); }
      });
      done += batch.length;
      updateProgress(job, 82 + 6 * done / Math.max(1, unique.length), `正在解码语音（${done}/${unique.length}）`);
    });
  }

  function pcmFor(clip) {
    if (clip.ext === "mp3") return fs.readFileSync(path.join(pcmRoot, `${clip.key}.pcm`));
    return wavPcm(fs.readFileSync(clip.file));
  }

  async function render(job, payload) {
    const { project, purpose = "export" } = payload;
    const settings = { ...(project?.settings || {}) };
    const active = (project?.segments || []).filter((segment) => segment.enabled !== false);
    if (!active.length) throw new Error("没有启用的段落");
    if (active.length > 2000) throw new Error("单个工程最多支持 2000 个启用段落");
    const voiceMap = new Map((payload.voices || []).map((voice) => { const normal = normalizeVoice(voice); return [normal.shortName, normal]; }));
    const out = outputOptions(settings, purpose);
    job.filename = out.filename;

    const requestFor = (segment) => {
      const voiceName = segment.voice || settings.defaultVoice;
      return { settings, segment: { ...segment, voice: voiceName }, voice: voiceMap.get(voiceName) || { shortName: voiceName } };
    };
    const audible = active.filter((segment) => segment.type !== "silence");
    for (const segment of audible) {
      if (segment.type === "speech" && !String(segment.text || "").trim()) throw new Error(`“${segment.title || "语音段"}”没有文字`);
      if (segment.type === "speech" && settings.speechMode !== "offline" && !(segment.voice || settings.defaultVoice)) throw new Error(`“${segment.title || "语音段"}”没有选择声音`);
      if (segment.type === "music" && !segment.mediaId) throw new Error(`“${segment.title || "音乐"}”没有关联音频文件`);
    }
    const keys = new Map(audible.map((segment) => [segment.id, sha256(JSON.stringify(speech.describe(requestFor(segment)).descriptor))]));
    const descriptor = {
      v: 7, format: out.format, bitrate: out.bitrate, sampleRate: out.sampleRate, normalize: out.normalize,
      leading: Number(settings.leadingSilence) || 0, trailing: Number(settings.trailingSilence) || 0,
      items: active.map((segment) => ({ key: keys.get(segment.id) || null, type: segment.type, duration: segment.type === "silence" ? Number(segment.duration) || 0 : 0, repeat: Math.max(1, Math.min(20, Number(segment.repeat) || 1)), before: segment.type === "speech" ? Number(segment.pauseBefore) || 0 : 0, after: segment.type === "speech" ? Number(segment.pauseAfter) || 0 : 0 })),
    };
    const renderKey = sha256(JSON.stringify(descriptor));
    const cached = path.join(renderRoot, `${renderKey}.${out.format}`);
    const cachedTimeline = `${cached}.timeline.json`;
    if (fs.existsSync(cached) && fs.statSync(cached).size > 100) {
      job.output = cached;
      try { const saved = JSON.parse(fs.readFileSync(cachedTimeline, "utf8")); job.timeline = saved.timeline || []; job.duration = saved.duration || 0; } catch { job.timeline = []; }
      job.renderCacheHit = true;
      job.cacheHits = audible.length;
      return finish(job, payload, out, "整稿未变化，已直接使用上次的成品");
    }

    // 1. Clips for every audible segment, shared with the previews.
    let completed = 0;
    const totalUnits = audible.reduce((sum, segment) => sum + Math.max(40, String(segment.text || "").length), 0) || 1;
    let doneUnits = 0;
    const concurrency = Math.max(1, Math.min(6, Number(settings.synthesisConcurrency) || 4));
    const clips = await mapLimit(audible, settings.speechMode === "offline" ? 1 : concurrency, async (segment) => {
      if (job.cancelled) throw Object.assign(new Error("任务已取消"), { cancelled: true });
      const info = await speech.clipFile(requestFor(segment), { signal: job.controller.signal, renderMedia });
      if (info.cached) job.cacheHits += 1;
      completed += 1;
      doneUnits += Math.max(40, String(segment.text || "").length);
      updateProgress(job, 2 + 78 * doneUnits / totalUnits, `${settings.speechMode === "offline" ? "离线合成" : "合成"}：${segment.title || "语音段"}（${completed}/${audible.length}）`);
      return [segment.id, info];
    });
    const clipMap = new Map(clips);

    // 2. Decode compressed clips to PCM.
    await decodeToPcm([...clipMap.values()], job);
    if (job.cancelled) throw Object.assign(new Error("任务已取消"), { cancelled: true });

    // 3. Assemble the programme into one WAV, recording where each line starts.
    updateProgress(job, 89, "正在拼接整稿");
    fs.mkdirSync(job.directory, { recursive: true });
    const master = path.join(job.directory, "master.wav");
    const fd = fs.openSync(master, "w");
    let samples = 0;
    const timeline = [];
    const silence = (ms) => {
      const count = Math.max(0, Math.round(SAMPLE_RATE * Math.min(600000, Math.max(0, Number(ms) || 0)) / 1000));
      if (!count) return;
      const block = Buffer.alloc(Math.min(count, SAMPLE_RATE * 10) * 2);
      let left = count;
      while (left > 0) { const n = Math.min(left, block.length / 2); fs.writeSync(fd, block, 0, n * 2); left -= n; }
      samples += count;
    };
    try {
      fs.writeSync(fd, Buffer.alloc(44));
      silence(settings.leadingSilence);
      for (const segment of active) {
        const repeat = Math.max(1, Math.min(20, Number(segment.repeat) || 1));
        if (segment.type === "silence") { for (let r = 0; r < repeat; r += 1) silence(segment.duration); continue; }
        const pcm = pcmFor(clipMap.get(segment.id));
        for (let r = 0; r < repeat; r += 1) {
          if (segment.type === "speech") silence(segment.pauseBefore);
          const start = samples / SAMPLE_RATE;
          fs.writeSync(fd, pcm, 0, pcm.length - (pcm.length % 2));
          samples += Math.floor(pcm.length / 2);
          if (segment.type === "speech") timeline.push({ id: segment.id, speaker: segment.speaker || "", text: String(segment.text || "").trim(), start, end: samples / SAMPLE_RATE });
          if (segment.type === "speech") silence(segment.pauseAfter);
        }
      }
      silence(settings.trailingSilence);
      fs.writeSync(fd, wavHeader(samples * 2, SAMPLE_RATE), 0, 44, 0);
    } finally { fs.closeSync(fd); }
    if (!samples) throw new Error("没有可输出的音频内容");

    // 4. Encode.
    updateProgress(job, 93, out.normalize ? "正在统一响度并编码" : "正在编码");
    const output = path.join(job.directory, out.filename);
    if (out.format === "wav" && !out.normalize && out.sampleRate === SAMPLE_RATE) fs.renameSync(master, output);
    else {
      const args = ["-y", "-i", master];
      if (out.normalize) args.push("-af", "loudnorm=I=-16:TP=-1.5:LRA=11");
      args.push("-ar", String(out.sampleRate), "-ac", "1");
      if (out.format === "wav") args.push("-c:a", "pcm_s16le", "-fflags", "+bitexact", "-map_metadata", "-1");
      else args.push("-c:a", "libmp3lame", "-b:a", `${out.bitrate}k`, "-id3v2_version", "3");
      args.push("-threads", "0", output);
      await runFfmpeg(ffmpeg, args, job);
      fs.rmSync(master, { force: true });
    }
    if (!fs.existsSync(output) || fs.statSync(output).size < 100) throw new Error("最终音频文件生成失败");
    try {
      fs.copyFileSync(output, `${cached}.tmp`); fs.renameSync(`${cached}.tmp`, cached);
      fs.writeFileSync(cachedTimeline, JSON.stringify({ timeline, duration: samples / SAMPLE_RATE }));
    } catch { /* cache optional */ }
    job.output = output;
    job.timeline = timeline;
    job.duration = samples / SAMPLE_RATE;
    return finish(job, payload, out, `已生成：${out.filename}`);
  }

  function subtitles(timeline) {
    const srt = timeline.map((cue, index) => `${index + 1}\r\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\r\n${cue.speaker ? cue.speaker + "：" : ""}${cue.text.replace(/\s*\n\s*/g, " ")}\r\n`).join("\r\n");
    const lrc = timeline.map((cue) => `${lrcTime(cue.start)}${cue.speaker ? cue.speaker + "：" : ""}${cue.text.replace(/\s*\n\s*/g, " ")}`).join("\r\n");
    return { srt, lrc };
  }

  function finish(job, payload, out, message) {
    const directory = payload.target?.directory ? String(payload.target.directory) : "";
    if (directory) {
      fs.mkdirSync(directory, { recursive: true });
      const target = uniquePath(directory, out.filename);
      fs.copyFileSync(job.output, target);
      job.savedPath = target;
      if (payload.target.subtitles && job.timeline?.length) {
        const { srt, lrc } = subtitles(job.timeline);
        const stem = target.slice(0, -path.extname(target).length);
        fs.writeFileSync(`${stem}.srt`, "﻿" + srt, "utf8");
        fs.writeFileSync(`${stem}.lrc`, "﻿" + lrc, "utf8");
        job.subtitlePaths = [`${stem}.srt`, `${stem}.lrc`];
      }
      job.filename = path.basename(target);
    }
    job.status = "done";
    job.percent = 100;
    job.message = message;
    job.updatedAt = Date.now();
    log(`RENDER_DONE file=${job.filename} cache=${job.renderCacheHit ? 1 : 0} hits=${job.cacheHits} ms=${Date.now() - job.startedAt}`);
  }

  function start(payload) {
    const id = crypto.randomBytes(12).toString("hex");
    const job = {
      id, status: "running", percent: 1, message: "正在准备", error: null, code: "", filename: null, output: null, savedPath: "",
      cancelled: false, children: new Set(), controller: new AbortController(), directory: path.join(os.tmpdir(), "VoiceStudio", id),
      startedAt: Date.now(), updatedAt: Date.now(), cacheHits: 0, renderCacheHit: false, timeline: [],
    };
    jobs.set(id, job);
    render(job, payload).catch((error) => {
      if (job.status === "done") return;
      job.status = job.cancelled ? "cancelled" : "failed";
      job.error = job.cancelled ? "任务已取消" : error.message;
      job.code = error.code || "";
      job.message = job.cancelled ? "任务已取消" : `合成失败：${error.message}`;
      job.updatedAt = Date.now();
      log(`RENDER_FAILED ${error.code || ""} ${error.message}`);
    });
    return job;
  }

  function cancel(job) {
    job.cancelled = true;
    job.message = "正在取消……";
    job.controller.abort();
    for (const child of job.children) try { child.kill("SIGTERM"); } catch { /* noop */ }
  }

  function publicJob(job) {
    const elapsed = (Date.now() - job.startedAt) / 1000;
    const eta = job.status === "running" && job.percent > 5 ? Math.max(0, Math.round(elapsed * (100 - job.percent) / job.percent)) : null;
    return {
      id: job.id, status: job.status, percent: Math.round(job.percent), message: job.message, error: job.error, code: job.code,
      filename: job.filename, savedPath: job.savedPath, subtitlePaths: job.subtitlePaths || [], elapsedSeconds: Math.round(elapsed), etaSeconds: eta,
      cacheHits: job.cacheHits, renderCacheHit: job.renderCacheHit, duration: job.duration || 0,
    };
  }

  function cleanup() {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [id, job] of jobs) if (job.status !== "running" && job.updatedAt < cutoff) { jobs.delete(id); fs.rm(job.directory, { recursive: true, force: true }, () => {}); }
  }
  setInterval(cleanup, 20 * 60 * 1000).unref();

  return { start, cancel, publicJob, get: (id) => jobs.get(id), running: () => [...jobs.values()].filter((job) => job.status === "running").length };
}
