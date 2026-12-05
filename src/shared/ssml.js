export function escapeXml(value = "") {
  return String(value).replace(/[<>&'\"]/g, (char) => ({
    "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", "\"": "&quot;",
  })[char]);
}

export function signedPercent(value) {
  const n = Math.max(-100, Math.min(200, Number(value) || 0));
  return `${n >= 0 ? "+" : ""}${Math.round(n)}%`;
}

export function signedHz(value) {
  const n = Math.max(-100, Math.min(100, Number(value) || 0));
  return `${n >= 0 ? "+" : ""}${Math.round(n)}Hz`;
}

export function buildAzureSsml(segment, voice, options = {}) {
  const voiceName = voice?.shortName || voice?.ShortName || options.defaultVoice;
  if (!voiceName) throw new Error("尚未选择声音");
  const locale = voice?.locale || voice?.Locale || voiceName.slice(0, 5) || "en-US";
  const text = escapeXml(segment.text || "");
  const prosody = `<prosody rate="${signedPercent(segment.rate)}" pitch="${signedHz(segment.pitch)}" volume="${signedPercent(segment.volume)}">${text}</prosody>`;
  const style = segment.style && segment.style !== "default" ? segment.style : "";
  const role = segment.role && segment.role !== "default" ? segment.role : "";
  const degree = Math.max(.01, Math.min(2, Number(segment.styleDegree) || 1));
  let inner = prosody;
  if (style || role) {
    const styleAttr = style ? ` style="${escapeXml(style)}" styledegree="${degree.toFixed(2)}"` : "";
    const roleAttr = role ? ` role="${escapeXml(role)}"` : "";
    inner = `<mstts:express-as${styleAttr}${roleAttr}>${prosody}</mstts:express-as>`;
  }
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${escapeXml(locale)}"><voice name="${escapeXml(voiceName)}">${inner}</voice></speak>`;
}

export function normalizeVoice(raw) {
  const genderValue = raw.gender ?? raw.Gender;
  const gender = genderValue === 1 ? "Female" : genderValue === 2 ? "Male" : genderValue === 3 ? "Neutral" : (genderValue || "Unknown");
  return {
    shortName: raw.shortName || raw.ShortName || raw.name || raw.Name || "",
    displayName: raw.displayName || raw.DisplayName || raw.FriendlyName || raw.LocalName || "",
    localName: raw.localName || raw.LocalName || raw.DisplayName || raw.FriendlyName || "",
    locale: raw.locale || raw.Locale || "",
    localeName: raw.localeName || raw.LocaleName || raw.Locale || "",
    gender,
    styles: [...(raw.styleList || raw.StyleList || raw.styles || [])],
    roles: [...(raw.rolePlayList || raw.RolePlayList || raw.roles || [])],
    status: raw.status || raw.Status || "GA",
    voiceType: raw.voiceType || raw.VoiceType || "Neural",
    wordsPerMinute: Number(raw.wordsPerMinute || raw.WordsPerMinute || 150),
    secondaryLocales: [...(raw.secondaryLocaleList || raw.SecondaryLocaleList || raw.secondaryLocales || [])],
    personalities: [...(raw.personalities || raw.VoiceTag?.VoicePersonalities || [])].map((item) => String(item).trim()).filter(Boolean),
    categories: [...(raw.categories || raw.VoiceTag?.ContentCategories || [])].map((item) => String(item).trim()).filter(Boolean),
  };
}

export function safeFilename(value, fallback = "听力音频") {
  const cleaned = String(value || "").replace(/[<>:\"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").trim();
  return (cleaned || fallback).slice(0, 80);
}

