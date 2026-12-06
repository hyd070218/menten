import { $, el, escapeHtml, debounce, toast, confirmDialog, openMenu } from "./dom.js";
import { icon } from "./icons.js";
import { tab, project, commit, castEntry, castInfo, addSpeaker, scheduleSave, SPEAKER_COLORS, rememberVoice } from "./store.js";
import { analyzeDraft, unitsToSegments, segmentOrigin, roleToneIn } from "./ops.js";
import { describeAnalysis, NARRATOR } from "../shared/script-analyzer.js";
import { voiceSummary, suggestVoice, languageOf } from "./voice-model.js";

let ctx = null;
let result = null;       // last analysis of the draft text
let units = [];
let draftCast = [];
let lastSegments = [];
let lineNodes = new Map(); // unit key → <li>
let segmentKeys = new Map(); // segment id → unit key
let showSkipped = false;

const REASONS = { option: "选项", "printed-question": "印刷题目", answer: "答案/解析", translation: "译文", noise: "页码/标注", boundary: "分隔线" };
const ROLE_TAGS = { heading: "标题", instruction: "说明", question: "题目", narration: "旁白" };

export function initComposer(context) {
  ctx = context;
  $("closeComposer").addEventListener("click", closeComposer);
  $("drawerScrim").addEventListener("click", closeComposer);
  $("draftText").addEventListener("input", debounce(() => {
    const d = draft();
    d.text = $("draftText").value;
    // Per-line corrections refer to line positions, which an edit shifts.
    d.include = []; d.overrides = {};
    scheduleSave(); refresh();
  }, 120));
  $("draftMode").addEventListener("click", (event) => {
    const button = event.target.closest("[data-draft-mode]");
    if (!button) return;
    const d = draft();
    d.mode = button.dataset.draftMode; d.overrides = {};
    scheduleSave(); syncControls(); refresh();
  });
  $("draftSplit").addEventListener("change", () => { draft().split = $("draftSplit").value; syncControls(); refresh(); scheduleSave(); });
  $("draftCount").addEventListener("input", debounce(() => { draft().count = Math.max(1, Math.min(200, Number($("draftCount").value) || 1)); refresh(); scheduleSave(); }, 150));
  $("draftPace").addEventListener("change", () => { draft().pace = $("draftPace").value; refresh(); scheduleSave(); });
  $("draftRate").addEventListener("change", () => { draft().rate = $("draftRate").value; scheduleSave(); });
  $("draftPosition").addEventListener("change", () => { draft().position = $("draftPosition").value; scheduleSave(); });
  $("draftClear").addEventListener("click", () => { $("draftText").value = ""; resetCorrections(); draft().text = ""; refresh(); $("draftText").focus(); });
  $("draftLoadDoc").addEventListener("click", () => ctx.pickDocument((text) => loadText(text)));
  $("draftListen").addEventListener("click", listen);
  $("draftAdd").addEventListener("click", () => addDraft());
  $("composer").addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); addDraft(); }
    if (event.key === "Escape" && !event.target.closest(".rename-input")) { event.preventDefault(); event.stopPropagation(); closeComposer(); }
  });
  // Drop a document straight onto the text box.
  const zone = $("draftInput");
  zone.addEventListener("dragover", (event) => { if ([...(event.dataTransfer?.types || [])].includes("Files")) { event.preventDefault(); zone.classList.add("dropping"); } });
  zone.addEventListener("dragleave", (event) => { if (!zone.contains(event.relatedTarget)) zone.classList.remove("dropping"); });
  zone.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files?.[0];
    zone.classList.remove("dropping");
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    document.body.classList.remove("file-drag");
    ctx.readDocument(file).then((text) => { if (text != null) loadText(text); });
  });
}

const draft = () => tab().draft;
export const composerOpen = () => !$("composer").hidden && !$("composer").classList.contains("closing");
const analysisOptions = (d = draft()) => ({
  mode: d.mode || "auto", split: d.split || "paragraph", count: d.count || 6, cleanup: d.cleanup !== false,
  include: d.include || [], overrides: d.overrides || {}, renames: d.renames || {}, repeatBlocks: d.repeat !== false,
});
function resetCorrections() { const d = draft(); d.include = []; d.overrides = {}; d.renames = {}; d.choices = {}; showSkipped = false; }

export function openComposer(text = null) {
  const d = draft();
  if (text != null) { d.text = text; resetCorrections(); d.mode = "auto"; }
  if (!d.mode) d.mode = "auto";
  $("draftText").value = d.text || "";
  syncControls();
  clearTimeout(closingTimer);
  for (const id of ["composer", "drawerScrim"]) { $(id).classList.remove("closing"); $(id).hidden = false; }
  refresh();
  requestAnimationFrame(() => $("draftText").focus());
}
// The drawer slides back out before it is hidden; opening it again meanwhile keeps it.
let closingTimer = 0;
export function closeComposer() {
  if (ctx.player.scope === "draft") ctx.player.stop();
  if ($("composer").hidden) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  for (const id of ["composer", "drawerScrim"]) $(id).classList.add("closing");
  clearTimeout(closingTimer);
  closingTimer = setTimeout(() => {
    for (const id of ["composer", "drawerScrim"]) { $(id).hidden = true; $(id).classList.remove("closing"); }
  }, reduced ? 0 : 200);
}

export function loadText(text) {
  const d = draft();
  d.text = text;
  d.mode = "auto";
  resetCorrections();
  $("draftText").value = text;
  syncControls();
  refresh();
  scheduleSave();
}

function syncControls() {
  const d = draft();
  const kind = result?.kind || (d.mode === "reading" ? "reading" : "dialogue");
  for (const button of $("draftMode").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.draftMode === (d.mode || "auto")));
  const reading = kind === "reading";
  $("draftSplit").hidden = !reading;
  $("draftSplit").value = d.split || "paragraph";
  $("draftCount").hidden = !reading || d.split !== "count";
  $("draftCount").value = d.count || 6;
  $("draftPace").value = d.pace || "natural";
  $("draftPosition").value = d.position || "end";
  const rate = Number(project().settings.rate) || 0;
  $("draftRate").querySelector('option[value=""]').textContent = `默认（${rate ? `${rate > 0 ? "+" : ""}${rate}%` : "正常"}）`;
  $("draftRate").value = d.rate ?? "";
  $("draftPace").querySelector('[value="compact"]').hidden = reading;
}

/** Voice for each draft speaker: explicit choice → same-named project speaker → a fresh suggestion. */
function castFor(analysis) {
  const target = project();
  const d = draft();
  const used = new Set(target.cast.map((entry) => entry.voice).filter(Boolean));
  const result = [];
  let colorIndex = target.cast.length;
  for (const speaker of analysis.speakers) {
    const name = speaker.name;
    const existing = castEntry(name, target);
    let voice = d.choices?.[name] || existing?.voice;
    if (!voice) {
      const texts = analysis.units.filter((unit) => unit.speaker === name).map((unit) => unit.text);
      // Suggestions are worked out afresh each time (only the user's own picks are kept), so a voice
      // chosen for an earlier draft never sticks to a new one.
      voice = suggestVoice({ label: name, language: languageOf(texts), accent: target.settings.accent, used, gender: speaker.gender || speaker.genderHint || "" });
    }
    used.add(voice);
    const color = existing ? castInfo(target).find((entry) => entry.name === name).color : SPEAKER_COLORS[colorIndex++ % SPEAKER_COLORS.length];
    result.push({ name, voice, color, count: speaker.count, existing: Boolean(existing) });
  }
  return result;
}

function analyze(text, options) {
  result = analyzeDraft(text, options);
  units = result.units;
  draftCast = castFor(result);
  return result;
}

function refresh() {
  const d = draft();
  analyze(d.text, analysisOptions(d));
  syncControls();
  const segments = buildSegments();
  lastSegments = segments;
  segmentKeys = new Map(segments.map((segment) => [segment.id, segmentOrigin.get(segment)?.key]));
  renderRecognition(segments);
  renderSkipped();
  renderCast();
  renderLines(segments);
  $("draftAdd").disabled = !segments.length;
  $("draftListen").disabled = !segments.length;
}

function estimateSeconds(segments) {
  return segments.reduce((sum, segment) => {
    if (segment.type === "silence") return sum + segment.duration / 1000;
    if (segment.type !== "speech") return sum + (Number(segment.sourceDuration) || 2);
    const words = (segment.text.match(/[A-Za-z0-9']+/g) || []).length / 2.55 + (segment.text.match(/[㐀-鿿]/g) || []).length / 4.4;
    return sum + (words + segment.pauseAfter / 1000) * segment.repeat;
  }, 0);
}

function renderRecognition(segments) {
  const host = $("draftRecognition");
  host.textContent = "";
  const d = draft();
  if (!units.length) {
    host.hidden = false;
    host.className = "draft-recognition hint";
    host.append(el("span", { text: d.text?.trim() ? "没有找到可朗读的内容。如果被当成了题目或译文，可在下方恢复，或关闭“自动清理”。" : "粘贴后会自动判断是对话还是朗读稿，并标出每句的说话人。" }));
    if (d.text?.trim() && result?.skipped.length) host.append(cleanupToggle());
    return;
  }
  host.hidden = false;
  host.className = "draft-recognition";
  const info = describeAnalysis(result);
  const speech = segments.filter((segment) => segment.type === "speech").length;
  const words = units.reduce((sum, unit) => sum + (String(unit.text).match(/[A-Za-z0-9']+/g) || []).length + (String(unit.text).match(/[㐀-鿿]/g) || []).length, 0);
  const minutes = Math.max(0.1, Math.round(estimateSeconds(segments) / 6) / 10);
  const head = el("div", { class: "rec-head" }, [
    el("span", { class: "rec-kind", html: `${icon(result.kind === "dialogue" ? "user" : "file", 14)}${escapeHtml(info.headline)}` }),
    el("span", { class: "rec-reason", text: d.mode === "auto" ? `自动识别：${info.reason}` : "已手动指定类型" }),
    el("span", { class: "toolbar-gap" }),
    el("span", { class: "rec-stats", html: `<b>${speech}</b> 句 · <b>${words}</b> 词/字 · 约 <b>${minutes}</b> 分钟` }),
  ]);
  host.append(head);
  const notes = el("div", { class: "rec-notes" });
  if (info.dropped.length) {
    notes.append(el("button", { class: "rec-chip", type: "button", "aria-expanded": String(showSkipped), html: `${icon("eyeOff", 13)}已略过 ${info.dropped.join("、")}<span class="more">${showSkipped ? "收起" : "查看 / 恢复"}</span>`, onclick: () => { showSkipped = !showSkipped; refresh(); } }));
  }
  if (info.merged) notes.append(el("span", { class: "rec-chip quiet", html: `${icon("merge", 13)}已接回 ${info.merged} 处断行` }));
  if (result.repeatDetected) notes.append(toggleChip("按原文说明“读两遍”", d.repeat !== false, (on) => { d.repeat = on; scheduleSave(); refresh(); }, "repeat"));
  if (result.skipped.length || d.cleanup === false) notes.append(cleanupToggle());
  if (notes.childElementCount) host.append(notes);
}
function cleanupToggle() {
  const d = draft();
  return toggleChip("自动清理题目、选项与译文", d.cleanup !== false, (on) => { d.cleanup = on; d.include = []; scheduleSave(); refresh(); }, "wand");
}
function toggleChip(label, on, change, iconName) {
  const button = el("button", { class: `rec-chip switch${on ? " on" : ""}`, type: "button", role: "switch", "aria-checked": String(on), html: `${icon(on ? "check" : iconName, 13)}${escapeHtml(label)}` });
  button.addEventListener("click", () => change(!on));
  return button;
}

function renderSkipped() {
  const host = $("draftSkipped");
  host.textContent = "";
  const list = result?.skipped || [];
  host.hidden = !showSkipped || !list.length;
  if (host.hidden) return;
  const d = draft();
  host.append(el("div", { class: "skipped-head" }, [
    el("span", { text: `这些行不会被朗读（共 ${list.length} 行）` }),
    el("button", { class: "btn small ghost", type: "button", html: `${icon("restore", 13)}全部恢复`, onclick: () => { d.include = [...new Set([...(d.include || []), ...list.map((item) => item.index)])]; scheduleSave(); refresh(); } }),
  ]));
  const ul = el("ul");
  for (const item of list.slice(0, 200)) {
    ul.append(el("li", {}, [
      el("span", { class: "why", text: REASONS[item.reason] || "略过" }),
      el("span", { class: "t", text: item.text }),
      el("button", { class: "btn small ghost", type: "button", text: "恢复", onclick: () => { d.include = [...new Set([...(d.include || []), item.index])]; scheduleSave(); refresh(); } }),
    ]));
  }
  host.append(ul);
}

function renderCast() {
  const host = $("draftCast");
  host.textContent = "";
  for (const entry of draftCast) {
    const summary = voiceSummary(entry.voice);
    const name = el("button", { class: "who-name", type: "button", title: "改名或合并到其他角色", text: entry.name, onclick: (event) => speakerMenu(event.currentTarget, entry) });
    const card = el("div", { class: "cast-card", style: { "--spk": entry.color } }, [
      el("span", { class: "avatar", text: entry.name.slice(0, /^[㐀-鿿]/.test(entry.name) ? 1 : 2).toUpperCase() }),
      el("div", { class: "who" }, [
        name,
        el("button", { class: "voice-btn", type: "button", title: summary.meta, html: `<span>${escapeHtml(summary.name)}</span>${icon("chevron", 12)}`, onclick: () => chooseVoice(entry) }),
        el("span", { class: "count", text: `${entry.count} 句${entry.existing ? " · 已有角色" : " · 新角色"}` }),
      ]),
      el("div", { class: "tools" }, [el("button", { class: "icon-btn ghost small", type: "button", title: "试听这个角色", html: icon("play", 14), onclick: () => auditionDraftSpeaker(entry) })]),
    ]);
    host.append(card);
  }
}

function speakerMenu(anchor, entry) {
  const others = draftCast.filter((item) => item.name !== entry.name);
  openMenu(anchor, [
    { label: "改名…", icon: "user", run: () => renameInline(anchor, entry.name) },
    ...(others.length ? [{ label: "合并到", header: true }, ...others.map((other) => ({ label: other.name, color: other.color, run: () => renameSpeaker(entry.name, other.name) }))] : []),
    ...(Object.keys(draft().renames || {}).length ? ["-", { label: "撤销所有改名与合并", icon: "restore", run: () => { draft().renames = {}; scheduleSave(); refresh(); } }] : []),
  ]);
}
function renameInline(anchor, from) {
  const input = el("input", { class: "rename-input", value: from, maxlength: "24", "aria-label": "角色名" });
  anchor.replaceWith(input);
  input.focus(); input.select();
  let done = false;
  const finish = (apply) => {
    if (done) return;
    done = true;
    const value = input.value.trim().slice(0, 24);
    if (apply && value && value !== from) renameSpeaker(from, value); else refresh();
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); finish(true); }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
  });
  input.addEventListener("blur", () => finish(true));
}
/** Rename (or merge, when `to` already exists) a recognised speaker. */
function renameSpeaker(from, to) {
  const d = draft();
  const renames = { ...(d.renames || {}) };
  for (const [key, value] of Object.entries(renames)) if (value === from) renames[key] = to;
  renames[from] = to;
  delete renames[to];
  d.renames = renames;
  for (const [key, value] of Object.entries(d.overrides || {})) if (value === from) d.overrides[key] = to;
  if (d.choices?.[from] && !d.choices[to]) d.choices[to] = d.choices[from];
  scheduleSave();
  refresh();
}

function renderLines(segments) {
  const list = $("draftLines");
  list.textContent = "";
  lineNodes = new Map();
  const colors = new Map(draftCast.map((entry) => [entry.name, entry.color]));
  const firstSegment = new Map();
  const repeatAfter = new Map(); // unit key → passes appended after it
  for (const segment of segments) {
    const origin = segmentOrigin.get(segment);
    if (!origin) continue;
    if (origin.pass === 0 && !firstSegment.has(origin.key)) firstSegment.set(origin.key, segment);
  }
  units.forEach((unit, index) => {
    const next = units[index + 1];
    if (unit.repeatBlock > 1 && (!next || next.itemStart) && draft().repeat !== false) repeatAfter.set(unit.key, unit.repeatBlock - 1);
  });
  const fragment = document.createDocumentFragment();
  let number = 0;
  for (const unit of units.slice(0, 500)) {
    const segment = firstSegment.get(unit.key);
    let li;
    if (unit.type !== "speech") {
      const label = unit.type === "silence" ? `停顿 ${((unit.duration || 3000) / 1000).toFixed(0)} 秒` : unit.type === "music" ? "音乐" : "提示音";
      li = el("li", { class: `cue${unit.itemStart ? " item-start" : ""}` }, [
        el("span", { class: "n" }),
        el("span", { class: "s", html: icon(unit.type === "silence" ? "pauseGap" : unit.type === "music" ? "music" : "bell", 13) }),
        el("span", { class: "t muted", text: `${label}${unit.text ? ` · ${unit.text}` : ""}` }),
        el("span", { class: "p" }),
      ]);
    } else {
      number += 1;
      const tag = ROLE_TAGS[unit.role];
      const speakerButton = el("button", { class: "s", type: "button", title: "更换这句的说话人", text: unit.speaker, onclick: (event) => lineSpeakerMenu(event.currentTarget, unit) });
      li = el("li", { class: unit.itemStart ? "item-start" : "", style: { "--spk": colors.get(unit.speaker) } }, [
        el("span", { class: "n", text: String(number) }),
        speakerButton,
        el("span", { class: "t" }, [tag ? el("span", { class: "role", text: tag }) : null, document.createTextNode(unit.text.length > 300 ? `${unit.text.slice(0, 300)}…` : unit.text)]),
        el("span", { class: "p", text: segment ? `${segment.repeat > 1 ? `×${segment.repeat} · ` : ""}${(segment.pauseAfter / 1000).toFixed(1)}s` : "" }),
      ]);
    }
    lineNodes.set(unit.key, li);
    fragment.append(li);
    const passes = repeatAfter.get(unit.key);
    if (passes) fragment.append(el("li", { class: "repeat-note", html: `${icon("repeat", 13)}以上对话按原文说明再播放 ${passes} 遍` }));
  }
  list.append(fragment);
  if (units.length > 500) list.append(el("li", { class: "repeat-note", text: `……另外 ${units.length - 500} 句` }));
}

function lineSpeakerMenu(anchor, unit) {
  const d = draft();
  const names = [...new Set([...draftCast.map((entry) => entry.name), NARRATOR, "男声", "女声"])];
  const colors = new Map(draftCast.map((entry) => [entry.name, entry.color]));
  const setSpeaker = (name) => { d.overrides = { ...(d.overrides || {}), [unit.key]: name }; scheduleSave(); refresh(); };
  openMenu(anchor, [
    { label: "这句由谁说", header: true },
    ...names.map((name) => ({ label: name, color: colors.get(name) || "var(--text-3)", checked: name === unit.speaker, run: () => setSpeaker(name) })),
    "-",
    { label: "新角色…", icon: "plus", run: () => {
      const input = el("input", { class: "rename-input", placeholder: "角色名", maxlength: "24", "aria-label": "新角色名" });
      anchor.replaceWith(input);
      input.focus();
      let done = false;
      const finish = (apply) => { if (done) return; done = true; const value = input.value.trim().slice(0, 24); if (apply && value) setSpeaker(value); else refresh(); };
      input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); finish(true); } if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); } });
      input.addEventListener("blur", () => finish(true));
    } },
  ]);
}

/** The composer's speed choice, or the script's default speed for new lines. */
function draftRate() {
  const chosen = draft().rate;
  return chosen === "" || chosen == null ? Number(project().settings.rate) || 0 : Math.max(-50, Math.min(50, Number(chosen) || 0));
}
function buildSegments({ pace = draft().pace, mode = result?.kind || "dialogue", repeatBlocks = draft().repeat !== false, rate = draftRate(), explicitRate = draftRateChosen() } = {}) {
  const voices = Object.fromEntries(draftCast.map((entry) => [entry.name, entry.voice]));
  // An existing role keeps its own speed, pitch and volume, unless a speed was picked here for this draft.
  const ownTone = roleToneIn(project());
  const toneFor = (speaker) => { const tone = ownTone(speaker); if (explicitRate) delete tone.rate; return tone; };
  return withReadableVoices(unitsToSegments(units, { pace, mode, voices, repeatBlocks, rate, pitch: Number(project().settings.pitch) || 0, volume: Number(project().settings.volume) || 0, toneFor }), voices);
}
const draftRateChosen = () => !(draft().rate === "" || draft().rate == null);

// An English voice cannot read Chinese. Chinese lines in an English script (the Chinese instructions of a
// gaokao listening paper, a translated title) are read by a Mandarin voice that suits the speaker instead.
function withReadableVoices(segments, voices) {
  const chosen = new Map();
  const used = new Set();
  for (const segment of segments) {
    if (segment.type !== "speech" || segment.voice) continue;
    const voice = voices[segment.speaker] || "";
    if (!voice || /^(zh|yue)-/i.test(voice) || !/[\u3400-\u9fff]/.test(segment.text) || languageOf([segment.text]) !== "zh") continue;
    if (!chosen.has(segment.speaker)) {
      const info = result?.speakers.find((item) => item.name === segment.speaker);
      const pick = suggestVoice({ label: segment.speaker, language: "zh", used, gender: info?.gender || info?.genderHint || "" });
      used.add(pick);
      chosen.set(segment.speaker, pick);
    }
    segment.voice = chosen.get(segment.speaker);
  }
  return segments;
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
  const key = id ? segmentKeys.get(id) : null;
  for (const [unitKey, node] of lineNodes) node.classList.toggle("playing", unitKey === key);
  if (key) lineNodes.get(key)?.scrollIntoView({ block: "nearest" });
}

export async function addDraft({ text = null, position = null } = {}) {
  const fromComposer = text == null;
  const d = draft();
  if (fromComposer) refresh();
  else analyze(text, { mode: "auto", split: "paragraph" });
  if (!units.length) return false;
  const useMode = result.kind;
  const target = project();
  const where = position || (fromComposer ? d.position : "end") || "end";
  if (where === "replace" && target.segments.length && !(await confirmDialog({ title: "替换整个稿件？", body: `当前的 ${target.segments.length} 项内容会被新稿件替换。可以用 Ctrl+Z 撤销。`, ok: "替换", danger: true }))) return false;
  const segments = buildSegments({ pace: fromComposer ? d.pace : "natural", mode: useMode, repeatBlocks: fromComposer ? d.repeat !== false : true, rate: fromComposer ? draftRate() : Number(project().settings.rate) || 0, explicitRate: fromComposer && draftRateChosen() });
  const cast = draftCast;
  const anchor = tab().ui.current;
  commit((p) => {
    const wasEmpty = !p.segments.length || where === "replace";
    for (const entry of cast) {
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
      p.cast.sort((a, b) => cast.findIndex((entry) => entry.name === a.name) - cast.findIndex((entry) => entry.name === b.name));
      p.settings.scriptMode = useMode;
      if (/^未命名/.test(p.name)) {
        // A title at the top ("2024 年高考英语听力", "The Importance of Sleep") names the project; otherwise the first line.
        const heading = units.slice(0, 3).find((unit) => unit.role === "heading" && !/^(?:text|conversation|dialogue|passage|part|section)\s*\w{0,5}$/i.test(unit.text))?.text;
        const first = heading || segments.find((segment) => segment.type === "speech" && /[A-Za-z㐀-鿿]/.test(segment.text))?.text || "";
        const flat = first.replace(/\s+/g, " ").trim();
        const title = flat.length <= 36 ? flat : `${flat.slice(0, 36).replace(/\s+\S*$/, "")}…`;
        if (title) { p.name = title; p.settings.outputName = title; }
      }
    }
  });
  if (fromComposer) {
    d.text = "";
    resetCorrections();
    $("draftText").value = "";
    closeComposer();
  }
  scheduleSave();
  ctx.afterInsert(segments);
  const speech = segments.filter((segment) => segment.type === "speech").length;
  toast(`已加入 ${speech} 句${segments.length > speech ? `和 ${segments.length - speech} 个提示音/停顿` : ""}`, { detail: cast.map((entry) => `${entry.name}：${voiceSummary(entry.voice).name}`).join("　"), actions: [{ label: "撤销", run: () => ctx.undo() }] });
  return true;
}

export function previewText(text) {
  const saved = { result, units, draftCast };
  analyze(text, { mode: "auto", split: "paragraph" });
  const segments = buildSegments({ pace: "natural", mode: result.kind, repeatBlocks: true });
  ({ result, units, draftCast } = saved);
  return segments;
}
