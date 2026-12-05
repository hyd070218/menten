import test from "node:test";
import assert from "node:assert/strict";
import { normalizeVoice, safeFilename } from "../src/shared/ssml.js";
import { createSpeech, createBeep, createMusic, newProject, migrateProject, splitImportedText, splitTextIntoCount, estimateProjectSeconds, parseListeningScript } from "../src/shared/project.js";
import { BEEP_PRESETS, beepSequence, beepPatternPcm } from "../src/shared/beeps.js";
import { localeParts, localeLabel, voiceLabel, voicePersonName } from "../src/shared/voices.js";
import { detectTextLanguage, dominantProjectLanguage, voiceMatchesLanguage } from "../src/shared/language.js";

test("voice normalization and concise Chinese labels", () => {
  const voice = normalizeVoice({ ShortName: "en-US-AvaMultilingualNeural", LocalName: "Microsoft Ava Online (Natural)", Locale: "en-US", Gender: "Female", WordsPerMinute: "190" });
  assert.equal(voice.shortName, "en-US-AvaMultilingualNeural");
  assert.equal(voice.gender, "Female");
  assert.equal(voice.wordsPerMinute, 190);
  assert.equal(localeLabel("en-US"), "英语（美国）");
  assert.equal(voicePersonName(voice), "Ava·多语言");
  assert.equal(voiceLabel(voice), "英语（美国） · Ava·多语言（女）");
  const chinese = normalizeVoice({ ShortName: "zh-CN-XiaoxiaoNeural", FriendlyName: "Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)", Locale: "zh-CN", Gender: "Female" });
  assert.equal(voiceLabel(chinese), "中文（中国大陆） · 晓晓（女）");
});


test("BCP-47 script subtags do not crash voice localization", () => {
  assert.deepEqual(localeParts("zh-Hans-CN"), { language: "zh", script: "Hans", region: "CN" });
  assert.deepEqual(localeParts("sr-Cyrl-RS"), { language: "sr", script: "Cyrl", region: "RS" });
  assert.deepEqual(localeParts("az-Latn-AZ"), { language: "az", script: "Latn", region: "AZ" });
  assert.equal(localeLabel("zh-Hans-CN"), "中文（中国大陆）");
  assert.doesNotThrow(() => localeLabel("sr-Cyrl-RS"));
  assert.doesNotThrow(() => localeLabel("az-Latn-AZ"));
  assert.doesNotThrow(() => localeLabel("bad_locale_value"));
});

test("beep presets generate valid tone sequences and PCM", () => {
  assert.ok(Object.keys(BEEP_PRESETS).length >= 7);
  const sequence = beepSequence("double", 620, 880);
  assert.equal(sequence.length, 2);
  const pcm = beepPatternPcm("countdown", 1450, 760, -12, 24000);
  assert.ok(pcm.length > 24000);
  assert.ok(pcm.some((value) => value !== 0));
});

test("project migration preserves speech, beep and music", () => {
  const parts = splitImportedText("First paragraph.\n\nSecond paragraph.", "paragraph");
  assert.deepEqual(parts, ["First paragraph.", "Second paragraph."]);
  const project = newProject();
  project.segments = [
    createSpeech({ text: "This is a short sentence.", pauseAfter: 1000 }),
    createBeep({ pattern: "double", duration: 620 }),
    createMusic({ mediaId: "0123456789abcdef01234567", fileName: "intro.mp3", sourceDuration: 12.5, trimStart: 2, trimDuration: 4 }),
  ];
  assert.ok(estimateProjectSeconds(project) > 6);
  const migrated = migrateProject(JSON.parse(JSON.stringify(project)));
  assert.equal(migrated.segments.length, 3);
  assert.equal(migrated.segments[2].type, "music");
  assert.match(migrated.schema, /v3/);
  assert.equal(migrated.settings.speechQuality, "ultra");
  assert.equal(migrated.settings.engine, "edge");
  assert.equal(migrated.settings.defaultVoiceGroup, "all");
  assert.equal(safeFilename("bad:name?.mp3"), "bad_name_.mp3");
});



test("master speech quality survives project migration", () => {
  const project = newProject();
  project.settings.speechQuality = "master";
  const migrated = migrateProject(JSON.parse(JSON.stringify(project)));
  assert.equal(migrated.settings.speechQuality, "master");
});

test("document text can be split into an approximate requested segment count", () => {
  const parts = splitTextIntoCount("First sentence. Second sentence. Third sentence. Fourth sentence.", 3);
  assert.ok(parts.length >= 2 && parts.length <= 3);
  assert.equal(parts.join(" ").replace(/\s+/g, " ").trim(), "First sentence. Second sentence. Third sentence. Fourth sentence.");
});

test("document splitter honors requested count for one unpunctuated long paragraph", () => {
  const source = "这是一个没有句号但是很长的连续文本".repeat(30);
  const parts = splitTextIntoCount(source, 10);
  assert.equal(parts.length, 10);
  assert.equal(parts.join(""), source);
});

test("document splitter returns exact requested count when enough sentences exist", () => {
  const source = Array.from({ length: 25 }, (_, index) => `Sentence ${index + 1}.`).join(" ");
  const parts = splitTextIntoCount(source, 7);
  assert.equal(parts.length, 7);
  assert.ok(parts.every((part) => part.length > 0));
});


test("smart listening importer recognizes tagged and named speakers", () => {
  const units = parseListeningScript("Narrator: Listen carefully.\nW: Hello.\nM: Hi.\n\nAlice: Nice to meet you.\nBob: Me too.", { mode: "smart", skipPureNumber: true });
  assert.equal(units.length, 5);
  assert.equal(units[0].speaker, "narrator");
  assert.equal(units[1].speaker, "female");
  assert.equal(units[2].speaker, "male");
  assert.equal(units[3].speaker, "named:alice");
  assert.equal(units[4].speaker, "named:bob");
});

test("smart listening importer alternates untagged dialogue and skips pure question numbers", () => {
  const units = parseListeningScript("1.\nGood morning.\nGood morning.\nHow are you?", { mode: "alternate", alternateRoles: true, skipPureNumber: true });
  assert.equal(units.length, 3);
  assert.deepEqual(units.map((unit) => unit.speaker), ["male", "female", "male"]);
});


test("automatic language detection distinguishes Chinese and English and uses project majority", () => {
  assert.equal(detectTextLanguage("欢迎使用语音合成工作台。今天我们学习英语听力。 ").code, "zh");
  assert.equal(detectTextLanguage("Welcome to the listening comprehension test.").code, "en");
  const dominant = dominantProjectLanguage([
    createSpeech({ text: "Hello, this is the first paragraph." }),
    createSpeech({ text: "Please listen carefully and answer the questions." }),
    createSpeech({ text: "短句。" }),
  ]);
  assert.equal(dominant.code, "en");
  assert.equal(voiceMatchesLanguage({ locale: "en-US" }, "en"), true);
  assert.equal(voiceMatchesLanguage({ locale: "zh-CN" }, "en"), false);
});
