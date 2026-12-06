import test from "node:test";
import assert from "node:assert/strict";
import { matchesSegment, splitSpeechAt, mergeSpeechPair, ProjectHistory } from "../src/shared/editing.js";
import { newProject, createSpeech, migrateProject } from "../src/shared/project.js";

test("splitting uses a UTF-16 caret, preserves voice and places outer pauses correctly", () => {
  const segment = createSpeech({ text:"开场🎧 收尾", voice:"voiceA", pauseBefore:200, pauseAfter:500 });
  assert.equal(splitSpeechAt(segment, 3), null);
  const [left, right] = splitSpeechAt(segment, 4);
  assert.deepEqual([left.text, right.text], ["开场🎧", "收尾"]);
  assert.deepEqual([left.pauseBefore, left.pauseAfter, right.pauseBefore, right.pauseAfter], [200,0,0,500]);
  assert.equal(left.id, segment.id);
  assert.notEqual(left.id, right.id);
  assert.equal(right.voice, segment.voice);
  assert.equal(splitSpeechAt(segment, segment.text.length), null);
});


test("merge keeps both outer pauses and reports timing and voice changes", () => {
  const first = createSpeech({text:"第一句。", speaker:"甲", voice:"A", pauseBefore:100, pauseAfter:200, repeat:2});
  const next = createSpeech({text:"第二句。", speaker:"乙", voice:"B", pauseBefore:300, pauseAfter:400});
  const merged = mergeSpeechPair(first, next);
  assert.equal(merged.segment.id, first.id);
  assert.equal(merged.segment.text, "第一句。\n第二句。");
  assert.deepEqual([merged.segment.pauseBefore, merged.segment.pauseAfter, merged.segment.repeat], [100, 400, 2]);
  assert.match(merged.changes.join(""), /500 ms.*说话人、声音、重复次数.*整体播放 2 次/);
  assert.equal(first.text, "第一句。");
  assert.equal(mergeSpeechPair(first, {type:"beep"}), null);
  assert.equal(mergeSpeechPair(first, undefined), null);
});

test("matching adjacent speech can merge at a UTF-16 edit point without settings loss", () => {
  const first = createSpeech({text:"Opening 🎧", pauseAfter:0});
  const next = createSpeech({text:" next line", pauseBefore:0});
  const merged = mergeSpeechPair(first, next);
  assert.equal(merged.segment.text, "Opening 🎧\nnext line");
  assert.equal(merged.caret, first.text.length);
  assert.deepEqual(merged.changes, []);
});

test("search handles speakers, titles, text and old segments without a speaker", () => {
  assert.ok(matchesSegment({title:"开场",text:"HELLO"}, "hello"));
  assert.ok(matchesSegment({speaker:"向导"}, "向导"));
  assert.ok(!matchesSegment({type:"beep"}, "旁白"));
});

test("undo coalesces typing, supports redo and discards future edits after branching", () => {
  const p = newProject();
  const initial = p.name;
  const history = new ProjectHistory(p);
  p.name = "A"; history.record(p, "name");
  p.name = "AB"; history.record(p, "name");
  assert.equal(history.step(-1).name, initial);
  assert.equal(history.step(1).name, "AB");
  Object.assign(p, history.step(-1));
  p.segments = []; history.record(p);
  assert.equal(history.step(1), null);
  assert.equal(history.step(-1).segments.length, 2);
});

test("legacy projects default to online while offline projects retain the original role", () => {
  const old = { settings: {defaultVoice:"voiceA"}, segments: [createSpeech({voice:"voiceB"})] };
  assert.equal(migrateProject(old).settings.speechMode, "online");
  old.settings.speechMode = "offline";
  const next = migrateProject(old);
  assert.equal(next.settings.speechMode,"offline");
  assert.equal(next.segments[0].voice,"voiceB");
});

test("a role keeps its own speed, pitch and volume through save and load", async () => {
  const { roleTone } = await import("../src/shared/project.js");
  const project = migrateProject({ segments: [], cast: [
    { name: "男声", voice: "en-US-GuyNeural", rate: -20, volume: 5 },
    { name: "女声", voice: "en-US-JennyNeural" },
    { name: "旁白", voice: "", rate: 999, pitch: "-40", volume: "abc" },
  ] });
  assert.deepEqual(project.cast[0], { name: "男声", voice: "en-US-GuyNeural", rate: -20, volume: 5 });
  assert.deepEqual(project.cast[1], { name: "女声", voice: "en-US-JennyNeural" });
  assert.deepEqual(roleTone(project.cast[2]), { rate: 50, pitch: -30 });
  assert.deepEqual(roleTone(null), {});
  assert.deepEqual(roleTone({ rate: 0 }), { rate: 0 });
});
