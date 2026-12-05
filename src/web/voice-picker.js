import { $, el, escapeHtml, debounce } from "./dom.js";
import { icon } from "./icons.js";
import { state, project, toggleFavorite, rememberVoice } from "./store.js";
import { allVoices, getVoice, accentLabel, genderLabel, personName, tagLabel, RECOMMENDED_SET, defaultAuditionText, languageOf, sortVoices, recommendedVoices } from "./voice-model.js";

let ctx = null;
let options = null;
let chip = "recommended";
let gender = "all";
let rows = [];
let active = -1;
let auditioning = "";
let prefer = "us"; // which common accent leads the lists: "us" | "gb" | "zh"

// The three accents most listening material uses come first; the rest stay one click away.
const CHIPS = [
  ["recommended", "推荐"], ["en-us", "美式英语"], ["en-gb", "英式英语"], ["zh", "普通话"], ["favorites", "收藏"], ["recents", "最近"],
  ["en-other", "其他英语"], ["zh-other", "粤语·台湾·方言"], ["other", "其他语言"], ["all", "全部"],
];

export function initVoicePicker(context) {
  ctx = context;
  const dialog = $("voiceDialog");
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target.closest("[data-close]")) dialog.close();
  });
  dialog.addEventListener("close", () => { if (auditioning) ctx.stopAudition(); auditioning = ""; options = null; });
  $("voiceSearch").addEventListener("input", debounce(() => { active = 0; renderList(); }, 80));
  $("voiceChips").addEventListener("click", (event) => {
    const button = event.target.closest("[data-chip]");
    if (!button) return;
    chip = button.dataset.chip; active = 0; renderChips(); renderList();
  });
  $("voiceGender").addEventListener("click", (event) => {
    const button = event.target.closest("[data-gender]");
    if (!button) return;
    gender = button.dataset.gender;
    for (const item of $("voiceGender").querySelectorAll("button")) item.setAttribute("aria-pressed", String(item === button));
    active = 0; renderList();
  });
  $("voiceList").addEventListener("click", (event) => {
    const row = event.target.closest(".voice-row");
    if (!row) return;
    const name = row.dataset.voice;
    if (event.target.closest(".v-play")) return audition(name);
    if (event.target.closest(".v-star")) {
      const on = toggleFavorite(name);
      event.target.closest(".v-star").classList.toggle("on", on);
      renderChips();
      return;
    }
    pick(name);
  });
  // After arrow keys the user is browsing the list: Space auditions instead of typing into the search box.
  let browsing = false;
  $("voiceSearch").addEventListener("input", () => { browsing = false; });
  dialog.addEventListener("keydown", (event) => {
    if (event.target === $("auditionText")) { if (event.key === "Enter") { event.preventDefault(); if (rows[active]) audition(rows[active]); } return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      browsing = true;
      active = Math.max(0, Math.min(rows.length - 1, active + (event.key === "ArrowDown" ? 1 : -1)));
      paintActive(true);
    } else if (event.key === "Enter" && rows[active]) { event.preventDefault(); pick(rows[active]); }
    else if (event.key === " " && rows[active] && (event.target !== $("voiceSearch") || browsing || !$("voiceSearch").value.trim())) { event.preventDefault(); audition(rows[active]); }
  });
}

export function openVoicePicker(config) {
  options = config;
  const dialog = $("voiceDialog");
  $("voiceDialogTitle").textContent = config.title || "选择声音";
  $("voiceDialogSub").textContent = config.subtitle || "";
  $("voiceSearch").value = "";
  const current = getVoice(config.current);
  const locale = String(current?.locale || "");
  const sampleLanguage = config.sample ? languageOf([config.sample]) : "";
  prefer = sampleLanguage === "zh" || (!sampleLanguage && /^zh-CN$/.test(locale)) ? "zh" : /^en-GB/.test(locale) || (!locale && (config.accent || project()?.settings?.accent) === "gb") ? "gb" : "us";
  chip = !config.current || RECOMMENDED_SET.has(config.current) ? "recommended"
    : /^en-US/.test(locale) ? "en-us" : /^en-GB/.test(locale) ? "en-gb" : locale === "zh-CN" ? "zh"
    : /^en-/.test(locale) ? "en-other" : /^(zh|yue)-/.test(locale) ? "zh-other" : "other";
  gender = "all";
  for (const item of $("voiceGender").querySelectorAll("button")) item.setAttribute("aria-pressed", String(item.dataset.gender === "all"));
  $("auditionText").value = config.sample || "";
  $("auditionText").placeholder = "留空时使用默认试听句";
  $("voiceScopeWrap").hidden = !config.scope;
  if (config.scope) { $("voiceScopeLabel").textContent = config.scope.label; $("voiceScope").checked = Boolean(config.scope.checked); }
  renderChips();
  active = -1;
  renderList();
  dialog.showModal();
  const index = rows.indexOf(config.current);
  active = index >= 0 ? index : 0;
  paintActive(true);
  $("voiceSearch").focus();
}

function matchesChip(voice, key) {
  const locale = String(voice.locale || "");
  if (key === "en-us") return /^en-US/.test(locale);
  if (key === "en-gb") return /^en-GB/.test(locale);
  if (key === "en-other") return /^en-/.test(locale) && !/^en-(US|GB)/.test(locale);
  if (key === "zh") return locale === "zh-CN";
  if (key === "zh-other") return /^(zh-|yue)/.test(locale) && locale !== "zh-CN";
  if (key === "other") return !/^(en|zh|yue)-/.test(locale);
  if (key === "favorites") return state.prefs.favorites.includes(voice.shortName);
  if (key === "recents") return state.prefs.recents.includes(voice.shortName);
  return true;
}

function renderChips() {
  const voices = allVoices();
  const host = $("voiceChips");
  host.textContent = "";
  for (const [key, label] of CHIPS) {
    let count = "";
    if (key === "favorites") count = state.prefs.favorites.length;
    else if (key === "recents") count = state.prefs.recents.length;
    else if (key !== "recommended" && key !== "all") count = voices.filter((voice) => matchesChip(voice, key)).length;
    if ((key === "favorites" || key === "recents") && !count) continue;
    host.append(el("button", { class: "chip", type: "button", dataset: { chip: key }, "aria-pressed": String(chip === key), html: `${label}${count !== "" ? ` <small>${count}</small>` : ""}` }));
  }
}

function candidates() {
  const query = $("voiceSearch").value.trim().toLowerCase();
  const voices = allVoices();
  let list;
  if (query) list = sortVoices(voices.filter((voice) => query.split(/\s+/).every((term) => voice._search.includes(term))), prefer);
  else if (chip === "recommended") list = recommendedVoices(prefer).map(getVoice).filter(Boolean);
  else if (chip === "recents") list = state.prefs.recents.map(getVoice).filter(Boolean);
  else list = sortVoices(voices.filter((voice) => matchesChip(voice, chip)), prefer);
  if (gender !== "all") list = list.filter((voice) => voice.gender === gender);
  return list;
}

function renderList() {
  const host = $("voiceList");
  const list = candidates();
  host.textContent = "";
  rows = list.map((voice) => voice.shortName);
  $("voiceCount").textContent = `${list.length} 个声音`;
  if (!list.length) {
    host.append(el("div", { class: "voice-empty", text: allVoices().length ? "没有符合条件的声音，换个关键词试试" : "声音列表加载中…" }));
    return;
  }
  let group = "";
  const grouped = chip !== "recents" && chip !== "favorites";
  const fragment = document.createDocumentFragment();
  for (const voice of list) {
    const label = accentLabel(voice.locale);
    if (grouped && label !== group) { group = label; fragment.append(el("div", { class: "voice-group-label", text: label })); }
    const favorite = state.prefs.favorites.includes(voice.shortName);
    const current = options?.current === voice.shortName;
    const tags = (voice.personalities || []).slice(0, 3).map((tag) => `<span>${escapeHtml(tagLabel(tag))}</span>`).join("");
    const row = el("div", { class: `voice-row${current ? " current" : ""}${auditioning === voice.shortName ? " auditioning" : ""}`, role: "option", dataset: { voice: voice.shortName }, "aria-selected": String(current) });
    row.innerHTML = `<button class="v-play" type="button" title="试听（空格）" aria-label="试听 ${escapeHtml(personName(voice))}">${icon("play", 14)}</button>
      <div class="v-main"><div class="v-name">${escapeHtml(personName(voice))}<span class="gender">${genderLabel(voice.gender)}</span>${current ? '<span class="check">当前</span>' : ""}</div>
      <div class="v-meta">${escapeHtml(label)} · ${escapeHtml(voice.shortName)}</div></div>
      <div class="v-tags">${tags}</div>
      <button class="v-star${favorite ? " on" : ""}" type="button" title="收藏" aria-label="收藏">${icon("star", 16)}</button>`;
    fragment.append(row);
  }
  host.append(fragment);
  paintActive(false);
}

function paintActive(scroll) {
  const host = $("voiceList");
  for (const row of host.querySelectorAll(".voice-row")) row.classList.toggle("active", row.dataset.voice === rows[active]);
  if (scroll) host.querySelector(".voice-row.active")?.scrollIntoView({ block: "nearest" });
}

function audition(name) {
  const voice = getVoice(name);
  let text = $("auditionText").value.trim();
  if (!text || (languageOf([text]) === "zh") !== /^(zh|yue)-/.test(voice?.locale || "")) text = defaultAuditionText(voice);
  active = rows.indexOf(name);
  paintActive(false);
  setAuditioning(name);
  ctx.audition({ voice: name, text }, () => setAuditioning(""));
}
function setAuditioning(name) {
  auditioning = name;
  for (const row of $("voiceList").querySelectorAll(".voice-row")) row.classList.toggle("auditioning", row.dataset.voice === name);
}

function pick(name) {
  const config = options;
  rememberVoice(name);
  const scope = config?.scope ? $("voiceScope").checked : false;
  $("voiceDialog").close();
  config?.onPick?.(name, { scope });
}
