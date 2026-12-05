import test from "node:test";
import assert from "node:assert/strict";
import { nextSpeaker, lineFlow, segmentFlow, makeLine } from "../src/web/ops.js";
import { newProject, createSpeech, createSilence, migrateProject } from "../src/shared/project.js";

const NARRATOR = "旁白";
function script(lines, mode = "dialogue") {
  const target = newProject({ segments: [] });
  target.settings.scriptMode = mode;
  target.cast = [{ name: "女声", voice: "" }, { name: "男声", voice: "" }, { name: NARRATOR, voice: "" }];
  target.segments = lines.map((line) => (line === "|" ? createSilence() : createSpeech({ speaker: line[0], text: line[1] || "Hello." })));
  return target;
}
const last = (target) => target.segments.length - 1;

test("a dialogue alternates in either default mode", () => {
  for (const mode of ["dialogue", "reading"]) {
    const target = script([["女声"], ["男声"], ["女声"]], mode);
    assert.equal(lineFlow(last(target), target), "dialogue");
    assert.equal(nextSpeaker(last(target), target), "男声", mode);
  }
});

test("a narrated passage keeps its reader inside a dialogue script", () => {
  const passage = "Many students find it hard to plan their time. Here are some ideas that can help you.";
  const target = script([["女声"], ["男声"], "|", [NARRATOR, passage]]);
  assert.equal(lineFlow(last(target), target), "reading");
  assert.equal(nextSpeaker(last(target), target), NARRATOR);
  assert.equal(segmentFlow(last(target), target), "reading");
});

test("a narrator's short intro is followed by the speakers in a dialogue script", () => {
  const target = script([[NARRATOR, "Text 1."]]);
  assert.equal(nextSpeaker(last(target), target), "女声");
  const reading = script([[NARRATOR, "Text 1."]], "reading");
  assert.equal(nextSpeaker(last(reading), reading), NARRATOR);
});

test("a speaker right after narration opens a dialogue, even in a reading script", () => {
  const target = script([[NARRATOR, "Now listen to a conversation."], ["女声"]], "reading");
  assert.equal(lineFlow(last(target), target), "dialogue");
  assert.equal(nextSpeaker(last(target), target), "男声");
});

test("one person reading two paragraphs in a row keeps reading; sections end at pauses and cues", () => {
  const target = script([["男声"], ["女声"], "|", ["女声"], ["女声"]]);
  assert.equal(lineFlow(last(target), target), "reading");
  assert.equal(nextSpeaker(last(target), target), "女声");
});

test("the script's default speed is kept and clamped", () => {
  assert.equal(migrateProject({ settings: { rate: -20 }, segments: [] }).settings.rate, -20);
  assert.equal(migrateProject({ settings: { rate: 400 }, segments: [] }).settings.rate, 50);
  assert.equal(migrateProject({ segments: [] }).settings.rate, 0);
});

test("lines remember their writing mode, and the chosen mode decides who says the next line", () => {
  const target = script([["女声"], ["男声"]]);
  target.segments.forEach((segment) => { segment.flow = "dialogue"; });
  // Switching to reading after a dialogue starts a passage read by the narrator…
  assert.equal(nextSpeaker(last(target), target, "reading"), NARRATOR);
  const paragraph = makeLine(NARRATOR, "", target, { flow: "reading" });
  assert.equal(paragraph.flow, "reading");
  assert.equal(paragraph.pauseAfter, 900);
  target.segments.push(paragraph);
  // …which goes on with the same reader, and switching back opens a dialogue with the first speaker.
  assert.equal(nextSpeaker(last(target), target), NARRATOR);
  assert.equal(nextSpeaker(last(target), target, "dialogue"), "女声");
  // A passage read by someone other than the narrator keeps that reader.
  const reader = script([["男声", "A long time ago, there was a small village by the sea."]], "reading");
  reader.segments[0].flow = "reading";
  assert.equal(nextSpeaker(0, reader, "reading"), "男声");
});

test("new lines take the script's default speed, pitch and volume", () => {
  const target = script([["女声"]]);
  Object.assign(target.settings, { rate: -20, pitch: 10, volume: -15 });
  const line = makeLine("男声", "", target, { flow: "dialogue" });
  assert.deepEqual([line.rate, line.pitch, line.volume, line.flow, line.pauseAfter], [-20, 10, -15, "dialogue", 650]);
});

test("transcript: W/M labels, unlabelled reading, blocks split at cues", async () => {
  const { buildTranscript } = await import("../src/web/ops.js");
  const p = {
    name: "Unit 3",
    settings: { scriptMode: "dialogue" },
    cast: [],
    segments: [
      { id: "a", type: "speech", speaker: "旁白", flow: "reading", text: "Many students find it hard." },
      { id: "b", type: "speech", speaker: "旁白", flow: "reading", text: "Here are some ideas." },
      { id: "c", type: "beep" },
      { id: "d", type: "speech", speaker: "女声", flow: "dialogue", text: "Hi Tom." },
      { id: "e", type: "silence", duration: 3000 },
      { id: "f", type: "speech", speaker: "男声", flow: "dialogue", text: "Hi.\nHow are you?" },
      { id: "g", type: "speech", speaker: "男声", flow: "dialogue", text: "Off", enabled: false },
      { id: "h", type: "speech", speaker: "旁白", flow: "reading", text: "听下面一段对话。" },
    ],
  };
  assert.equal(buildTranscript(p), "Unit 3\n\nMany students find it hard.\nHere are some ideas.\n\nW: Hi Tom.\nM: Hi. How are you?\n\n听下面一段对话。");
  assert.equal(buildTranscript(p, { title: false }).startsWith("Many"), true);
  assert.equal(buildTranscript({ ...p, name: "Hi Tom. Did you finish the history…" }).startsWith("Many"), true);
  assert.equal(buildTranscript({ ...p, name: "Many students find it hard." }).startsWith("Many students find it hard.\nHere"), true);
});

test("replace: whole word and case options", async () => {
  const { replaceText } = await import("../src/web/ops.js");
  assert.deepEqual(replaceText("Tom met Tommy. tom!", "Tom", "Jack", { wholeWord: true }), { text: "Jack met Tommy. tom!", count: 1 });
  assert.deepEqual(replaceText("Tom met Tommy. tom!", "Tom", "Jack", { wholeWord: true, matchCase: false }), { text: "Jack met Tommy. Jack!", count: 2 });
  assert.deepEqual(replaceText("Tom met Tommy.", "Tom", "Jack"), { text: "Jack met Jackmy.", count: 2 });
  assert.deepEqual(replaceText("a.b a.b", "a.b", "x"), { text: "x x", count: 2 });
  assert.deepEqual(replaceText("图书馆在图书馆旁边", "图书馆", "博物馆", { wholeWord: true }), { text: "博物馆在博物馆旁边", count: 2 });
});
