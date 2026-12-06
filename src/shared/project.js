const uid = () => globalThis.crypto?.randomUUID?.() || `seg-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const DEFAULT_SETTINGS = Object.freeze({
  engine: "edge",
  speechMode: "online",
  defaultVoice: "",
  defaultVoiceGroup: "all",
  outputName: "听力音频",
  outputFormat: "mp3",
  mp3Bitrate: 192,
  speechQuality: "ultra",
  synthesisConcurrency: 4,
  leadingSilence: 800,
  trailingSilence: 1000,
  normalizeAudio: true,
  sampleRate: 0,
  scriptMode: "dialogue",
  rate: 0,
  pitch: 0,
  volume: 0,
  accent: "us",
  backgroundMusic: null,
});

/** Background music bed mixed under the whole programme (mainly for reading scripts). */
export const BED_LEVELS = Object.freeze({ low: { label: "轻", lufs: -38 }, medium: { label: "适中", lufs: -33 }, high: { label: "明显", lufs: -28 } });
export const BED_DUCK_DB = 6;
export const BED_RAMP = Object.freeze({ down: 0.3, up: 0.6, bridge: 1.2 });
/** Speech regions the bed ducks under: lines closer than `bridge` seconds are merged so the music does not pump. */
export function duckRegions(timeline, bridge = BED_RAMP.bridge) {
  const regions = [];
  for (const cue of [...timeline].sort((a, b) => a.start - b.start)) {
    const last = regions.at(-1);
    if (last && cue.start - last.end < bridge) last.end = Math.max(last.end, cue.end);
    else regions.push({ start: cue.start, end: cue.end });
  }
  return regions;
}
export function normalizeBed(bed) {
  if (!bed || typeof bed !== "object" || !String(bed.mediaId || "").trim()) return null;
  return {
    mediaId: String(bed.mediaId).trim().slice(0, 64),
    title: String(bed.title || "背景音乐").slice(0, 80),
    level: Object.hasOwn(BED_LEVELS, bed.level) ? bed.level : "medium",
    duck: bed.duck !== false,
    loudness: Number.isFinite(Number(bed.loudness)) && Number(bed.loudness) < 0 ? Number(bed.loudness) : null,
  };
}
/** Gain (dB) that puts a bed of the given integrated loudness at the chosen level. Unknown files are treated as loud masters. */
export function bedGainDb(bed, measured = bed?.loudness) {
  const loudness = Number.isFinite(Number(measured)) && Number(measured) < 0 ? Number(measured) : -14;
  return Math.max(-50, Math.min(12, (BED_LEVELS[bed?.level] || BED_LEVELS.medium).lufs - loudness));
}

export function createSpeech(overrides = {}) {
  return {
    id: uid(), type: "speech", title: "语音段", speaker: "", text: "",
    voice: "", rate: 0, pitch: 0, volume: 0, pauseBefore: 0, pauseAfter: 800,
    repeat: 1, enabled: true, advancedOpen: false, ...overrides,
  };
}

export function createSilence(overrides = {}) {
  return { id: uid(), type: "silence", title: "静音", duration: 1500, repeat: 1, enabled: true, ...overrides };
}

export function createBeep(overrides = {}) {
  return {
    id: uid(), type: "beep", title: "提示音", pattern: "classic", duration: 420, frequency: 880, gain: -12,
    mediaId: "", fileName: "", sourceDuration: 0, trimStart: 0, trimDuration: 0, fadeIn: 0, fadeOut: 0,
    repeat: 1, enabled: true, ...overrides,
  };
}

export function createMusic(overrides = {}) {
  return {
    id: uid(), type: "music", title: "音乐片段", mediaId: "", fileName: "", mime: "audio/mpeg", size: 0,
    sourceDuration: 0, trimStart: 0, trimDuration: 0, gain: 0, fadeIn: 0, fadeOut: 0,
    repeat: 1, enabled: true, ...overrides,
  };
}

export function newProject(overrides = {}) {
  const now = new Date().toISOString();
  return {
    schema: "microsoft-voice-studio/v3",
    id: uid(),
    name: "未命名听力工程",
    createdAt: now,
    updatedAt: now,
    settings: { ...DEFAULT_SETTINGS },
    segments: [
      createSpeech({ title: "开场", text: "Welcome to the listening test. The test is about to begin.", pauseAfter: 1200 }),
      createSpeech({ title: "正文示例", text: "Please replace this sample with your own listening material.", pauseAfter: 900 }),
    ],
    ...overrides,
  };
}

export function cloneSegment(segment) {
  return { ...structuredClone(segment), id: uid(), title: `${segment.title || "段落"}（副本）` };
}

export function migrateProject(input) {
  if (!input || typeof input !== "object") throw new Error("工程文件内容无效");
  const settings = { ...DEFAULT_SETTINGS, ...(input.settings || {}), engine: "edge" };
  settings.speechMode = settings.speechMode === "offline" ? "offline" : "online";
  settings.speechQuality = ["standard", "high", "ultra", "master"].includes(settings.speechQuality) ? settings.speechQuality : DEFAULT_SETTINGS.speechQuality;
  settings.synthesisConcurrency = Math.max(1, Math.min(6, Number(settings.synthesisConcurrency) || 4));
  settings.scriptMode = settings.scriptMode === "reading" ? "reading" : "dialogue";
  settings.accent = ["gb", "zh"].includes(settings.accent) ? settings.accent : "us";
  settings.rate = Math.max(-50, Math.min(50, Math.round(Number(settings.rate) || 0)));
  settings.pitch = Math.max(-30, Math.min(30, Math.round(Number(settings.pitch) || 0)));
  settings.volume = Math.max(-50, Math.min(50, Math.round(Number(settings.volume) || 0)));
  settings.backgroundMusic = normalizeBed(settings.backgroundMusic);
  settings.sampleRate = Number(settings.sampleRate) === 48000 || (!Number(settings.sampleRate) && settings.speechQuality === "master") ? 48000 : 0;
  const segments = Array.isArray(input.segments) ? input.segments.map((segment) => {
    const type = ["speech", "silence", "beep", "music"].includes(segment.type) ? segment.type : "speech";
    if (type === "speech") return createSpeech({ ...segment, id: segment.id || uid(), type, flow: ["reading", "dialogue"].includes(segment.flow) ? segment.flow : undefined });
    if (type === "silence") return createSilence({ ...segment, id: segment.id || uid(), type });
    if (type === "music") return createMusic({ ...segment, id: segment.id || uid(), type });
    return createBeep({ ...segment, id: segment.id || uid(), type });
  }) : [];
  return {
    schema: "microsoft-voice-studio/v3",
    id: input.id || uid(),
    name: String(input.name || "导入的听力工程"),
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    settings,
    segments,
    cast: Array.isArray(input.cast)
      ? input.cast.filter((entry) => entry && String(entry.name || "").trim()).slice(0, 40).map((entry) => ({ name: String(entry.name).trim().slice(0, 32), voice: String(entry.voice || ""), ...roleTone(entry) }))
      : [],
  };
}

/** Tone limits shared by lines, roles and the script defaults. */
export const TONE_LIMITS = { rate: [-50, 50], pitch: [-30, 30], volume: [-50, 50] };

/**
 * A role's own default speed, pitch and volume for its new lines. Only the keys the user set for the role
 * are present; a missing key follows the script's default.
 */
export function roleTone(entry) {
  const out = {};
  for (const [key, [min, max]] of Object.entries(TONE_LIMITS)) {
    if (entry?.[key] === undefined || entry[key] === null || entry[key] === "") continue;
    const value = Number(entry[key]);
    if (Number.isFinite(value)) out[key] = Math.max(min, Math.min(max, Math.round(value)));
  }
  return out;
}

export function splitImportedText(text, mode, delimiter) {
  const source = String(text || "").replace(/\r\n?/g, "\n").trim();
  if (!source) return [];
  let parts;
  if (mode === "line") parts = source.split(/\n+/);
  else if (mode === "sentence") parts = source.match(/[^。！？!?\.]+[。！？!?\.]?|[^。！？!?\.]+$/g) || [];
  else if (mode === "custom") parts = source.split(delimiter || "---");
  else parts = source.split(/\n\s*\n+/);
  return parts.map((part) => part.trim()).filter(Boolean);
}

export function splitTextIntoCount(text, desiredCount = 1) {
  const source = String(text || "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  const requested = Math.max(1, Math.min(200, Math.round(Number(desiredCount) || 1)));
  if (!source) return [];
  const targetCount = Math.min(requested, Array.from(source).length);
  if (targetCount === 1) return [source];

  const paragraphs = source.split(/\n\s*\n+/).map((x) => x.trim()).filter(Boolean);
  const sentences = source.match(/[^。！？!?\.\n]+[。！？!?\.]?|[^。！？!?\.\n]+$/g)?.map((x) => x.trim()).filter(Boolean) || [];
  const lines = source.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const units = paragraphs.length >= targetCount ? paragraphs : sentences.length >= targetCount ? sentences : lines.length >= targetCount ? lines : null;

  if (!units) return splitRawTextEvenly(source, targetCount);

  const output = [];
  let cursor = 0;
  let remainingChars = units.reduce((sum, item) => sum + item.length, 0);
  for (let bucketIndex = 0; bucketIndex < targetCount; bucketIndex += 1) {
    const bucketsLeft = targetCount - bucketIndex;
    const unitsLeft = units.length - cursor;
    if (bucketsLeft === 1) {
      output.push(units.slice(cursor).join("\n").trim());
      break;
    }
    const ideal = remainingChars / bucketsLeft;
    const bucket = [];
    let chars = 0;
    while (cursor < units.length) {
      const unit = units[cursor];
      const mustLeave = units.length - (cursor + 1) >= bucketsLeft - 1;
      if (bucket.length && chars + unit.length > ideal && mustLeave) break;
      bucket.push(unit);
      chars += unit.length;
      cursor += 1;
      if (!mustLeave || chars >= ideal) break;
    }
    const joined = bucket.join("\n").trim();
    if (joined) output.push(joined);
    remainingChars -= chars;
  }
  return output.length === targetCount ? output : splitRawTextEvenly(source, targetCount);
}

function splitRawTextEvenly(source, count) {
  const chars = Array.from(source);
  const output = [];
  let cursor = 0;
  const preferredBreak = /[\n。！？!?；;，,、\.\s]/;
  for (let index = 0; index < count; index += 1) {
    const partsLeft = count - index;
    if (partsLeft === 1) {
      const tail = chars.slice(cursor).join("").trim();
      if (tail) output.push(tail);
      break;
    }
    const remaining = chars.length - cursor;
    const ideal = Math.max(1, Math.round(remaining / partsLeft));
    const minimumEnd = cursor + 1;
    const maximumEnd = chars.length - (partsLeft - 1);
    const searchRadius = Math.max(8, Math.round(ideal * .28));
    let end = Math.min(maximumEnd, cursor + ideal);
    let best = -1;
    for (let distance = 0; distance <= searchRadius; distance += 1) {
      for (const candidate of [end + distance, end - distance]) {
        if (candidate < minimumEnd || candidate > maximumEnd) continue;
        if (preferredBreak.test(chars[candidate - 1] || "")) { best = candidate; break; }
      }
      if (best !== -1) break;
    }
    end = best === -1 ? Math.max(minimumEnd, Math.min(maximumEnd, end)) : best;
    const part = chars.slice(cursor, end).join("").trim();
    if (part) output.push(part);
    cursor = end;
    while (cursor < chars.length && /\s/.test(chars[cursor])) cursor += 1;
  }
  if (output.length < count && output.length) {
    // Extremely whitespace-heavy input can collapse a bucket after trim; split the longest bucket.
    while (output.length < count) {
      let longestIndex = 0;
      for (let i = 1; i < output.length; i += 1) if (Array.from(output[i]).length > Array.from(output[longestIndex]).length) longestIndex = i;
      const value = Array.from(output[longestIndex]);
      if (value.length < 2) break;
      const mid = Math.ceil(value.length / 2);
      output.splice(longestIndex, 1, value.slice(0, mid).join("").trim(), value.slice(mid).join("").trim());
    }
  }
  return output.filter(Boolean).slice(0, count);
}

export function estimateProjectSeconds(project, voiceMap = new Map()) {
  let seconds = ((Number(project.settings.leadingSilence) || 0) + (Number(project.settings.trailingSilence) || 0)) / 1000;
  for (const segment of project.segments) {
    if (!segment.enabled) continue;
    const repeat = Math.max(1, Number(segment.repeat) || 1);
    if (segment.type === "silence") {
      seconds += (Math.max(0, Number(segment.duration) || 0) / 1000) * repeat;
      continue;
    }
    if (segment.type === "beep") {
      if (segment.mediaId) {
        const selected = Number(segment.trimDuration) > 0 ? Number(segment.trimDuration) : Math.max(0, Number(segment.sourceDuration) - Number(segment.trimStart || 0));
        seconds += Math.max(0, selected) * repeat;
      } else seconds += (Math.max(0, Number(segment.duration) || 0) / 1000) * repeat;
      continue;
    }
    if (segment.type === "music") {
      const selected = Number(segment.trimDuration) > 0 ? Number(segment.trimDuration) : Math.max(0, Number(segment.sourceDuration) - Number(segment.trimStart || 0));
      seconds += Math.max(0, selected) * repeat;
      continue;
    }
    const voice = voiceMap.get(segment.voice || project.settings.defaultVoice);
    const wpm = voice?.wordsPerMinute || (/^[\u3400-\u9fff]/.test(segment.text || "") ? 260 : 150);
    const chineseChars = (segment.text?.match(/[\u3400-\u9fff]/g) || []).length;
    const words = (segment.text?.match(/[A-Za-z0-9']+/g) || []).length + chineseChars * .55;
    const rateFactor = Math.max(.35, 1 + (Number(segment.rate) || 0) / 100);
    const speech = Math.max(.3, words / wpm * 60 / rateFactor);
    seconds += (speech + ((Number(segment.pauseBefore) || 0) + (Number(segment.pauseAfter) || 0)) / 1000) * repeat;
  }
  return seconds;
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** Exam skeleton. `cues` may supply library chimes: { start(), section(index), end() } → segment. */
export function buildExamPreset(type = "cet4", sections = 3, repeat = 2, includeBeep = true, cues = {}) {
  const introByType = {
    cet4: "College English Test, Band Four. Listening Comprehension.",
    cet6: "College English Test, Band Six. Listening Comprehension.",
    school: "Welcome to the English listening examination.",
    custom: "The listening test is about to begin.",
  };
  const output = [
    createSpeech({ title: "考试开场", text: introByType[type] || introByType.custom, pauseAfter: 1200 }),
    createSpeech({ title: "试音说明", text: "Please listen carefully and answer the questions according to what you hear.", pauseAfter: 1200 }),
    cues.start?.() || createBeep({ title: "开始提示音", pattern: "attention", duration: 700, frequency: 700, gain: -12 }),
  ];
  for (let index = 1; index <= sections; index += 1) {
    output.push(createSpeech({ title: `第 ${index} 题组提示`, text: `Section ${index}. Questions for this section are based on the passage you are about to hear.`, pauseAfter: 900 }));
    if (includeBeep) output.push(cues.section?.(index) || createBeep({ title: `第 ${index} 题组提示音`, pattern: "double", duration: 620, frequency: 950, gain: -14 }));
    output.push(createSpeech({ title: `第 ${index} 题组正文`, text: `[Paste the listening text for section ${index} here.]`, repeat, pauseAfter: 1600 }));
  }
  output.push(createSpeech({ title: "考试结束", text: "This is the end of the listening test.", pauseAfter: 800 }));
  const end = cues.end?.();
  if (end) output.push(end);
  return output;
}


const SPEAKER_PREFIX_PATTERN = /^([\p{L}\p{N}_ .\-（）()]{1,32})\s*[:：]\s*(.+)$/u;
const PURE_NUMBER_PATTERN = /^(?:第\s*)?\d{1,3}(?:\s*[题题组])?[.)、．]?$/;
const SECTION_PATTERN = /^(?:part|section|dialog(?:ue)?|conversation|questions?|test)\s*[一二三四五六七八九十\d\-–— ]*$/i;

export function parseListeningScript(source, options = {}) {
  source = normalizeScriptText(source);
  if (!source) return [];
  const mode = options.mode || "smart";
  if (mode === "paragraph") return parseParagraphUnits(source);
  const lines = source.split("\n");
  const hasExplicitSpeaker = lines.some((line) => {
    const match = splitSpeakerPrefix(line.trim());
    return match && classifySpeaker(match.label);
  });
  let lineMode = mode === "line" || mode === "alternate" || hasExplicitSpeaker;
  const alternate = Boolean(options.alternateRoles) || mode === "alternate";
  if (mode === "smart" && !hasExplicitSpeaker) {
    const nonEmpty = lines.filter((line) => line.trim()).length;
    lineMode = nonEmpty >= 2 && source.includes("\n");
  }
  if (!lineMode) return parseParagraphUnits(source);

  const units = [];
  let pendingBoundary = true;
  let turn = 0;
  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || isScriptSeparator(line)) { pendingBoundary = true; continue; }
    if (PURE_NUMBER_PATTERN.test(line) && options.skipPureNumber) { pendingBoundary = true; continue; }
    const prefix = splitSpeakerPrefix(line);
    let speaker = "";
    let speakerLabel = "";
    let explicit = false;
    if (prefix) {
      speaker = classifySpeaker(prefix.label);
      if (speaker) {
        explicit = true;
        speakerLabel = displaySpeakerLabel(prefix.label, speaker);
        line = prefix.content;
        const key = prefix.label.trim().toLowerCase();
        if (["question", "q", "问题", "题目"].includes(key)) line = `${prefix.label.trim()}. ${prefix.content}`;
      }
    }
    if (!explicit && isNarrationLine(line)) [speaker, speakerLabel] = ["narrator", "旁白"];
    else if (!explicit && alternate) {
      [speaker, speakerLabel] = turn % 2 === 0 ? ["male", "男声"] : ["female", "女声"];
      turn += 1;
    } else if (!explicit) [speaker, speakerLabel] = ["narrator", "旁白"];

    if (hasExplicitSpeaker && !explicit && !pendingBoundary && units.length && !isNarrationLine(line)) {
      units[units.length - 1].text = `${units[units.length - 1].text} ${line}`.trim();
      continue;
    }
    units.push({ speaker, speakerLabel, text: line.trim(), itemStart: pendingBoundary });
    pendingBoundary = false;
  }
  return compactScriptUnits(units);
}

export function normalizeScriptText(source) {
  return String(source || "").replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/[\u2028\u2029]/g, "\n").trim();
}

function parseParagraphUnits(source) {
  const blocks = source.split(/\n\s*\n+/).map((block) => block.replace(/[\t ]*\n[\t ]*/g, " ").trim()).filter(Boolean);
  return blocks.map((text, index) => ({ speaker: "narrator", speakerLabel: "旁白", text, itemStart: index === 0 || index > 0 }));
}

function splitSpeakerPrefix(line) {
  const match = SPEAKER_PREFIX_PATTERN.exec(line);
  return match ? { label: match[1].trim(), content: match[2].trim() } : null;
}

export function classifySpeaker(label) {
  const key = String(label || "").trim().toLowerCase().replace(/^[()（）]+|[()（）]+$/g, "");
  if (["m", "man", "male", "boy", "男", "男声", "男生", "男士"].includes(key)) return "male";
  if (["w", "woman", "female", "girl", "f", "女", "女声", "女生", "女士"].includes(key)) return "female";
  if (["n", "narrator", "announcer", "host", "旁白", "播音员", "解说", "主持人"].includes(key)) return "narrator";
  if (["a", "speaker a", "speaker 1", "角色a", "人物a"].includes(key)) return "speaker-a";
  if (["b", "speaker b", "speaker 2", "角色b", "人物b"].includes(key)) return "speaker-b";
  if (["question", "q", "题目", "问题"].includes(key)) return "narrator";
  if (key.startsWith("speaker ") || key.startsWith("角色") || key.startsWith("人物")) return `named:${key}`;
  const chars = Array.from(key);
  if (chars.length >= 2 && chars.length <= 18 && !["http", "https"].includes(key) && chars.every((char) => /[\p{L}\p{N} _\-]/u.test(char))) return `named:${key}`;
  return "";
}

function displaySpeakerLabel(raw, speaker) {
  if (speaker === "male") return "男声";
  if (speaker === "female") return "女声";
  if (speaker === "narrator") return "旁白";
  if (speaker === "speaker-a") return "角色 A";
  if (speaker === "speaker-b") return "角色 B";
  return String(raw || "").trim();
}

function isNarrationLine(line) {
  const text = String(line || "").trim();
  if (SECTION_PATTERN.test(text)) return true;
  const lower = text.toLowerCase();
  return ["listen ", "now listen", "you will hear", "questions ", "听录音", "听下面", "现在开始", "本部分", "第"].some((prefix) => lower.startsWith(prefix));
}

function isScriptSeparator(line) {
  return String(line || "").replace(/[-—–_=*· ]/g, "") === "" && Array.from(String(line || "")).length >= 3;
}

function compactScriptUnits(units) {
  const output = units.map((unit) => ({ ...unit, text: String(unit.text || "").trim() })).filter((unit) => unit.text);
  if (output.length) output[0].itemStart = true;
  return output;
}
