// Script operations shared by the editor, the draft composer and the batch bar.
import { cloneSegment, classifySpeaker, createSilence, createBeep, roleTone } from "../shared/project.js";
import { analyzeScript } from "../shared/script-analyzer.js";
import { project, castEntry, addSpeaker, NARRATOR, newLine } from "./store.js";

const STANDARD_LABELS = { male: "男声", female: "女声", narrator: NARRATOR, "speaker-a": "角色 A", "speaker-b": "角色 B" };

/**
 * The writing mode of a line: "reading" (a paragraph of a passage) or "dialogue" (a turn in a conversation).
 * Lines remember it (`flow`), so one script can mix passages and dialogues freely; lines from older
 * projects are judged from the lines around them, then from the script's default.
 */
export function segmentFlow(index, target = project()) {
  const segment = target.segments[index];
  if (!segment || segment.type !== "speech") return "";
  if (segment.flow === "reading" || segment.flow === "dialogue") return segment.flow;
  return lineFlow(index, target) || (target.settings.scriptMode === "reading" ? "reading" : "dialogue");
}

/**
 * Who says a new line written after `index` in `mode`:
 * - reading: the reader of the passage being written (or of the last passage), else the narrator;
 * - dialogue: the other speaker of the conversation under way, else the first speaker of the cast.
 */
export function nextSpeaker(index, target = project(), mode = segmentFlow(index, target) || target.settings.scriptMode) {
  const segments = target.segments;
  let at = index;
  while (at >= 0 && segments[at]?.type !== "speech") at -= 1;
  const last = segments[at];
  const lastFlow = at >= 0 ? segmentFlow(at, target) : "";
  if (mode === "reading") {
    if (last && lastFlow === "reading") return last.speaker;
    for (let i = at - 1; i >= 0; i -= 1) if (segments[i].type === "speech" && segmentFlow(i, target) === "reading") return segments[i].speaker;
    return NARRATOR;
  }
  if (last && lastFlow === "dialogue" && last.speaker !== NARRATOR) return otherTalker(at, last.speaker, target);
  return firstTalker(target);
}

/** "reading", "dialogue" or "" (cannot tell): a guess from the lines before it, for lines that do not say. */
export function lineFlow(index, target = project()) {
  const segments = target.segments;
  const current = segments[index];
  if (!current || current.type !== "speech") return "";
  const before = [];
  for (let i = index - 1; i >= 0 && before.length < 12; i -= 1) {
    const segment = segments[i];
    if (segment.type !== "speech") break;
    before.push(segment.speaker);
  }
  const talkers = new Set([current.speaker, ...before].filter((name) => name && name !== NARRATOR));
  // A narrator's short line ("Text 1.", "Now listen to…") introduces the speakers; a paragraph starts a passage.
  if (current.speaker === NARRATOR) return before[0] === NARRATOR || looksLikeParagraph(current.text) ? "reading" : "";
  if (talkers.size >= 2) return "dialogue";
  // A speaker right after the narrator ("Text 1. / W: …") opens a dialogue.
  if (before[0] === NARRATOR) return "dialogue";
  return before[0] === current.speaker ? "reading" : "";
}

function looksLikeParagraph(text) {
  const value = String(text || "").trim();
  const sentences = (value.match(/[.!?。！？](\s|$)/g) || []).length;
  return value.length >= 80 || (sentences >= 2 && value.length >= 40);
}

function firstTalker(target) {
  return target.cast.find((entry) => entry.name !== NARRATOR)?.name || "女声";
}
function otherTalker(index, speaker, target) {
  const segments = target.segments;
  for (let i = index - 1; i >= 0; i -= 1) {
    const segment = segments[i];
    if (segment.type === "speech" && segment.speaker && segment.speaker !== speaker && segment.speaker !== NARRATOR) return segment.speaker;
  }
  const talkers = target.cast.filter((entry) => entry.name !== NARRATOR);
  if (talkers.length < 2) return speaker === "男声" ? "女声" : "男声";
  const at = talkers.findIndex((entry) => entry.name === speaker);
  return talkers[(at + 1) % talkers.length]?.name || speaker;
}
/**
 * Who says a new line written above `index` in `mode`: it follows the line before it as usual;
 * above the first line, a dialogue turn goes to the other speaker of the line below.
 */
export function speakerAbove(index, target = project(), mode = target.settings.scriptMode) {
  let before = index - 1;
  while (before >= 0 && target.segments[before]?.type !== "speech") before -= 1;
  if (before >= 0 || mode === "reading") return nextSpeaker(index - 1, target, mode);
  let after = index;
  while (after < target.segments.length && target.segments[after]?.type !== "speech") after += 1;
  const below = target.segments[after];
  if (!below || below.speaker === NARRATOR) return firstTalker(target);
  return otherTalker(after, below.speaker, target) || firstTalker(target);
}

export function lastSpeakerBefore(index, target = project()) {
  for (let i = index; i >= 0; i -= 1) if (target.segments[i]?.type === "speech") return target.segments[i].speaker;
  return "";
}

/** A new line in `flow`; a passage paragraph gets the longer pause between paragraphs. */
export function makeLine(speaker, text = "", target = project(), { flow = target.settings.scriptMode === "reading" ? "reading" : "dialogue" } = {}) {
  const entry = castEntry(speaker, target) || addSpeaker(speaker, { texts: [text], target });
  const tone = lineDefaults(target, entry.name);
  return newLine({ speaker: entry.name, voice: entry.voice, text, flow, ...tone, pauseAfter: speaker === NARRATOR || flow === "reading" ? 900 : 650 });
}

/** Speed, pitch and volume for a new line: the role's own settings where it has them, else the script's defaults. */
export function lineDefaults(target = project(), speaker = "") {
  const settings = target.settings;
  const base = { rate: Number(settings.rate) || 0, pitch: Number(settings.pitch) || 0, volume: Number(settings.volume) || 0 };
  return speaker ? { ...base, ...roleTone(castEntry(speaker, target)) } : base;
}
/**
 * Give `segment` to `speaker`. A line still at its old role's speed, pitch and volume takes the new role's;
 * a line someone set by hand keeps its own.
 */
export function reassignSpeaker(segment, entry, target = project()) {
  const before = lineDefaults(target, segment.speaker);
  const after = lineDefaults(target, entry.name);
  for (const key of Object.keys(before)) if ((Number(segment[key]) || 0) === before[key]) segment[key] = after[key];
  segment.speaker = entry.name;
  segment.voice = entry.voice;
}
/** For unitsToSegments: a speaker's own tone settings in `target`. */
export const roleToneIn = (target) => (speaker) => roleTone(castEntry(speaker, target));

/** Recognise a typed prefix such as "W: " or "Tom: " at the start of a line. */
export function speakerPrefix(text, target = project()) {
  const match = /^\s*([\p{L}\p{N}][\p{L}\p{N} ._-]{0,18}?)\s*(?::\s+|：\s*)([\s\S]*)$/u.exec(text);
  if (!match) return null;
  const label = match[1].trim();
  const existing = target.cast.find((entry) => entry.name.toLowerCase() === label.toLowerCase());
  if (existing) return { speaker: existing.name, text: match[2] };
  const kind = classifySpeaker(label);
  if (STANDARD_LABELS[kind] && label.length <= 9) return { speaker: STANDARD_LABELS[kind], text: match[2] };
  return null;
}

// ---- draft text → units -------------------------------------------------------------------
/** Full recognition result (units, speakers, what was skipped and why). */
export function analyzeDraft(text, { mode = "auto", split = "paragraph", count = 6, cleanup = true, include = [], overrides = {}, renames = {}, repeatBlocks = true } = {}) {
  return analyzeScript(text, { mode, split, count, cleanup, include, overrides, renames, repeatBlocks });
}
export function parseDraft(text, options = {}) {
  return analyzeDraft(text, { mode: "dialogue", ...options }).units;
}

function estimate(text) {
  const words = (String(text).match(/[A-Za-z0-9']+/g) || []).length;
  const cjk = (String(text).match(/[㐀-鿿]/g) || []).length;
  return words / 2.55 + cjk / 4.4;
}

// Cue segments for "(beep)" / "(music)" lines; the library can provide nicer defaults.
let cueFactory = { beep: () => createBeep({ title: "提示音" }), music: () => createBeep({ title: "提示音", pattern: "attention" }) };
export function setCueFactory(factory) { cueFactory = { ...cueFactory, ...factory }; }

/** Which recognised unit (and which pass of a "read twice" block) a draft segment came from. */
export const segmentOrigin = new WeakMap();

/** Build segments from recognised units using a pacing preset. `voices` maps speaker → voice. */
export function unitsToSegments(units, { pace = "natural", mode = "dialogue", voices = {}, repeatBlocks = true, rate = 0, pitch = 0, volume = 0, toneFor = null } = {}) {
  const out = [];
  let block = [];
  units.forEach((unit, index) => {
    const next = units[index + 1];
    const blockEnd = !next || next.itemStart;
    if (unit.type === "silence") { const gap = createSilence({ duration: unit.duration || 3000, title: "停顿" }); segmentOrigin.set(gap, { key: unit.key, pass: 0 }); out.push(gap); return; }
    if (unit.type === "beep" || unit.type === "music") { const cue = cueFactory[unit.type](); segmentOrigin.set(cue, { key: unit.key, pass: 0 }); out.push(cue); return; }
    const narrator = unit.speaker === NARRATOR;
    let pauseAfter = mode === "reading" ? 900 : narrator ? 1000 : 600;
    let repeat = 1;
    if (pace === "compact") pauseAfter = narrator ? 700 : 300;
    if (pace === "answer") pauseAfter = 3000;
    if (pace === "shadow" && unit.role !== "heading" && unit.role !== "instruction") { repeat = 2; pauseAfter = Math.round(Math.min(9000, Math.max(1500, estimate(unit.text) * 1000 + 800)) / 100) * 100; }
    if (unit.role === "heading") pauseAfter = Math.max(pauseAfter, mode === "reading" ? 1200 : 1000);
    if (unit.role === "instruction") pauseAfter = unit.wait ? Math.min(60000, unit.wait * 1000) : Math.max(pauseAfter, 1500);
    if (unit.role === "question") pauseAfter = Math.max(pauseAfter, 10000);
    if (blockEnd && next && pace !== "answer" && pace !== "shadow") pauseAfter = Math.max(pauseAfter, 1500);
    if (blockEnd && unit.blockGap) pauseAfter = Math.max(pauseAfter, unit.blockGap);
    const segment = newLine({ speaker: unit.speaker, voice: voices[unit.speaker] || "", text: unit.text, pauseAfter, repeat, rate, pitch, volume, ...(toneFor ? toneFor(unit.speaker) : null), flow: mode === "reading" ? "reading" : "dialogue", title: "" });
    segmentOrigin.set(segment, { key: unit.key, pass: 0 });
    out.push(segment);
    if (repeatBlocks && unit.repeatBlock > 1) block.push(segment);
    if (blockEnd && block.length) {
      // "读两遍": the whole conversation again after a short gap, as exam audio does.
      const gapAfter = segment.pauseAfter;
      segment.pauseAfter = Math.max(2500, Math.min(gapAfter, 4000));
      for (let pass = 1; pass < unit.repeatBlock; pass += 1) {
        const copies = block.map((item) => { const copy = { ...cloneSegment(item), title: "" }; segmentOrigin.set(copy, { key: segmentOrigin.get(item)?.key, pass }); return copy; });
        copies.at(-1).pauseAfter = pass === unit.repeatBlock - 1 ? gapAfter : segment.pauseAfter;
        out.push(...copies);
      }
      block = [];
    }
  });
  return out;
}

export function duplicateSegments(segments) {
  return segments.map((segment) => ({ ...cloneSegment(segment), title: segment.title || "" }));
}

export function joinText(left, right) {
  left = String(left || "").replace(/\s+$/, "");
  right = String(right || "").replace(/^\s+/, "");
  if (!left || !right) return left + right;
  const tight = /[\u3400-\u9fff，。！？；：(\[“‘]$/.test(left) || /^[\u3400-\u9fff,.!?;:)\]”’'，。！？；：]/.test(right);
  return left + (tight ? "" : " ") + right;
}

/**
 * The listening transcript (听力原文) as plain text: one line per spoken sentence, "W: …" / "M: …" for the
 * standard English talkers, the role name otherwise, and reading paragraphs without a label. Cues and music
 * start a new block; pauses and replays are left out. Disabled lines are skipped.
 */
export function buildTranscript(target = project(), { title = true } = {}) {
  const blocks = [];
  let block = [];
  let lastFlow = "";
  const flush = () => { if (block.length) blocks.push(block); block = []; };
  target.segments.forEach((segment, index) => {
    if (segment.enabled === false) return;
    if (segment.type === "beep" || segment.type === "music") { flush(); lastFlow = ""; return; }
    if (segment.type !== "speech") return;
    const text = String(segment.text || "").replace(/\s*\n\s*/g, " ").trim();
    if (!text) return;
    const flow = segmentFlow(index, target);
    if (lastFlow && flow !== lastFlow) flush();
    lastFlow = flow;
    const name = String(segment.speaker || "").trim();
    if (flow === "reading" || !name || name === NARRATOR) { block.push(text); return; }
    const latin = !/[㐀-鿿]/.test(text);
    const label = latin && name === "女声" ? "W" : latin && name === "男声" ? "M" : name;
    block.push(/[㐀-鿿]/.test(label) ? `${label}：${text}` : `${label}: ${text}`);
  });
  flush();
  const body = blocks.map((lines) => lines.join("\n")).join("\n\n");
  // A name the app made up (untitled, or the first line cut short with "…") is not worth printing as a title.
  const name = String(target.name || "").trim();
  const first = target.segments.find((segment) => segment.type === "speech" && String(segment.text || "").trim());
  const stem = name.replace(/(…|\.\.\.)$/, "").trim();
  const madeUp = !name || /^未命名/.test(name) || /(…|\.\.\.)$/.test(name) || Boolean(first && stem && String(first.text).trim().startsWith(stem));
  return title && !madeUp ? `${name}\n\n${body}` : body;
}

/** Replace `find` in `text`; returns the new text and how many places changed. */
export function replaceText(text, find, replacement, { matchCase = true, wholeWord = false } = {}) {
  if (!find) return { text, count: 0 };
  const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Whole word only makes sense at Latin letter/digit edges; Chinese has no spaces between words.
  const pattern = wholeWord ? `(?<![A-Za-z0-9'])${escaped}(?![A-Za-z0-9'])` : escaped;
  let count = 0;
  const next = String(text).replace(new RegExp(pattern, matchCase ? "g" : "gi"), () => { count += 1; return replacement; });
  return { text: next, count };
}
