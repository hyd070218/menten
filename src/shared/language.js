export function detectTextLanguage(text) {
  const source = String(text || "");
  const counts = {
    zh: (source.match(/[\u3400-\u4dbf\u4e00-\u9fff]/g) || []).length,
    en: (source.match(/[A-Za-z]/g) || []).length,
    ja: (source.match(/[\u3040-\u30ff]/g) || []).length,
    ko: (source.match(/[\uac00-\ud7af]/g) || []).length,
  };
  const visible = counts.zh + counts.en + counts.ja + counts.ko;
  if (!visible) return { code: "neutral", label: "未识别", confidence: 0, counts };
  if (counts.ja >= 3 && counts.ja >= counts.en * 0.2) return { code: "ja", label: "日语", confidence: counts.ja / visible, counts };
  if (counts.ko >= 3 && counts.ko >= counts.en * 0.2) return { code: "ko", label: "韩语", confidence: counts.ko / visible, counts };
  if (counts.zh >= 2 && counts.zh >= counts.en * 0.16) return { code: "zh", label: "中文", confidence: counts.zh / visible, counts };
  if (counts.en >= 2) return { code: "en", label: "英语", confidence: counts.en / visible, counts };
  if (counts.zh) return { code: "zh", label: "中文", confidence: counts.zh / visible, counts };
  return { code: "neutral", label: "未识别", confidence: 0, counts };
}

export function dominantProjectLanguage(segments = []) {
  const totals = { zh: 0, en: 0, ja: 0, ko: 0 };
  for (const segment of segments) {
    if (segment?.type !== "speech" || segment.enabled === false) continue;
    const detected = detectTextLanguage(segment.text);
    for (const key of Object.keys(totals)) totals[key] += detected.counts[key] || 0;
  }
  const ranked = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const [code, count] = ranked[0] || ["neutral", 0];
  if (!count) return { code: "neutral", label: "未识别", counts: totals };
  return { code, label: ({ zh: "中文", en: "英语", ja: "日语", ko: "韩语" })[code] || "未识别", counts: totals };
}

export function voiceMatchesLanguage(voice, code) {
  const locale = String(voice?.locale || "").toLowerCase();
  if (code === "zh") return /^(zh|yue)-/.test(locale);
  if (code === "en") return /^en-/.test(locale);
  if (code === "ja") return /^ja-/.test(locale);
  if (code === "ko") return /^ko-/.test(locale);
  return true;
}
