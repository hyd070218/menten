import { $, el, escapeHtml, fmtSeconds, openMenu, toast, autoGrow, confirmDialog } from "./dom.js";
import { icon } from "./icons.js";
import { state, tab, project, commit, castInfo, castEntry, speakerColor, addSpeaker, emit, NARRATOR } from "./store.js";
import { nextSpeaker, makeLine, speakerPrefix, analyzeDraft, unitsToSegments, duplicateSegments, joinText } from "./ops.js";
import { describeAnalysis } from "../shared/script-analyzer.js";
import { splitSpeechAt, matchesSegment } from "../shared/editing.js";
import { BEEP_PRESETS } from "../shared/beeps.js";
import { voiceSummary } from "./voice-model.js";

const rows = new Map();
const nativeSizing = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");
let ctx = null;
let renderedTab = "";

export function initEditor(context) {
  ctx = context;
  const script = $("script");
  script.addEventListener("input", onInput);
  script.addEventListener("keydown", onKeyDown);
  script.addEventListener("paste", onPaste);
  script.addEventListener("focusin", onFocusIn);
  script.addEventListener("click", onClick);
  script.addEventListener("dblclick", (event) => { const row = event.target.closest(".line.cue"); if (row) ctx.focusInspector(); });
  script.addEventListener("contextmenu", (event) => {
    const row = event.target.closest(".line");
    if (!row || event.target.tagName === "TEXTAREA") return;
    event.preventDefault();
    lineMenu(row.dataset.id, { x: event.clientX, y: event.clientY });
  });
  initDrag(script);
  $("addLine").addEventListener("click", () => appendLine());
  if (!nativeSizing) window.addEventListener("resize", () => { for (const row of rows.values()) { const area = row.querySelector("textarea"); if (area) autoGrow(area); } });
}

// ---- rendering --------------------------------------------------------------------------------
export function renderScript() {
  const current = tab();
  const target = current.project;
  const container = $("script");
  if (renderedTab !== current.id) { container.textContent = ""; rows.clear(); renderedTab = current.id; }
  const find = current.ui.find.trim();
  let previous = null;
  let matches = 0;
  const seen = new Set();
  target.segments.forEach((segment, index) => {
    let row = rows.get(segment.id);
    if (row && row.dataset.type !== segment.type) { row.remove(); row = null; }
    if (!row) { row = createRow(segment); rows.set(segment.id, row); }
    updateRow(row, segment, index, target);
    const visible = !find || matchesSegment(segment, find);
    row.hidden = !visible;
    row.classList.toggle("hit", Boolean(find) && visible);
    if (visible) matches += 1;
    const expected = previous ? previous.nextSibling : container.firstChild;
    if (expected !== row) container.insertBefore(row, expected);
    previous = row;
    seen.add(segment.id);
  });
  for (const [id, row] of rows) if (!seen.has(id)) { row.remove(); rows.delete(id); }
  const empty = !target.segments.length;
  $("emptyState").hidden = !empty;
  $("addLine").hidden = empty || Boolean(find);
  $("noMatch").hidden = !find || matches > 0 || empty;
  if (!nativeSizing) requestAnimationFrame(() => { for (const row of container.children) { const area = row.querySelector("textarea"); if (area) autoGrow(area); } });
  renderSelection();
}

function createRow(segment) {
  const row = el("div", { class: "line", role: "listitem", dataset: { id: segment.id, type: segment.type } });
  const num = el("div", { class: "num", draggable: "true", title: "点击选择 · Shift/Ctrl 多选 · 拖动排序" });
  row.append(num);
  if (segment.type === "speech") {
    row.append(
      el("button", { class: "speaker-chip", type: "button", title: "切换说话人（Tab）" }, [el("i"), el("span")]),
      el("div", { class: "line-text" }, [el("textarea", { rows: "1", spellcheck: "false", placeholder: "输入台词…", "aria-label": "台词" })]),
    );
  } else {
    row.classList.add("cue", segment.type);
    row.tabIndex = 0;
    row.append(el("button", { class: "cue-label", type: "button" }), el("div", { class: "cue-text" }, [el("span", { class: "cue-desc" }), el("span", { class: "cue-bar" })]));
  }
  const meta = el("div", { class: "line-meta" }, [el("span", { class: "meta-chips chips-inline" })]);
  meta.append(el("div", { class: "tools" }, [
    el("button", { class: "icon-btn ghost play-line", type: "button", title: "试听这一句（Ctrl+Enter）", "aria-label": "试听", html: icon("play", 15) }),
    el("button", { class: "icon-btn ghost more", type: "button", title: "更多操作", "aria-label": "更多操作", html: icon("more", 15) }),
  ]));
  row.append(meta);
  return row;
}

function updateRow(row, segment, index, target) {
  const current = tab();
  row.querySelector(".num").textContent = String(index + 1);
  row.classList.toggle("current", current.ui.current === segment.id);
  row.classList.toggle("selected", current.ui.selected.has(segment.id) && current.ui.selected.size > 1);
  row.classList.toggle("disabled", segment.enabled === false);
  const previous = target.segments[index - 1];
  row.classList.toggle("item-start", Boolean(previous && segment.type === "speech" && previous.type !== "speech" && previous.type !== "silence"));
  const chips = row.querySelector(".meta-chips");
  const parts = [];
  if (segment.type === "speech") {
    const color = speakerColor(segment.speaker, target);
    row.style.setProperty("--spk", color);
    const chip = row.querySelector(".speaker-chip span");
    if (chip.textContent !== segment.speaker) chip.textContent = segment.speaker;
    const area = row.querySelector("textarea");
    if (area.value !== segment.text) {
      const focused = document.activeElement === area;
      const caret = area.selectionStart;
      area.value = segment.text;
      if (focused) area.setSelectionRange(Math.min(caret, area.value.length), Math.min(caret, area.value.length));
    }
    const castVoice = castEntry(segment.speaker, target)?.voice;
    if (segment.voice && castVoice && segment.voice !== castVoice) parts.push(`<button class="chip accent voice-chip" type="button" title="这一句单独使用了其他声音">${escapeHtml(voiceSummary(segment.voice).name)}</button>`);
    if (segment.rate) parts.push(`<button class="chip prosody-chip" type="button" title="语速">${segment.rate > 0 ? "+" : ""}${segment.rate}%</button>`);
    if (Number(segment.repeat) > 1) parts.push(`<button class="chip accent repeat-chip" type="button" title="重复播放次数">${icon("repeat", 12)}×${segment.repeat}</button>`);
    const pause = Number(segment.pauseAfter) || 0;
    parts.push(`<button class="chip pause-chip${pause >= 2000 ? " long" : ""}" type="button" title="这一句之后的停顿">${icon("hourglass", 12)}${fmtSeconds(pause)}</button>`);
  } else {
    row.style.removeProperty("--spk");
    const label = row.querySelector(".cue-label");
    const desc = row.querySelector(".cue-desc");
    const repeat = Math.max(1, Number(segment.repeat) || 1);
    if (segment.type === "silence") {
      label.innerHTML = `${icon("pauseGap", 15)}<span>停顿</span>`;
      desc.textContent = `${fmtSeconds(segment.duration)}${repeat > 1 ? ` × ${repeat}` : ""}${segment.title && segment.title !== "静音" ? ` · ${segment.title}` : ""}`;
    } else if (segment.type === "beep") {
      label.innerHTML = `${icon("bell", 15)}<span>提示音</span>`;
      desc.textContent = segment.mediaId ? `${segment.fileName || "音效文件"}${repeat > 1 ? ` × ${repeat}` : ""}` : `${BEEP_PRESETS[segment.pattern]?.label || "提示音"} · ${fmtSeconds(segment.duration)}${repeat > 1 ? ` × ${repeat}` : ""}`;
    } else {
      label.innerHTML = `${icon("music", 15)}<span>音乐</span>`;
      const length = Number(segment.trimDuration) || Math.max(0, (Number(segment.sourceDuration) || 0) - (Number(segment.trimStart) || 0));
      desc.textContent = segment.mediaId ? `${segment.fileName || "音乐片段"} · ${fmtSeconds(length * 1000)}${repeat > 1 ? ` × ${repeat}` : ""}` : "未选择音频文件";
    }
  }
  const html = parts.join("");
  if (chips.innerHTML !== html) chips.innerHTML = html;
}

export function refreshRow(id) {
  const target = project();
  const index = target.segments.findIndex((segment) => segment.id === id);
  const row = rows.get(id);
  if (row && index >= 0) updateRow(row, target.segments[index], index, target);
}

export function renderSelection() {
  const current = tab();
  for (const [id, row] of rows) {
    row.classList.toggle("current", current.ui.current === id);
    row.classList.toggle("selected", current.ui.selected.has(id) && current.ui.selected.size > 1);
  }
  const count = current.ui.selected.size;
  $("selectionBar").hidden = count < 2;
  $("selectionText").textContent = `已选 ${count} 句`;
}

export function setPlaying(id) {
  for (const [rowId, row] of rows) row.classList.toggle("playing", rowId === id);
  if (id && state.prefs.follow) {
    const row = rows.get(id);
    if (row && !row.hidden) {
      const box = row.getBoundingClientRect();
      const host = $("editorColumn").getBoundingClientRect();
      if (box.top < host.top + 80 || box.bottom > host.bottom - 40) row.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }
}
export function setLineState(id, value, message = "") {
  const row = rows.get(id);
  if (!row) return;
  row.classList.toggle("loading", value === "loading");
  row.classList.toggle("error", value === "error");
  if (message) row.querySelector(".line-text")?.setAttribute("data-error", message);
}

// ---- focus & selection -------------------------------------------------------------------------
export function setCurrent(id, { select = true, focus = false, caret = null } = {}) {
  const current = tab();
  const changed = current.ui.current !== id;
  current.ui.current = id;
  if (select) { current.ui.selected = new Set(id ? [id] : []); current.ui.anchor = id; }
  if (focus && id) focusLine(id, caret);
  renderSelection();
  if (changed || select) emit("current", id);
}
export function focusLine(id, caret = "end") {
  const row = rows.get(id);
  if (!row) return;
  const area = row.querySelector("textarea");
  if (area) {
    area.focus({ preventScroll: false });
    const position = caret === "start" ? 0 : caret === "end" || caret == null ? area.value.length : Math.min(area.value.length, caret);
    area.setSelectionRange(position, position);
  } else row.focus();
  const box = row.getBoundingClientRect();
  const host = $("editorColumn").getBoundingClientRect();
  if (box.top < host.top + 60 || box.bottom > host.bottom - 20) row.scrollIntoView({ block: "nearest" });
}
export function selectedIds() {
  const current = tab();
  const ids = current.ui.selected.size ? current.ui.selected : new Set(current.ui.current ? [current.ui.current] : []);
  return project().segments.filter((segment) => ids.has(segment.id)).map((segment) => segment.id);
}
export function selectAll() {
  const current = tab();
  current.ui.selected = new Set(project().segments.map((segment) => segment.id));
  renderSelection();
  emit("current", current.ui.current);
}
export function clearSelection() {
  const current = tab();
  current.ui.selected = new Set(current.ui.current ? [current.ui.current] : []);
  renderSelection();
  emit("current", current.ui.current);
}

function onFocusIn(event) {
  const row = event.target.closest(".line");
  if (!row) return;
  const id = row.dataset.id;
  const current = tab();
  if (current.ui.current !== id || current.ui.selected.size > 1) {
    if (current.ui.selected.size > 1 && current.ui.selected.has(id)) { current.ui.current = id; renderSelection(); emit("current", id); }
    else setCurrent(id);
  }
}

function onClick(event) {
  const row = event.target.closest(".line");
  if (!row) return;
  const id = row.dataset.id;
  const segment = project().segments.find((item) => item.id === id);
  if (!segment) return;
  if (event.target.closest(".num")) return clickSelect(id, event);
  if (event.target.closest(".speaker-chip")) return speakerMenu(id, event.target.closest(".speaker-chip"));
  if (event.target.closest(".play-line")) return ctx.playLine(id);
  if (event.target.closest(".more")) return lineMenu(id, event.target.closest(".more"));
  if (event.target.closest(".pause-chip")) return pauseMenu([id], event.target.closest(".pause-chip"));
  if (event.target.closest(".repeat-chip")) return commit((p) => { const s = p.segments.find((x) => x.id === id); s.repeat = s.repeat >= 3 ? 1 : s.repeat + 1; }, { kind: "line", ids: [id] });
  if (event.target.closest(".voice-chip")) { setCurrent(id); return ctx.pickLineVoice(id); }
  if (event.target.closest(".prosody-chip")) { setCurrent(id); return ctx.focusInspector("rate"); }
  if (event.shiftKey || event.ctrlKey || event.metaKey) { if (event.target.tagName !== "TEXTAREA") return clickSelect(id, event); }
  if (segment.type !== "speech") { setCurrent(id); row.focus(); }
}

function clickSelect(id, event) {
  const current = tab();
  const ids = project().segments.map((segment) => segment.id);
  if (event.shiftKey && current.ui.anchor) {
    const a = ids.indexOf(current.ui.anchor), b = ids.indexOf(id);
    const [from, to] = a < b ? [a, b] : [b, a];
    current.ui.selected = new Set(ids.slice(from, to + 1));
  } else if (event.ctrlKey || event.metaKey) {
    if (current.ui.selected.has(id) && current.ui.selected.size > 1) current.ui.selected.delete(id); else current.ui.selected.add(id);
    current.ui.anchor = id;
  } else {
    current.ui.selected = new Set([id]);
    current.ui.anchor = id;
  }
  current.ui.current = id;
  renderSelection();
  emit("current", id);
}

// ---- typing ----------------------------------------------------------------------------------------
function segmentOf(target) {
  const row = target.closest?.(".line");
  if (!row) return {};
  const index = project().segments.findIndex((segment) => segment.id === row.dataset.id);
  return { row, index, segment: project().segments[index] };
}

function onInput(event) {
  if (event.target.tagName !== "TEXTAREA") return;
  const { segment, row } = segmentOf(event.target);
  if (!segment) return;
  let value = event.target.value;
  const prefix = !event.isComposing && segment.text.length < value.length ? speakerPrefix(value) : null;
  if (prefix) {
    const speaker = prefix.speaker;
    const caretShift = value.length - prefix.text.length;
    value = prefix.text;
    commit((p) => {
      const entry = castEntry(speaker, p) || addSpeaker(speaker, { texts: [value], target: p });
      const s = p.segments.find((x) => x.id === segment.id);
      s.speaker = entry.name; s.voice = entry.voice; s.text = value;
    }, { kind: "cast", ids: [segment.id] });
    const caret = Math.max(0, event.target.selectionStart - caretShift);
    event.target.value = value;
    event.target.setSelectionRange(caret, caret);
    return;
  }
  commit(() => { segment.text = value; }, { kind: "text", group: `text:${segment.id}`, ids: [segment.id] });
  if (!nativeSizing) autoGrow(event.target);
  row.classList.remove("error");
}

function onPaste(event) {
  if (event.target.tagName !== "TEXTAREA") return;
  const text = event.clipboardData?.getData("text/plain") || "";
  if (!/\n\s*\S/.test(text.trim())) return;
  const { segment, index } = segmentOf(event.target);
  if (!segment) return;
  event.preventDefault();
  const target = project();
  // A reading project keeps pasted text as narration; otherwise let recognition decide (an article pasted
  // into a dialogue is read by the narrator, not split between two speakers).
  const analysis = analyzeDraft(text, { mode: target.settings.scriptMode === "reading" ? "reading" : "auto", split: "paragraph" });
  const units = analysis.units;
  if (!units.length) return;
  const area = event.target;
  const before = area.value.slice(0, area.selectionStart);
  const after = area.value.slice(area.selectionEnd);
  let lastId = null;
  commit((p) => {
    const voices = {};
    for (const unit of units) voices[unit.speaker] = (castEntry(unit.speaker, p) || addSpeaker(unit.speaker, { texts: units.filter((u) => u.speaker === unit.speaker).map((u) => u.text), target: p })).voice;
    const created = unitsToSegments(units, { mode: analysis.kind, voices });
    const own = p.segments[index];
    if (!before.trim() && !after.trim()) {
      p.segments.splice(index, 1, ...created);
    } else {
      own.text = before.trimEnd();
      if (after.trim()) created.at(-1).text = joinText(created.at(-1).text, after);
      if (!own.text) p.segments.splice(index, 1, ...created); else p.segments.splice(index + 1, 0, ...created);
    }
    lastId = created.at(-1).id;
  });
  setCurrent(lastId, { focus: true, caret: "end" });
  const summary = describeAnalysis(analysis);
  const detail = [summary.headline, summary.dropped.length ? `已略过 ${summary.dropped.join("、")}` : ""].filter(Boolean).join(" · ");
  toast(`已粘贴为 ${units.length} 句`, {
    detail,
    actions: [{ label: "在整稿里核对", run: () => { ctx.undo(); ctx.openComposer(text); } }],
  });
}

function onKeyDown(event) {
  const cueRow = event.target.classList?.contains("cue") ? event.target : null;
  if (event.target.tagName !== "TEXTAREA" && !cueRow) return;
  if (event.isComposing || event.keyCode === 229) return;
  const { segment, index } = segmentOf(event.target);
  if (!segment) return;
  const area = event.target.tagName === "TEXTAREA" ? event.target : null;
  const key = event.key;
  const mod = event.ctrlKey || event.metaKey;
  const caretStart = area ? area.selectionStart : 0;
  const caretEnd = area ? area.selectionEnd : 0;
  const length = area ? area.value.length : 0;
  const target = project();

  if (mod && key === "Enter" && !event.shiftKey) { event.preventDefault(); return ctx.playLine(segment.id); }
  if (event.altKey && (key === "ArrowUp" || key === "ArrowDown")) { event.preventDefault(); return moveLines(selectedIds(), key === "ArrowUp" ? -1 : 1); }
  if (event.altKey && key === "Enter") { event.preventDefault(); return insertAfter(index); }
  if (mod && (key === "d" || key === "D")) { event.preventDefault(); return duplicateLines(selectedIds()); }
  if (mod && event.shiftKey && (key === "k" || key === "K")) { event.preventDefault(); return deleteLines(selectedIds()); }
  if (mod && /^[1-9]$/.test(key) && segment.type === "speech") {
    const entry = target.cast[Number(key) - 1];
    if (entry) { event.preventDefault(); return setSpeaker(selectedIds(), entry.name); }
  }
  if (key === "Tab" && !mod && !event.altKey && segment.type === "speech" && target.cast.length > 1) {
    event.preventDefault();
    const at = target.cast.findIndex((entry) => entry.name === segment.speaker);
    const next = target.cast[(at + (event.shiftKey ? -1 : 1) + target.cast.length) % target.cast.length];
    return setSpeaker(selectedIds(), next.name);
  }
  if (cueRow) {
    if (key === "Delete" || key === "Backspace") { event.preventDefault(); return deleteLines([segment.id]); }
    if (key === "ArrowUp" || key === "ArrowDown") { event.preventDefault(); return moveFocus(index, key === "ArrowUp" ? -1 : 1, key === "ArrowUp" ? "end" : "start"); }
    if (key === "Enter") { event.preventDefault(); return insertAfter(index); }
    return;
  }
  if (key === "Enter" && !event.shiftKey && !mod && !event.altKey) {
    event.preventDefault();
    if (caretStart === length) return insertAfter(index);
    if (caretStart === 0 && caretEnd === 0) {
      commit((p) => { p.segments.splice(index, 0, makeLine(segment.speaker, "", p)); });
      return setCurrent(segment.id, { focus: true, caret: "start" });
    }
    const pair = splitSpeechAt({ ...segment, text: area.value }, caretStart);
    if (!pair) return insertAfter(index);
    commit((p) => { p.segments.splice(index, 1, pair[0], { ...pair[1], title: "" }); });
    return setCurrent(pair[1].id, { focus: true, caret: "start" });
  }
  if (key === "Backspace" && caretStart === 0 && caretEnd === 0 && !mod) {
    const previous = target.segments[index - 1];
    if (!area.value.trim()) {
      event.preventDefault();
      const focusId = previous?.id || target.segments[index + 1]?.id;
      commit((p) => { p.segments.splice(index, 1); });
      if (focusId) setCurrent(focusId, { focus: true, caret: "end" }); else setCurrent(null);
      return;
    }
    if (previous?.type === "speech") {
      event.preventDefault();
      const caret = previous.text.replace(/\s+$/, "").length;
      commit((p) => { p.segments[index - 1].text = joinText(previous.text, area.value); p.segments.splice(index, 1); });
      const joined = target.segments[index - 1].text;
      return setCurrent(previous.id, { focus: true, caret: joined.length - (joined.length - caret) + (joined[caret] === " " ? 1 : 0) });
    }
    return;
  }
  if (key === "Delete" && caretStart === length && caretEnd === length && !mod) {
    const next = target.segments[index + 1];
    if (next?.type === "speech") {
      event.preventDefault();
      const caret = area.value.length;
      commit((p) => { p.segments[index].text = joinText(area.value, next.text); p.segments.splice(index + 1, 1); });
      return setCurrent(segment.id, { focus: true, caret });
    }
    return;
  }
  if (key === "ArrowUp" && caretStart === 0 && caretEnd === 0 && !event.shiftKey && index > 0) { event.preventDefault(); return moveFocus(index, -1, "end"); }
  if (key === "ArrowDown" && caretStart === length && caretEnd === length && !event.shiftKey && index < target.segments.length - 1) { event.preventDefault(); return moveFocus(index, 1, "start"); }
}

function moveFocus(index, direction, caret) {
  const target = project();
  let next = index + direction;
  while (next >= 0 && next < target.segments.length && rows.get(target.segments[next].id)?.hidden) next += direction;
  const segment = target.segments[next];
  if (segment) setCurrent(segment.id, { focus: true, caret });
}

// ---- operations ---------------------------------------------------------------------------------------
export function insertAfter(index, overrides = null) {
  let created;
  commit((p) => {
    created = overrides || makeLine(nextSpeaker(Math.min(index, p.segments.length - 1), p), "", p);
    p.segments.splice(index + 1, 0, created);
  });
  setCurrent(created.id, { focus: true, caret: "end" });
  return created;
}
export function appendLine() {
  const target = project();
  if (!target.cast.length) addSpeaker(target.settings.scriptMode === "reading" ? NARRATOR : "女声", { texts: ["hello"] });
  return insertAfter(target.segments.length - 1);
}
export function insertSegments(segments, { position = "after" } = {}) {
  const current = tab();
  commit((p) => {
    let at = p.segments.length;
    if (position === "after" && current.ui.current) {
      const index = p.segments.findIndex((segment) => segment.id === current.ui.current);
      if (index >= 0) at = index + 1;
    }
    if (position === "start") at = 0;
    p.segments.splice(at, 0, ...segments);
  });
  setCurrent(segments.at(-1)?.id || null, { focus: false });
  requestAnimationFrame(() => rows.get(segments[0]?.id)?.scrollIntoView({ block: "center", behavior: "smooth" }));
}

export function setSpeaker(ids, name) {
  const idSet = new Set(ids);
  commit((p) => {
    const entry = castEntry(name, p) || addSpeaker(name, { target: p });
    for (const segment of p.segments) if (idSet.has(segment.id) && segment.type === "speech") { segment.speaker = entry.name; segment.voice = entry.voice; }
  }, { kind: "cast", ids });
  const id = tab().ui.current;
  if (id && document.activeElement?.tagName !== "TEXTAREA") focusLine(id);
}

export function moveLines(ids, direction) {
  if (!ids.length) return;
  const target = project();
  const set = new Set(ids);
  const indexes = target.segments.map((segment, index) => (set.has(segment.id) ? index : -1)).filter((index) => index >= 0);
  if ((direction < 0 && indexes[0] === 0) || (direction > 0 && indexes.at(-1) === target.segments.length - 1)) return;
  const focused = document.activeElement?.tagName === "TEXTAREA" ? document.activeElement : null;
  const caret = focused?.selectionStart;
  commit((p) => {
    const moving = p.segments.filter((segment) => set.has(segment.id));
    const rest = p.segments.filter((segment) => !set.has(segment.id));
    const anchorIndex = direction < 0 ? indexes[0] - 1 : indexes.at(-1) + 1;
    const anchor = p.segments[anchorIndex];
    const at = rest.indexOf(anchor) + (direction > 0 ? 1 : 0);
    rest.splice(at, 0, ...moving);
    p.segments = rest;
  });
  const current = tab().ui.current;
  if (current) focusLine(current, caret);
}

export function duplicateLines(ids) {
  if (!ids.length) return;
  const set = new Set(ids);
  let copies;
  commit((p) => {
    const originals = p.segments.filter((segment) => set.has(segment.id));
    copies = duplicateSegments(originals);
    const last = p.segments.findIndex((segment) => segment.id === originals.at(-1).id);
    p.segments.splice(last + 1, 0, ...copies);
  });
  const current = tab();
  current.ui.selected = new Set(copies.map((segment) => segment.id));
  current.ui.current = copies[0].id;
  renderSelection();
  emit("current", current.ui.current);
  focusLine(copies[0].id);
  return copies;
}

export async function deleteLines(ids) {
  if (!ids.length) return;
  const target = project();
  if (ids.length > 5 && !(await confirmDialog({ title: `删除 ${ids.length} 句？`, body: "可以用 Ctrl+Z 撤销。", ok: "删除", danger: true }))) return;
  const set = new Set(ids);
  const firstIndex = target.segments.findIndex((segment) => set.has(segment.id));
  commit((p) => { p.segments = p.segments.filter((segment) => !set.has(segment.id)); });
  const next = target.segments[Math.min(firstIndex, target.segments.length - 1)] || null;
  const current = tab();
  current.ui.selected = new Set();
  setCurrent(next?.id || null, { focus: Boolean(next), caret: "end" });
  if (ids.length > 1) toast(`已删除 ${ids.length} 句`, { actions: [{ label: "撤销", run: () => ctx.undo() }] });
}

export function toggleLines(ids) {
  const set = new Set(ids);
  const target = project();
  const enable = target.segments.filter((segment) => set.has(segment.id)).some((segment) => segment.enabled === false);
  commit((p) => { for (const segment of p.segments) if (set.has(segment.id)) segment.enabled = enable; }, { kind: "line", ids });
}

export function setPause(ids, ms) {
  const set = new Set(ids);
  commit((p) => {
    for (const segment of p.segments) {
      if (!set.has(segment.id)) continue;
      if (segment.type === "speech") segment.pauseAfter = ms;
      else if (segment.type === "silence") segment.duration = Math.max(100, ms);
    }
  }, { kind: "line", ids });
}

export function repeatBlock(ids) {
  // "再读一遍": copy the selected block after itself, separated by a short pause, as exam audio does.
  const copies = duplicateLines(ids);
  if (!copies) return;
  const set = new Set(ids);
  commit((p) => {
    const originals = p.segments.filter((segment) => set.has(segment.id));
    const lastOriginal = originals.at(-1);
    if (lastOriginal?.type === "speech") lastOriginal.pauseAfter = Math.max(lastOriginal.pauseAfter || 0, 2500);
  }, { kind: "line" });
  toast("已在后面复制一遍，用于“播放两遍”", { detail: "前后之间留白 2.5 秒，可在停顿标签上调整" });
}

// ---- menus ---------------------------------------------------------------------------------------------
export function speakerMenu(id, anchor) {
  const target = project();
  const segment = target.segments.find((item) => item.id === id);
  const ids = tab().ui.selected.has(id) && tab().ui.selected.size > 1 ? selectedIds() : [id];
  const items = castInfo(target).map((entry, index) => ({
    label: entry.name, color: entry.color, checked: entry.name === segment.speaker, hint: index < 9 ? `Ctrl ${index + 1}` : "",
    run: () => setSpeaker(ids, entry.name),
  }));
  items.push("-", { label: "新角色…", icon: "plus", run: () => ctx.addSpeakerFlow(ids) });
  openMenu(anchor, items);
}

export function pauseMenu(ids, anchor) {
  const values = [0, 300, 500, 800, 1200, 2000, 3000, 5000, 10000];
  const target = project();
  const first = target.segments.find((segment) => segment.id === ids[0]);
  const current = first?.type === "silence" ? first.duration : first?.pauseAfter;
  openMenu(anchor, [
    { label: "之后停顿", header: true },
    ...values.map((value) => ({ label: value ? fmtSeconds(value) : "不停顿", checked: value === current, run: () => setPause(ids, value) })),
    "-", { label: "自定义…", icon: "hourglass", run: () => ctx.focusInspector("pauseAfter") },
  ]);
}

export function lineMenu(id, anchor) {
  const target = project();
  const index = target.segments.findIndex((segment) => segment.id === id);
  const segment = target.segments[index];
  if (!segment) return;
  setCurrent(id, { select: !tab().ui.selected.has(id) });
  const ids = tab().ui.selected.size > 1 ? selectedIds() : [id];
  const speech = segment.type === "speech";
  openMenu(anchor, [
    { label: "从这里开始播放", icon: "play", hint: "Shift F5", run: () => ctx.playFrom(id) },
    speech ? { label: "这一句换个声音…", icon: "mic", run: () => ctx.pickLineVoice(id) } : null,
    "-",
    { label: "在下方插入一句", icon: "plus", hint: "Alt Enter", run: () => insertAfter(index) },
    { label: "插入停顿", icon: "pauseGap", run: () => ctx.insertCue("silence", index) },
    { label: "插入提示音", icon: "bell", run: () => ctx.insertCue("beep", index) },
    "-",
    { label: "复制一份", icon: "copy", hint: "Ctrl D", run: () => duplicateLines(ids) },
    { label: "再读一遍（整段重复）", icon: "repeat", run: () => repeatBlock(ids) },
    { label: "上移", icon: "arrowUp", hint: "Alt ↑", disabled: index === 0, run: () => moveLines(ids, -1) },
    { label: "下移", icon: "arrowDown", hint: "Alt ↓", disabled: index === target.segments.length - 1, run: () => moveLines(ids, 1) },
    { label: segment.enabled === false ? "启用" : "停用（导出时跳过）", icon: segment.enabled === false ? "eye" : "eyeOff", run: () => toggleLines(ids) },
    "-",
    { label: ids.length > 1 ? `删除 ${ids.length} 句` : "删除", icon: "trash", danger: true, hint: "Ctrl Shift K", run: () => deleteLines(ids) },
  ].filter(Boolean), { align: anchor instanceof Element ? "end" : "start" });
}

// ---- drag & drop -----------------------------------------------------------------------------------------
function initDrag(script) {
  let dragging = [];
  let marker = null;
  const clear = () => { marker?.classList.remove("drop-before", "drop-after"); marker = null; };
  script.addEventListener("dragstart", (event) => {
    const row = event.target.closest(".line");
    if (!row || !event.target.classList.contains("num")) { event.preventDefault(); return; }
    const current = tab();
    dragging = current.ui.selected.has(row.dataset.id) && current.ui.selected.size > 1 ? selectedIds() : [row.dataset.id];
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragging.join(","));
    for (const id of dragging) rows.get(id)?.classList.add("dragging");
  });
  script.addEventListener("dragover", (event) => {
    if (!dragging.length) return;
    const row = event.target.closest(".line");
    if (!row || dragging.includes(row.dataset.id)) return clear();
    event.preventDefault();
    const box = row.getBoundingClientRect();
    const after = event.clientY > box.top + box.height / 2;
    if (marker !== row) clear();
    marker = row;
    row.classList.toggle("drop-after", after);
    row.classList.toggle("drop-before", !after);
  });
  script.addEventListener("drop", (event) => {
    if (!dragging.length || !marker) return;
    event.preventDefault();
    const targetId = marker.dataset.id;
    const after = marker.classList.contains("drop-after");
    const set = new Set(dragging);
    commit((p) => {
      const moving = p.segments.filter((segment) => set.has(segment.id));
      const rest = p.segments.filter((segment) => !set.has(segment.id));
      const at = rest.findIndex((segment) => segment.id === targetId) + (after ? 1 : 0);
      rest.splice(at, 0, ...moving);
      p.segments = rest;
    });
    clear();
  });
  script.addEventListener("dragend", () => { for (const id of dragging) rows.get(id)?.classList.remove("dragging"); dragging = []; clear(); });
}
