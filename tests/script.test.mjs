import test from "node:test";
import assert from "node:assert/strict";
import { parseDraft, unitsToSegments, nextSpeaker, speakerPrefix, joinText, makeLine } from "../src/web/ops.js";
import { ensureCast, blankProject } from "../src/web/store.js";
import { suggestVoice, guessGender } from "../src/web/voice-model.js";
import { migrateProject, createSpeech } from "../src/shared/project.js";

const dialogue = (lines, mode = "dialogue") => {
  const project = blankProject(mode, "us");
  project.cast = [{ name: "女声", voice: "en-US-JennyNeural" }, { name: "男声", voice: "en-US-GuyNeural" }];
  project.segments = lines.map(([speaker, text]) => createSpeech({ speaker, text, voice: project.cast.find((c) => c.name === speaker)?.voice || "" }));
  return project;
};

test("tagged dialogue is split into lines with speakers", () => {
  const units = parseDraft("W: Hi Tom.\nM: Hi Lisa!\nW: Ready?\n\nNarrator: Now listen to the next one.\nMary: Hello.\nJohn: Morning.");
  assert.deepEqual(units.map((unit) => unit.speaker), ["女声", "男声", "女声", "旁白", "Mary", "John"]);
  assert.equal(units[0].text, "Hi Tom.");
  assert.equal(units.length, 6);
});

test("untagged dialogue alternates two speakers", () => {
  const units = parseDraft("Good morning.\nMorning! How are you?\nFine, thanks.");
  assert.equal(units.length, 3);
  assert.notEqual(units[0].speaker, units[1].speaker);
  assert.equal(units[0].speaker, units[2].speaker);
});

test("reading mode splits paragraphs, lines, sentences and a fixed count", () => {
  const text = "First paragraph one. Still first.\n\nSecond paragraph.\nSecond line.\n\nThird.";
  assert.equal(parseDraft(text, { mode: "reading", split: "blank" }).length, 3);
  assert.equal(parseDraft(text, { mode: "reading", split: "paragraph" }).length, 4);
  assert.equal(parseDraft(text, { mode: "reading", split: "line" }).length, 4);
  assert.equal(parseDraft(text, { mode: "reading", split: "sentence" }).length, 5);
  assert.equal(parseDraft(text, { mode: "reading", split: "count", count: 2 }).length, 2);
  assert.ok(parseDraft(text, { mode: "reading" }).every((unit) => unit.speaker === "旁白"));
});

test("pacing presets set pauses and repeats", () => {
  const units = parseDraft("W: One.\nM: Two two two two two two two two.");
  const natural = unitsToSegments(units, { pace: "natural" });
  assert.equal(natural[0].pauseAfter, 600);
  const answer = unitsToSegments(units, { pace: "answer" });
  assert.ok(answer.every((segment) => segment.pauseAfter === 3000));
  const shadow = unitsToSegments(units, { pace: "shadow" });
  assert.ok(shadow.every((segment) => segment.repeat === 2 && segment.pauseAfter >= 1500));
  assert.ok(shadow[1].pauseAfter > shadow[0].pauseAfter);
});

test("Enter continues the conversation with the other speaker; reading keeps the reader", () => {
  const project = dialogue([["女声", "Hi."], ["男声", "Hello."], ["女声", "How are you?"]]);
  assert.equal(nextSpeaker(2, project), "男声");
  assert.equal(nextSpeaker(1, project), "女声");
  // The reading default no longer overrides a dialogue that is already under way…
  project.settings.scriptMode = "reading";
  assert.equal(nextSpeaker(2, project), "男声");
  // …but a lone reader keeps reading.
  const reading = dialogue([["女声", "Once upon a time."]]);
  reading.settings.scriptMode = "reading";
  assert.equal(nextSpeaker(0, reading), "女声");
  const line = makeLine("男声", "", project);
  assert.equal(line.voice, "en-US-GuyNeural");
});

test("typed speaker prefixes are recognised only for known labels", () => {
  const project = dialogue([["女声", "Hi."]]);
  assert.deepEqual(speakerPrefix("W: Hello", project), { speaker: "女声", text: "Hello" });
  assert.deepEqual(speakerPrefix("男：你好", project), { speaker: "男声", text: "你好" });
  assert.equal(speakerPrefix("Note: bring a pen", project), null);
  project.cast.push({ name: "Tom", voice: "en-US-BrianNeural" });
  assert.deepEqual(speakerPrefix("tom: Thanks", project), { speaker: "Tom", text: "Thanks" });
});

test("merging keeps punctuation tight and spaces words", () => {
  assert.equal(joinText("Do you want to go", "? Sure."), "Do you want to go? Sure.");
  assert.equal(joinText("Hello", "world"), "Hello world");
  assert.equal(joinText("你好，", "世界"), "你好，世界");
});

test("3.x projects without speakers get a cast named after their voices", () => {
  const legacy = migrateProject({
    name: "old", settings: { speechQuality: "master" },
    segments: [
      { type: "speech", speaker: "", voice: "en-US-AriaNeural", text: "Excuse me." },
      { type: "speech", speaker: "旁白", voice: "zh-CN-XiaoxiaoNeural", text: "下面播放对话。" },
      { type: "beep", pattern: "double" },
      { type: "speech", speaker: "", voice: "en-US-AriaNeural", text: "Thanks." },
    ],
  });
  ensureCast(legacy);
  assert.deepEqual(legacy.cast.map((entry) => entry.name), ["Aria", "旁白"]);
  assert.equal(legacy.segments[3].speaker, "Aria");
  assert.equal(legacy.settings.sampleRate, 48000);
  const reloaded = migrateProject(JSON.parse(JSON.stringify(legacy)));
  assert.deepEqual(reloaded.cast, legacy.cast);
});

test("voice suggestions follow the label, accent and avoid repeats", () => {
  assert.equal(guessGender("Mary"), "Female");
  assert.equal(guessGender("Mr. Brown"), "Male");
  assert.equal(guessGender("W"), "Female");
  const first = suggestVoice({ label: "女声", language: "en", accent: "us" });
  assert.match(first, /^en-US-/);
  const second = suggestVoice({ label: "Lisa", language: "en", accent: "us", used: new Set([first]) });
  assert.notEqual(second, first);
  assert.match(suggestVoice({ label: "Tom", language: "en", accent: "gb" }), /^en-GB-/);
  assert.match(suggestVoice({ label: "旁白", language: "zh" }), /^zh-CN-/);
});
