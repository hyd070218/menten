import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mvs-server-test-"));
process.env.MVS_APP_ROOT = path.join(here, "..", "src", "windows");
process.env.MVS_DATA_ROOT = dataRoot;
process.env.MVS_LIBRARY_ROOT = path.join(here, "..", "assets", "library");
const { startServer, VERSION } = await import("../src/windows/server.js");
const { newProject, createSpeech, createSilence, createBeep, migrateProject } = await import("../src/shared/project.js");

const { server, url } = await startServer({ port: 0 });
const call = async (method, route, body, headers = {}) => {
  const response = await fetch(new URL(route, url), { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = response.headers.get("content-type") || "";
  return { status: response.status, type, body: type.includes("json") ? await response.json() : Buffer.from(await response.arrayBuffer()) };
};

test.after(() => { server.close(); fs.rmSync(dataRoot, { recursive: true, force: true }); });

test("info reports the version and engines", async () => {
  const { status, body } = await call("GET", "/api/info");
  assert.equal(status, 200);
  assert.equal(body.version, VERSION);
  assert.ok(body.engines.includes("espeak-ng"));
});

test("workspace round-trips", async () => {
  const tabs = [{ id: "a", project: newProject({ name: "Round trip" }) }];
  assert.equal((await call("PUT", "/api/workspace", { schema: "microsoft-voice-studio/workspace-v3", tabs, activeId: "a" })).status, 200);
  const { body } = await call("GET", "/api/workspace");
  assert.equal(body.tabs[0].project.name, "Round trip");
});

test("requests from other origins are refused", async () => {
  const { status } = await call("GET", "/api/info", undefined, { Origin: "http://evil.example" });
  assert.equal(status, 403);
});

test("offline clip returns playable WAV audio", async () => {
  const settings = { ...newProject().settings, speechMode: "offline" };
  const reply = await call("POST", "/api/clip", { settings, segment: createSpeech({ text: "Hello there.", voice: "en-US-JennyNeural" }), wait: "all" });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const audio = await call("GET", reply.body.url);
  assert.equal(audio.body.subarray(0, 4).toString(), "RIFF");
  assert.ok(audio.body.length > 4000);
});

test("offline WAV export writes audio and subtitles", { timeout: 60_000 }, async () => {
  const out = path.join(dataRoot, "exports");
  const project = newProject({ name: "双人对话测试" });
  Object.assign(project.settings, { speechMode: "offline", outputFormat: "wav", normalizeAudio: false, outputName: "双人对话测试" });
  project.segments = [
    createSpeech({ speaker: "女声", voice: "en-US-JennyNeural", text: "Are you coming to the library?" }),
    createSilence({ duration: 400 }),
    createSpeech({ speaker: "男声", voice: "en-US-GuyNeural", text: "Yes, at half past four." }),
    createBeep({}),
  ];
  const start = await call("POST", "/api/jobs", { project, voices: [], target: { directory: out, subtitles: true } });
  assert.equal(start.status, 202, JSON.stringify(start.body));
  let job;
  for (let i = 0; i < 240; i += 1) {
    job = (await call("GET", `/api/jobs/${start.body.jobId}`)).body;
    if (job.status !== "running") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.equal(job.status, "done", job.error);
  assert.ok(fs.existsSync(job.savedPath));
  assert.match(path.basename(job.savedPath), /^双人对话测试-离线校听\.wav$/);
  assert.equal(fs.readFileSync(job.savedPath).subarray(0, 4).toString(), "RIFF");
  assert.ok(job.duration > 2);
  assert.ok(job.subtitlePaths.some((file) => file.endsWith(".srt") && fs.readFileSync(file, "utf8").includes("half past four")));
});

async function waitJob(id) {
  let job;
  for (let i = 0; i < 400; i += 1) {
    job = (await call("GET", `/api/jobs/${id}`)).body;
    if (job.status !== "running") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return job;
}

test("built-in library is listed, served and protected", async () => {
  const cues = (await call("GET", "/api/media?category=cue")).body;
  const music = (await call("GET", "/api/media?category=music")).body;
  assert.ok(cues.builtin.length >= 15, `cues: ${cues.builtin.length}`);
  assert.ok(music.builtin.length >= 10, `music: ${music.builtin.length}`);
  assert.ok(cues.builtin.every((item) => item.category === "cue" && item.id.startsWith("lib:") && item.credit.license && !("file" in item)));
  for (const item of [...cues.builtin, ...music.builtin]) assert.match(item.credit.license, /^(CC0 1\.0|Public domain)$/);
  const chime = cues.builtin.find((item) => item.id === "lib:exam-start-chime");
  assert.ok(chime && chime.group && chime.duration > 1);
  const audio = await call("GET", "/api/media/lib:exam-start-chime");
  assert.equal(audio.status, 200);
  assert.equal(audio.type, "audio/mpeg");
  assert.ok(audio.body.length > 5000);
  assert.equal((await call("DELETE", "/api/media/lib:exam-start-chime")).status, 400);
  assert.equal((await call("GET", "/api/media/lib:not-there")).status, 404);
});

test("built-in cue renders as a clip", async () => {
  const settings = { ...newProject().settings, speechMode: "offline" };
  const segment = createBeep({ mediaId: "lib:ding-dong-soft", fileName: "叮咚 · 柔和", sourceDuration: 2.7, gain: 0 });
  const reply = await call("POST", "/api/clip", { settings, segment, wait: "all" });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const audio = await call("GET", reply.body.url);
  assert.equal(audio.body.subarray(0, 4).toString(), "RIFF");
  const seconds = (audio.body.length - 44) / 2 / 24000;
  assert.ok(seconds > 2 && seconds < 3.2, String(seconds));
  let peak = 0;
  for (let i = 44; i < audio.body.length - 1; i += 2) peak = Math.max(peak, Math.abs(audio.body.readInt16LE(i)));
  assert.ok(peak > 8000, `cue should play at library level, peak ${peak}`);
});

test("background music is mixed under the whole programme and dips under speech", { timeout: 120_000 }, async () => {
  const out = path.join(dataRoot, "bed-exports");
  const base = newProject({ name: "配乐朗读" });
  Object.assign(base.settings, { speechMode: "offline", outputFormat: "wav", normalizeAudio: false, outputName: "配乐朗读", leadingSilence: 3000, trailingSilence: 1500 });
  base.segments = [createSpeech({ speaker: "旁白", voice: "en-US-JennyNeural", text: "The quiet morning settled over the valley, and the river carried the light away.", pauseAfter: 500 })];
  const render = async (project) => {
    const job = await waitJob((await call("POST", "/api/jobs", { project, voices: [], target: { directory: out } })).body.jobId);
    assert.equal(job.status, "done", job.error);
    const buffer = fs.readFileSync(job.savedPath);
    return { job, pcm: Int16Array.from({ length: (buffer.length - 44) >> 1 }, (_, i) => buffer.readInt16LE(44 + i * 2)) };
  };
  const withBed = (bed) => migrateProject({ ...structuredClone(base), settings: { ...base.settings, backgroundMusic: bed } });
  const plain = await render(base);
  const ducked = await render(withBed({ mediaId: "lib:calm-piano", title: "安静钢琴", level: "high", duck: true }));
  const steady = await render(withBed({ mediaId: "lib:calm-piano", title: "安静钢琴", level: "high", duck: false }));
  assert.equal(ducked.pcm.length, plain.pcm.length);
  // Subtracting the dry render leaves only the music.
  const level = (render, from, to) => {
    let sum = 0, n = 0;
    for (let i = Math.floor(from * 24000); i < Math.floor(to * 24000); i += 1) { const d = render.pcm[i] - plain.pcm[i]; sum += d * d; n += 1; }
    return 10 * Math.log10(sum / n + 1e-9);
  };
  const line = plain.job.duration - 1.5 - 0.5; // speech ends here
  assert.ok(level(steady, 0.5, 2.5) > 40, "music is audible in the lead-in");
  assert.ok(Math.abs(level(ducked, 2.2, 2.6) - level(steady, 2.2, 2.6)) < 1, "no dip before speech");
  const dip = level(steady, 3.5, line - 0.2) - level(ducked, 3.5, line - 0.2);
  assert.ok(dip > 5 && dip < 7, `dip under speech ${dip.toFixed(2)} dB`);
  const missing = migrateProject({ ...structuredClone(base), settings: { ...base.settings, backgroundMusic: { mediaId: "lib:gone", title: "旧素材" } } });
  const failed = await waitJob((await call("POST", "/api/jobs", { project: missing, voices: [], target: { directory: out } })).body.jobId);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /背景音乐“旧素材”无法使用/);
});

test("background music loops without a gap", { timeout: 120_000 }, async () => {
  const loop = await fetch(new URL(`/api/media/${encodeURIComponent("lib:news-report")}/loop`, url));
  assert.equal(loop.status, 200);
  assert.equal(loop.headers.get("content-type"), "audio/wav");
  const loopSeconds = ((await loop.arrayBuffer()).byteLength - 44) / 2 / 24000;
  assert.ok(loopSeconds > 18 && loopSeconds < 25, `loop length ${loopSeconds}`);
  // One minute of answer time under a 25-second jingle: the bed repeats twice and must never drop out.
  const project = newProject({ name: "长留白" });
  Object.assign(project.settings, { speechMode: "offline", outputFormat: "wav", normalizeAudio: false, outputName: "长留白", leadingSilence: 0, trailingSilence: 0, backgroundMusic: { mediaId: "lib:news-report", title: "新闻播报", level: "high", duck: true } });
  project.segments = [createSilence({ duration: 60000 })];
  const job = await waitJob((await call("POST", "/api/jobs", { project: migrateProject(project), voices: [], target: { directory: path.join(dataRoot, "loop-exports") } })).body.jobId);
  assert.equal(job.status, "done", job.error);
  const buffer = fs.readFileSync(job.savedPath);
  const samples = (buffer.length - 44) >> 1;
  let quietest = Infinity;
  for (let start = 3 * 24000; start + 6000 <= samples - 4 * 24000; start += 6000) {
    let sum = 0;
    for (let i = start; i < start + 6000; i += 1) { const v = buffer.readInt16LE(44 + i * 2); sum += v * v; }
    quietest = Math.min(quietest, 10 * Math.log10(sum / 6000 + 1e-9));
  }
  assert.ok(quietest > 30, `quietest quarter second ${quietest.toFixed(1)} dB`);
});


test("保存 writes a project file in place; 另存为 needs the Windows dialog", async () => {
  const file = path.join(dataRoot, "工程", "对话.mvsproj");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const content = JSON.stringify({ name: "对话", segments: [] });
  const saved = await call("POST", "/api/system/save-project", { filename: "对话.mvsproj", content, path: file, direct: true });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { supported: true, path: file, direct: true });
  assert.equal(fs.readFileSync(file, "utf8"), content);
  // Only project files, only absolute paths, and only into a folder that still exists.
  for (const target of [path.join(dataRoot, "工程", "notes.txt"), "relative.mvsproj", path.join(dataRoot, "gone", "x.mvsproj")]) {
    const reply = await call("POST", "/api/system/save-project", { filename: "x.mvsproj", content, path: target, direct: true });
    if (process.platform !== "win32") assert.equal(reply.body.supported, false);
    assert.equal(fs.existsSync(target), false);
  }
  const bad = await call("POST", "/api/system/save-project", { filename: "x.mvsproj", content: "not json", path: file, direct: true });
  assert.notEqual(bad.status, 200);
  if (process.platform !== "win32") assert.equal((await call("POST", "/api/system/open-project", {})).body.supported, false);
});
