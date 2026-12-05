const LANGUAGE_NAMES = {
  zh: "中文", en: "英语", yue: "粤语", ja: "日语", ko: "韩语", fr: "法语", de: "德语", es: "西班牙语",
  pt: "葡萄牙语", it: "意大利语", ru: "俄语", ar: "阿拉伯语", hi: "印地语", th: "泰语", vi: "越南语",
  id: "印度尼西亚语", ms: "马来语", tr: "土耳其语", nl: "荷兰语", pl: "波兰语", sv: "瑞典语", da: "丹麦语",
  nb: "挪威语", fi: "芬兰语", cs: "捷克语", el: "希腊语", he: "希伯来语", uk: "乌克兰语", ro: "罗马尼亚语",
  hu: "匈牙利语", bg: "保加利亚语", ca: "加泰罗尼亚语", sk: "斯洛伐克语", sl: "斯洛文尼亚语", hr: "克罗地亚语",
  sr: "塞尔维亚语", ta: "泰米尔语", te: "泰卢固语", bn: "孟加拉语", ur: "乌尔都语", fa: "波斯语", sw: "斯瓦希里语",
};

const REGION_NAMES = {
  CN: "中国大陆", HK: "中国香港", TW: "中国台湾", MO: "中国澳门", US: "美国", GB: "英国", AU: "澳大利亚",
  CA: "加拿大", SG: "新加坡", IN: "印度", IE: "爱尔兰", NZ: "新西兰", ZA: "南非", PH: "菲律宾", MY: "马来西亚",
  JP: "日本", KR: "韩国", FR: "法国", DE: "德国", ES: "西班牙", MX: "墨西哥", BR: "巴西", PT: "葡萄牙", IT: "意大利",
  RU: "俄罗斯", SA: "沙特阿拉伯", AE: "阿联酋", EG: "埃及", TR: "土耳其", TH: "泰国", VN: "越南", ID: "印度尼西亚",
  KE: "肯尼亚", NG: "尼日利亚", TZ: "坦桑尼亚", GH: "加纳", PK: "巴基斯坦", BD: "孟加拉国", LK: "斯里兰卡",
  CH: "瑞士", AT: "奥地利", BE: "比利时", NL: "荷兰", SE: "瑞典", NO: "挪威", DK: "丹麦", FI: "芬兰",
};

const PERSON_NAMES_ZH = {
  xiaobei: "晓北", xiaochen: "晓辰", xiaohan: "晓涵", xiaomeng: "晓梦", xiaomo: "晓墨", xiaoni: "晓妮",
  xiaoqiu: "晓秋", xiaorui: "晓睿", xiaoshuang: "晓双", xiaoxiao: "晓晓", xiaoxuan: "晓萱", xiaoyan: "晓颜",
  xiaoyi: "晓伊", xiaoyou: "晓悠", yunjian: "云健", yunjie: "云杰", yunfeng: "云枫", yunhao: "云皓",
  yunxia: "云夏", yunxi: "云希", yunyang: "云扬", yunye: "云野", yunyi: "云逸", yunze: "云泽",
  hiugaai: "晓佳", hiumaan: "晓曼", wanlung: "云龙", hsiaochen: "晓臻", hsiaoyu: "晓雨", yunjhe: "云哲",
  xiaomin: "晓敏", yunsong: "云松",
};

const languageDisplay = typeof Intl !== "undefined" && Intl.DisplayNames
  ? new Intl.DisplayNames(["zh-CN"], { type: "language", fallback: "code" }) : null;
const regionDisplay = typeof Intl !== "undefined" && Intl.DisplayNames
  ? new Intl.DisplayNames(["zh-CN"], { type: "region", fallback: "code" }) : null;

function safeDisplayName(display, code, fallback) {
  if (!display || !code) return fallback;
  try { return display.of(code) || fallback; }
  catch { return fallback; }
}

export function localeParts(locale = "") {
  const source = String(locale || "").trim().replace(/_/g, "-");
  if (!source) return { language: "", script: "", region: "" };

  // BCP-47 tags may contain a four-letter script before the region, for example
  // zh-Hans-CN, sr-Cyrl-RS and az-Latn-AZ. Treating the second subtag as a
  // region sends "HANS/CYRL/LATN" to Intl.DisplayNames(type=region), which
  // throws RangeError("invalid_argument") in Chromium/Node.
  try {
    if (typeof Intl !== "undefined" && Intl.Locale) {
      const parsed = new Intl.Locale(source);
      return {
        language: String(parsed.language || "").toLowerCase(),
        script: String(parsed.script || ""),
        region: String(parsed.region || "").toUpperCase(),
      };
    }
  } catch {
    // Fall through to a conservative parser for malformed/legacy tags.
  }

  const parts = source.split("-").filter(Boolean);
  const language = String(parts[0] || "").toLowerCase();
  const scriptPart = parts.slice(1).find((part) => /^[A-Za-z]{4}$/.test(part)) || "";
  const regionPart = parts.slice(1).find((part) => /^(?:[A-Za-z]{2}|\d{3})$/.test(part)) || "";
  const script = scriptPart ? `${scriptPart[0].toUpperCase()}${scriptPart.slice(1).toLowerCase()}` : "";
  return { language, script, region: regionPart.toUpperCase() };
}

export function localeLabel(locale = "") {
  const { language, region } = localeParts(locale);
  const languageName = LANGUAGE_NAMES[language]
    || safeDisplayName(languageDisplay, language, language || "未知语言");
  const regionName = REGION_NAMES[region]
    || safeDisplayName(regionDisplay, region, region || "其他地区");
  return region ? `${languageName}（${regionName}）` : languageName;
}

export function voicePersonName(voice = {}) {
  const shortName = String(voice.shortName || "");
  const fromShort = (shortName.split("-").at(-1) || shortName).replace(/Neural$/i, "");
  const local = String(voice.localName || voice.displayName || "")
    .replace(/^Microsoft\s+/i, "")
    .replace(/\s+Online\s*\(Natural\).*$/i, "")
    .replace(/\s+-\s+.*$/i, "")
    .trim();
  let name = local && !/^Microsoft/i.test(local) ? local : fromShort;
  if (!name || name.length > 38) name = fromShort || "未命名";
  const multilingual = /Multilingual/i.test(shortName);
  name = name.replace(/Multilingual/ig, "").trim();
  const { language } = localeParts(voice.locale);
  if (["zh", "yue"].includes(language)) name = PERSON_NAMES_ZH[name.toLowerCase()] || name;
  return `${name}${multilingual ? "·多语言" : ""}`;
}

export function voiceLabel(voice = {}, { gender = true } = {}) {
  const marker = voice.gender === "Female" ? "女" : voice.gender === "Male" ? "男" : "中性";
  return `${localeLabel(voice.locale)} · ${voicePersonName(voice)}${gender ? `（${marker}）` : ""}`;
}

export function voiceSearchText(voice = {}) {
  return `${voiceLabel(voice)} ${voice.shortName || ""} ${voice.localName || ""} ${voice.displayName || ""} ${voice.locale || ""}`.toLowerCase();
}
