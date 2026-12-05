import { $, el, escapeHtml, debounce, toast, confirmDialog } from "./dom.js";
import { icon } from "./icons.js";
import { tab, project, commit, castEntry, castInfo, addSpeaker, scheduleSave, SPEAKER_COLORS, rememberVoice } from "./store.js";
import { parseDraft, unitsToSegments } from "./ops.js";
import { voiceSummary, suggestVoice, languageOf } from "./voice-model.js";

let ctx = null;
let units = [];
let draftCast = [];
let lineNodes = new Map();

export function initComposer(context) {
  ctx = context;
  $("closeComposer").addEventListener("click", closeComposer);
  $("drawerScrim").addEventListener("click", closeComposer);
  $("draftText").addEventListener("input", debounce(() => { draft().text = $("draftText").value; scheduleSave(); refresh(); }, 120));
  $("draftMode").addEventListener("click", (event) => {
    const button = event.target.closest("[data-draft-mode]");
    if (!button) return;
    draft().mode = button.dataset.draftMode; scheduleSave(); syncControls(); refresh();
  });
  $("draftSplit").addEventListener("change", () => { draft().split = $("draftSplit").value; syncControls(); refresh(); scheduleSave(); });
  $("draftCount").addEventListener("input", debounce(() => { draft().count = Math.max(1, Math.min(200, Number($("draftCount").value) || 1)); refresh(); scheduleSave(); }, 150));
  $("draftPace").addEventListener("change", () => { draft().pace = $("draftPace").value; refresh(); scheduleSave(); });
  $("draftPosition").addEventListener("change", () => { draft().position = $("draftPosition").value; scheduleSave(); });
  $("draftClear").addEventListener("click", () => { $("draftText").value = ""; draft().text = ""; refresh(); $("draftText").focus(); });
  $("draftLoadDoc").addEventListener("click", () => ctx.pickDocument((text) => loadText(text)));
  $("draftListen").addEventListener("click", listen);
  $("draftAdd").addEventListener("click", () => addDraft());
  $("composer").addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); addDraft(); }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeComposer(); }
  });
}

const draft = () => tab().draft;
export const composerOpen = () => !$("composer").hidden;

export function openComposer(text = null) {
  const d = draft();
  if (text != null) { d.text = text; autoMode(text); }
  if (!d.mode) d.mode = project().settings.scriptMode;
  $("draftText").value = d.text || "";
  syncControls();
  $("composer").hidden = false;
  $("drawerScrim").hidden = false;
  refresh();
  requestAnimationFrame(() => $("draftText").focus());
}
export function closeComposer() {
  if (ctx.player.scope === "draft") ctx.player.stop();
  $("composer").hidden = true;
  $("drawerScrim").hidden = true;
}

function autoMode(text) {
  const explicit = String(text).split("\n").filter((line) => /^\s*[^:：\s][^:：]{0,24}[:：]\s*\S/.test(line)).length;
  draft().mode = explicit >= 2 ? "dialogue" : project().settings.scriptMode;
}
export function loadText(text) {
  draft().text = text;
  autoMode(text);
  $("draftText").value = text;
  syncControls();
  refresh();
  scheduleSave();
}

function syncControls() {
  const d = draft();
  for (const button of $("draftMode").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.draftMode === d.mode));
  $("draftSplit").hidden = d.mode !== "reading";
  $("draftSplit").value = d.split || "paragraph";
  $("draftCount").hidden = d.mode !== "reading" || d.split !== "count";
  $("draftCount").value = d.count || 6;
  $("draftPace").value = d.pace || "natural";
  $("draftPosition").value = d.position || "end";
  $("draftPace").querySelector('[value="compact"]').hidden = d.mode === "reading";
}

/** Voice for each draft speaker: explicit choice → same-named project speaker → a fresh suggestion. */
function castFor(list) {
  const target = project();
  const d = draft();
  const used = new Set(target.cast.map((entry) => entry.voice).filter(Boolean));
  const names = [...new Set(list.map((unit) => unit.speaker))];
  const result = [];
  let colorIndex = target.cast.length;
  for (const name of names) {
    const existing = castEntry(name, target);
    let voice = d.choices?.[name] || existing?.voice;
    if (!voice) {
      voice = suggestVoice({ label: name, language: languageOf(list.filter((unit) => unit.speaker === name).map((unit) => unit.text)), accent: target.settings.accent, used });
      d.choices = { ...(d.choices || {}), [name]: voice };
    }
    used.add(voice);
    const color = existing ? castInfo(target).find((entry) => entry.name === name).color : SPEAKER_COLORS[colorIndex++ % SPEAKER_COLORS.length];
    result.push({ name, voice, color, count: list.filter((unit) => unit.speaker === name).length, existing: Boolean(existing) });
  }
  return result;
}

function refresh() {
  const d = draft();
  units = parseDraft(d.text, { mode: d.mode, split: d.split, count: d.count });
  draftCast = castFor(units);
  const words = units.reduce((sum, unit) => sum + (unit.text.match(/[A-Za-z0-9']+/g) || []).length + (unit.text.match(/[㐀-鿿]/g) || []).length, 0);
  const segments = buildSegments();
  const seconds = segments.reduce((sum, segment) => sum + (segment.text.split(/\s+/).length / 2.55 + segment.pauseAfter / 1000) * segment.repeat, 0);
  $("draftSummary").innerHTML = units.length
    ? `<span><b>${units.length}</b> 句</span><span><b>${draftCast.length}</b> 个角色</span><span><b>${words}</b> 词/字</span><span>约 <b>${Math.max(1, Math.round(seconds / 60 * 10) / 10)}</b> 分钟</span>`
    : `<span>${d.mode === "dialogue" ? "提示：用 “W:” “M:” 或 “Tom:” 标出说话人；没有标注时按两人轮流分配。" : "提示：按空行分段；也可以改成每行、每句或平均分成 N 段。"}</span>`;
  const castHost = $("draftCast");
  castHost.textContent = "";
  for (const entry of draftCast) {
    const summary = voiceSummary(entry.voice);
    const card = el("div", { class: "cast-card", style: { "--spk": entry.color } }, [
      el("span", { class: "avatar", text: entry.name.slice(0, /^[㐀-鿿]/.test(entry.name) ? 1 : 2).toUpperCase() }),
      el("div", { class: "who" }, [
        el("strong", { text: entry.name, style: { fontSize: "13.5px" } }),
        el("button", { class: "voice-btn", type: "button", html: `<span>${escapeHtml(summary.name)}</span>${icon("chevron", 12)}`, onclick: () => chooseVoice(entry) }),
        el("span", { class: "count", text: `${entry.count} 句${entry.existing ? " · 已有角色" : " · 新角色"}` }),
      ]),
      el("div", { class: "tools" }, [el("button", { class: "icon-btn ghost small", type: "button", title: "试听", html: icon("play", 14), onclick: () => auditionDraftSpeaker(entry) })]),
    ]);
    castHost.append(card);
  }
  const list = $("draftLines");
  list.textContent = "";
  lineNodes = new Map();
  const colors = new Map(draftCast.map((entry) => [entry.name, entry.color]));
  const fragment = document.createDocumentFragment();
  segments.slice(0, 400).forEach((segment, index) => {
    const unit = units[index];
    const li = el("li", { class: unit.itemStart ? "item-start" : "", style: { "--spk": colors.get(segment.speaker) } }, [
      el("span", { class: "n", text: String(index + 1) }),
      el("span", { class: "s", text: segment.speaker }),
      el("span", { class: "t", text: segment.text.length > 260 ? `${segment.text.slice(0, 260)}…` : segment.text }),
      el("span", { class: "p", text: `${segment.repeat > 1 ? `×${segment.repeat} · ` : ""}${(segment.pauseAfter / 1000).toFixed(1)}s` }),
    ]);
    lineNodes.set(segment.id, li);
    fragment.append(li);
  });
  list.append(fragment);
  if (segments.length > 400) list.append(el("li", { text: `……另外 ${segments.length - 400} 句` }));
  $("draftAdd").disabled = !units.length;
  $("draftListen").disabled = !units.length;
  lastSegments = segments;
}
let lastSegments = [];

function buildSegments({ pace = draft().pace, mode = draft().mode } = {}) {
  const voices = Object.fromEntries(draftCast.map((entry) => [entry.name, entry.voice]));
  return unitsToSegments(units, { pace, mode, voices });
}

function chooseVoice(entry) {
  ctx.pickVoice({
    title: `为「${entry.name}」选择声音`,
    subtitle: entry.existing ? "已有角色：加入稿件时会一并更新这个角色的声音" : "新角色",
    current: entry.voice,
    sample: units.find((unit) => unit.speaker === entry.name)?.text.slice(0, 220) || "",
    onPick: (voice) => { draft().choices = { ...(draft().choices || {}), [entry.name]: voice }; scheduleSave(); refresh(); },
  });
}

function auditionDraftSpeaker(entry) {
  const segment = lastSegments.find((item) => item.speaker === entry.name);
  if (segment) ctx.playSegments([{ ...segment, pauseAfter: 0, repeat: 1 }], { gaps: false, scope: "draft" });
}

function listen() {
  if (!lastSegments.length) return;
  if (ctx.player.scope === "draft" && ctx.player.state !== "idle") { ctx.player.stop(); return; }
  ctx.playSegments(lastSegments, { scope: "draft" });
}
export function highlightDraft(id) {
  for (const [key, node] of lineNodes) node.classList.toggle("playing", key === id);
  if (id) lineNodes.get(id)?.scrollIntoView({ block: "nearest" });
}

export async function addDraft({ text = null, mode = null, position = null } = {}) {
  const fromComposer = text == null;
  const d = draft();
  const useMode = fromComposer ? d.mode : mode || project().settings.scriptMode;
  if (fromComposer) refresh();
  else { units = parseDraft(text, { mode: useMode, split: "paragraph" }); draftCast = castFor(units); }
  if (!units.length) return false;
  const target = project();
  const where = position || (fromComposer ? d.position : "end") || "end";
  if (where === "replace" && target.segments.length && !(await confirmDialog({ title: "替换整个稿件？", body: `当前的 ${target.segments.length} 项内容会被新稿件替换。可以用 Ctrl+Z 撤销。`, ok: "替换", danger: true }))) return false;
  const segments = buildSegments({ pace: fromComposer ? d.pace : "natural", mode: useMode });
  const anchor = tab().ui.current;
  commit((p) => {
    const wasEmpty = !p.segments.length || where === "replace";
    for (const entry of draftCast) {
      const existing = castEntry(entry.name, p);
      if (existing && existing.voice !== entry.voice) {
        const old = existing.voice;
        existing.voice = entry.voice;
        for (const segment of p.segments) if (segment.type === "speech" && segment.speaker === entry.name && (!segment.voice || segment.voice === old)) segment.voice = entry.voice;
      } else if (!existing) addSpeaker(entry.name, { voice: entry.voice, target: p });
      rememberVoice(entry.voice);
    }
    if (where === "replace") p.segments = segments;
    else if (where === "after" && anchor && p.segments.some((segment) => segment.id === anchor)) p.segments.splice(p.segments.findIndex((segment) => segment.id === anchor) + 1, 0, ...segments);
    else p.segments.push(...segments);
    if (wasEmpty) {
      const used = new Set(p.segments.filter((segment) => segment.type === "speech").map((segment) => segment.speaker));
      p.cast = p.cast.filter((entry) => used.has(entry.name));
      p.cast.sort((a, b) => draftCast.findIndex((entry) => entry.name === a.name) - draftCast.findIndex((entry) => entry.name === b.name));
      p.settings.scriptMode = useMode;
      if (/^未命名/.test(p.name)) {
        const first = segments.find((segment) => /[A-Za-z㐀-鿿]/.test(segment.text))?.text || "";
        const flat = first.replace(/\s+/g, " ").trim();
        const title = flat.length <= 36 ? flat : `${flat.slice(0, 36).replace(/\s+\S*$/, "")}…`;
        if (title) { p.name = title; p.settings.outputName = title; }
      }
    }
  });
  if (fromComposer) {
    d.text = "";
    d.choices = {};
    $("draftText").value = "";
    closeComposer();
  }
  scheduleSave();
  ctx.afterInsert(segments);
  toast(`已加入 ${segments.length} 句`, { detail: draftCast.map((entry) => `${entry.name}：${voiceSummary(entry.voice).name}`).join("　"), actions: [{ label: "撤销", run: () => ctx.undo() }] });
  return true;
}

export function previewText(text, mode) {
  const savedUnits = units, savedCast = draftCast;
  units = parseDraft(text, { mode, split: "paragraph" });
  draftCast = castFor(units);
  const segments = buildSegments({ pace: "natural", mode });
  units = savedUnits; draftCast = savedCast;
  return segments;
}
