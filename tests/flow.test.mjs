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
