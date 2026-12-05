// Script operations shared by the editor, the draft composer and the batch bar.
import { cloneSegment, classifySpeaker, createSilence, createBeep } from "../shared/project.js";
import { analyzeScript } from "../shared/script-analyzer.js";
import { project, castEntry, addSpeaker, NARRATOR, newLine } from "./store.js";

const STANDARD_LABELS = { male: "男声", female: "女声", narrator: NARRATOR, "speaker-a": "角色 A", "speaker-b": "角色 B" };

/**
 * Which speaker should say the line after `index`? Decided by the lines around it, so one script can mix
 * read passages and dialogues:
 * - a passage (the same voice for the previous lines of this section) keeps its reader;
 * - a dialogue (two or more people talking in this section) alternates;
 * - with nothing to go on, the script's default ("听力对话" alternates, so a narrator's "Text 1" is followed
 *   by the speakers; "文章朗读" keeps the voice).
 * A section ends at a pause, cue or music, as sections in a listening test do.
 */
export function nextSpeaker(index, target = project()) {
  const segments = target.segments;
  const current = segments[index];
  const speaker = current?.type === "speech" ? current.speaker : lastSpeakerBefore(index, target);
  if (!speaker) return target.cast[0]?.name || NARRATOR;
  const flow = lineFlow(index, target);
  if (flow === "reading") return speaker;
  if (flow !== "dialogue" && target.settings.scriptMode === "reading") return speaker;
  return otherTalker(index, speaker, target);
}

/** "reading", "dialogue" or "" (cannot tell) for the line at `index`, from the lines before it in its section. */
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

/** Is the line after `index` a passage paragraph (longer pause) rather than a dialogue turn? */
export function continuesReading(index, target = project()) {
  const flow = lineFlow(index, target);
  return flow === "reading" || (flow !== "dialogue" && target.settings.scriptMode === "reading");
}

function looksLikeParagraph(text) {
  const value = String(text || "").trim();
  const sentences = (value.match(/[.!?。！？](\s|$)/g) || []).length;
  return value.length >= 80 || (sentences >= 2 && value.length >= 40);
}

function otherTalker(index, speaker, target) {
  const segments = target.segments;
  for (let i = index - 1; i >= 0; i -= 1) {
    const segment = segments[i];
    if (segment.type === "speech" && segment.speaker && segment.speaker !== speaker && segment.speaker !== NARRATOR) return segment.speaker;
  }
  const talkers = target.cast.filter((entry) => entry.name !== NARRATOR);
  const pool = talkers.length >= 2 ? talkers : target.cast;
  const at = pool.findIndex((entry) => entry.name === speaker);
  return pool[(at + 1) % pool.length]?.name || speaker;
}
export function lastSpeakerBefore(index, target = project()) {
  for (let i = index; i >= 0; i -= 1) if (target.segments[i]?.type === "speech") return target.segments[i].speaker;
  return "";
}

/** A new line; `reading` (a passage rather than a dialogue turn) gets the longer pause between paragraphs. */
export function makeLine(speaker, text = "", target = project(), { reading = target.settings.scriptMode === "reading" } = {}) {
  const entry = castEntry(speaker, target) || addSpeaker(speaker, { texts: [text], target });
  return newLine({ speaker: entry.name, voice: entry.voice, text, rate: Number(target.settings.rate) || 0, pauseAfter: speaker === NARRATOR || reading ? 900 : 650 });
}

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
export function unitsToSegments(units, { pace = "natural", mode = "dialogue", voices = {}, repeatBlocks = true, rate = 0 } = {}) {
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
    const segment = newLine({ speaker: unit.speaker, voice: voices[unit.speaker] || "", text: unit.text, pauseAfter, repeat, rate, title: "" });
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
