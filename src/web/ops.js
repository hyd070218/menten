// Script operations shared by the editor, the draft composer and the batch bar.
import { parseListeningScript, splitImportedText, splitTextIntoCount, cloneSegment, classifySpeaker } from "../shared/project.js";
import { project, castEntry, addSpeaker, NARRATOR, newLine } from "./store.js";

const STANDARD_LABELS = { male: "男声", female: "女声", narrator: NARRATOR, "speaker-a": "角色 A", "speaker-b": "角色 B" };

/** Which speaker should say the line after `index`? Dialogue alternates; reading keeps the voice. */
export function nextSpeaker(index, target = project()) {
  const segments = target.segments;
  const current = segments[index];
  const speaker = current?.type === "speech" ? current.speaker : lastSpeakerBefore(index, target);
  if (!speaker) return target.cast[0]?.name || NARRATOR;
  if (target.settings.scriptMode === "reading") return speaker;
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

export function makeLine(speaker, text = "", target = project()) {
  const entry = castEntry(speaker, target) || addSpeaker(speaker, { texts: [text], target });
  const reading = target.settings.scriptMode === "reading";
  return newLine({ speaker: entry.name, voice: entry.voice, text, pauseAfter: speaker === NARRATOR || reading ? 900 : 650 });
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
export function parseDraft(text, { mode = "dialogue", split = "paragraph", count = 6 } = {}) {
  const source = String(text || "").trim();
  if (!source) return [];
  if (mode === "reading") {
    const parts = split === "count" ? splitTextIntoCount(source, count) : splitImportedText(source, split === "line" ? "line" : split === "sentence" ? "sentence" : "paragraph");
    return parts.map((part, index) => ({ speaker: NARRATOR, text: part.replace(/[\t ]*\n[\t ]*/g, split === "count" || split === "line" ? " " : " ").trim(), itemStart: index === 0 }));
  }
  const explicit = source.split("\n").some((line) => {
    const m = /^\s*([^:：]{1,32})\s*[:：]/.exec(line);
    return m && classifySpeaker(m[1]);
  });
  const units = parseListeningScript(source, { mode: explicit ? "smart" : "alternate", alternateRoles: !explicit, skipPureNumber: true });
  return units.map((unit) => ({ speaker: STANDARD_LABELS[unit.speaker] || unit.speakerLabel || NARRATOR, text: unit.text, itemStart: unit.itemStart }));
}

function estimate(text) {
  const words = (String(text).match(/[A-Za-z0-9']+/g) || []).length;
  const cjk = (String(text).match(/[㐀-鿿]/g) || []).length;
  return words / 2.55 + cjk / 4.4;
}

/** Build speech segments from parsed units using a pacing preset. `voices` maps speaker → voice. */
export function unitsToSegments(units, { pace = "natural", mode = "dialogue", voices = {} } = {}) {
  return units.map((unit, index) => {
    const next = units[index + 1];
    const blockEnd = !next || next.itemStart;
    const narrator = unit.speaker === NARRATOR;
    let pauseAfter = mode === "reading" ? 900 : narrator ? 1000 : 600;
    let repeat = 1;
    if (pace === "compact") pauseAfter = narrator ? 700 : 300;
    if (pace === "answer") pauseAfter = 3000;
    if (pace === "shadow") { repeat = 2; pauseAfter = Math.round(Math.min(9000, Math.max(1500, estimate(unit.text) * 1000 + 800)) / 100) * 100; }
    if (blockEnd && next && pace !== "answer" && pace !== "shadow") pauseAfter = Math.max(pauseAfter, 1500);
    return newLine({ speaker: unit.speaker, voice: voices[unit.speaker] || "", text: unit.text, pauseAfter, repeat, title: "" });
  });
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
