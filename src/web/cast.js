import { $, el, escapeHtml, openMenu, toast, confirmDialog } from "./dom.js";
import { icon } from "./icons.js";
import { tab, project, commit, castInfo, castEntry, addSpeaker, NARRATOR, rememberVoice, setPref } from "./store.js";
import { voiceSummary, getVoice, suggestVoice, defaultAuditionText } from "./voice-model.js";
import { roleTone } from "../shared/project.js";
import { formatRate } from "./rate.js";

let ctx = null;
export function initCast(context) {
  ctx = context;
  $("accentSwitch").addEventListener("click", (event) => {
    const button = event.target.closest("[data-accent]");
    if (button) switchAccent(button.dataset.accent);
  });
}

export function renderCast() {
  const target = project();
  const list = $("castList");
  list.textContent = "";
  for (const entry of castInfo(target)) list.append(castCard(entry));
  list.append(el("button", { class: "cast-add", type: "button", title: "添加一个说话人", html: `${icon("plus", 15)}<span>角色</span>`, onclick: () => ctx.addSpeakerFlow([]) }));
  for (const button of $("accentSwitch").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.accent === target.settings.accent));
}

function initials(name) {
  const text = String(name).trim();
  if (/^[㐀-鿿]/.test(text)) return text.replace(/声$/, "").slice(0, 1) || text.slice(0, 1);
  const words = text.split(/\s+/);
  return (words.length > 1 ? words[0][0] + words[1][0] : text.slice(0, 2)).toUpperCase();
}

function castCard(entry) {
  const summary = voiceSummary(entry.voice);
  const card = el("div", { class: "cast-card", style: { "--spk": entry.color }, dataset: { name: entry.name } });
  const input = el("input", { value: entry.name, maxlength: "32", spellcheck: "false", "aria-label": "角色名称", title: "点击修改角色名称" });
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") input.blur(); if (event.key === "Escape") { input.value = entry.name; input.blur(); } });
  input.addEventListener("change", () => renameSpeaker(entry.name, input.value));
  const voiceButton = el("button", { class: "voice-btn", type: "button", title: `更换「${entry.name}」的声音`, html: `<span>${escapeHtml(summary.name)}</span>${icon("chevron", 12)}` });
  voiceButton.addEventListener("click", () => pickSpeakerVoice(entry.name));
  card.append(
    el("span", { class: "avatar", text: initials(entry.name) }),
    el("div", { class: "who" }, [input, el("div", { class: "cast-voice" }, [voiceButton, roleRateChip(entry)]), el("span", { class: "count", text: `${entry.count} 句 · ${summary.meta.split(" · ").slice(0, 2).join(" · ")}` })]),
    el("div", { class: "tools" }, [
      el("button", { class: "icon-btn ghost small", type: "button", title: "试听这个角色", "aria-label": `试听${entry.name}`, html: icon("play", 14), onclick: () => auditionSpeaker(entry.name) }),
      el("button", { class: "icon-btn ghost small", type: "button", title: "更多", "aria-label": "角色操作", html: icon("more", 14), onclick: (event) => speakerCardMenu(entry, event.currentTarget) }),
    ]),
  );
  return card;
}

/** A small "-20%" next to the voice when the role has its own speed, pitch or volume; click to change it. */
function roleRateChip(entry) {
  const tone = roleTone(entry);
  const shown = tone.rate ? formatRate(tone.rate) : tone.pitch || tone.volume ? "语气" : "";
  if (!shown) return null;
  return el("button", { class: "chip prosody-chip role-tone", type: "button", text: shown, title: toneTitle(entry), onclick: () => ctx.openRateDialog("speaker", entry.name) });
}
function toneTitle(entry) {
  const tone = roleTone(entry);
  const parts = [];
  if (tone.rate !== undefined) parts.push(`语速 ${formatRate(tone.rate)}`);
  if (tone.pitch !== undefined) parts.push(`音调 ${tone.pitch ? `${tone.pitch > 0 ? "+" : ""}${tone.pitch} Hz` : "正常"}`);
  if (tone.volume !== undefined) parts.push(`音量 ${tone.volume ? `${tone.volume > 0 ? "+" : ""}${tone.volume}%` : "正常"}`);
  return parts.length ? `这个角色新写的句子：${parts.join("，")}（角色卡「⋯」→ 设置这个角色的语速）` : null;
}

export function pickSpeakerVoice(name) {
  const target = project();
  const entry = castEntry(name, target);
  if (!entry) return;
  const lines = target.segments.filter((segment) => segment.type === "speech" && segment.speaker === name);
  ctx.pickVoice({
    title: `为「${name}」选择声音`,
    subtitle: lines.length ? `会应用到这个角色的 ${lines.length} 句台词（单独换过声音的句子除外）` : "之后新写的台词会使用这个声音",
    current: entry.voice,
    sample: lines.find((line) => line.text.trim())?.text.slice(0, 220) || "",
    onPick: (voice) => setSpeakerVoice(name, voice),
  });
}

export function setSpeakerVoice(name, voice) {
  commit((p) => {
    const entry = castEntry(name, p);
    const old = entry.voice;
    entry.voice = voice;
    for (const segment of p.segments) if (segment.type === "speech" && segment.speaker === name && (!segment.voice || segment.voice === old)) segment.voice = voice;
  }, { kind: "cast" });
  rememberVoice(voice);
}

function renameSpeaker(oldName, value) {
  const name = String(value || "").trim().slice(0, 32);
  if (!name || name === oldName) { renderCast(); return; }
  if (castEntry(name)) { toast(`已经有名为「${name}」的角色`, { error: true }); renderCast(); return; }
  commit((p) => {
    castEntry(oldName, p).name = name;
    for (const segment of p.segments) if (segment.type === "speech" && segment.speaker === oldName) segment.speaker = name;
  }, { kind: "cast" });
}

function speakerCardMenu(entry, anchor) {
  const target = project();
  const index = target.cast.findIndex((item) => item.name === entry.name);
  openMenu(anchor, [
    { label: "更换声音…", icon: "mic", run: () => pickSpeakerVoice(entry.name) },
    { label: "设置这个角色的语速…", icon: "gauge", run: () => ctx.openRateDialog("speaker", entry.name) },
    { label: "只听这个角色的台词", icon: "play", disabled: !entry.count, run: () => ctx.playSegments(target.segments.filter((segment) => segment.type === "speech" && segment.speaker === entry.name), { gaps: false, scope: "speaker" }) },
    { label: "选中这个角色的全部台词", icon: "check", disabled: !entry.count, run: () => {
      const current = tab();
      current.ui.selected = new Set(target.segments.filter((segment) => segment.type === "speech" && segment.speaker === entry.name).map((segment) => segment.id));
      ctx.refreshSelection();
    } },
    "-",
    { label: "左移", icon: "arrowUp", disabled: index === 0, run: () => moveSpeaker(entry.name, -1) },
    { label: "右移", icon: "arrowDown", disabled: index === target.cast.length - 1, run: () => moveSpeaker(entry.name, 1) },
    "-",
    { label: "删除角色", icon: "trash", danger: true, disabled: target.cast.length < 2 && entry.count > 0, run: () => removeSpeaker(entry.name) },
  ], { align: "end" });
}

function moveSpeaker(name, direction) {
  commit((p) => {
    const index = p.cast.findIndex((entry) => entry.name === name);
    const [entry] = p.cast.splice(index, 1);
    p.cast.splice(Math.max(0, Math.min(p.cast.length, index + direction)), 0, entry);
  }, { kind: "cast" });
}

async function removeSpeaker(name) {
  const target = project();
  const count = target.segments.filter((segment) => segment.type === "speech" && segment.speaker === name).length;
  const heir = target.cast.find((entry) => entry.name !== name);
  if (count) {
    const ok = await confirmDialog({ title: `删除角色「${name}」？`, body: `这个角色的 ${count} 句台词将改由「${heir.name}」朗读。可以用 Ctrl+Z 撤销。`, ok: "删除角色", danger: true });
    if (!ok) return;
  }
  commit((p) => {
    for (const segment of p.segments) if (segment.type === "speech" && segment.speaker === name) { segment.speaker = heir.name; segment.voice = heir.voice; }
    p.cast = p.cast.filter((entry) => entry.name !== name);
  }, { kind: "cast" });
}

export function auditionSpeaker(name) {
  const target = project();
  const entry = castEntry(name, target);
  const line = target.segments.find((segment) => segment.type === "speech" && segment.speaker === name && segment.text.trim());
  const voice = line?.voice || entry?.voice;
  const segment = line ? { ...line, voice, pauseBefore: 0, pauseAfter: 0, repeat: 1, enabled: true } : { id: `audition-${name}`, type: "speech", speaker: name, text: defaultAuditionText(getVoice(voice)), voice, rate: 0, pitch: 0, volume: 0, repeat: 1, enabled: true };
  ctx.playSegments([segment], { gaps: false, scope: "speaker-audition", highlightSpeaker: name });
}

const ACCENT_NAMES = { us: "美式英语", gb: "英式英语", zh: "普通话" };
const ACCENT_VOICE = { us: /^en-US-/, gb: /^en-GB-/, zh: /^zh-CN-(?!.*(liaoning|shaanxi|henan|shandong|sichuan|guangxi))/i };

/** Re-voice the whole cast in American English, British English or Mandarin (same gender, different people). */
function switchAccent(accent) {
  const target = project();
  if (target.settings.accent === accent && target.cast.every((entry) => !entry.voice || ACCENT_VOICE[accent].test(entry.voice))) return;
  const keep = ACCENT_VOICE[accent];
  const mapping = new Map();
  const used = new Set(target.cast.filter((entry) => keep.test(entry.voice)).map((entry) => entry.voice));
  for (const entry of target.cast) {
    if (!entry.voice || keep.test(entry.voice) || mapping.has(entry.voice)) continue;
    const gender = getVoice(entry.voice)?.gender || "";
    const next = suggestVoice({ label: entry.name, language: accent === "zh" ? "zh" : "en", accent, used, gender: entry.name === NARRATOR ? "" : gender });
    used.add(next);
    mapping.set(entry.voice, next);
  }
  const chinese = (text) => /[\u3400-\u9fff]/.test(text) && !/[A-Za-z]{3,}/.test(text);
  commit((p) => {
    p.settings.accent = accent;
    for (const entry of p.cast) if (mapping.has(entry.voice)) entry.voice = mapping.get(entry.voice);
    // A Chinese line keeps its Mandarin voice even when the cast switches to English.
    for (const segment of p.segments) if (segment.type === "speech" && mapping.has(segment.voice) && !(accent !== "zh" && chinese(segment.text))) segment.voice = mapping.get(segment.voice);
  }, { kind: "cast" });
  if (accent !== "zh") setPref("lastAccent", accent);
}

export function ensureSpeakerForNewProject(target, mode) {
  if (target.cast.length) return;
  if (mode === "reading") addSpeaker(NARRATOR, { texts: ["hello"], target });
  else { addSpeaker("女声", { texts: ["hello"], target }); addSpeaker("男声", { texts: ["hello"], target }); }
}
