import { localeParts } from "./voices.js";

// M49 continental regions. A voice may have a script, a numeric region or no region.
const regions = [
  ["asia", "亚洲", "142 030 034 035 143 145 AF AM AZ CY BH BD BT BN KH CN CX CC GE HK IN ID IR IQ IL JP JO KZ KP KR KW KG LA LB MO MY MV MN MM NP OM PK PS PH QA SA SG LK SY TW TJ TH TL TR TM AE UZ VN YE IO"],
  ["europe", "欧洲", "150 154 039 155 151 AL AD AT AX BY BE BA BG HR CZ DK EE FO FI FR DE GI GR GG VA HU IS IE IM IT JE XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SJ SE CH UA GB"],
  ["americas", "美洲", "019 021 013 029 005 419 AI AG AR AW BS BB BZ BM BO BQ BR VG CA KY CL CO CR CU CW DM DO EC SV FK GF GL GD GP GT GY HT HN JM MQ MX MS NI PA PY PE PR BL KN LC MF PM VC SX SR TT TC US UY VE VI GS"],
  ["africa", "非洲", "002 011 014 015 017 018 DZ AO BJ BW BF BI CV CM CF TD KM CG CD DJ EG GQ ER SZ ET GA GM GH GN GW CI KE LS LR LY MG MW ML MR MU YT MA MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW TF"],
  ["oceania", "大洋洲", "009 053 054 057 061 AS AU CK FJ PF GU KI MH FM NR NC NZ NU NF MP PW PG PN WS SB TK TO TV UM VU WF"],
  ["other", "其他地区", ""],
];
const lookup = new Map(regions.flatMap(([id,, codes]) => codes.split(" ").filter(Boolean).map(code => [code, id])));
export function voiceRegion(locale) {
  return lookup.get(localeParts(locale).region) || "other";
}
export function regionOptions(voices) {
  const available = new Set(voices.map(v => voiceRegion(v.locale)));
  return regions.filter(([id]) => available.has(id)).map(([id, label]) => ({ id, label }));
}

export const accents = [
  ["any", "全部发音"], ["mandarin", "大陆普通话"], ["cantonese", "粤语"],
  ["american", "美式英语"], ["british", "英式英语"],
];
export function accentMatches(voice, accent) {
  const locale = String(voice.locale || "").toLowerCase().replace(/_/g, "-");
  const id = String(voice.shortName || "").toLowerCase();
  if (accent === "mandarin") return /^(cmn(?:-|$)|zh-(?:hans-)?cn$)/.test(locale) && !/liaoning|shaanxi|henan|shandong|sichuan|yue|guangxi/.test(id);
  if (accent === "cantonese") return /^(yue(?:-|$)|zh-(?:hant-)?hk(?:-|$))/.test(locale) || /^zh-cn-(?:guangxi|guangdong)-/.test(id) && /cantonese/i.test(voice.displayName || "");
  if (accent === "american") return /^en-us(?:-|$)/.test(locale);
  if (accent === "british") return /^en-gb(?:-|$)/.test(locale);
  return true;
}
