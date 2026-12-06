import { $, el, debounce, toast, openMenu, closeMenu, confirmDialog, fmtTime, initDialogScroll, initSegmentedThumbs } from "./dom.js";
import { loadIcons, setIcon } from "./icons.js";
import { api } from "./api.js";
import {
  state, tab, project, on, commit, undo, loadWorkspace, openTab, switchTab, closeTab, blankProject, setPref,
  castEntry, castInfo, addSpeaker, speakerColor, voiceForSegment, flushSave, scheduleSave, rememberMedia, RECENT_MEDIA,
} from "./store.js";
import { setVoices, getVoice, voiceSummary } from "./voice-model.js";
import { Player } from "./player.js";
import {
  initEditor, renderScript, refreshRow, renderSelection, setCurrent, setPlaying, setLineState, selectedIds, selectAll, clearSelection,
  insertAfter, insertLine, insertSegments, setSpeaker, deleteLines, toggleLines, repeatBlock, pauseMenu, readAsPassage, alternateSpeakers, insertFlow,
  writeMode, setWriteMode, setLineFlow,
} from "./editor.js";
import { buildTranscript, replaceText } from "./ops.js";
import { initCast, renderCast, setSpeakerVoice, ensureSpeakerForNewProject } from "./cast.js";
import { initInspector, renderInspector, inspectorEditing, focusInspectorField } from "./inspector.js";
import { initVoicePicker, openVoicePicker } from "./voice-picker.js";
import { initFonts, scriptFontStack } from "./fonts.js";
import { initRateDialog, openRateDialog, renderRateButton } from "./rate.js";
import { initComposer, openComposer, closeComposer, composerOpen, addDraft, previewText, highlightDraft } from "./composer.js";
import { initGuide, openHelp, maybeWelcome } from "./guide.js";
import { initDialogs, openExport, openLibrary, openTemplates, openDisplay, makeCue, saveProjectFile, exporting, loadLibrary, libraryItem, mediaSegment, defaultCue, setBed, uploadFiles } from "./dialogs.js";
import { setCueFactory } from "./ops.js";
import { BED_LEVELS, bedGainDb, createMusic } from "../shared/project.js";
import { migrateProject, estimateProjectSeconds } from "../shared/project.js";

const SAMPLE_DIALOGUE = `W: Hi Tom. Did you finish the history project?
M: Almost. I still need to add the timeline and a few pictures.
W: Do you want to work on it together after class? The library is open until six.
M: That would be great. Could you bring your laptop? Mine is being repaired.
W: Sure. Let's meet at the front desk at four thirty.
M: Perfect. See you then.`;
const SAMPLE_READING = `The first thing you notice in the old town is the sound of the tram. It rolls slowly past the flower market, ringing its bell at every corner.

Most visitors follow the river. Along the water there are small cafés, a bookshop that has been open for ninety years, and a bridge where people stop to watch the boats.

If you have time, walk to the end of the street. There is a record shop there that still plays music on a turntable by the door.`;

const player = new Player({ resolve: (segment) => resolveClip(segment) });
const filePlayer = new Audio();
const ctx = {
  player,
  playLine, playFrom, playSelection, playSegments, audition, stopAudition, playFile,
  pickVoice: openVoicePicker, pickLineVoice, pickVoiceForLines, addSpeakerFlow,
  setSpeaker, insertCue, insertMenu, insertSegments: (segments, options = {}) => insertSegments(segments, { position: "after", ...options }),
  openLibrary, openExport, focusInspector, undo: () => doUndo(-1), setEngine, refreshSelection, afterInsert, renderTabs,
  applyDisplay, pickDocument, readDocument, repeatBlock, refreshBed: () => renderBed(), openComposer: (text) => openComposer(text),
  selectedIds, openRateDialog: (scope, speaker) => openRateDialog(scope, speaker), setLineFlow: (ids, mode) => setLineFlow(ids, mode),
  refreshInspector: () => renderInspector(), setInspectorShown: (show) => setInspectorShown(show), copyTranscript,
};

// ---- clip requests -------------------------------------------------------------------------------------
function resolveClip(segment) {
  const target = project();
  const settings = { ...target.settings };
  if (player.scope === "picker") settings.speechMode = "online";
  const voice = segment.type === "speech" ? voiceForSegment(segment, target) : "";
  return { settings, segment: { ...segment, voice }, voice: getVoice(voice) || (voice ? { shortName: voice } : undefined) };
}

// ---- rendering ----------------------------------------------------------------------------------------
function renderAll() {
  renderTabs();
  renderHeader();
  renderCast();
  renderScript();
  renderInspector();
  renderStats();
}
function renderTabs() {
  const host = $("projectList");
  host.textContent = "";
  for (const item of state.tabs) {
    const name = el("span", { class: "name", text: item.project.name || "未命名" });
    if (hasUnsavedFile(item)) name.append(el("i", { class: "unsaved", title: "有改动还没存入工程文件（Ctrl+S 保存）", text: "•" }));
    const close = el("button", { class: "icon-btn ghost small close", type: "button", title: "关闭", "aria-label": `关闭 ${item.project.name}`, html: "" });
    setIcon(close, "close");
    const button = el("div", { class: `project-item${item.id === state.activeId ? " active" : ""}`, role: "button", tabindex: "0", title: item.filePath || item.project.name }, [name, close]);
    button.addEventListener("click", (event) => { if (event.target.closest(".close")) return requestClose(item.id); switchTab(item.id); });
    button.addEventListener("auxclick", (event) => { if (event.button === 1) requestClose(item.id); });
    button.addEventListener("keydown", (event) => { if (event.key === "Enter") switchTab(item.id); });
    host.append(button);
  }
}
async function requestClose(id) {
  const item = state.tabs.find((entry) => entry.id === id);
  if (!item) return;
  if (item.project.segments.length && item.dirty) {
    const body = item.filePath || item.fileName
      ? `「${item.fileName}」里还没有最近的改动。关闭后它会从左侧列表中移除；如需保留改动，请先点右上角「保存」（Ctrl+S）。`
      : "这份稿件还没有保存成工程文件。关闭后它会从左侧列表中移除；如需保留，请先点右上角「保存」（Ctrl+S）。";
    const ok = await confirmDialog({ title: `关闭「${item.project.name}」？`, body, ok: "关闭", danger: true });
    if (!ok) return;
  }
  closeTab(id);
}
function renderHeader() {
  const target = project();
  if (document.activeElement !== $("projectTitle")) $("projectTitle").value = target.name;
  document.title = `${target.name} · 声序`;
  for (const button of $("engineSwitch").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.engine === target.settings.speechMode));
  renderWriteMode();
  $("quickStart").placeholder = target.settings.scriptMode === "reading"
    ? "把要朗读的文章粘贴到这里，空行分段……"
    : "W: Hi Tom, did you finish the history project?\nM: Almost. I still need to add the timeline.\nW: Do you want to work on it together after class?";
  renderSaveState();
  renderHealth();
  renderBed();
}
/** The 听力对话 / 文章朗读 switch shows how the next line will be written (and the line the cursor is on). */
function renderWriteMode() {
  const mode = writeMode();
  for (const button of $("modeSwitch").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  $("addLineLabel").textContent = mode === "reading" ? "添加一段朗读" : "添加一句对话";
  $("addLine").title = mode === "reading" ? "在末尾添加一段朗读（由旁白接着读）" : "在末尾添加一句对话（自动换到另一位说话人）";
}
const renderStats = debounce(() => {
  const target = project();
  const speech = target.segments.filter((segment) => segment.type === "speech" && segment.enabled !== false).length;
  $("scriptStats").textContent = `${speech} 句 · ${target.cast.length} 个角色`;
  $("durationEstimate").textContent = `约 ${fmtTime(target.segments.length ? estimateProjectSeconds(target) : 0)}`;
  renderRateButton();
}, 120);
/** A draft that belongs to a .mvsproj file and has changes not yet written to it. */
function hasUnsavedFile(item) { return Boolean((item.filePath || item.fileName) && item.dirty); }
let unsavedMarks = "";
function renderSaveState() {
  const value = state.saveState;
  const current = tab();
  const unsaved = hasUnsavedFile(current);
  const node = $("saveState");
  node.textContent = value === "saving" ? "正在保存…" : value === "error" ? "自动保存失败"
    : current.filePath || current.fileName ? (unsaved ? `已自动保存 · 改动未存入 ${current.fileName}` : `已保存 · ${current.fileName}`) : "已自动保存";
  node.title = current.filePath || "";
  node.classList.toggle("dirty", value === "error");
  const button = $("saveBtn");
  button.querySelector(".unsaved-dot").hidden = !unsaved;
  button.title = current.filePath
    ? `保存到 ${current.filePath}（Ctrl+S）${unsaved ? "\n有改动还没存入这个文件" : ""}\n另存为：Ctrl+Shift+S`
    : "保存为工程文件 .mvsproj（Ctrl+S），可以备份，或拷到别的电脑继续编辑";
  // The • after a draft's name in the list.
  const marks = state.tabs.map((item) => (hasUnsavedFile(item) ? 1 : 0)).join("");
  if (marks !== unsavedMarks) { unsavedMarks = marks; renderTabs(); }
}

on("change", ({ kind, ids, history } = {}) => {
  renderStats();
  if (kind === "text") return;
  if (kind === "line" && ids && !history) {
    for (const id of ids) refreshRow(id);
    if (!inspectorEditing) renderInspector();
    return;
  }
  if (kind === "name") { renderTabs(); return; }
  if (kind === "settings") { renderHeader(); renderInspector(); return; }
  renderScript();
  renderCast();
  renderHeader();
  if (!inspectorEditing) renderInspector();
  renderTabs(); // structural edits can rename the draft (auto-title on first paste, undo)
});
on("switch", () => {
  player.stop();
  if (composerOpen()) closeComposer();
  $("findInput").value = tab().ui.find || "";
  renderAll();
});
on("tabs", renderTabs);
on("writemode", renderWriteMode);
on("current", () => renderInspector());
on("save", renderSaveState);

// ---- display ------------------------------------------------------------------------------------------
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
function applyDisplay() {
  const theme = state.prefs.theme === "system" ? (darkQuery.matches ? "dark" : "light") : state.prefs.theme;
  document.body.dataset.theme = theme;
  document.body.dataset.scriptFont = state.prefs.scriptFont;
  const stack = scriptFontStack();
  if (stack) document.body.style.setProperty("--font-script", stack); else document.body.style.removeProperty("--font-script");
  document.body.style.setProperty("--script-size", `${state.prefs.editorFontSize}px`);
  $("app").classList.toggle("sidebar-hidden", state.prefs.sidebarHidden);
  $("app").classList.toggle("inspector-hidden", state.prefs.inspectorHidden);
  $("expandInspector").setAttribute("aria-pressed", String(inspectorShown()));
  if (state.prefs.inspectorWidth) $("app").style.setProperty("--inspector-w", `${state.prefs.inspectorWidth}px`); else $("app").style.removeProperty("--inspector-w");
  document.body.dataset.editorWidth = state.prefs.editorWidth;
  $("speedSelect").value = String(state.prefs.speed);
  player.setSpeed(state.prefs.speed);
  $("followBtn").setAttribute("aria-pressed", String(state.prefs.follow));
}
darkQuery.addEventListener?.("change", applyDisplay);

// ---- side panels: the left sidebar and the right property pane both fold away ---------------------------------
const narrowQuery = matchMedia("(max-width: 980px)");
function inspectorShown() { return narrowQuery.matches ? $("app").classList.contains("inspector-open") : !state.prefs.inspectorHidden; }
function setInspectorShown(show) {
  if (narrowQuery.matches) $("app").classList.toggle("inspector-open", show); // on a small window it slides over the script
  else { setPref("inspectorHidden", !show); }
  applyDisplay();
  if (show) renderInspector();
}
function setSidebarShown(show) {
  if (narrowQuery.matches) $("app").classList.toggle("sidebar-open", show);
  else { setPref("sidebarHidden", !show); applyDisplay(); }
}
const sidebarShown = () => (narrowQuery.matches ? $("app").classList.contains("sidebar-open") : !state.prefs.sidebarHidden);
narrowQuery.addEventListener?.("change", () => { $("app").classList.remove("inspector-open", "sidebar-open"); applyDisplay(); });

/** Drag the pane's left edge to make it wider or narrower (Office task-pane style); double-click resets. */
/** Marks the script toolbar while it is stuck to the top of the scrolled script (for its divider line). */
function watchScriptToolbar() {
  const column = $("editorColumn");
  const bar = $("scriptToolbar");
  let frame = 0;
  const update = () => {
    frame = 0;
    bar.classList.toggle("stuck", column.scrollTop > 0 && bar.getBoundingClientRect().top - column.getBoundingClientRect().top < 1);
  };
  column.addEventListener("scroll", () => { if (!frame) frame = requestAnimationFrame(update); }, { passive: true });
  new ResizeObserver(update).observe(column);
}
function initInspectorResizer() {
  const handle = $("inspectorResizer");
  const MIN = 260, MAX = 560;
  const setWidth = (width, save = false) => {
    const room = $("app").querySelector(".body").getBoundingClientRect().width - 420; // keep the script usable
    const next = Math.round(Math.max(MIN, Math.min(MAX, room, width)));
    $("app").style.setProperty("--inspector-w", `${next}px`);
    if (save) setPref("inspectorWidth", next);
  };
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const right = $("app").querySelector(".body").getBoundingClientRect().right;
    document.body.classList.add("resizing");
    const move = (e) => setWidth(right - e.clientX);
    const up = (e) => {
      handle.removeEventListener("pointermove", move);
      document.body.classList.remove("resizing");
      setWidth(right - e.clientX, true);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up, { once: true });
    handle.addEventListener("pointercancel", up, { once: true });
  });
  handle.addEventListener("dblclick", () => { setPref("inspectorWidth", 0); applyDisplay(); });
  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setWidth($("inspector").getBoundingClientRect().width + (event.key === "ArrowLeft" ? 20 : -20), true);
  });
}

// ---- find & replace ----------------------------------------------------------------------------------------
async function openReplace(term = $("findInput").value.trim()) {
  const target = project();
  const selected = tab().ui.selected.size > 1 ? new Set(selectedIds()) : null;
  const findBox = el("input", { type: "text", value: term, spellcheck: "false", "aria-label": "查找内容" });
  const withBox = el("input", { type: "text", spellcheck: "false", "aria-label": "替换为" });
  const matchCase = el("input", { type: "checkbox", checked: true });
  const wholeWord = el("input", { type: "checkbox", checked: /^[A-Za-z0-9' -]+$/.test(term) || null });
  const onlySelected = el("input", { type: "checkbox", checked: Boolean(selected) || null, disabled: !selected || null });
  const note = el("p", { class: "replace-note" });
  const lines = () => target.segments.filter((segment) => segment.type === "speech" && (!onlySelected.checked || selected?.has(segment.id)));
  const options = () => ({ matchCase: matchCase.checked, wholeWord: wholeWord.checked });
  const count = () => lines().reduce((sum, segment) => sum + replaceText(segment.text, findBox.value, "", options()).count, 0);
  const refresh = () => { const n = findBox.value ? count() : 0; note.textContent = findBox.value ? (n ? `共 ${n} 处会被替换` : "没有找到") : "输入要查找的文字"; };
  for (const input of [findBox, matchCase, wholeWord, onlySelected]) input.addEventListener("input", refresh);
  for (const input of [findBox, withBox]) input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); $("confirmOk").click(); } });
  refresh();
  const body = el("div", { class: "replace-form" }, [
    el("label", { class: "field" }, ["查找", findBox]),
    el("label", { class: "field" }, ["替换为", withBox]),
    el("div", { class: "replace-options" }, [
      el("label", { class: "check" }, [matchCase, "区分大小写"]),
      el("label", { class: "check", title: "Tom 不会匹配到 Tommy" }, [wholeWord, "整个单词"]),
      el("label", { class: "check" }, [onlySelected, selected ? `只在所选 ${selected.size} 句里` : "只在所选句子里"]),
    ]),
    note,
  ]);
  setTimeout(() => { (term ? withBox : findBox).focus(); }, 0);
  if (!(await confirmDialog({ title: "查找与替换", body, ok: "全部替换" }))) return;
  const from = findBox.value;
  const to = withBox.value;
  if (!from) return;
  const ids = new Set(lines().map((segment) => segment.id));
  let total = 0;
  commit((p) => {
    for (const segment of p.segments) {
      if (!ids.has(segment.id)) continue;
      const result = replaceText(segment.text, from, to, options());
      if (result.count) { segment.text = result.text; total += result.count; }
    }
  }, { kind: "structure" });
  if (!total) { toast(`没有找到“${from}”`); return; }
  // Show what changed: the find box now looks for the new text.
  const find = $("findInput");
  find.value = to.trim();
  find.dispatchEvent(new Event("input"));
  toast(`已把 ${total} 处“${from}”替换为“${to || "（空）"}”`, { actions: [{ label: "撤销", run: () => doUndo(-1) }] });
}

async function copyTranscript() {
  const text = buildTranscript(project());
  if (!text.trim()) { toast("稿件还是空的"); return; }
  try { await navigator.clipboard.writeText(text); } catch {
    const area = el("textarea", { style: { position: "fixed", opacity: "0" } });
    area.value = text;
    document.body.append(area); area.select(); document.execCommand("copy"); area.remove();
  }
  const lines = text.split("\n").filter((line) => line.trim()).length;
  toast("已复制听力原文", { detail: `${lines} 行，可以直接粘贴到 Word；对话标 W: / M:，朗读段落不加标签` });
}

// ---- playback -----------------------------------------------------------------------------------------
function playSegments(segments, options = {}) {
  filePlayer.pause();
  playbackScope = options;
  player.setBed(options.scope === "project" ? bedConfig() : null);
  return player.play(segments, options);
}
/** What the player needs to preview the project's background music. */
function bedConfig(target = project()) {
  const bed = target?.settings.backgroundMusic;
  if (!bed) return null;
  const item = libraryItem(bed.mediaId);
  return { url: `/api/media/${encodeURIComponent(bed.mediaId)}/loop`, volume: 10 ** (bedGainDb(bed, item?.loudness ?? bed.loudness) / 20), duck: bed.duck };
}
function renderBed() {
  const bed = project()?.settings.backgroundMusic;
  const button = $("bedBtn");
  button.classList.toggle("on", Boolean(bed));
  $("bedLabel").textContent = bed ? `${bed.title} · ${BED_LEVELS[bed.level].label}` : "背景音乐";
  button.title = bed ? `背景音乐：${bed.title}（${BED_LEVELS[bed.level].label}${bed.duck ? "，说话时自动压低" : ""}）` : "背景音乐：循环铺满整稿，有人说话时自动压低";
  if (player.scope === "project") player.setBed(bedConfig());
}
function bedMenu(anchor) {
  const bed = project().settings.backgroundMusic;
  if (!bed) { openLibrary("music", null, { purpose: "bed" }); return; }
  openMenu(anchor, [
    { label: "音量", header: true },
    ...Object.entries(BED_LEVELS).map(([key, level]) => ({ label: level.label, checked: bed.level === key, run: () => setBed(undefined, { level: key }) })),
    "-",
    { label: "有人说话时自动压低", checked: bed.duck, icon: bed.duck ? "check" : null, run: () => setBed(undefined, { duck: !bed.duck }) },
    { label: "试听整稿（含背景音乐）", icon: "play", hint: "F5", run: () => playFrom(null) },
    { label: "更换背景音乐…", icon: "music", run: () => openLibrary("music", null, { purpose: "bed" }) },
    { label: "移除背景音乐", icon: "trash", danger: true, run: () => setBed(null) },
  ]);
}
let playbackScope = {};
function playLine(id) {
  const segment = project().segments.find((item) => item.id === id);
  if (!segment) return;
  if (player.state !== "idle" && player.scope === "line" && player.items[0]?.id === id) { player.stop(); return; }
  if (segment.type === "speech" && !segment.text.trim()) { toast("这一句还没有内容"); return; }
  playSegments([{ ...segment, enabled: true }], { scope: "line", gaps: false });
}
function playFrom(id = null) {
  const target = project();
  const start = id || null;
  if (!playSegments(target.segments, { scope: "project", start })) toast("没有可以播放的内容");
}
function playSelection() {
  const ids = new Set(selectedIds());
  playSegments(project().segments.filter((segment) => ids.has(segment.id)), { scope: "selection" });
}
function audition({ voice, text }, onDone) {
  playSegments([{ id: "audition", type: "speech", text, voice, rate: 0, pitch: 0, volume: 0, repeat: 1, enabled: true, pauseBefore: 0, pauseAfter: 0 }], { scope: "picker", gaps: false });
  const off = (event) => { if (event.detail.state === "idle") { player.removeEventListener("state", off); onDone?.(); } };
  player.addEventListener("state", off);
}
function stopAudition() { if (player.scope === "picker") player.stop(); }
function playFile(url, name) {
  player.stop();
  filePlayer.src = url;
  filePlayer.play().catch(() => {});
  $("npSpeaker").textContent = "成品";
  $("npText").textContent = name;
  const stop = toast(`正在播放 ${name}`, { actions: [{ label: "停止", run: () => filePlayer.pause() }], timeout: 60000 });
  filePlayer.onended = () => stop();
}

player.addEventListener("queue", (event) => buildTimeline(event.detail.items));
player.addEventListener("item", (event) => {
  const { item, index } = event.detail;
  const scope = player.scope;
  const segment = item.segment;
  if (scope === "draft") highlightDraft(item.id);
  else if (scope !== "picker") setPlaying(item.id);
  if (segment.type === "speech") {
    $("npSpeaker").textContent = segment.speaker || "";
    $("npSpeaker").style.setProperty("--spk", scope === "draft" || scope === "picker" ? "var(--accent)" : speakerColor(segment.speaker));
    $("npText").textContent = item.pass > 0 ? `（第 ${item.pass + 1} 遍）${segment.text}` : segment.text;
  } else {
    $("npSpeaker").textContent = segment.type === "silence" || item.kind === "gap" ? "停顿" : segment.type === "beep" ? "提示音" : "音乐";
    $("npSpeaker").style.removeProperty("--spk");
    $("npText").textContent = item.kind === "gap" ? `${(item.ms / 1000).toFixed(1)} 秒` : segment.fileName || segment.title || "";
  }
  for (const [i, node] of timelineNodes.entries()) { node.classList.toggle("active", i === index); node.classList.toggle("done", i < index); }
});
player.addEventListener("state", (event) => {
  const value = event.detail.state;
  const button = $("playBtn");
  setIcon(button, value === "playing" || value === "loading" ? "pause" : "play");
  button.classList.toggle("loading", value === "loading");
  button.setAttribute("aria-label", value === "playing" || value === "loading" ? "暂停" : "播放");
  $("npState").textContent = value === "loading" ? "正在合成…" : value === "paused" ? "已暂停" : "";
  setIcon($("playAll"), player.scope === "project" && value !== "idle" ? "stop" : "play");
  $("playAll").lastChild.textContent = player.scope === "project" && value !== "idle" ? "停止试听" : "试听整稿";
  $("draftListen").lastChild.textContent = player.scope === "draft" && value !== "idle" ? "停止试听" : "试听草稿";
  if (value === "loading" && player.playingItem == null) {
    const item = player.items[player.index];
    if (item && player.scope !== "picker" && player.scope !== "draft") setLineState(item.id, "loading");
  } else for (const item of player.items) setLineState(item.id, "");
  if (value === "idle") {
    setPlaying(null); highlightDraft(null);
    $("npSpeaker").textContent = "";
    $("npText").textContent = "已停止。按空格从当前句播放，F5 从头播放";
  }
  tick();
});
player.addEventListener("end", () => {
  refreshHealth();
  $("npText").textContent = "播放完毕。按空格或 ▶ 再听一遍";
  $("npSpeaker").textContent = "";
});
player.addEventListener("empty", () => toast("没有可以播放的内容"));
player.addEventListener("error", (event) => {
  const { error, item } = event.detail;
  const online = /^ONLINE_/.test(error.code || "");
  if (item && player.scope !== "draft" && player.scope !== "picker") setLineState(item.id, "error", error.message);
  const resumeId = item?.id;
  const scope = player.scope;
  toast(online ? "在线语音暂时不可用" : `试听失败：${error.message}`, {
    error: true,
    detail: online ? error.message : "",
    actions: online && project().settings.speechMode === "online" && scope !== "picker"
      ? [
        { label: "重新连接", run: () => reconnectOnline() },
        { label: "改用离线校听继续", run: () => { setEngine("offline"); if (scope === "project" && resumeId) playFrom(resumeId); else if (scope === "line" && resumeId) playLine(resumeId); } },
      ]
      : [],
    timeout: 12000,
  });
  if (online) refreshHealth();
});

let timelineNodes = [];
function buildTimeline(items) {
  const track = $("timelineTrack");
  track.textContent = "";
  timelineNodes = [];
  const total = items.reduce((sum, item) => sum + item.seconds + ((item.before || 0) + (item.after || 0)) / 1000, 0) || 1;
  for (const item of items) {
    const seconds = item.seconds + ((item.before || 0) + (item.after || 0)) / 1000;
    const node = el("i", { class: item.kind === "gap" ? "gap" : "", style: { width: `calc(${(seconds / total) * 100}% - 2px)` } });
    if (item.segment.type === "speech" && player.scope !== "picker") node.style.setProperty("--seg", player.scope === "draft" ? "var(--accent)" : speakerColor(item.segment.speaker));
    timelineNodes.push(node);
    track.append(node);
  }
  $("timeline").classList.toggle("empty", !items.length);
  $("clockTotal").textContent = fmtTime(total);
}
let ticking = false;
function tick() {
  if (ticking) return;
  ticking = true;
  const loop = () => {
    const playing = player.state !== "idle" && player.totalSeconds() > 0;
    const total = playing ? player.totalSeconds() : (project()?.segments.length ? estimateProjectSeconds(project()) : 0);
    const elapsed = playing ? player.elapsedSeconds() : 0;
    $("clockNow").textContent = fmtTime(elapsed);
    $("clockTotal").textContent = fmtTime(total);
    $("timelineHead").style.left = `${total ? Math.min(100, (elapsed / total) * 100) : 0}%`;
    if (player.state === "idle" || player.state === "paused") { ticking = false; return; }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// ---- voice helpers --------------------------------------------------------------------------------------
function pickLineVoice(id) {
  const target = project();
  const segment = target.segments.find((item) => item.id === id);
  if (!segment) return;
  const count = target.segments.filter((item) => item.type === "speech" && item.speaker === segment.speaker).length;
  openVoicePicker({
    title: "为这一句换个声音",
    subtitle: segment.text.slice(0, 80),
    current: voiceForSegment(segment, target),
    sample: segment.text.slice(0, 220),
    scope: count > 1 ? { label: `应用到「${segment.speaker}」的全部 ${count} 句`, checked: false } : { label: `设为「${segment.speaker}」的声音`, checked: true },
    onPick: (voice, { scope }) => {
      if (scope) setSpeakerVoice(segment.speaker, voice);
      else commit((p) => { p.segments.find((item) => item.id === id).voice = voice; }, { kind: "line", ids: [id] });
    },
  });
}
function pickVoiceForLines(ids) {
  openVoicePicker({
    title: `为所选 ${ids.length} 句换声音`, subtitle: "只修改这些句子，不影响角色的默认声音",
    current: "", sample: project().segments.find((segment) => segment.id === ids[0])?.text.slice(0, 200) || "",
    onPick: (voice) => { const set = new Set(ids); commit((p) => { for (const segment of p.segments) if (set.has(segment.id)) segment.voice = voice; }, { kind: "line", ids }); },
  });
}
async function addSpeakerFlow(ids = []) {
  const input = el("input", { value: "", placeholder: "例如：Tom、Mary、主持人、W", maxlength: "32", style: { width: "100%", marginTop: "6px" } });
  const body = el("div", {}, [el("div", { text: "角色名称（会显示在每句台词前面）" }), input]);
  const promise = confirmDialog({ title: "添加角色", body, ok: "添加" });
  setTimeout(() => input.focus(), 30);
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); $("confirmOk").click(); } });
  if (!(await promise)) return;
  const name = input.value.trim();
  if (!name) return;
  let entry;
  commit((p) => {
    entry = castEntry(name, p) || addSpeaker(name, { texts: p.segments.filter((segment) => ids.includes(segment.id)).map((segment) => segment.text), target: p });
    const set = new Set(ids);
    for (const segment of p.segments) if (set.has(segment.id) && segment.type === "speech") { segment.speaker = entry.name; segment.voice = entry.voice; }
  }, { kind: "cast" });
  toast(`已添加角色「${entry.name}」`, { detail: `声音：${voiceSummary(entry.voice).name} · ${voiceSummary(entry.voice).meta}`, actions: [{ label: "换声音", run: () => document.querySelector(`.cast-card[data-name="${CSS.escape(entry.name)}"] .voice-btn`)?.click() }] });
}

// ---- misc actions ---------------------------------------------------------------------------------------
function setEngine(mode) {
  if (project().settings.speechMode === mode) return;
  player.stop();
  commit((p) => { p.settings.speechMode = mode; }, { kind: "settings" });
  renderHealth();
}
/** Where a new item goes next to line `index` (the current line when null): above it or below it. */
function insertAt(index, place) {
  const target = project();
  const at = index ?? target.segments.findIndex((item) => item.id === tab().ui.current);
  if (place === "before") return at >= 0 ? at : 0;
  return at >= 0 ? at + 1 : target.segments.length;
}
function placeSegment(segment, index = null, place = state.prefs.insertPlace) {
  const at = insertAt(index, place);
  commit((p) => { p.segments.splice(Math.min(at, p.segments.length), 0, segment); });
  setCurrent(segment.id, { focus: true });
  return segment;
}
function insertCue(type, index = null, place = state.prefs.insertPlace) {
  if (type === "music") return openLibrary("music", null, { place });
  if (type === "beep") rememberMedia("cue", state.prefs.defaultCue);
  return placeSegment(makeCue(type), index, place);
}
/** Insert a library or uploaded sound by id; it becomes the first choice next time. */
function insertMediaItem(kind, id, index = null, place = state.prefs.insertPlace) {
  const item = libraryItem(id);
  if (!item) return openLibrary(kind, null, { place });
  rememberMedia(kind, item.id);
  return placeSegment(kind === "cue" ? mediaSegment(item, "cue", { title: "提示音" }) : mediaSegment(item, "music"), index, place);
}
/** Recently used sounds that still exist, newest first; the default cue leads when nothing was used yet. */
function recentMedia(kind, limit) {
  const ids = kind === "cue" ? [state.prefs.defaultCue, ...state.prefs.recentCues, "lib:ding-dong-soft"] : state.prefs.recentMusic;
  const seen = new Set();
  const out = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const item = libraryItem(id);
    if (item) out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * The 插入 menu: lines, pauses, cues and music, above or below the current line (or line `index`).
 * The place and the sounds picked last are remembered, so the usual choice is one click.
 */
function insertMenu(anchor, { index = null, compact = false } = {}) {
  const place = state.prefs.insertPlace;
  const below = place !== "before";
  const target = project();
  const at = index ?? target.segments.findIndex((item) => item.id === tab().ui.current);
  const where = at < 0 ? (below ? "末尾" : "开头") : below ? "下方" : "上方";
  const reopen = (value) => { setPref("insertPlace", value); insertMenu(anchor, { index, compact }); };
  const cues = recentMedia("cue", RECENT_MEDIA);
  const music = recentMedia("music", RECENT_MEDIA);
  const nameOf = (item) => item.title || item.filename || "音效";
  openMenu(anchor, [
    { label: "位置", choices: [
      { label: at < 0 ? "插在开头" : "插在上方", icon: "insertAbove", active: !below, title: "插在当前句的上方（没有选中句子时插在稿件开头）", run: () => reopen("before") },
      { label: at < 0 ? "插在末尾" : "插在下方", icon: "insertBelow", active: below, title: "插在当前句的下方（没有选中句子时插在稿件末尾）", run: () => reopen("after") },
    ] },
    "-",
    { label: `一句台词（${where}）`, icon: "plus", hint: below ? "Alt Enter" : "Alt Shift Enter", run: () => insertLine(at, place) },
    compact ? null : { label: "朗读段落（旁白）", icon: "book", run: () => { if (index != null) setCurrent(target.segments[index]?.id, { focus: false }); insertFlow("reading", place); } },
    compact ? null : { label: "对话（两人轮流）", icon: "chat", run: () => { if (index != null) setCurrent(target.segments[index]?.id, { focus: false }); insertFlow("dialogue", place); } },
    { label: "停顿（作答留白）", icon: "pauseGap", hint: "Ctrl Shift P", run: () => placeSegment(makeCue("silence"), at < 0 ? null : at, place) },
    { label: "提示音", header: true },
    ...cues.map((item, order) => ({ label: nameOf(item), icon: "bell", hint: order === 0 ? "Ctrl Shift B" : "", run: () => insertMediaItem("cue", item.id, at < 0 ? null : at, place) })),
    { label: "更多提示音…", icon: "search", run: () => openLibrary("cue", null, { place, index: at < 0 ? null : at }) },
    { label: "音乐", header: true },
    ...music.map((item) => ({ label: nameOf(item), icon: "music", run: () => insertMediaItem("music", item.id, at < 0 ? null : at, place) })),
    { label: music.length ? "更多音乐…" : "从音乐库选择…", icon: "search", run: () => openLibrary("music", null, { place, index: at < 0 ? null : at }) },
    compact ? null : { label: "背景音乐（铺满整稿）…", icon: "waves", run: () => openLibrary("music", null, { purpose: "bed" }) },
    ...(compact ? [] : [
      "-",
      { label: "考试模板…", icon: "layout", run: openTemplates },
      { label: "粘贴整稿…", icon: "paste", hint: "Ctrl Shift V", run: () => openComposer() },
      { label: "从文档导入…", icon: "import", run: () => pickDocument((text) => openComposer(text)) },
    ]),
  ].filter(Boolean), { align: anchor instanceof Element && anchor.id !== "insertMenuBtn" ? "end" : "start" });
}
function focusInspector(name) {
  if (!inspectorShown()) setInspectorShown(true);
  renderInspector();
  focusInspectorField(name);
}
function refreshSelection() { renderSelection(); renderInspector(); }
function afterInsert(segments) {
  if (!segments.length) return;
  setCurrent(segments.at(-1).id, { focus: false });
  requestAnimationFrame(() => document.querySelector(`.line[data-id="${segments[0].id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
}
function doUndo(direction) {
  undo(direction);
}
let pendingDocument = null;
function pickDocument(callback) { pendingDocument = callback; $("documentFileInput").click(); }
/** Extract the text of a DOC / DOCX / TXT / MD file; resolves to null on failure (after telling the user). */
async function readDocument(file) {
  if (/\.(mvsproj)$/i.test(file.name)) { openProjectFiles([file]); return null; }
  const close = toast(`正在读取 ${file.name}…`, { timeout: 30000 });
  try {
    const result = await api.extractDocument(file);
    close();
    toast(`已读取 ${file.name}`, { detail: `${result.characters} 个字符，已自动识别；核对后点“加入稿件”` });
    return result.text;
  } catch (error) { close(); toast(error.message, { error: true }); return null; }
}
$("documentFileInput").addEventListener("change", async () => {
  const file = $("documentFileInput").files?.[0];
  $("documentFileInput").value = "";
  if (!file) return;
  const callback = pendingDocument || ((text) => openComposer(text));
  pendingDocument = null;
  const text = await readDocument(file);
  if (text != null) callback(text);
});
/** Open project files: { name, text, path } (path is known when Windows' open dialog was used, so 保存 can write back). */
function openProjectEntries(entries) {
  let opened = 0;
  for (const entry of entries) {
    try {
      if (entry.error) throw new Error(entry.error);
      const already = entry.path && state.tabs.find((item) => item.filePath && item.filePath.toLowerCase() === entry.path.toLowerCase());
      if (already) { switchTab(already.id); toast(`「${entry.name}」已经打开了`); continue; }
      const data = JSON.parse(entry.text);
      const projectData = data.project && data.project.segments ? data.project : data;
      if (!Array.isArray(projectData?.segments)) throw new Error("这不是声序的工程文件");
      migrateProject(projectData);
      openTab(projectData, { fileName: entry.name, filePath: entry.path || "" });
      opened += 1;
    } catch (error) { toast(`无法打开 ${entry.name}：${error.message}`, { error: true }); }
  }
  if (opened) toast(opened === 1 ? `已打开 ${entries.find((entry) => !entry.error)?.name || "工程"}` : `已打开 ${opened} 个工程`);
}
async function openProjectFiles(files) {
  const entries = [];
  for (const file of files) {
    try { entries.push({ name: file.name, text: await file.text(), path: "" }); }
    catch (error) { entries.push({ name: file.name, error: error.message }); }
  }
  openProjectEntries(entries);
}
/** 打开工程文件 (Ctrl+O): the Windows open dialog in the desktop app, the browser's file picker elsewhere. */
async function openProjectDialog() {
  if (!state.info?.features?.openDialog) { $("projectFileInput").click(); return; }
  try {
    const result = await api.openProjects({ near: tab()?.filePath || "" });
    if (!result.supported) { $("projectFileInput").click(); return; }
    openProjectEntries((result.files || []).map((file) => ({ name: file.name, text: file.content, path: file.path, error: file.error })));
  } catch (error) { toast(`无法打开工程文件：${error.message}`, { error: true }); }
}
$("projectFileInput").addEventListener("change", () => {
  const files = [...($("projectFileInput").files || [])];
  $("projectFileInput").value = "";
  openProjectFiles(files);
});
function newProject(mode, name = "") {
  const base = blankProject(mode || project()?.settings.scriptMode || "dialogue", state.prefs.lastAccent);
  if (name) { base.name = name; base.settings.outputName = name; }
  ensureSpeakerForNewProject(base, base.settings.scriptMode);
  openTab(base);
  requestAnimationFrame(() => $("quickStart").focus());
}

// ---- wiring -----------------------------------------------------------------------------------------------
function wire() {
  $("newProject").addEventListener("click", () => newProject());
  $("openProject").addEventListener("click", openProjectDialog);
  $("saveProjectAsLink").addEventListener("click", () => saveProjectFile({ saveAs: true }));
  $("saveBtn").addEventListener("click", () => saveProjectFile());
  $("openCueLibrary").addEventListener("click", () => openLibrary("cue"));
  $("openMusicLibrary").addEventListener("click", () => openLibrary("music"));
  $("openTemplates").addEventListener("click", openTemplates);
  $("openDisplay").addEventListener("click", openDisplay);
  $("openHelp").addEventListener("click", () => openHelp());
  $("collapseSidebar").addEventListener("click", () => setSidebarShown(false));
  $("expandSidebar").addEventListener("click", () => setSidebarShown(!sidebarShown()));
  $("expandInspector").addEventListener("click", () => setInspectorShown(!inspectorShown()));
  $("engineHealth").addEventListener("click", (event) => healthMenu(event.currentTarget));
  initInspectorResizer();

  const title = $("projectTitle");
  title.addEventListener("input", () => {
    const value = title.value.slice(0, 80);
    commit((p) => { if (!p.settings.outputName || p.settings.outputName === p.name) p.settings.outputName = value; p.name = value; }, { kind: "name", group: "name" });
    document.title = `${value} · 声序`;
  });
  title.addEventListener("blur", () => { if (!title.value.trim()) { title.value = "未命名稿件"; title.dispatchEvent(new Event("input")); } });
  title.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); title.blur(); } });

  $("engineSwitch").addEventListener("click", (event) => { const button = event.target.closest("[data-engine]"); if (button) setEngine(button.dataset.engine); });
  $("modeSwitch").addEventListener("click", (event) => {
    const button = event.target.closest("[data-mode]");
    if (!button) return;
    const mode = button.dataset.mode;
    const target = project();
    const id = tab().ui.current;
    const index = target.segments.findIndex((segment) => segment.id === id);
    setWriteMode(mode);
    // Remembered as the script's default (new scripts, pasted text that could be either); not an undo step.
    if (target.settings.scriptMode !== mode) { target.settings.scriptMode = mode; scheduleSave(); }
    // Back to the line, so Enter continues right away.
    if (index >= 0 && target.segments[index].type === "speech") setCurrent(id, { select: false, focus: true, caret: "end" });
  });

  $("playAll").addEventListener("click", () => { if (player.scope === "project" && player.state !== "idle") player.stop(); else playFrom(null); });
  $("exportBtn").addEventListener("click", openExport);
  $("bedBtn").addEventListener("click", (event) => bedMenu(event.currentTarget));

  $("openComposer").addEventListener("click", () => openComposer());
  $("importDocument").addEventListener("click", () => pickDocument((text) => openComposer(text)));
  $("insertMenuBtn").addEventListener("click", (event) => insertMenu(event.currentTarget));
  const find = $("findInput");
  find.addEventListener("input", debounce(() => { tab().ui.find = find.value; find.parentElement.classList.toggle("has-value", Boolean(find.value)); renderScript(); }, 120));
  find.addEventListener("keydown", (event) => { if (event.key === "Escape") { find.value = ""; find.dispatchEvent(new Event("input")); find.blur(); } });
  $("clearFind").addEventListener("click", () => { find.value = ""; find.dispatchEvent(new Event("input")); });
  $("findBarClear").addEventListener("click", () => { find.value = ""; find.dispatchEvent(new Event("input")); });
  $("openReplace").addEventListener("click", () => openReplace());
  $("undoBtn").addEventListener("click", () => doUndo(-1));
  $("redoBtn").addEventListener("click", () => doUndo(1));

  $("selectionBar").addEventListener("click", (event) => {
    const button = event.target.closest("[data-batch]");
    if (!button) return;
    const ids = selectedIds();
    const action = button.dataset.batch;
    if (action === "speaker") openMenu(button, [...castInfo().map((entry) => ({ label: entry.name, color: entry.color, run: () => setSpeaker(ids, entry.name) })), "-", { label: "新角色…", icon: "plus", run: () => addSpeakerFlow(ids) }]);
    if (action === "pause") pauseMenu(ids, button);
    if (action === "rate") openRateDialog("selected");
    if (action === "passage") readAsPassage(ids);
    if (action === "dialogue") alternateSpeakers(ids);
    if (action === "repeat-block") repeatBlock(ids);
    if (action === "toggle") toggleLines(ids);
    if (action === "play") playSelection();
    if (action === "delete") deleteLines(ids);
    if (action === "clear") clearSelection();
    if (action === "all") selectAll();
  });

  // empty state
  const quick = $("quickStart");
  const quickAdd = async () => {
    const text = quick.value.trim();
    if (!text) { quick.focus(); toast("先在框里写几句，或者点“填入示例”"); return; }
    if (await addDraft({ text })) quick.value = "";
  };
  $("quickStartAdd").addEventListener("click", quickAdd);
  quick.addEventListener("keydown", (event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); quickAdd(); } });
  $("quickStartListen").addEventListener("click", () => {
    const text = quick.value.trim();
    if (!text) { toast("先在框里写几句"); return; }
    playSegments(previewText(text), { scope: "draft" });
  });
  $("sampleDialogue").addEventListener("click", () => {
    if (project().settings.scriptMode !== "dialogue") commit((p) => { p.settings.scriptMode = "dialogue"; }, { kind: "settings" });
    quick.value = SAMPLE_DIALOGUE; quick.focus();
  });
  $("sampleReading").addEventListener("click", () => {
    if (project().settings.scriptMode !== "reading") commit((p) => { p.settings.scriptMode = "reading"; }, { kind: "settings" });
    quick.value = SAMPLE_READING; quick.focus();
  });
  $("emptyImport").addEventListener("click", () => pickDocument((text) => openComposer(text)));

  // transport
  $("playBtn").addEventListener("click", () => {
    if (player.state === "idle") playFrom(tab().ui.current || null);
    else player.toggle();
  });
  $("prevBtn").addEventListener("click", () => player.step(-1));
  $("nextBtn").addEventListener("click", () => player.step(1));
  $("stopBtn").addEventListener("click", () => { player.stop(); filePlayer.pause(); });
  $("speedSelect").addEventListener("change", () => { const value = Number($("speedSelect").value); player.setSpeed(value); setPref("speed", value); });
  $("followBtn").addEventListener("click", () => { setPref("follow", !state.prefs.follow); applyDisplay(); });
  $("timeline").addEventListener("click", (event) => {
    if (!player.items.length) return;
    const box = $("timelineTrack").getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    const total = player.totalSeconds();
    let acc = 0;
    for (let i = 0; i < player.items.length; i += 1) {
      const item = player.items[i];
      acc += item.seconds + ((item.before || 0) + (item.after || 0)) / 1000;
      if (acc / total >= ratio) { player.jump(i); return; }
    }
  });
  $("timeline").addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") { event.preventDefault(); player.step(-1); }
    if (event.key === "ArrowRight") { event.preventDefault(); player.step(1); }
  });

  document.addEventListener("keydown", onGlobalKey);
  window.addEventListener("beforeunload", () => { flushSave(); });
  document.addEventListener("dragover", (event) => { if ([...(event.dataTransfer?.types || [])].includes("Files")) event.preventDefault(); });
  document.addEventListener("drop", (event) => {
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length) return;
    event.preventDefault();
    const projects = files.filter((file) => /\.(mvsproj|json)$/i.test(file.name));
    const documents = files.filter((file) => /\.(txt|docx?|md)$/i.test(file.name));
    const audio = files.filter((file) => /\.(mp3|wav|m4a|aac|ogg|oga|flac|wma|opus|webm)$/i.test(file.name) || file.type.startsWith("audio/"));
    document.body.classList.remove("file-drag");
    if (projects.length) openProjectFiles(projects);
    else if (documents.length) readDocument(documents[0]).then((text) => { if (text != null) openComposer(text); });
    else if (audio.length) importAudio(audio);
    else toast("不支持这种文件", { detail: "可以拖入 DOC / DOCX / TXT 文稿、.mvsproj 工程或常见音频文件" });
  });
  let dragDepth = 0;
  document.addEventListener("dragenter", (event) => { if ([...(event.dataTransfer?.types || [])].includes("Files")) { dragDepth += 1; document.body.classList.add("file-drag"); } });
  document.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove("file-drag"); });
  document.addEventListener("drop", () => { dragDepth = 0; document.body.classList.remove("file-drag"); }, true);
}

function typingTarget(target) {
  return target && (target.tagName === "TEXTAREA" || target.tagName === "SELECT" || (target.tagName === "INPUT" && !["checkbox", "radio", "range", "button"].includes(target.type)) || target.isContentEditable);
}
function onGlobalKey(event) {
  if (document.querySelector("dialog[open]")) return;
  if (composerOpen()) {
    // Focus can fall back to <body> after the drawer re-renders; Esc should still close it.
    if (event.key === "Escape" && !$("composer").contains(event.target)) { event.preventDefault(); closeComposer(); }
    return;
  }
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const typing = typingTarget(event.target);
  const inScript = event.target.closest?.("#script");
  if (mod && !event.altKey) {
    if (key === "z" && (!typing || inScript)) { event.preventDefault(); return doUndo(event.shiftKey ? 1 : -1); }
    if (key === "y" && (!typing || inScript)) { event.preventDefault(); return doUndo(1); }
    if (key === "s") { event.preventDefault(); return saveProjectFile({ saveAs: event.shiftKey }); }
    if (key === "o") { event.preventDefault(); return openProjectDialog(); }
    if (key === "n") { event.preventDefault(); return newProject(); }
    if (key === "e") { event.preventDefault(); return exporting() ? null : openExport(); }
    if (key === "f") { event.preventDefault(); $("findInput").focus(); $("findInput").select(); return; }
    if (key === "v" && event.shiftKey) { event.preventDefault(); return openComposer(); }
    // Exam audio is mostly "line, cue, answer gap": one keystroke each.
    if (key === "b" && event.shiftKey) { event.preventDefault(); return insertCue("beep"); }
    if (key === "p" && event.shiftKey) { event.preventDefault(); return insertCue("silence"); }
    if (key === "a" && !typing) { event.preventDefault(); return selectAll(); }
    if (key === "b" && !event.shiftKey) { event.preventDefault(); return setSidebarShown(!sidebarShown()); }
    if (key === "h") {
      event.preventDefault();
      const area = event.target.tagName === "TEXTAREA" ? event.target : null;
      const picked = area ? area.value.slice(area.selectionStart, area.selectionEnd).trim() : "";
      return openReplace(picked && !picked.includes("\n") ? picked : $("findInput").value.trim());
    }
  }
  // Ctrl+Alt+B: the right-hand property pane (as the secondary sidebar in VS Code).
  if (mod && event.altKey && key === "b") { event.preventDefault(); return setInspectorShown(!inspectorShown()); }
  if (event.key === "F1") { event.preventDefault(); return openHelp(); }
  if (event.key === "F5") { event.preventDefault(); return event.shiftKey ? playFrom(tab().ui.current) : playFrom(null); }
  if (event.key === "Escape") {
    closeMenu();
    if (player.state !== "idle") { event.preventDefault(); player.stop(); return; }
    if (tab().ui.selected.size > 1) { clearSelection(); return; }
    return;
  }
  if (typing) return;
  if (event.key === " " && event.target.tagName !== "BUTTON") {
    event.preventDefault();
    if (player.state === "idle") playFrom(tab().ui.current || null); else player.toggle();
    return;
  }
  if ((event.key === "Delete" || event.key === "Backspace") && tab().ui.selected.size > 1) { event.preventDefault(); deleteLines(selectedIds()); }
}

// ---- health ------------------------------------------------------------------------------------------------
let health = { state: "connecting", text: "正在连接" };
let onlineStatus = null;
let reconnecting = false;
function healthFrom(status) {
  const online = status?.online || {};
  if (online.provider === "azure") return { state: "ok", text: "Azure Speech 已连接" };
  const failing = online.lastErrorAt && online.lastErrorAt > (online.lastOkAt || 0) && Date.now() - online.lastErrorAt < 10 * 60 * 1000;
  if (failing) return { state: "bad", text: "在线语音连接失败" };
  const route = online.route && online.route !== "直连" ? ` · ${online.route}` : "";
  if (status?.native === "blocked") return { state: "warn", text: `在线语音 · 备用通道${route}` };
  return { state: "ok", text: `在线语音正常${route}` };
}
async function refreshHealth() {
  try {
    onlineStatus = await api.status();
    health = healthFrom(onlineStatus);
  } catch {
    onlineStatus = null;
    health = { state: "bad", text: "本机服务未响应" };
  }
  renderHealth();
}
function renderHealth() {
  const node = $("engineHealth");
  const offline = project()?.settings.speechMode === "offline";
  const current = reconnecting ? { state: "warn busy", text: "正在重新连接…" } : offline ? { state: "warn", text: "离线校听模式" } : health;
  node.className = `engine-health ${current.state}`;
  node.querySelector("span").textContent = current.text;
}
async function reconnectOnline() {
  if (reconnecting) return;
  reconnecting = true;
  renderHealth();
  try {
    const result = await api.reconnect();
    onlineStatus = result;
    health = result.ok ? healthFrom(result) : { state: "bad", text: "在线语音连接失败" };
    if (result.ok) toast(result.message || "在线语音已重新连接");
    else toast(result.message || "仍然无法连接在线语音", { error: true, actions: [{ label: "改用离线校听", run: () => setEngine("offline") }] });
  } catch (error) {
    toast(`重新连接失败：${error.message}`, { error: true });
  } finally {
    reconnecting = false;
    renderHealth();
  }
}
/** Click on the status dot: what the online voice is doing and what was fixed automatically. */
async function healthMenu(anchor) {
  await refreshHealth();
  const online = onlineStatus?.online;
  const offline = project()?.settings.speechMode === "offline";
  const clock = (at) => new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  const items = [{ label: "在线语音", header: true }];
  if (!online) items.push({ label: "本机服务没有响应，请重新打开程序。", info: true, tone: "bad" });
  else if (online.provider === "azure") items.push({ label: "正在使用 Azure Speech（自己的密钥）", info: true });
  else {
    const stateText = health.state === "bad" ? "连接失败" : onlineStatus.native === "blocked" ? "正常（正在用备用通道）" : "正常";
    items.push({ label: `状态：${stateText}`, info: true, tone: health.state === "bad" ? "bad" : "" });
    items.push({ label: `网络线路：${online.route}${online.routes.length > 1 ? `（可切换：${online.routes.join("、")}）` : ""}`, info: true });
    items.push({ label: `客户端版本：Edge ${online.clientVersion}${online.clientVersion !== online.builtinVersion ? "（已自动更新）" : ""}`, info: true });
    if (online.lastOkAt) items.push({ label: `最近一次成功：${clock(online.lastOkAt)}`, info: true, tone: "dim" });
    if (online.lastError && online.lastErrorAt > (online.lastOkAt || 0)) items.push({ label: `最近错误：${online.lastError}`, info: true, tone: "bad" });
    if (online.events.length) {
      items.push({ label: "自动处理记录", header: true });
      for (const event of online.events.slice(0, 4)) items.push({ label: `${clock(event.at)}  ${event.text}`, info: true, tone: "dim" });
    }
  }
  items.push("-",
    { label: "重新连接在线语音", icon: "refresh", disabled: !online || online.provider === "azure", run: reconnectOnline },
    offline ? { label: "改回在线语音", icon: "cloud", run: () => setEngine("online") } : { label: "改用离线校听（不联网）", icon: "offline", run: () => setEngine("offline") },
  );
  openMenu(anchor, items);
}

/** Dropped audio goes to "我的上传" and into the script at the current line. */
async function importAudio(files) {
  const items = await uploadFiles(files);
  if (!items.length) return;
  insertSegments(items.map((item) => mediaSegment(item, item.category)), { position: "after" });
}

// ---- boot ------------------------------------------------------------------------------------------------
async function boot() {
  loadIcons();
  initEditor(ctx);
  initCast(ctx);
  initInspector(ctx);
  initVoicePicker(ctx);
  initComposer(ctx);
  initDialogs(ctx);
  initFonts(ctx);
  initRateDialog(ctx);
  initGuide({ ...ctx, newProject, inspectorShown, setSidebarShown, sidebarShown, sample: SAMPLE_DIALOGUE });
  initDialogScroll();
  initSegmentedThumbs();
  watchScriptToolbar();
  wire();
  try { state.info = await api.info(); } catch { state.info = null; }
  $("versionLabel").textContent = `v${state.info?.version || "4"}`;
  await loadWorkspace();
  for (const item of state.tabs) if (!item.project.segments.length) ensureSpeakerForNewProject(item.project, item.project.settings.scriptMode);
  applyDisplay();
  renderAll();
  if (!project().segments.length) $("quickStart").focus();
  maybeWelcome();
  api.warm();
  renderBed();
  loadLibrary().then(() => {
    // Cue lines found in pasted scripts ("[提示音]", "(music)") use library sounds.
    setCueFactory({
      beep: () => defaultCue(),
      music: () => { const item = libraryItem("lib:piano-transition"); return item ? mediaSegment(item, "cue", { title: "音乐" }) : createMusic({ title: "音乐" }); },
    });
    if (player.scope === "project") player.setBed(bedConfig());
  }).catch(() => {});
  api.voices().then((result) => {
    setVoices(result.voices || []);
    if (result.source !== "online" && result.warning) toast("暂时无法获取最新声音列表，已使用本机缓存", { detail: result.warning });
    renderCast();
    renderInspector();
    if (player.state === "idle") renderScript();
  }).catch((error) => toast(`声音列表加载失败：${error.message}`, { error: true }));
  refreshHealth();
  setInterval(refreshHealth, 30000);
  setInterval(() => { if (state.saveState === "error") flushSave(); }, 10000);
}

boot();
