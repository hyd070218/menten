// Script recognition: turns a pasted or imported listening script / reading text into units.
//
// It copes with documents that are not neatly formatted: many speaker-label styles
// (W:, Man:, 男：, (M), [Tom], M—, "1. W:", label on its own line, several speakers on one line),
// exam structure (Text 1, Section A, 第一节, instructions), and noise that should not be read
// (question options, answer keys, explanations, Chinese translations, page numbers, subtitle timing).
import { splitTextIntoCount } from "./project.js";

export const NARRATOR = "旁白";

// ---- text normalisation ---------------------------------------------------------------------------
const TERMINAL = /[.!?。！？…;；:："”’')）\]]$/;
const CJK = /[\u3400-\u9fff]/g;
const LATIN = /[A-Za-z]/g;

function count(text, pattern) { return (String(text).match(pattern) || []).length; }

export function normalizeLines(input) {
  let text = String(input || "")
    .replace(/\r\n?/g, "\n").replace(/[\u2028\u2029]/g, "\n")
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\u2018\u2019]/g, "'");
  const raw = text.split("\n");
  const lines = [];
  for (let i = 0; i < raw.length; i += 1) {
    let line = raw[i];
    const indent = /^(?:[ \t]{2,}|\u3000)/.test(line);
    // Word tables and PDF copies separate the speaker from the line with a tab or a run of spaces.
    const spaced = /^[ \u3000]*([^\t:：]{1,24}?)[ \u3000]*(?:\t+|[ \u3000]{3,})[ \u3000]*(\S.*)$/.exec(line);
    if (spaced && isLabelShape(spaced[1]) && (line.includes("\t") || isKnownLabel(labelKey(spaced[1])))) line = `${spaced[1]}: ${spaced[2]}`;
    line = line.replace(/[\t\u3000]/g, " ").trim();
    // Subtitle files: drop cue numbers, timings and headers; strip LRC time tags.
    if (/^WEBVTT\b/.test(line) || /^\d{1,2}:\d{2}(?::\d{2})?[,.]\d{1,3}\s*-->/.test(line)) { lines.push({ index: i, text: "", indent: false }); continue; }
    if (/^\d{1,5}$/.test(line) && /-->/.test(raw[i + 1] || "")) { lines.push({ index: i, text: "", indent: false }); continue; }
    if (/^\[(?:ar|ti|al|by|offset|length|re|ve):[^\]]*\]$/i.test(line)) { lines.push({ index: i, text: "", indent: false }); continue; }
    line = line.replace(/^(?:\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\])+\s*/, "");
    // Markdown and bullets.
    const mdHeading = /^#{1,6}\s+/.test(line);
    line = line.replace(/^#{1,6}\s+/, "").replace(/^>\s+/, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1");
    line = line.replace(/^[•·▪●◦■□◆◇►▶]\s*/, "");
    let dash = false;
    if (/^[—–]{1,2}\s*\S/.test(line) || /^-\s+\S/.test(line)) { dash = true; line = line.replace(/^[—–-]{1,2}\s*/, ""); }
    line = line.replace(/\s{2,}/g, " ");
    lines.push({ index: i, text: line, indent, mdHeading, dash });
  }
  return lines;
}

// ---- line classification ------------------------------------------------------------------------------
const PAGE = /^(?:page\s*\d+(?:\s*(?:of|\/)\s*\d+)?|第\s*\d+\s*页(?:\s*[,，]?\s*共\s*\d+\s*页)?|[-—–]\s*\d+\s*[-—–]|\d+\s*\/\s*\d+|\d+\s*of\s*\d+)$/i;
const DOC_LABEL = /^[【\[(（]?\s*(?:听力|录音)?(?:原文|材料|文本|录音稿|听力稿|听力原文|听力材料|录音原文|朗读稿|演讲稿)\s*[】\])）]?\s*[:：]?$|^(?:listening\s+)?(?:tape\s*script|transcripts?|audio\s*script|scripts?|listening\s+(?:texts?|materials?|scripts?))\s*[:：]?$/i;
const ANSWER = /^(?:[【\[]\s*(?:答案|参考答案|解析|详解|点睛|分析|考点|导语|试题解析|命题意图|思路点拨|听力原文与答案)\s*[】\]]|(?:答案|参考答案|答案解析|解析|详解|key|keys|answers?|answer\s+keys?|explanations?|analysis)\s*[:：]|(?:\d{1,3}\s*[-–~～]\s*\d{1,3}\s*[:：]?\s*[A-Da-d]{2,}\s*)+$|(?:\d{1,3}\s*[.、．:]?\s*[A-D]\s*[,，;；]?\s*){3,}$)/i;
const OPTION = /^\(?([A-Da-d])\s*[.)．、:：)]\s*\S/;
const INLINE_OPTIONS = /^\(?A\s*[.)．、]\s*.+?\s\(?B\s*[.)．、]\s*.+/;
const QUESTION_NUMBER = /^(?:\(?\d{1,3}\s*[.)．、]|第\s*\d+\s*题[.:：、]?|Q\s*\d{1,3}\s*[.:：]|question\s+\d{1,3}\s*[.:：]?)\s*/i;
const HEADING_EN = /^(?:part|section|text|conversation|dialogue|dialog|passage|news(?:\s+(?:item|report))?|talk|lecture|monologue|recording|task|story|interview|announcement|(?:long|short)\s+conversations?|unit|lesson|chapter|module)\s*(?:\d{1,2}|[ivx]{1,4}|[a-e]|one|two|three|four|five|six|seven|eight|nine|ten)?\b[\s.:：\-–—]*(?:[A-Za-z][A-Za-z ,'&-]{0,40})?(?:\s*[(（][^)）]{0,60}[)）])?$/i;
const HEADING_ZH = /^第\s*[一二三四五六七八九十百\d]+\s*(?:部分|节|段|篇|题|组|小节|单元|课|章)(?:[\s:：、.．]*[^。！？]{0,30})?$/;
// Paper titles such as "2024 年高考英语听力 第一节" or "七年级上册 Unit 3 听力测试".
const HEADING_ZH_PAPER = /^[^。！？，,；;]{0,24}(?:高考|中考|会考|学考|四级|六级|专四|专八|雅思|托福|期中|期末|月考|模拟|真题|试卷|试题|测试|练习|听力|第\s*[一二三四五六七八九十\d]+\s*(?:部分|节|大题|小节))[^。！？，,；;]{0,24}$/;
const PURE_NUMBER = /^(?:[(（]?\d{1,3}[)）.．、]?|[①-⑳]|No\.\s*\d+)$/i;
const SEPARATOR = /^[-—–_=*·~＊#\s]{3,}$/;
const INSTRUCTION_EN = /^(?:now[,\s]+)?(?:listen\b|you\s+(?:will|'ll|are going to)\s+(?:now\s+)?hear|you\s+(?:will\s+)?(?:now\s+)?have\s+\d+|questions?\s+\d+\s*(?:to|and|through|-|–)\s*\d+|for\s+questions?\s+\d+|directions?\s*[:：]|in\s+this\s+(?:section|part)|answer\s+(?:the|each)|before\s+(?:you\s+)?listen|after\s+(?:you\s+)?listen|please\s+(?:listen|answer|read)|this\s+is\s+the\s+end\s+of|that\s+is\s+the\s+end\s+of|that's\s+the\s+end|the\s+(?:listening\s+)?(?:test|section|part)\s+(?:is\s+over|ends)|now\s+(?:you\s+have|the\s+test|it's\s+time|we\s+will|let's|turn\s+to|look\s+at)|here\s+is\s+(?:the|an?)\s|each\s+(?:conversation|passage|dialogue|recording)\s+will\s+be|you\s+will\s+hear\s+each)/i;
const INSTRUCTION_ZH = /^(?:请?听(?:下面|第|录音|一段|这段|材料|完)|下面[，,]?(?:请|你将|播放|是|我们)|现在(?:是|开始|你|请|播放|听力)|本(?:节|部分|题)|每段(?:对话|独白|材料|录音)|听完每段|听每段|你将听到|你(?:将)?有\s*\d+\s*秒|(?:听力)?(?:考试|测试|部分)(?:到此)?结束|(?:答题|作答)时间|请在|请将|请根据|回答(?:第|以下)|(?:每段)?(?:对话|材料|录音|独白)?(?:读|播放)两遍|听力(?:考试|测试)(?:现在)?开始)/;
const JUST_HEARD = /based on the (?:conversation|dialogue|passage|talk|recording|news|interview|lecture)s? you (?:have )?just heard/i;
const CUE = /^[\[(（【<]\s*([^\])）】>]{1,40}?)\s*[\])）】>]$/;
const PAUSE_CUE = /(?:pause|silence|停顿|暂停|间隔|静音|留白)\s*(?:for\s*)?(\d+(?:\.\d+)?)?\s*(?:s|secs?|seconds?|秒(?:钟)?)?/i;
const BEEP_CUE = /\b(?:beep|ding|bell|tone|chime|ring(?:ing)?|signal|buzzer)\b|提示音|铃声|铃响|叮|嘟|哔/i;
const MUSIC_CUE = /\b(?:music|jingle|song)\b|音乐|片头|乐曲/i;
const BARE_PAUSE = /^(?:pause|停顿|暂停|间隔|留白)\s*(?:for\s*)?\d+(?:\.\d+)?\s*(?:s|secs?|seconds?|秒(?:钟)?)\s*[.。]?$/i;
const STAGE_INLINE = /\s*[\[(（](?:laughs?|laughing|laughter|sighs?|sighing|coughs?|coughing|smiles?|smiling|pause|pausing|music|applause|cheers?|giggles?|whispers?|whispering|crying|cries|shouts?|shouting|笑|笑声|叹气|停顿|咳嗽|掌声|音乐)[^\])）]{0,24}[\])）]\s*/gi;
const SCENE = /^(?:scene|setting|situation|background|location|场景|背景|情景|地点|时间)\s*[:：]/i;

// ---- speaker labels ---------------------------------------------------------------------------------------
const STOP_LABELS = new Set(("note notes nb ps tip tips hint hints time date place answer answers key keys question questions directions direction example examples e.g eg attention warning title topic subject source from to re cc http https www step word words vocabulary summary background setting scene location conclusion introduction remember important reference references translation explanation analysis dear hi hello well yes no so but and because then now first second third finally however therefore result reason purpose task tasks rule rules definition meaning usage grammar phrase phrases sentence sentences passage text part section total score points point level type format address tel phone email fax price cost size weight height distance speed population capital report caller id"
  + " 注意 提示 例如 比如 答案 解析 原文 译文 翻译 题目 要求 说明 标题 主题 场景 背景 词汇 生词 注释 时间 地点 人物 结论 总结 来源 出处 作者 备注 参考 例句 词组 短语 句型 语法 释义 用法 分析 考点 点评 导语 材料 内容 目的 原因 结果 方法 步骤 第一 第二 第三 首先 其次 最后 但是 因为 所以 地址 电话 价格").split(" "));
const MALE_KEYS = new Set(["m", "man", "male", "男", "男声", "男士", "男生", "男人", "gentleman", "mr"]);
const FEMALE_KEYS = new Set(["w", "woman", "f", "female", "女", "女声", "女士", "女生", "女人", "lady", "mrs", "ms"]);
const NARRATOR_KEYS = new Set(["n", "narrator", "announcer", "旁白", "播音员", "播音", "解说", "解说员", "narration"]);
const ROLE_GENDER = {
  Male: "boy father dad daddy grandpa grandfather uncle waiter husband son brother king prince gentleman sir mr mister policeman businessman salesman fireman 男孩 爸爸 父亲 爷爷 外公 叔叔 舅舅 哥哥 弟弟 丈夫 儿子 先生 男士 男生 男孩子 小伙子",
  Female: "girl mother mom mum mommy mummy grandma grandmother aunt waitress hostess wife daughter sister queen princess lady madam mrs ms miss actress policewoman businesswoman saleswoman 女孩 妈妈 母亲 奶奶 外婆 阿姨 姑姑 姐姐 妹妹 妻子 女儿 女士 小姐 太太 女生 女孩子",
};
const MALE_ROLES = new Set(ROLE_GENDER.Male.split(" "));
const FEMALE_ROLES = new Set(ROLE_GENDER.Female.split(" "));
const FEMALE_NAMES = new Set("mary lisa anna anne emma jenny jennifer kate katie sarah linda susan amy lucy lily alice jane helen julia sophie grace rose emily olivia ava mia ella chloe laura rachel jessica nancy betty karen sally kelly molly amanda diana nina tina wendy zoe ann jill joan judy liz maggie meg nora pam ruth tracy vicky yvonne clare claire ellen sue kathy cathy jean joyce janet carol carmen monica rebecca hannah lauren megan natalie nicole sandra sophia stephanie victoria vanessa amelia isabella charlotte harper abigail ella elizabeth beth daisy fiona gina holly iris ivy jade jenny joy kim kitty lucy mandy maria melissa michelle miranda nina penny sharon sylvia tess tina una vivian wanda xenia yolanda 小红 小丽 小芳 小美 李华 韩梅梅 莉莉 露西 玛丽 安娜 艾米".split(" "));
const MALE_NAMES = new Set("tom john mike michael david peter jack bob sam mark james paul steve steven bill jim tony ben dan daniel henry frank george harry jerry kevin larry nick robert ryan scott tim william alex adam andrew brian chris eric fred greg jason joe ken leo luke max oliver ray roger ted victor jake josh justin kyle matt matthew patrick richard sean simon thomas tyler zack zach charles edward ethan jacob liam lucas mason noah owen alan arthur carl colin dave dennis derek douglas gary gordon howard ian jeff keith ian martin neil phil ralph ron russell stan stuart terry walter wayne 小明 小刚 小强 李雷 张伟 汤姆 杰克 约翰 彼得 迈克".split(" "));

function labelKey(label) {
  return String(label || "").toLowerCase().replace(/[()（）\[\]【】]/g, " ").replace(/\.(?=\s|$)/g, "").replace(/\s+/g, " ").trim();
}

/** Gender hint for a speaker label: "Male" | "Female" | "narrator" | "". */
export function speakerGender(label) {
  const key = labelKey(label);
  if (!key) return "";
  if (key === labelKey(NARRATOR) || NARRATOR_KEYS.has(key)) return "narrator";
  const base = key.replace(/\s*\d+$/, "").replace(/声$/, "");
  if (MALE_KEYS.has(base) || /^男/.test(base) || base === "男孩") return "Male";
  if (FEMALE_KEYS.has(base) || /^女/.test(base) || base === "女孩") return "Female";
  if (/^(?:mr|sir|mister|master)\b/.test(key) || /(?:先生|爸爸|爷爷|叔叔|哥哥|弟弟|男士)$/.test(key)) return "Male";
  if (/^(?:mrs|ms|miss|madam|madame|lady)\b/.test(key) || /(?:女士|小姐|太太|妈妈|奶奶|阿姨|姐姐|妹妹)$/.test(key)) return "Female";
  const words = key.split(/[\s_-]+/);
  for (const word of words) {
    if (MALE_ROLES.has(word) || MALE_NAMES.has(word)) return "Male";
    if (FEMALE_ROLES.has(word) || FEMALE_NAMES.has(word)) return "Female";
  }
  if (MALE_NAMES.has(key) || MALE_ROLES.has(key)) return "Male";
  if (FEMALE_NAMES.has(key) || FEMALE_ROLES.has(key)) return "Female";
  if (/(?:host|presenter|interviewer|reporter|teacher|professor|announcer)/.test(key) || /主持|记者|老师|教授/.test(key)) return "";
  return "";
}

/** Display name for a label; standard labels map to 男声 / 女声 / 旁白 / 角色 A … */
function canonicalSpeaker(label) {
  const raw = String(label || "").replace(/^[\s(（\[【<]+|[\s)）\]】>]+$/g, "").trim();
  const key = labelKey(raw);
  const numbered = /^(m|w|man|woman|男|女|male|female|boy|girl|男孩|女孩|speaker|person|student|角色|人物|说话人)\s*([0-9]{1,2}|[a-e])$/i.exec(key);
  if (numbered) {
    const [, base, id] = numbered;
    const mark = /^\d+$/.test(id) ? id : id.toUpperCase();
    if (/^(m|man|男|male)$/.test(base)) return `男声 ${mark}`;
    if (/^(w|woman|女|female)$/.test(base)) return `女声 ${mark}`;
    if (/^(boy|男孩)$/.test(base)) return `男孩 ${mark}`;
    if (/^(girl|女孩)$/.test(base)) return `女孩 ${mark}`;
    if (/^(speaker|person|角色|人物|说话人)$/.test(base)) return `角色 ${mark}`;
    if (base === "student") return `Student ${mark}`;
  }
  if (MALE_KEYS.has(key) && key !== "mr" && key !== "gentleman") return "男声";
  if (FEMALE_KEYS.has(key) && !["mrs", "ms", "lady"].includes(key)) return "女声";
  if (key === "boy" || key === "男孩") return "男孩";
  if (key === "girl" || key === "女孩") return "女孩";
  if (NARRATOR_KEYS.has(key)) return NARRATOR;
  if (/^[a-e]$/.test(key)) return `角色 ${key.toUpperCase()}`;
  if (key === "甲") return "角色 A";
  if (key === "乙") return "角色 B";
  if (key === "丙") return "角色 C";
  // TITLE CASE for shouty labels, keep the author's spelling otherwise.
  if (/[A-Z]{2}/.test(raw) && raw === raw.toUpperCase()) return raw.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (m, p, c) => p + c.toUpperCase());
  return raw.slice(0, 32);
}

function isKnownLabel(key) {
  return MALE_KEYS.has(key) || FEMALE_KEYS.has(key) || NARRATOR_KEYS.has(key) || /^[a-e]$/.test(key) || ["boy", "girl", "男孩", "女孩", "甲", "乙", "丙", "q", "问", "答", "interviewer", "interviewee", "host", "guest", "presenter", "reporter", "teacher", "student", "主持人", "嘉宾", "记者", "老师", "学生", "customer", "clerk", "assistant", "shop assistant", "doctor", "patient", "waiter", "waitress", "receptionist", "officer", "passenger", "agent", "operator", "caller", "manager", "secretary", "librarian", "tutor", "professor", "mum", "mom", "dad", "mother", "father", "顾客", "店员", "医生", "病人", "服务员", "妈妈", "爸爸"].includes(key)
    || /^(?:m|w|man|woman|男|女|male|female|boy|girl|speaker|person|student|角色|人物|说话人)\s*(?:[0-9]{1,2}|[a-e])$/.test(key);
}

function isLabelShape(label) {
  const text = String(label || "").replace(/^[\s(（\[【<]+|[\s)）\]】>]+$/g, "").trim();
  if (!text || text.length > 32) return false;
  const key = labelKey(text);
  if (STOP_LABELS.has(key) || STOP_LABELS.has(key.split(" ")[0])) return false;
  if (/^\d/.test(text) || /[,，。！？!?;；"“”]/.test(text)) return false;
  if (/(?:译文|翻译|答案|解析|原文|注释|大意|听力|材料|提示|说明|要求)$/.test(text)) return false;
  const cjk = count(text, CJK);
  if (cjk) return cjk <= 6 && !/[a-z]{3,}/i.test(text.replace(/[\u3400-\u9fff]/g, "")) && /^[\u3400-\u9fff\dA-Za-z ·]+$/.test(text);
  const words = text.split(/\s+/);
  if (words.length > 4) return false;
  if (!/^[A-Za-z][A-Za-z0-9 .'&/-]*$/.test(text)) return false;
  if (isKnownLabel(key)) return true;
  // Names and roles: every word capitalised (Mr. Smith, Tom, Shop Assistant, TOM) or a single capital letter.
  return words.every((word) => /^[A-Z]/.test(word) || /^(?:of|the|de|van|von)$/.test(word));
}

/** Split a line into an optional speaker label and the rest. */
function matchLabel(text) {
  const tries = [];
  const unnumbered = text.replace(/^(?:\(?\d{1,3}[.)．、]\s*|[①-⑳]\s*)/, "");
  for (const candidate of unnumbered !== text ? [text, unnumbered] : [text]) {
    let m = /^([^:：]{1,34}?)\s*[:：]\s*(.*)$/.exec(candidate);
    if (m && !/^https?$/i.test(m[1]) && !/\d$/.test(m[1].trim()) || (m && /^(?:m|w|man|woman|男|女|speaker|person|student|角色)\s*\d$/i.test(m[1].trim()))) tries.push({ label: m[1], rest: m[2], style: "colon", numbered: candidate !== text });
    m = /^[\[(（【<]\s*([^\])）】>]{1,24}?)\s*[\])）】>]\s*[:：]?\s*(.+)$/.exec(candidate);
    if (m) tries.push({ label: m[1], rest: m[2], style: "bracket", numbered: candidate !== text });
    m = /^([A-Za-z][A-Za-z .']{0,20}?|[\u3400-\u9fff]{1,4})\s*(?:[—–]{1,2}|\s-{1,2}\s)\s*(.+)$/.exec(candidate);
    if (m) tries.push({ label: m[1], rest: m[2], style: "dash", numbered: candidate !== text });
    m = /^([MWFABQN])\s*[.)．]\s+(.+)$/.exec(candidate);
    if (m) tries.push({ label: m[1], rest: m[2], style: "letter", numbered: candidate !== text });
  }
  return tries.find((item) => isLabelShape(item.label)) || null;
}

// ---- helpers ------------------------------------------------------------------------------------------------
function cleanSpeech(text) {
  return String(text || "").replace(STAGE_INLINE, " ").replace(/\s{2,}/g, " ").trim();
}

export function joinText(left, right) {
  left = String(left || "").replace(/\s+$/, "");
  right = String(right || "").replace(/^\s+/, "");
  if (!left || !right) return left + right;
  if (/-$/.test(left) && /^[a-z]/.test(right) && /[a-z]-$/.test(left)) return left.slice(0, -1) + right;
  const tight = /[\u3400-\u9fff，。！？；：(\[“‘]$/.test(left) || /^[\u3400-\u9fff,.!?;:)\]”’'，。！？；：]/.test(right);
  return left + (tight ? "" : " ") + right;
}

const ABBREVIATIONS = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|No|Mt|Ave|Rd|Co|Inc|Ltd|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|e\.g|i\.e|a\.m|p\.m|U\.S|U\.K)\.$/i;
export function splitSentences(text) {
  const source = String(text || "").trim();
  if (!source) return [];
  const out = [];
  let start = 0;
  const pattern = /[.!?。！？…]+["”’')）]*\s*/g;
  let m;
  while ((m = pattern.exec(source))) {
    const end = m.index + m[0].length;
    const piece = source.slice(start, m.index + m[0].trimEnd().length);
    const next = source.slice(end, end + 2);
    if (/[.]$/.test(m[0].trim()) && (ABBREVIATIONS.test(piece) || /\d\.$/.test(piece) && /^\d/.test(next))) continue;
    if (end < source.length && /^[a-z]/.test(next) && /[.]/.test(m[0])) continue;
    out.push(piece.trim());
    start = end;
  }
  if (start < source.length) out.push(source.slice(start).trim());
  return out.filter(Boolean);
}

function secondsFrom(text) {
  const m = /(\d+(?:\.\d+)?)\s*(?:s\b|secs?\b|seconds?\b|秒)/i.exec(text) || /(?:have|有)\s*(\d+(?:\.\d+)?)/i.exec(text);
  return m ? Math.min(120, Number(m[1])) : 0;
}

function repeatHint(text) {
  if (/(?:读|播放|念)(?:两|2)遍|read\s+twice|hear\s+(?:each\s+\w+\s+|it\s+|them\s+)?twice|be\s+(?:read|played|spoken)\s+twice|played\s+two\s+times|read\s+two\s+times/i.test(text)) return 2;
  if (/(?:读|播放|念)(?:一|1)遍|read\s+(?:only\s+)?once|hear\s+(?:\w+\s+)?(?:only\s+)?once|played\s+once/i.test(text)) return 1;
  return 0;
}

// ---- the analyzer ------------------------------------------------------------------------------------------
/**
 * @param {string} input pasted or extracted text
 * @param {object} options
 *   mode: "auto" | "dialogue" | "reading"
 *   split: reading split ("paragraph" | "line" | "sentence" | "count"); count: target count
 *   cleanup: drop options / answers / translations / page numbers (default true)
 *   include: line indices (normalized) to keep even if cleanup would drop them
 *   overrides: { [unitKey]: speaker } manual speaker assignments; renames: { from: to }
 *   repeatBlocks: follow "读两遍 / read twice" instructions (default true)
 */
export function analyzeScript(input, options = {}) {
  const { mode = "auto", split = "paragraph", count: wanted = 6, cleanup = true, overrides = {}, renames = {}, repeatBlocks = true } = options;
  const include = new Set((options.include || []).map(Number));
  const lines = normalizeLines(input);
  const allText = lines.map((line) => line.text).join("\n");
  const latin = count(allText, LATIN), cjk = count(allText, CJK);
  const englishMain = latin > cjk * 3 && latin > 20;

  // Pass 1: classify lines.
  for (const line of lines) classify(line, englishMain);
  if (options.cleanup !== false) markTranslations(lines, englishMain);
  // Options come in runs (A, B, C …). A run of A/B only alternating is a dialogue, not options.
  markOptionRuns(lines);
  // A numbered line followed by options is a printed question; drop it with its options.
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.type !== "text" && line.type !== "question") continue;
    if (!QUESTION_NUMBER.test(line.text) && line.type !== "question") continue;
    const next = lines.slice(i + 1).find((other) => other.type !== "blank");
    if (next?.type === "option") line.type = "printed-question";
  }
  // Explanations continue until a blank line.
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].type === "text" && lines[i - 1].type === "answer" && !matchLabel(lines[i].text)) lines[i].type = "answer";
  }

  // Pass 2: speaker labels and their frequencies.
  const counts = new Map();
  for (const line of lines) {
    if (line.type !== "text") continue;
    const found = matchLabel(line.text);
    if (!found) continue;
    line.label = found;
    const key = labelKey(found.label);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  // Labels that only appear mid-line ("W: Hi. M: Hello.") still count.
  for (const line of lines) {
    if (line.type !== "text" || !line.label) continue;
    for (const m of line.label.rest.matchAll(/[.!?。！？…"”)）]\s*([A-Z][A-Za-z.]{0,15}|[\u3400-\u9fff]{1,3})\s*[:：]\s*\S/g)) {
      const key = labelKey(m[1]);
      if (isLabelShape(m[1]) && (isKnownLabel(key) || counts.has(key))) counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  const strongKeys = [...counts.keys()].filter((key) => isKnownLabel(key));
  const accepted = new Set();
  for (const [key, n] of counts) {
    if (key === "q" && !counts.has("a")) continue; // "Q1:" style printed questions
    if (isKnownLabel(key) || n >= 2) accepted.add(key);
  }
  // Styles the document clearly uses for speakers (a repeated "Mike —" makes a single "Anna —" a label too).
  const styles = new Set(lines.filter((item) => item.label && accepted.has(labelKey(item.label.label)) && (counts.get(labelKey(item.label.label)) >= 2 || isKnownLabel(labelKey(item.label.label)))).map((item) => item.label.style));
  for (const [key, n] of counts) if (n === 1 && !accepted.has(key) && (accepted.size >= 1 || strongKeys.length)) {
    const line = lines.find((item) => item.label && labelKey(item.label.label) === key);
    if (line?.label.rest && (line.label.style === "colon" || styles.has(line.label.style))) accepted.add(key);
  }
  // Dashes and single letters are only labels when the document clearly uses them that way.
  for (const line of lines) {
    if (!line.label) continue;
    const key = labelKey(line.label.label);
    const ok = accepted.has(key) && (line.label.style === "colon" || line.label.style === "bracket" || isKnownLabel(key) || (counts.get(key) || 0) >= 2 || styles.has(line.label.style));
    if (!ok) line.label = null;
  }
  const interview = accepted.has("q") && accepted.has("a") && !accepted.has("b");
  const qa = accepted.has("问") && accepted.has("答");
  const speakerOf = (label) => {
    const key = labelKey(label);
    if (interview && key === "q") return "采访者";
    if (interview && key === "a") return "受访者";
    if (qa && key === "问") return "提问者";
    if (qa && key === "答") return "回答者";
    return canonicalSpeaker(label);
  };

  // Inline turns: "W: Hi. M: Hello." → split at accepted labels after a sentence end.
  const inlineKeys = [...accepted].filter((key) => key.length <= 20);
  if (inlineKeys.length >= 2) {
    const names = inlineKeys.map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).sort((a, b) => b.length - a.length);
    const inline = new RegExp(`([.!?。！？…"”'）)])\\s*(?=(?:${names.join("|")})\\s*[:：])`, "gi");
    const expanded = [];
    for (const line of lines) {
      if (line.type === "text" && line.label && inline.test(line.label.rest)) {
        inline.lastIndex = 0;
        const parts = line.text.replace(inline, "$1\u0001").split("\u0001");
        parts.forEach((part, n) => {
          const piece = { ...line, text: part.trim(), sub: n };
          piece.label = matchLabel(piece.text);
          if (piece.label && !accepted.has(labelKey(piece.label.label))) piece.label = null;
          expanded.push(piece);
        });
      } else expanded.push(line);
      inline.lastIndex = 0;
    }
    lines.splice(0, lines.length, ...expanded);
  }

  // Screenplay style: a label alone on its line (TOM / Tom: / 男：) owns the following lines.
  for (const line of lines) {
    if (line.type !== "text" || line.label) continue;
    if (/^[A-Z][A-Za-z .'-]{0,24}[:：]?$/.test(line.text) && line.text.split(/\s+/).length <= 3 && !HEADING_EN.test(line.text)) {
      const key = labelKey(line.text.replace(/[:：]$/, ""));
      if (accepted.has(key) && (/[:：]$/.test(line.text) || line.text === line.text.toUpperCase())) line.label = { label: line.text.replace(/[:：]$/, ""), rest: "", style: "alone" };
    }
  }
  // All-caps names alone on a line, each followed by speech (a screenplay layout).
  const alone = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.type !== "text" || line.label || !/^[A-Z][A-Z .'-]{1,24}$/.test(line.text) || line.text.split(/\s+/).length > 3 || HEADING_EN.test(line.text)) continue;
    const next = lines.slice(i + 1).find((other) => other.type !== "blank");
    if (next && next.type === "text" && !/^[A-Z][A-Z .'-]{1,24}$/.test(next.text)) alone.push(line);
  }
  const repeatedAlone = alone.some((line) => alone.filter((other) => other.text === line.text).length >= 2);
  if (alone.length >= 3 || (alone.length >= 2 && repeatedAlone)) for (const line of alone) { line.label = { label: line.text, rest: "", style: "alone" }; accepted.add(labelKey(line.text)); }

  const labeled = lines.filter((line) => line.type === "text" && line.label).length;
  const textLines = lines.filter((line) => line.type === "text");
  const dashLines = textLines.filter((line) => line.dash).length;
  const structure = lines.filter((line) => line.type === "heading" || line.type === "instruction").length;

  // Decide what kind of document this is.
  let kind = mode === "reading" || mode === "dialogue" ? mode : "";
  let reason = "";
  if (!kind) {
    const lengths = textLines.map((line) => line.text.length);
    const avg = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length);
    const questions = textLines.filter((line) => /[?？]\s*["”']?$/.test(line.text)).length;
    const longest = Math.max(0, ...lengths);
    // A question answered on the next line ("Can I help you?" / "Yes, I'm …") reads as two people talking.
    const replies = textLines.filter((line, n) => n > 0 && /[?？]\s*["”']?$/.test(textLines[n - 1].text) && /^(?:yes|yeah|yep|no|nope|sure|of course|certainly|ok|okay|well|oh|sorry|thanks|thank you|i'm|i am|i think|not really|great|fine|good|really|actually|absolutely|definitely|maybe|perhaps|是的|对|好的|不是|没有|当然|嗯|谢谢)\b/i.test(line.text)).length;
    if (labeled >= 2 && labeled >= textLines.length * 0.25) { kind = "dialogue"; reason = "检测到说话人标记"; }
    else if (dashLines >= 2 && dashLines >= textLines.length * 0.4) { kind = "dialogue"; reason = "检测到破折号对话"; }
    else if (structure >= 1 && textLines.length >= 2 && avg < 160 && lines.some((line) => line.type === "heading" && /conversation|dialog|对话/i.test(line.text))) { kind = "dialogue"; reason = "检测到对话题组"; }
    else if (textLines.length >= 4 && avg < 110 && longest < 320 && questions >= Math.max(1, textLines.length * 0.18)) { kind = "dialogue"; reason = "短句问答较多，按两人轮流分配"; }
    else if (textLines.length >= 3 && avg < 110 && longest < 240 && replies >= 1) { kind = "dialogue"; reason = "一问一答，按两人轮流分配"; }
    else { kind = "reading"; reason = textLines.length <= 1 ? "单段文本" : "长段落文章"; }
  }

  const skipped = [];
  const stats = { options: 0, answers: 0, translations: 0, noise: 0, questions: 0, merged: 0 };
  const skip = (line, why) => {
    if (include.has(line.index)) return false;
    skipped.push({ index: line.index, text: line.text, reason: why });
    const field = { option: "options", "printed-question": "questions", answer: "answers", translation: "translations" }[why] || "noise";
    stats[field] += 1;
    return true;
  };

  const units = kind === "reading"
    ? readingUnits(lines, { split, count: wanted, cleanup, skip, stats, include })
    : dialogueUnits(lines, { cleanup, skip, stats, speakerOf, labeled: labeled > 0, include, repeatBlocks });

  // Manual corrections from the preview.
  for (const unit of units) {
    if (overrides[unit.key] && unit.type === "speech") unit.speaker = overrides[unit.key];
    if (renames[unit.speaker]) unit.speaker = renames[unit.speaker];
  }
  const speakers = [];
  for (const unit of units) {
    if (unit.type !== "speech") continue;
    let entry = speakers.find((item) => item.name === unit.speaker);
    if (!entry) speakers.push(entry = { name: unit.speaker, count: 0, gender: speakerGender(unit.speaker) });
    entry.count += 1;
  }
  // Two unnamed speakers should sound different.
  const unknown = speakers.filter((item) => !item.gender);
  const hasFemale = speakers.some((item) => item.gender === "Female"), hasMale = speakers.some((item) => item.gender === "Male");
  unknown.forEach((item, n) => { item.genderHint = hasFemale && !hasMale ? "Male" : hasMale && !hasFemale ? "Female" : n % 2 ? "Male" : "Female"; });
  const blocks = units.filter((unit) => unit.itemStart).length;
  return { kind, reason, units, speakers, skipped, stats, blocks, englishMain, repeatDetected: units.some((unit) => unit.repeatBlock > 1) };
}

function classify(line, englishMain) {
  const text = line.text;
  line.type = "text";
  if (!text) { line.type = "blank"; return; }
  if (SEPARATOR.test(text)) { line.type = "blank"; return; }
  if (PAGE.test(text)) { line.type = "noise"; return; }
  if (PURE_NUMBER.test(text)) { line.type = "boundary"; return; }
  if (DOC_LABEL.test(text) || (text.length <= 40 && !/[。！？.!?]$/.test(text) && /听力原文|听力材料|录音原文|听力稿|录音稿|听力文本|tape\s*script|transcript|audio\s*script|listening\s+script/i.test(text))) { line.type = "noise"; return; }
  if (ANSWER.test(text)) { line.type = "answer"; return; }
  if (/^(?:【|\[)?(?:参考)?(?:译文|翻译|中文翻译|中文大意|大意|参考翻译)(?:】|\])?\s*[:：]/.test(text)) { line.type = "translation"; return; }
  if (SCENE.test(text)) { line.type = "noise"; return; }
  const cue = CUE.exec(text);
  if (cue || BARE_PAUSE.test(text)) {
    const inner = cue ? cue[1] : text;
    if (PAUSE_CUE.test(inner) && (cue || BARE_PAUSE.test(text))) {
      const seconds = Number(PAUSE_CUE.exec(inner)[1]) || 0;
      if (/\d/.test(inner) || /^(?:pause|停顿|暂停|间隔|静音|留白)/i.test(inner.trim())) { line.type = "cue"; line.cue = { type: "silence", duration: Math.round((seconds || 3) * 1000) }; return; }
    }
    if (cue && BEEP_CUE.test(inner) && inner.length <= 24) { line.type = "cue"; line.cue = { type: "beep" }; return; }
    if (cue && MUSIC_CUE.test(inner) && inner.length <= 24) { line.type = "cue"; line.cue = { type: "music" }; return; }
    if (cue && inner.length <= 30 && !/[.?!。？！]$/.test(inner.trim())) { line.type = "noise"; return; }
  }
  if (INLINE_OPTIONS.test(text)) { line.type = "option"; return; }
  if (text.length <= 70 && (HEADING_ZH.test(text) || (text.length <= 40 && HEADING_ZH_PAPER.test(text) && /[\u3400-\u9fff]{2}/.test(text)) || (HEADING_EN.test(text) && !/[.?!]$/.test(text)) || (line.mdHeading && !/[.?!。？！]$/.test(text)))) {
    line.type = "heading";
    line.text = text.replace(/\s*[(（][^)）]*(?:分|题|points?|marks?|minutes?)[^)）]*[)）]\s*$/i, "").replace(/[:：]$/, "").trim();
    return;
  }
  if (INSTRUCTION_EN.test(text) || INSTRUCTION_ZH.test(text) || JUST_HEARD.test(text)) { line.type = "instruction"; return; }
  if (OPTION.test(text)) { line.type = "maybe-option"; line.optionLetter = OPTION.exec(text)[1].toUpperCase(); return; }
  if (QUESTION_NUMBER.test(text) && /[?？]\s*$/.test(text)) {
    const labelled = matchLabel(text);
    if (!(labelled?.numbered && isKnownLabel(labelKey(labelled.label)))) { line.type = "question"; return; }
  }
  const body = matchLabel(text)?.rest || text;
  const c = count(body, CJK), l = count(body, LATIN);
  line.lang = /^[^\u3400-\u9fff]*[A-Za-z]{2}/.test(body) && l >= 4 ? "en" : c >= 2 && c * 2 >= l ? "zh" : l >= 4 ? "en" : "";
}

// Chinese lines in an English script are translations: either the document is mostly English,
// or English and Chinese lines come in pairs (English line, then its translation).
function markTranslations(lines, englishMain) {
  const content = lines.filter((line) => line.type === "text" && line.lang);
  const zh = content.filter((line) => line.lang === "zh");
  if (!zh.length) return;
  let pairs = 0;
  for (let i = 1; i < content.length; i += 1) if (content[i].lang === "zh" && content[i - 1].lang === "en") pairs += 1;
  const en = content.length - zh.length;
  const paired = pairs >= 2 && pairs >= zh.length * 0.6 && en >= zh.length * 0.6;
  if (!englishMain && !paired) return;
  for (let i = 0; i < content.length; i += 1) {
    const line = content[i];
    if (line.lang === "zh" && (englishMain || content[i - 1]?.lang === "en")) line.type = "translation";
  }
  // "Hello there. 你好。" – keep the English, drop the trailing translation.
  for (const line of content) {
    if (line.type !== "text" || line.lang !== "en") continue;
    const tail = /^(.*?[A-Za-z][^\u3400-\u9fff]*?[.!?'")]?)\s*([\u3400-\u9fff（(“"][^A-Za-z]*)$/.exec(line.text);
    if (tail && count(tail[2], CJK) >= 3) { line.text = tail[1].trim(); line.strippedTranslation = true; }
  }
}

function markOptionRuns(lines) {
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].type !== "maybe-option") continue;
    let j = i;
    const letters = [];
    while (j < lines.length && (lines[j].type === "maybe-option" || lines[j].type === "option")) { letters.push(lines[j].optionLetter || "A"); j += 1; }
    const isOptions = letters.includes("C") || letters.includes("D") || (letters.length <= 2 && /^[A-D]$/.test(letters[0]) && i > 0 && (lines[i - 1].type === "question" || QUESTION_NUMBER.test(lines[i - 1].text || "")))
      || (letters.length >= 2 && letters.every((letter, n) => letter === "ABCD"[n]) && letters.length >= 3);
    for (let k = i; k < j; k += 1) lines[k].type = isOptions ? "option" : "text";
    i = j - 1;
  }
}

// Unlabelled two-person dialogue alternates 男声 / 女声 from a guess. What the speakers say often tells:
// "Hello, Mike." is said TO a man, "I'm Lisa." BY a woman, "Good morning, Mrs. Brown." TO a woman.
// Each conversation is swapped when the clues disagree with the guess.
const TITLE_GENDER = { mr: "Male", sir: "Male", mister: "Male", mrs: "Female", ms: "Female", miss: "Female", madam: "Female", "ma'am": "Female" };
const KIN_GENDER = { mom: "Female", mum: "Female", mother: "Female", mommy: "Female", mummy: "Female", grandma: "Female", granny: "Female", aunt: "Female", auntie: "Female", dad: "Male", daddy: "Male", father: "Male", grandpa: "Male", uncle: "Male" };
function nameGender(word) {
  const key = String(word || "").toLowerCase();
  return MALE_NAMES.has(key) ? "Male" : FEMALE_NAMES.has(key) ? "Female" : KIN_GENDER[key] || "";
}
function speakerClues(text) {
  const said = String(text || "");
  const to = [];
  const by = [];
  const vocative = /(?:^|[,.!?;]\s*|\b(?:hi|hello|hey|thanks|thank you|sorry|excuse me|morning|good (?:morning|afternoon|evening|night)|bye|goodbye|dear|oh|well|yes|no)[,\s]+)(?:(Mr|Mrs|Ms|Miss|Sir|Madam|Ma'am)\.?\s*)?([A-Z][a-z]+)?\s*(?=[,!?.]|$)/g;
  for (const m of said.matchAll(vocative)) {
    const title = m[1] ? TITLE_GENDER[m[1].toLowerCase()] : "";
    const gender = title || (m[2] ? nameGender(m[2]) : "");
    if (gender) to.push(gender);
  }
  for (const m of said.matchAll(/\b(?:I'm|I am|this is|my name is|name's)\s+(?:(Mr|Mrs|Ms|Miss)\.?\s+)?([A-Z][a-z]+)/g)) {
    const gender = m[1] ? TITLE_GENDER[m[1].toLowerCase()] : nameGender(m[2]);
    if (gender) by.push(gender);
  }
  return { to, by };
}
function fixUnlabelledGenders(units) {
  const blocks = [];
  let block = [];
  for (const unit of units) {
    if (unit.type === "speech" && unit.role === "line" && (unit.speaker === "男声" || unit.speaker === "女声")) block.push(unit);
    else if (unit.role === "heading" || unit.role === "instruction") { if (block.length) blocks.push(block); block = []; }
  }
  if (block.length) blocks.push(block);
  for (const turns of blocks) {
    let keep = 0;
    let swap = 0;
    for (const unit of turns) {
      const self = unit.speaker === "男声" ? "Male" : "Female";
      const other = self === "Male" ? "Female" : "Male";
      const { to, by } = speakerClues(unit.text);
      for (const gender of to) { if (gender === other) keep += 1; else swap += 1; }
      for (const gender of by) { if (gender === self) keep += 1; else swap += 1; }
    }
    if (swap > keep) for (const unit of turns) unit.speaker = unit.speaker === "男声" ? "女声" : "男声";
  }
}

function dialogueUnits(lines, { cleanup, skip, stats, speakerOf, labeled, include, repeatBlocks }) {
  const units = [];
  let boundary = true;
  let current = "";
  let ownerFromLabelLine = false;
  let turn = 0;
  let lastWasLine = false;
  let repeat = 0;
  let blockGap = 0;
  let structural = true;
  const push = (unit) => {
    if (unit.role === "line" && blockGap) unit.blockGap = blockGap;
    unit.itemStart = boundary || unit.role === "heading";
    unit.startKind = unit.itemStart ? (structural || unit.role !== "line" ? "structure" : "blank") : "";
    structural = false;
    if (unit.type === "speech" && unit.role === "line" && repeat > 1 && repeatBlocks) unit.repeatBlock = repeat;
    units.push(unit);
    boundary = false;
    lastWasLine = unit.role === "line";
  };
  for (const line of lines) {
    const key = `${line.index}${line.sub ? `.${line.sub}` : ""}`;
    const forced = include.has(line.index);
    switch (line.type) {
      case "blank":
        boundary = true; lastWasLine = false; ownerFromLabelLine = false; continue;
      case "boundary":
        boundary = true; structural = true; lastWasLine = false; ownerFromLabelLine = false; continue;
      case "noise": case "answer": case "option": case "printed-question": case "translation":
        if (forced) { push({ key, type: "speech", speaker: NARRATOR, text: line.text, role: "narration" }); continue; }
        if (!cleanup && line.type !== "noise") { push({ key, type: "speech", speaker: NARRATOR, text: line.text, role: "narration" }); continue; }
        skip(line, line.type);
        continue;
      case "cue":
        push({ key, type: line.cue.type, duration: line.cue.duration, text: line.text, role: "cue" });
        continue;
      case "heading":
        boundary = true; structural = true; turn = 0; current = "";
        push({ key, type: "speech", speaker: NARRATOR, text: line.text, role: "heading" });
        continue;
      case "instruction": {
        const hint = repeatHint(line.text);
        if (hint) repeat = hint;
        if (!lastWasLine) boundary = boundary || units.length === 0;
        else boundary = true;
        turn = 0; current = "";
        // "听完每段对话后，你有10秒钟…" is answer time after every conversation, not a pause here.
        const seconds = secondsFrom(line.text);
        const perBlock = seconds && /听完每[段篇个]|每[段篇个][^，。]{0,12}后|after each|at the end of each|following each/i.test(line.text);
        if (perBlock) blockGap = seconds * 1000;
        push({ key, type: "speech", speaker: NARRATOR, text: line.text, role: "instruction", wait: perBlock ? 0 : seconds });
        boundary = true; structural = true;
        continue;
      }
      case "question":
        push({ key, type: "speech", speaker: NARRATOR, text: line.text, role: "question" });
        continue;
      default: break;
    }
    if (line.label) {
      if (line.label.numbered) { boundary = true; structural = true; }
      const speaker = speakerOf(line.label.label);
      current = speaker;
      if (!line.label.rest) { ownerFromLabelLine = true; continue; }
      ownerFromLabelLine = false;
      const text = cleanSpeech(line.label.rest);
      if (text) push({ key, type: "speech", speaker, text, role: speaker === NARRATOR ? "narration" : "line" });
      continue;
    }
    const text = cleanSpeech(line.text);
    if (!text) continue;
    const previous = units[units.length - 1];
    if (ownerFromLabelLine && current) {
      if (previous && previous.speaker === current && previous.role === "line" && !boundary && previous.fromAlone) { previous.text = joinText(previous.text, text); stats.merged += 1; }
      else push({ key, type: "speech", speaker: current, text, role: "line", fromAlone: true });
      boundary = false;
      continue;
    }
    if (labeled) {
      // Wrapped line of the previous turn, or narration between turns.
      if (previous && previous.type === "speech" && previous.role === "line" && !boundary) { previous.text = joinText(previous.text, text); stats.merged += 1; continue; }
      push({ key, type: "speech", speaker: NARRATOR, text, role: "narration" });
      continue;
    }
    // Unlabelled dialogue: merge hard wraps, then alternate two speakers.
    if (previous && previous.role === "line" && !boundary && !line.dash && !TERMINAL.test(previous.text) && (/^[a-z]/.test(text) || previous.text.length > 60)) { previous.text = joinText(previous.text, text); stats.merged += 1; continue; }
    const speaker = turn % 2 === 0 ? "男声" : "女声";
    turn += 1;
    push({ key, type: "speech", speaker, text, role: "line" });
  }
  if (!labeled) fixUnlabelledGenders(units);
  // Blank lines between single turns are just spacing, not separate conversations.
  const chunks = units.filter((unit) => unit.itemStart).length;
  const blankStarts = units.filter((unit) => unit.startKind === "blank").length;
  const lines_ = units.filter((unit) => unit.role === "line").length;
  if (blankStarts >= 1 && lines_ <= chunks * 1.6) for (const unit of units) if (unit.startKind === "blank") unit.itemStart = false;
  return units;
}

function readingUnits(lines, { split, count: wanted, cleanup, skip, stats, include }) {
  // Collect paragraphs from content lines; drop noise.
  const content = [];
  for (const line of lines) {
    const forced = include.has(line.index);
    if (line.type === "blank" || line.type === "boundary") { content.push({ blank: true }); continue; }
    if (["noise", "answer", "option", "printed-question", "translation"].includes(line.type) && !forced) {
      if (!cleanup && line.type !== "noise") { content.push(line); continue; }
      skip(line, line.type); continue;
    }
    content.push(line);
  }
  const texts = content.filter((line) => !line.blank);
  const lengths = texts.map((line) => line.text.length).sort((a, b) => a - b);
  const median = lengths[Math.floor(lengths.length / 2)] || 0;
  const wide = lengths[Math.floor(lengths.length * 0.9)] || 0;
  const open = texts.filter((line, n) => n < texts.length - 1 && !TERMINAL.test(line.text) && line.text.length >= wide * 0.6).length;
  // Hard-wrapped text (PDF, e-mail): many lines that stop mid-sentence near the full line width.
  const wrapped = texts.length >= 3 && wide >= 40 && open >= Math.max(2, texts.length * 0.3);

  if (split === "line") {
    return texts.map((line, n) => ({ key: String(line.index), type: "speech", speaker: NARRATOR, text: cleanSpeech(line.text), role: line.type === "heading" ? "heading" : "line", itemStart: n === 0 }));
  }
  const paragraphs = [];
  let currentParagraph = null;
  for (let n = 0; n < content.length; n += 1) {
    const line = content[n];
    if (line.blank) { currentParagraph = null; continue; }
    const text = cleanSpeech(line.text);
    if (!text) continue;
    const heading = line.type === "heading" || line.mdHeading;
    const startsNew = !currentParagraph || heading || currentParagraph.heading || line.type === "cue"
      || (split !== "blank" && (line.indent || !wrapped))
      || (split !== "blank" && currentParagraph.lines === 1 && !TERMINAL.test(currentParagraph.text) && currentParagraph.lastLength < wide * 0.6 && /^["“(（]?[A-Z\u3400-\u9fff]/.test(text))
      || (split !== "blank" && TERMINAL.test(currentParagraph.text) && (currentParagraph.lastLength < median * 0.7 || /^["“(（]?[A-Z\u3400-\u9fff]/.test(text) && currentParagraph.lastLength < median * 0.85));
    if (startsNew) {
      currentParagraph = { key: String(line.index), text, heading, lines: 1, lastLength: line.text.length, cue: line.type === "cue" ? line.cue : null };
      paragraphs.push(currentParagraph);
    } else {
      currentParagraph.text = joinText(currentParagraph.text, text);
      currentParagraph.lastLength = line.text.length;
      currentParagraph.lines += 1;
      stats.merged += 1;
    }
  }
  // A short first line followed by body text reads as a title.
  const first = paragraphs[0];
  if (first && paragraphs.length > 1 && !first.heading && first.text.length <= 80 && !/[.。!?！？,，;；]$/.test(first.text) && paragraphs[1].text.length > first.text.length) first.heading = true;

  let pieces;
  if (split === "sentence") {
    pieces = [];
    for (const paragraph of paragraphs) {
      if (paragraph.heading || paragraph.cue) { pieces.push({ ...paragraph, start: true }); continue; }
      splitSentences(paragraph.text).forEach((sentence, n) => pieces.push({ key: `${paragraph.key}.${n}`, text: sentence, start: n === 0 }));
    }
  } else if (split === "count") {
    const title = paragraphs[0]?.heading ? paragraphs[0] : null;
    const body = (title ? paragraphs.slice(1) : paragraphs).filter((paragraph) => !paragraph.cue).map((paragraph) => paragraph.text).join("\n\n");
    pieces = (title ? [{ ...title, start: true }] : []).concat(splitTextIntoCount(body, wanted).map((text, n) => ({ key: `c${n}`, text: text.replace(/\s*\n\s*/g, " "), start: true })));
  } else pieces = paragraphs.map((paragraph) => ({ ...paragraph, start: true }));

  return pieces.map((piece, n) => piece.cue
    ? { key: piece.key, type: piece.cue.type, duration: piece.cue.duration, text: piece.text, role: "cue", itemStart: true }
    : { key: piece.key, type: "speech", speaker: NARRATOR, text: piece.text, role: piece.heading ? "heading" : "line", itemStart: n === 0 || piece.start });
}

/** Short Chinese description of what was recognised, for the composer. */
export function describeAnalysis(result) {
  const parts = [];
  const talkers = result.speakers.filter((item) => item.name !== NARRATOR).length;
  // Count conversations: blocks that contain at least one spoken (non-narrator) line.
  let conversations = 0, open = false;
  for (const unit of result.units) {
    if (unit.itemStart) open = false;
    if (!open && unit.type === "speech" && unit.role === "line" && unit.speaker !== NARRATOR) { conversations += 1; open = true; }
  }
  if (result.kind === "dialogue") parts.push(`听力对话${conversations > 1 ? ` · ${conversations} 段对话` : ""}${talkers ? ` · ${talkers} 个说话人` : ""}`);
  else parts.push(`朗读稿 · ${result.units.filter((unit) => unit.type === "speech").length} 段`);
  const dropped = [];
  if (result.stats.options) dropped.push(`${result.stats.options} 行选项`);
  if (result.stats.questions) dropped.push(`${result.stats.questions} 道印刷题目`);
  if (result.stats.answers) dropped.push(`${result.stats.answers} 行答案解析`);
  if (result.stats.translations) dropped.push(`${result.stats.translations} 行译文`);
  if (result.stats.noise) dropped.push(`${result.stats.noise} 行页码/标注`);
  return { headline: parts.join(""), reason: result.reason, dropped, merged: result.stats.merged };
}
