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
const { startServer, VERSION } = await import("../src/windows/server.js");
const { newProject, createSpeech, createSilence, createBeep } = await import("../src/shared/project.js");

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
