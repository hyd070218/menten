import { localeLabel, localeParts, voicePersonName, voiceSearchText } from "../shared/voices.js";
import { classifySpeaker } from "../shared/project.js";
import { detectTextLanguage } from "../shared/language.js";

let voices = [];
let byName = new Map();

export function setVoices(list) {
  voices = sortVoices((list || []).filter((voice) => voice?.shortName));
  byName = new Map(voices.map((voice) => [voice.shortName, voice]));
  for (const voice of voices) voice._search = `${voiceSearchText(voice)} ${accentLabel(voice.locale)} ${(voice.personalities || []).map(tagLabel).join(" ")}`.toLowerCase();
}
export const allVoices = () => voices;
export const getVoice = (name) => byName.get(name) || null;
export const hasVoices = () => voices.length > 0;

const ACCENTS = {
  "en-US": "美式英语", "en-GB": "英式英语", "en-AU": "澳式英语", "en-CA": "加拿大英语", "en-IN": "印度英语", "en-IE": "爱尔兰英语",
  "en-NZ": "新西兰英语", "en-ZA": "南非英语", "en-SG": "新加坡英语", "en-HK": "香港英语", "en-PH": "菲律宾英语",
  "zh-CN": "普通话", "zh-TW": "台湾国语", "zh-HK": "粤语", "yue-CN": "粤语",
};
const DIALECTS = { liaoning: "东北话", shaanxi: "陕西话", sichuan: "四川话", henan: "河南话", shandong: "山东话", guangxi: "广西话" };
export function accentLabel(locale = "") {
  const dialect = /^zh-CN-([a-z]+)$/i.exec(locale);
  if (dialect) return DIALECTS[dialect[1].toLowerCase()] || "汉语方言";
  const { language, region } = localeParts(locale);
  const key = `${language}-${region}`;
  if (ACCENTS[key]) return ACCENTS[key];
  return localeLabel(locale);
}

const TAGS = {
  Warm: "温暖", Confident: "自信", Authentic: "真实", Honest: "诚恳", Approachable: "亲切", Casual: "随和", Sincere: "真诚",
  Reliable: "可靠", Authority: "权威", Rational: "理性", Lively: "活泼", Friendly: "友好", Considerate: "体贴", Comfort: "舒缓",
  Positive: "积极", Expressive: "生动", Caring: "关怀", Pleasant: "悦耳", Cheerful: "开朗", Clear: "清晰", Conversational: "口语",
  Cute: "童声", Passion: "激昂", Sunshine: "阳光", Professional: "专业", Calm: "沉稳", Gentle: "温柔", Bright: "明亮",
  Soft: "柔和", Energetic: "有活力", Cheerful2: "开朗", Serious: "严肃", Thoughtful: "沉思", Upbeat: "轻快", Engaging: "有感染力",
  Emotional: "富有情感", Humorous: "幽默", Mature: "成熟", Deep: "低沉", Crisp: "干脆", Articulate: "吐字清楚",
};
export const tagLabel = (tag) => TAGS[tag] || tag;
export const genderLabel = (gender) => (gender === "Female" ? "女" : gender === "Male" ? "男" : "中性");
export const personName = (voice) => (voice ? voicePersonName(voice) : "未选择");

export function voiceSummary(name) {
  const voice = getVoice(name);
  if (!voice) return name ? { name: name.replace(/^[a-z]{2,3}-[A-Z]{2}-/, "").replace(/Neural$/, ""), meta: "声音列表加载中" } : { name: "未选择声音", meta: "点击选择" };
  const tags = (voice.personalities || []).slice(0, 2).map(tagLabel).join("、");
  return { name: personName(voice), meta: [accentLabel(voice.locale), genderLabel(voice.gender), tags].filter(Boolean).join(" · ") };
}

// Hand-picked voices that sound natural in listening material. The order is the order of assignment.
export const RECOMMENDED = {
  // Ordered by how natural and how quick they are on the read-aloud service (measured 2026-12).
  "en-us": {
    Female: ["en-US-JennyNeural", "en-US-AriaNeural", "en-US-EmmaNeural", "en-US-AvaNeural", "en-US-MichelleNeural"],
    Male: ["en-US-GuyNeural", "en-US-BrianNeural", "en-US-ChristopherNeural", "en-US-SteffanNeural", "en-US-RogerNeural", "en-US-EricNeural", "en-US-AndrewNeural"],
    narrator: ["en-US-ChristopherNeural", "en-US-MichelleNeural"],
    child: ["en-US-AnaNeural"],
  },
  "en-gb": {
    Female: ["en-GB-LibbyNeural", "en-GB-SoniaNeural"],
    Male: ["en-GB-RyanNeural", "en-GB-ThomasNeural"],
    narrator: ["en-GB-RyanNeural", "en-GB-LibbyNeural"],
    child: ["en-GB-MaisieNeural"],
  },
  zh: {
    Female: ["zh-CN-XiaoxiaoNeural", "zh-CN-XiaoyiNeural"],
    Male: ["zh-CN-YunxiNeural", "zh-CN-YunjianNeural", "zh-CN-YunyangNeural"],
    narrator: ["zh-CN-YunyangNeural", "zh-CN-XiaoxiaoNeural"],
    child: ["zh-CN-YunxiaNeural", "zh-CN-XiaoyiNeural"],
  },
};
export const RECOMMENDED_SET = new Set(Object.values(RECOMMENDED).flatMap((group) => Object.values(group).flat()));

// Most listening and reading material uses American / British English or Mainland Mandarin, so those
// voices come first everywhere (lists, search, suggestions); every other voice stays available after them.
const RECOMMENDED_ORDER = new Map([...new Set(Object.values(RECOMMENDED).flatMap((group) => [...group.Female, ...group.Male, ...group.narrator, ...group.child]))].map((name, index) => [name, index]));
/** prefer: "us" | "gb" | "zh" — which of the three common accents leads. */
export function localeRank(locale = "", prefer = "us") {
  const lead = prefer === "zh" ? ["zh-CN", "en-US", "en-GB"] : prefer === "gb" ? ["en-GB", "en-US", "zh-CN"] : ["en-US", "en-GB", "zh-CN"];
  const at = lead.indexOf(locale);
  if (at >= 0) return at;
  if (/^en-/.test(locale)) return 3;
  if (/^(zh|yue)-/.test(locale)) return 4;
  return 5;
}
export function voiceRank(voice, prefer = "us") {
  const recommended = RECOMMENDED_ORDER.get(voice.shortName);
  return [localeRank(String(voice.locale || ""), prefer), recommended ?? 1000, /Multilingual/.test(voice.shortName) ? 1 : 0];
}
export function sortVoices(list, prefer = "us") {
  const keyed = list.map((voice) => ({ voice, rank: voiceRank(voice, prefer) }));
  keyed.sort((a, b) => a.rank[0] - b.rank[0] || (a.rank[0] >= 5 ? String(a.voice.locale).localeCompare(String(b.voice.locale)) : 0) || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2] || personName(a.voice).localeCompare(personName(b.voice)));
  return keyed.map((item) => item.voice);
}
/** The recommended voices, leading with the preferred accent. */
export function recommendedVoices(prefer = "us") {
  const groups = prefer === "zh" ? ["zh", "en-us", "en-gb"] : prefer === "gb" ? ["en-gb", "en-us", "zh"] : ["en-us", "en-gb", "zh"];
  return [...new Set(groups.flatMap((key) => [...RECOMMENDED[key].Female, ...RECOMMENDED[key].Male, ...RECOMMENDED[key].child]))];
}

const FEMALE_NAMES = new Set("mary lisa anna anne emma jenny jennifer kate katie sarah linda susan amy lucy lily alice jane helen julia sophie grace rose emily olivia ava mia ella chloe laura rachel jessica nancy betty karen sally kelly molly amanda diana nina tina wendy zoe ann jill joan judy liz maggie meg nora pam ruth tracy vicky yvonne clare claire ellen ms mrs miss madam woman girl lady mother mom mum sister aunt grandma waitress hostess daughter wife queen princess 女 女士 妈妈 母亲 姐姐 妹妹 奶奶 阿姨 小红 小丽 李华".split(" "));
const MALE_NAMES = new Set("tom john mike michael david peter jack bob sam mark james paul steve steven bill jim tony ben dan daniel henry frank george harry jerry kevin larry nick robert ryan scott tim william alex adam andrew brian chris eric fred greg jason joe ken leo luke max oliver ray roger ted victor mr sir man boy gentleman father dad brother uncle grandpa waiter husband son king prince professor 男 先生 爸爸 父亲 哥哥 弟弟 爷爷 叔叔 小明 小刚".split(" "));

export function guessGender(label = "") {
  const key = String(label).trim().toLowerCase().replace(/[.:：]/g, "");
  const kind = classifySpeaker(key);
  if (kind === "male" || kind === "speaker-a") return "Male";
  if (kind === "female" || kind === "speaker-b") return "Female";
  if (kind === "narrator" || /旁白|朗读|播音|narrat|announc|host|主持/.test(key)) return "narrator";
  const first = key.split(/[\s_-]+/)[0];
  if (FEMALE_NAMES.has(first) || FEMALE_NAMES.has(key)) return "Female";
  if (MALE_NAMES.has(first) || MALE_NAMES.has(key)) return "Male";
  return "";
}

export function languageOf(texts) {
  const joined = [].concat(texts).join(" ").slice(0, 4000);
  const code = detectTextLanguage(joined).code;
  return code === "zh" ? "zh" : code === "en" || code === "neutral" ? "en" : code;
}

// Pick a natural voice for a speaker that is not yet used by another speaker.
export function suggestVoice({ label = "", language = "en", accent = "us", used = new Set(), gender = "" } = {}) {
  const want = gender || guessGender(label);
  const pools = [];
  if (language === "zh" || accent === "zh") pools.push(RECOMMENDED.zh);
  if (language === "en" || (accent === "zh" && language !== "zh")) pools.push(accent === "gb" ? RECOMMENDED["en-gb"] : RECOMMENDED["en-us"], accent === "gb" ? RECOMMENDED["en-us"] : RECOMMENDED["en-gb"]);
  let order = want === "narrator" ? ["narrator", "Female", "Male"] : want === "Male" ? ["Male"] : want === "Female" ? ["Female"] : ["Female", "Male"];
  // Without a hint from the label, contrast with the speakers already cast.
  if (!want && used.size) {
    const genders = [...used].map((name) => getVoice(name)?.gender || (/(Guy|Andrew|Brian|Christopher|Eric|Roger|Steffan|Ryan|Thomas|Yun)/.test(name) ? "Male" : "Female"));
    const females = genders.filter((g) => g === "Female").length;
    const males = genders.filter((g) => g === "Male").length;
    order = females > males ? ["Male", "Female"] : ["Female", "Male"];
  }
  const available = (name) => (!voices.length || byName.has(name));
  for (const pool of pools) {
    for (const key of order) for (const name of pool[key] || []) if (!used.has(name) && available(name)) return name;
  }
  for (const pool of pools) for (const key of order) for (const name of pool[key] || []) if (available(name)) return name;
  // Other languages: first matching voice.
  const prefix = language === "ja" ? "ja-" : language === "ko" ? "ko-" : "";
  const match = voices.find((voice) => prefix && voice.locale?.startsWith(prefix) && !used.has(voice.shortName) && (!want || want === "narrator" || voice.gender === want));
  return match?.shortName || (language === "zh" || accent === "zh" ? "zh-CN-XiaoxiaoNeural" : accent === "gb" ? "en-GB-SoniaNeural" : "en-US-JennyNeural");
}

export function defaultAuditionText(voice) {
  const locale = String(voice?.locale || "").toLowerCase();
  if (locale.startsWith("zh-hk") || locale.startsWith("yue")) return "你好，歡迎收聽今日嘅英語聽力練習。";
  if (locale.startsWith("zh")) return "你好，欢迎使用声序。下面开始播放今天的听力材料。";
  if (locale.startsWith("ja")) return "こんにちは。今日のリスニング練習を始めましょう。";
  if (locale.startsWith("ko")) return "안녕하세요. 오늘의 듣기 연습을 시작하겠습니다.";
  if (locale.startsWith("fr")) return "Bonjour, bienvenue dans cet exercice d'écoute.";
  if (locale.startsWith("de")) return "Hallo und willkommen zu dieser Hörübung.";
  if (locale.startsWith("es")) return "Hola, bienvenidos a este ejercicio de comprensión auditiva.";
  if (locale.startsWith("en")) return "Hi there. Shall we meet at the library after class to finish the project?";
  return "Hello, welcome to today's listening practice.";
}
