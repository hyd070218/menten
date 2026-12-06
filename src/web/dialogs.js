import { $, el, escapeHtml, fmtTime, toast, confirmDialog, wireDialog } from "./dom.js";
import { icon } from "./icons.js";
import { api } from "./api.js";
import { state, tab, project, commit, setPref, voiceForSegment, addSpeaker, NARRATOR, flushSave, scheduleSave, emit, rememberMedia } from "./store.js";
import { getVoice } from "./voice-model.js";
import { buildExamPreset, createBeep, createMusic, createSilence, estimateProjectSeconds, normalizeBed } from "../shared/project.js";
import { openDisplayFonts, renderFontFields } from "./fonts.js";
import { safeFilename } from "../shared/ssml.js";
import { buildTranscript } from "./ops.js";

let ctx = null;
let job = null;

export function initDialogs(context) {
  ctx = context;
  for (const id of ["mediaDialog", "helpDialog", "displayDialog", "templateDialog", "exportDialog"]) wireDialog($(id));
  // export
  $("exportFormat").addEventListener("change", () => { syncExportFields(); syncPreset(); });
  for (const id of ["exportBitrate", "exportSampleRate", "exportQuality"]) $(id).addEventListener("change", syncPreset);
  $("exportPreset").addEventListener("click", (event) => { const button = event.target.closest("[data-preset]"); if (button) applyPreset(button.dataset.preset); });
  $("pickFolder").addEventListener("click", pickFolder);
  $("exportDialog").addEventListener("close", () => { if ($("exportDialog").returnValue === "ok") startExport(); });
  $("cancelExport").addEventListener("click", cancelExport);
  // media
  $("mediaUpload").addEventListener("click", () => $("mediaFileInput").click());
  $("mediaFileInput").addEventListener("change", uploadMedia);
  $("mediaKind").addEventListener("click", (event) => { const button = event.target.closest("[data-kind]"); if (button) { media.kind = button.dataset.kind; media.group = ""; stopMediaPreview(); renderMedia(); } });
  $("mediaSource").addEventListener("click", (event) => { const button = event.target.closest("[data-source]"); if (button) { media.source = button.dataset.source; media.group = ""; renderMedia(); } });
  $("mediaSearch").addEventListener("input", () => { media.query = $("mediaSearch").value; renderMedia(); });
  $("mediaSearch").addEventListener("keydown", (event) => { if (event.key === "ArrowDown") { event.preventDefault(); $("mediaList").querySelector(".media-row")?.focus(); } });
  // template
  $("templateDialog").addEventListener("close", () => { if ($("templateDialog").returnValue === "ok") insertTemplate(); });
  // display
  $("themeSelect").addEventListener("change", () => { setPref("theme", $("themeSelect").value); ctx.applyDisplay(); });
  $("fontSizeSelect").addEventListener("change", () => { setPref("editorFontSize", Number($("fontSizeSelect").value)); ctx.applyDisplay(); renderFontFields(); });
  $("fontFaceSelect").addEventListener("change", () => { setPref("scriptFont", $("fontFaceSelect").value); ctx.applyDisplay(); renderFontFields(); });
  $("editorWidthSelect").addEventListener("change", () => { setPref("editorWidth", $("editorWidthSelect").value); ctx.applyDisplay(); });
}

// ---- export ----------------------------------------------------------------------------------
// One click for the usual choices; the fields below stay editable. The online voice itself comes
// from Microsoft at 24 kHz / 96 kbps at best, so every preset asks for that source.
const EXPORT_PRESETS = {
  standard: { format: "mp3", bitrate: 128, sampleRate: 0, quality: "high", note: "MP3 128 kbps：文件最小（1 分钟约 1 MB），适合微信、网盘发送。" },
  high: { format: "mp3", bitrate: 192, sampleRate: 0, quality: "high", note: "MP3 192 kbps / 48 kHz：几乎所有播放器、广播系统都能直接播放，推荐日常使用。" },
  ultra: { format: "mp3", bitrate: 320, sampleRate: 0, quality: "high", note: "MP3 320 kbps / 48 kHz：MP3 的最高规格，听感与无损基本没有差别，体积约为 WAV 的四分之一。" },
  lossless: { format: "wav", bitrate: 320, sampleRate: 48000, quality: "high", note: "WAV 48 kHz / 16 bit：导出时不再压缩，适合后期剪辑、刻录光盘或交给广播站。文件较大（1 分钟约 5.5 MB）。" },
};
const SOURCE_NOTE = "微软免费在线语音提供的原声是 24 kHz / 96 kbps，导出格式再高也不会比原声更清晰，但能保证不再损失音质。";
function presetFromFields() {
  const format = $("exportFormat").value, bitrate = Number($("exportBitrate").value), rate = Number($("exportSampleRate").value), quality = $("exportQuality").value;
  if (quality !== "high") return "";
  if (format === "wav") return rate === 48000 ? "lossless" : "";
  return Object.entries(EXPORT_PRESETS).find(([, preset]) => preset.format === "mp3" && preset.bitrate === bitrate)?.[0] || "";
}
function syncPreset() {
  const current = presetFromFields();
  for (const button of $("exportPreset").querySelectorAll("[data-preset]")) button.setAttribute("aria-checked", String(button.dataset.preset === current));
  const offline = project()?.settings.speechMode === "offline";
  $("exportPresetNote").textContent = current
    ? `${EXPORT_PRESETS[current].note}${current === "ultra" || current === "lossless" ? SOURCE_NOTE : ""}`
    : `自定义：${$("exportFormat").value === "wav" ? `WAV ${Number($("exportSampleRate").value) === 48000 ? "48" : "24"} kHz` : `MP3 ${$("exportBitrate").value} kbps`}${$("exportQuality").value === "standard" ? "，音源 48 kbps" : ""}。`;
  if (offline) $("exportPresetNote").textContent += "（当前是离线校听模式，导出的是机械音。）";
}
function applyPreset(name) {
  const preset = EXPORT_PRESETS[name];
  if (!preset) return;
  $("exportFormat").value = preset.format;
  $("exportBitrate").value = String(preset.bitrate);
  $("exportSampleRate").value = String(preset.sampleRate);
  $("exportQuality").value = preset.quality;
  syncExportFields();
  syncPreset();
}
export function openExport() {
  const target = project();
  const settings = target.settings;
  if (!target.segments.some((segment) => segment.enabled !== false)) { toast("稿件还是空的，先写几句再导出"); return; }
  $("exportName").value = settings.outputName && settings.outputName !== "听力音频" ? settings.outputName : target.name;
  $("exportFolder").value = state.prefs.exportDirectory || state.info?.defaultExportDirectory || "";
  $("exportFormat").value = settings.outputFormat === "wav" ? "wav" : "mp3";
  $("exportBitrate").value = String([128, 192, 256, 320].includes(Number(settings.mp3Bitrate)) ? settings.mp3Bitrate : 192);
  $("exportSampleRate").value = String(Number(settings.sampleRate) === 48000 ? 48000 : 0);
  $("exportQuality").value = settings.speechQuality === "standard" ? "standard" : "high";
  // A script that was never exported starts from the quality chosen last time.
  if (!settings.exportPreset && EXPORT_PRESETS[state.prefs.exportPreset]) applyPreset(state.prefs.exportPreset);
  $("exportLeading").value = (Number(settings.leadingSilence) || 0) / 1000;
  $("exportTrailing").value = (Number(settings.trailingSilence) || 0) / 1000;
  $("exportNormalize").checked = settings.normalizeAudio !== false;
  $("exportSubtitles").checked = state.prefs.exportSubtitles;
  $("exportTranscript").checked = state.prefs.exportTranscript;
  const count = target.segments.filter((segment) => segment.enabled !== false && segment.type === "speech").length;
  $("exportSummary").textContent = `${count} 句台词 · 预计 ${fmtTime(estimateProjectSeconds(target))}`;
  const offline = settings.speechMode === "offline";
  $("exportEngineNote").textContent = offline ? "当前是离线校听模式：导出的是机械音，只适合校对" : "已试听过的句子会直接复用，不再重新合成";
  $("exportEngineNote").style.color = offline ? "var(--warn)" : "";
  $("pickFolder").hidden = !state.info?.features?.pickFolder;
  syncExportFields();
  syncPreset();
  $("exportDialog").returnValue = "";
  $("exportDialog").showModal();
  $("startExport").focus();
}
function syncExportFields() {
  const wav = $("exportFormat").value === "wav";
  $("bitrateField").hidden = wav;
  $("sampleRateField").hidden = !wav;
}
async function pickFolder() {
  try {
    const result = await api.pickFolder($("exportFolder").value);
    if (result.path) $("exportFolder").value = result.path;
  } catch (error) { toast(error.message, { error: true }); }
}

async function startExport() {
  const folder = $("exportFolder").value.trim();
  const name = safeFilename($("exportName").value.trim() || project().name);
  commit((p) => {
    Object.assign(p.settings, {
      outputName: name,
      outputFormat: $("exportFormat").value,
      mp3Bitrate: Number($("exportBitrate").value),
      sampleRate: Number($("exportSampleRate").value) === 48000 ? 48000 : 0,
      speechQuality: $("exportQuality").value === "standard" ? "standard" : p.settings.speechQuality === "standard" ? "ultra" : p.settings.speechQuality,
      exportPreset: presetFromFields() || "custom",
      leadingSilence: Math.round(Math.max(0, Math.min(30, Number($("exportLeading").value) || 0)) * 1000),
      trailingSilence: Math.round(Math.max(0, Math.min(30, Number($("exportTrailing").value) || 0)) * 1000),
      normalizeAudio: $("exportNormalize").checked,
    });
  }, { kind: "settings" });
  setPref("exportPreset", presetFromFields() || "custom");
  setPref("exportSubtitles", $("exportSubtitles").checked);
  setPref("exportTranscript", $("exportTranscript").checked);
  try {
    if (folder) { await api.checkFolder(folder); setPref("exportDirectory", folder); }
  } catch (error) { toast(`无法写入这个文件夹：${error.message}`, { error: true }); return; }
  runExport({ directory: folder, subtitles: $("exportSubtitles").checked, transcript: $("exportTranscript").checked ? buildTranscript(project()) : "" });
}

export async function runExport(target) {
  if (job) { toast("已有导出正在进行"); return; }
  const current = project();
  const voices = [...new Set(current.segments.filter((segment) => segment.type === "speech").map((segment) => voiceForSegment(segment, current)))].map((name) => getVoice(name) || { shortName: name });
  const payload = { project: { ...current, segments: current.segments.map((segment) => (segment.type === "speech" ? { ...segment, voice: voiceForSegment(segment, current) } : segment)) }, voices, target };
  showProgress({ percent: 1, message: "正在准备" });
  const started = performance.now();
  try {
    const { jobId } = await api.startJob(payload);
    job = { id: jobId, cancelled: false };
    let status;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      status = await api.job(jobId);
      showProgress(status);
      if (status.status !== "running") break;
    }
    if (status.status === "done") {
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      const detail = [status.savedPath || status.filename, status.duration ? `时长 ${fmtTime(status.duration)}` : "", `用时 ${seconds} 秒`, status.renderCacheHit ? "直接复用了上次的成品" : status.cacheHits ? `复用 ${status.cacheHits} 句试听缓存` : ""].filter(Boolean).join(" · ");
      const actions = [];
      if (status.savedPath) actions.push({ label: "打开文件夹", run: () => api.reveal(status.savedPath).catch((error) => toast(error.message, { error: true })) });
      actions.push({ label: "播放成品", run: () => ctx.playFile(`/api/jobs/${jobId}/audio`, status.filename) });
      if (!status.savedPath) actions.push({ label: "下载", run: () => { const a = el("a", { href: `/api/jobs/${jobId}/download`, download: status.filename }); document.body.append(a); a.click(); a.remove(); } });
      toast(`已导出 ${status.filename}`, { detail: `${detail}${status.subtitlePaths?.length ? " · 已生成 SRT/LRC 字幕" : ""}${status.transcriptPath ? " · 已生成听力原文" : ""}`, actions, timeout: 15000 });
      ctx.lastExport = { jobId, ...status };
    } else if (status.status === "cancelled" || job?.cancelled) toast("已取消导出");
    else throw Object.assign(new Error(status.error || "导出失败"), { code: status.code });
  } catch (error) {
    const online = /^ONLINE_/.test(error.code || "");
    toast(`导出失败：${error.message}`, {
      error: true,
      actions: online ? [{ label: "改用离线校听", run: () => ctx.setEngine("offline") }] : [],
      timeout: 12000,
    });
  } finally {
    job = null;
    $("exportProgress").hidden = true;
    $("exportBtn").disabled = false;
  }
}
function showProgress(status) {
  $("exportProgress").hidden = false;
  $("exportBtn").disabled = true;
  $("exportTitle").textContent = `正在导出 ${Math.round(status.percent || 0)}%`;
  const eta = Number(status.etaSeconds) > 2 ? ` · 约剩 ${Math.round(status.etaSeconds)} 秒` : "";
  $("exportMessage").textContent = `${status.message || ""}${eta}`;
  $("exportBar").style.width = `${Math.max(2, Math.min(100, status.percent || 0))}%`;
}
async function cancelExport() {
  if (!job) return;
  job.cancelled = true;
  await api.cancelJob(job.id).catch(() => {});
}
export const exporting = () => Boolean(job);

// ---- media library ----------------------------------------------------------------------------------
// Built-in items (CC0 / public domain, shipped with the app) and the user's own uploads.
const library = { builtin: [], mine: [], loaded: null };
export function loadLibrary(force = false) {
  if (!library.loaded || force) {
    library.loaded = api.media("all").then((reply) => {
      library.builtin = reply.builtin || [];
      library.mine = reply.items || [];
      return library;
    }).catch((error) => { library.loaded = null; throw error; });
  }
  return library.loaded;
}
export const libraryItem = (id) => library.builtin.find((item) => item.id === id) || library.mine.find((item) => item.id === id) || null;
const itemTitle = (item) => item.title || item.filename || "音频";
/** Library choices for a quick picker: built-in groups first, then the user's uploads. */
export function libraryChoices(category) {
  const groups = new Map();
  for (const item of library.builtin) if (item.category === category) { if (!groups.has(item.group)) groups.set(item.group, []); groups.get(item.group).push({ id: item.id, title: itemTitle(item) }); }
  const mine = library.mine.filter((item) => item.category === category).map((item) => ({ id: item.id, title: itemTitle(item) }));
  if (mine.length) groups.set("我的上传", mine);
  return [...groups].map(([group, items]) => ({ group, items }));
}

/** A ready-to-insert segment for a library or uploaded item. Library audio is already levelled, so gain is 0. */
export function mediaSegment(item, kind = item.category, extra = {}) {
  const fields = { mediaId: item.id, fileName: itemTitle(item), sourceDuration: item.duration || 0, mime: item.mime, size: item.size, trimStart: 0, trimDuration: 0, gain: 0, fadeIn: 0, fadeOut: 0 };
  if (kind === "cue") return createBeep({ ...fields, title: itemTitle(item), ...extra });
  // Long tracks used as a sting: keep the first 20 s and fade out.
  const long = (item.duration || 0) > 30;
  return createMusic({ ...fields, title: itemTitle(item), trimDuration: long ? 20 : 0, fadeOut: long ? 2500 : 0, ...extra });
}
/** The user's default cue (a library chime), falling back to the synthesised beep. */
export function defaultCue(extra = {}) {
  const item = libraryItem(state.prefs.defaultCue) || libraryItem("lib:ding-dong-soft");
  return item ? mediaSegment(item, "cue", { title: "提示音", ...extra }) : createBeep({ title: "提示音", ...extra });
}

let media = { kind: "cue", source: "builtin", group: "", query: "", target: null, purpose: "insert", place: "after" };
let mediaAudio = null;
let playingId = "";
export async function openLibrary(kind, targetId = null, { purpose = "insert", source = null, place = "after" } = {}) {
  media = { ...media, kind: kind === "cue" ? "cue" : "music", target: targetId, purpose, group: "", query: "", place: place === "before" ? "before" : "after" };
  if (source) media.source = source;
  $("mediaSearch").value = "";
  $("mediaTitle").textContent = purpose === "bed" ? "选择背景音乐" : targetId ? (media.kind === "cue" ? "更换提示音" : "更换音乐") : "素材库";
  $("mediaSubtitle").textContent = purpose === "bed" ? "背景音乐会循环铺满整稿，有人说话时自动压低，适合朗读稿和配乐朗诵。" : "内置提示音与音乐可直接使用；上传的文件保存在便携目录 UserData 中。";
  $("mediaKind").hidden = purpose === "bed" || Boolean(targetId);
  $("mediaDialog").showModal();
  $("mediaDialog").addEventListener("close", stopMediaPreview, { once: true });
  try { await loadLibrary(true); } catch (error) { toast(error.message, { error: true }); }
  if (!library.builtin.length && media.source === "builtin") media.source = "mine";
  renderMedia();
  requestAnimationFrame(() => $("mediaSearch").focus());
}
function stopMediaPreview() {
  mediaAudio?.pause();
  playingId = "";
  for (const row of document.querySelectorAll(".media-row.playing")) row.classList.remove("playing");
}
function previewMedia(item, row) {
  if (!mediaAudio) {
    mediaAudio = new Audio();
    mediaAudio.addEventListener("ended", stopMediaPreview);
    mediaAudio.addEventListener("timeupdate", () => {
      const current = document.querySelector(".media-row.playing .m-progress i");
      if (current && mediaAudio.duration) current.style.width = `${Math.min(100, mediaAudio.currentTime / mediaAudio.duration * 100)}%`;
    });
  }
  const same = playingId === item.id && !mediaAudio.paused;
  stopMediaPreview();
  if (same) return;
  playingId = item.id;
  row.classList.add("playing");
  mediaAudio.src = `/api/media/${encodeURIComponent(item.id)}`;
  mediaAudio.play().catch(() => stopMediaPreview());
}

function renderMedia() {
  for (const button of $("mediaKind").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.kind === media.kind));
  for (const button of $("mediaSource").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.source === media.source));
  const mine = library.mine.filter((item) => item.category === media.kind);
  $("mineCount").textContent = mine.length ? ` ${mine.length}` : "";
  const pool = media.source === "builtin" ? library.builtin.filter((item) => item.category === media.kind) : mine;
  // Category chips (built-in only).
  const groups = $("mediaGroups");
  groups.textContent = "";
  if (media.source === "builtin") {
    const names = [...new Set(pool.map((item) => item.group).filter(Boolean))];
    const favorites = pool.filter((item) => state.prefs.favoriteMedia.includes(item.id));
    const chips = [["", "全部"], ...(favorites.length ? [["★", "收藏"]] : []), ...names.map((name) => [name, name])];
    for (const [value, label] of chips) {
      groups.append(el("button", { type: "button", class: "chip", "aria-pressed": String(media.group === value), text: label, onclick: () => { media.group = value; renderMedia(); } }));
    }
  }
  groups.hidden = media.source !== "builtin";
  const query = media.query.trim().toLowerCase();
  const items = pool.filter((item) => (!media.group || (media.group === "★" ? state.prefs.favoriteMedia.includes(item.id) : item.group === media.group))
    && (!query || `${itemTitle(item)} ${item.hint || ""} ${item.group || ""} ${item.credit?.author || ""}`.toLowerCase().includes(query)));
  const host = $("mediaList");
  host.textContent = "";
  $("mediaCount").textContent = `${items.length} 个${media.kind === "cue" ? "提示音" : "音乐"}`;
  if (!items.length) {
    host.append(el("div", { class: "voice-empty", html: media.source === "mine"
      ? (media.kind === "cue" ? "还没有上传提示音。<br>点右上角“上传音频”，或把音频文件直接拖进窗口。" : "还没有上传音乐。<br>点右上角“上传音频”，或把音频文件直接拖进窗口。")
      : "没有匹配的素材。" }));
    return;
  }
  let lastGroup = null;
  for (const item of items) {
    if (media.source === "builtin" && !media.group && !query && item.group !== lastGroup) {
      host.append(el("div", { class: "media-group-label", text: item.group }));
      lastGroup = item.group;
    }
    host.append(mediaRow(item));
  }
}

function mediaRow(item) {
  const builtin = Boolean(item.builtin);
  const row = el("div", { class: `media-row${playingId === item.id ? " playing" : ""}`, role: "listitem", tabindex: "0" });
  const play = el("button", { class: "v-play icon-btn", type: "button", title: "试听（空格）", "aria-label": `试听 ${itemTitle(item)}`, html: `<span class="i-play">${icon("play", 14)}</span><span class="i-stop">${icon("stop", 12)}</span>` });
  play.addEventListener("click", (event) => { event.stopPropagation(); previewMedia(item, row); });
  const isDefault = media.kind === "cue" && state.prefs.defaultCue === item.id;
  const credit = builtin ? [item.credit?.source, item.credit?.author, item.credit?.license].filter(Boolean).join(" · ") : `${((item.size || 0) / 1048576).toFixed(1)} MB · 上传于 ${String(item.createdAt || "").slice(0, 10)}`;
  const info = el("div", { class: "m-info" }, [
    el("div", { class: "m-name" }, [el("span", { text: itemTitle(item) }), isDefault ? el("span", { class: "m-badge", text: "默认提示音" }) : null]),
    el("div", { class: "m-meta" }, [el("span", { text: fmtTime(item.duration || 0) }), item.hint ? el("span", { text: item.hint }) : null, el("span", { class: "m-credit", text: credit })]),
    el("div", { class: "m-progress" }, [el("i")]),
  ]);
  const actions = el("div", { class: "actions" });
  if (builtin) {
    const fav = state.prefs.favoriteMedia.includes(item.id);
    actions.append(el("button", { class: `icon-btn ghost small fav${fav ? " on" : ""}`, type: "button", title: fav ? "取消收藏" : "收藏", "aria-pressed": String(fav), html: icon("star", 15), onclick: (event) => {
      event.stopPropagation();
      setPref("favoriteMedia", fav ? state.prefs.favoriteMedia.filter((id) => id !== item.id) : [item.id, ...state.prefs.favoriteMedia].slice(0, 100));
      renderMedia();
    } }));
  }
  if (media.kind === "cue" && media.purpose === "insert" && !media.target && !isDefault) {
    actions.append(el("button", { class: "btn small ghost", type: "button", title: "“插入 → 提示音”、考试模板和原文中的 [提示音] 都会使用它", text: "设为默认", onclick: (event) => { event.stopPropagation(); rememberMedia("cue", item.id); toast(`默认提示音：${itemTitle(item)}`); renderMedia(); } }));
  }
  if (media.kind === "music" && media.purpose === "insert" && !media.target) {
    actions.append(el("button", { class: "btn small ghost", type: "button", title: "循环铺在整稿下面，说话时自动压低", html: `${icon("waves", 14)}背景音乐`, onclick: (event) => { event.stopPropagation(); setBed(item); } }));
  }
  const primaryLabel = media.purpose === "bed" ? "设为背景音乐" : media.target ? "使用" : "插入";
  actions.append(el("button", { class: "btn small primary", type: "button", text: primaryLabel, onclick: (event) => { event.stopPropagation(); useMedia(item); } }));
  if (!builtin) {
    const remove = el("button", { class: "icon-btn ghost small", type: "button", title: "删除", html: icon("trash", 14) });
    remove.addEventListener("click", async (event) => {
      event.stopPropagation();
      if (!(await confirmDialog({ title: `删除「${itemTitle(item)}」？`, body: "已经使用这个文件的稿件将无法再导出这一段。", ok: "删除", danger: true }))) { $("mediaDialog").showModal(); return; }
      await api.deleteMedia(item.id).catch((error) => toast(error.message, { error: true }));
      if (!$("mediaDialog").open) $("mediaDialog").showModal();
      await loadLibrary(true).catch(() => {});
      renderMedia();
    });
    actions.append(remove);
  }
  row.append(play, info, actions);
  // Clicking a row only picks it; sound plays from the ▶ button or the space bar.
  row.addEventListener("click", () => row.focus());
  row.addEventListener("dblclick", () => useMedia(item));
  row.addEventListener("keydown", (event) => {
    if (event.target !== row) return;
    if (event.key === " ") { event.preventDefault(); previewMedia(item, row); }
    else if (event.key === "Enter") { event.preventDefault(); useMedia(item); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const rows = [...$("mediaList").querySelectorAll(".media-row")];
      rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
    }
  });
  return row;
}

async function uploadMedia() {
  const files = [...($("mediaFileInput").files || [])];
  $("mediaFileInput").value = "";
  if (!files.length) return;
  const uploaded = await uploadFiles(files, media.kind);
  if (uploaded.length) { media.source = "mine"; renderMedia(); }
}
/** Upload audio files to "我的上传"; returns the stored items. */
export async function uploadFiles(files, kind = null) {
  const done = [];
  for (const file of files) {
    const category = kind || (file.size < 600 * 1024 ? "cue" : "music");
    if ($("mediaDialog").open) $("mediaCount").textContent = `正在上传 ${file.name}…`;
    const close = $("mediaDialog").open ? () => {} : toast(`正在导入 ${file.name}…`, { timeout: 60000 });
    try { done.push(await api.uploadMedia(file, category)); close(); }
    catch (error) { close(); toast(`${file.name}：${error.message}`, { error: true }); }
  }
  if (done.length) { await loadLibrary(true).catch(() => {}); toast(done.length === 1 ? `已添加到“我的上传”：${done[0].filename}` : `已添加 ${done.length} 个音频到“我的上传”`); }
  return done;
}

function useMedia(item) {
  stopMediaPreview();
  if (media.purpose === "bed") { setBed(item); $("mediaDialog").close(); return; }
  rememberMedia(media.kind, item.id);
  if (media.target) {
    const fields = mediaSegment(item, media.kind);
    commit((p) => {
      const segment = p.segments.find((s) => s.id === media.target);
      if (segment) Object.assign(segment, { mediaId: fields.mediaId, fileName: fields.fileName, sourceDuration: fields.sourceDuration, mime: fields.mime, size: fields.size, trimStart: 0, trimDuration: fields.trimDuration, gain: 0, fadeOut: fields.fadeOut });
    }, { kind: "line", ids: [media.target] });
  } else ctx.insertSegments([mediaSegment(item, media.kind)], { position: media.place });
  $("mediaDialog").close();
}

// ---- background music -----------------------------------------------------------------------------
export function setBed(item, changes = {}) {
  const current = project().settings.backgroundMusic;
  commit((p) => {
    p.settings.backgroundMusic = item === null ? null : normalizeBed({
      ...(current || {}), mediaId: item ? item.id : current?.mediaId, title: item ? itemTitle(item) : current?.title,
      loudness: item ? item.loudness ?? null : current?.loudness, ...changes,
    });
  }, { kind: "settings" });
  ctx.refreshBed?.();
  if (item) toast(`背景音乐：${itemTitle(item)}`, { detail: "试听整稿和导出时会循环铺在人声下面，说话时自动压低", actions: [{ label: "撤销", run: () => ctx.undo() }] });
}

export function makeCue(type) {
  if (type === "silence") return createSilence({ duration: 3000, title: "停顿" });
  if (type === "beep") return defaultCue();
  return createMusic({ title: "音乐" });
}

// ---- templates ----------------------------------------------------------------------------------------
export function openTemplates() { $("templateDialog").returnValue = ""; $("templateDialog").showModal(); }
function insertTemplate() {
  const chime = (id, title) => { const item = libraryItem(id); return item ? mediaSegment(item, "cue", { title }) : null; };
  const cues = { start: () => chime("lib:exam-start-chime", "开始提示音"), section: (index) => (libraryItem(state.prefs.defaultCue) ? defaultCue({ title: `第 ${index} 题组提示音` }) : null), end: () => chime("lib:exam-end-chime", "结束提示音") };
  const segments = buildExamPreset($("examType").value, Math.max(1, Math.min(20, Number($("sectionCount").value) || 3)), Number($("sectionRepeat").value) || 2, $("includeBeep").checked, cues);
  commit((p) => {
    const narrator = addSpeaker(NARRATOR, { texts: ["Listen carefully."], target: p });
    for (const segment of segments) if (segment.type === "speech") { segment.speaker = NARRATOR; segment.voice = narrator.voice; }
  }, { kind: "cast" });
  ctx.insertSegments(segments);
  toast("已插入考试模板", { detail: "把每个题组的原文粘贴到对应位置即可；题组正文默认播放 2 遍" });
}

// ---- help & display -------------------------------------------------------------------------------------
const SHORTCUTS = [
  ["写稿", [["Enter", "下一句（对话里自动换人，朗读段落里同一人续读）"], ["Shift Enter", "句内换行"], ["Tab / Shift Tab", "切换说话人"], ["Ctrl 1…9", "指定第 N 个角色"], ["W: / M: / 人名:", "行首输入即可识别角色"], ["Backspace（行首）", "与上一句合并"], ["Alt Enter", "在当前句下方插入一句"], ["Alt Shift Enter", "在当前句上方插入一句（第一句前也可以）"], ["Alt ↑ / ↓", "上移 / 下移"], ["Ctrl D", "复制当前句"], ["Ctrl Shift K", "删除当前句"]]],
  ["选择与排序", [["点小方框", "勾选这一句（可多选）"], ["按住小方框向下拖", "连续勾选多句"], ["Shift 点小方框 / 行号", "选中一段"], ["Shift ↑ / ↓（行首 / 行尾）", "把选择扩到上一句 / 下一句"], ["拖动行号", "调整顺序（选中多句时一起移动）"], ["Ctrl A（未在输入时）", "全选"], ["Esc", "取消选择"]]],
  ["试听与导出", [["Ctrl Enter", "试听当前句"], ["空格", "播放 / 暂停（不在输入时）"], ["F5", "从头试听整稿"], ["Shift F5", "从当前句开始播放"], ["Esc", "停止播放"], ["Ctrl E", "导出音频"]]],
  ["稿件", [["Ctrl N", "新建稿件"], ["Ctrl O", "打开工程文件"], ["Ctrl S", "保存（存过的工程直接存回原文件）"], ["Ctrl Shift S", "另存为新的工程文件"], ["Ctrl Shift V", "粘贴整稿"], ["Ctrl Shift B", "插入上次用的提示音"], ["Ctrl Shift P", "插入作答留白"], ["Ctrl Z / Ctrl Y", "撤销 / 重做"], ["Ctrl F", "查找台词"], ["Ctrl H", "查找与替换（如把 Tom 全部换成 Jack）"]]],
  ["窗口", [["Ctrl B", "收起 / 展开左侧栏"], ["Ctrl Alt B", "收起 / 展开右侧属性栏"], ["拖动属性栏左边缘", "调宽或调窄属性栏（双击恢复）"]]],
];
export function openHelp() {
  $("helpVersion").textContent = `声序 ${state.info?.version || ""} · 稿件自动保存在便携目录 UserData 中`;
  const body = $("helpBody");
  body.textContent = "";
  for (const [title, list] of SHORTCUTS) {
    const dl = el("dl");
    for (const [key, text] of list) dl.append(el("dt", { html: key.split(" / ").map((part) => part.split(/(?<=\S) (?=\S)/).map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join(" ")).join(" / ") }), el("dd", { text }));
    body.append(el("section", {}, [el("h3", { text: title }), dl]));
  }
  body.append(el("ul", { class: "tips", html: [
    "工具栏“插入”菜单顶部可以选“插在上方 / 插在下方”，没有选中句子时就是插在稿件开头 / 末尾；最近用过的提示音和音乐直接列在菜单里，点一下就插入。",
    "在线语音断线或被拒绝时会自动重连、校准时间、更新客户端版本并换用备用通道重试；左下角状态点可以查看连接情况，也能手动“重新连接”。",
    "没有网络时，切换到顶部的“离线校听”，用本机机械音检查脚本、角色和停顿。",
    "已经试听过的句子会缓存在本机，导出时直接复用，整稿导出通常只需几秒。",
    "考试音频常用做法：选中整段对话 → 选择栏里点“再读一遍”，即可得到“播放两遍”。",
    "朗读与对话可以随时切换：工具栏的“听力对话 / 文章朗读”跟着光标所在的句子变化，点一下就决定接下来新加的句子怎么写（回车、“添加”按钮都照它来）。已写好的句子在右侧面板“写法”里改，选中几句后也可以点“改为朗读”或“两人轮流”。",
    "语速、音调、音量：工具栏“语速”可以一次设置全部台词、某个角色或所选句子；单句在右侧面板里点常用值或直接输入数值（语速 -20 就是 0.8 倍速），↑↓ 微调。角色区右上角可切换美音 / 英音 / 普通话。",
    "整稿不用整理格式：直接粘贴或把 Word / TXT 拖进窗口，说话人、题号、选项、答案与译文会自动识别；被略过的内容可以在下方逐条恢复。",
    "把音频文件拖进窗口会上传到“我的上传”并插入到当前位置；工具栏“背景音乐”可为整稿垫乐，说话时自动压低。",
    "选中提示音后，右侧面板的下拉框可以直接换成库里的任意提示音，选中即试听。",
    "听力原文：导出时勾选“同时生成听力原文”，会在音频旁边生成 TXT（对话标 W: / M:）；也可以在右侧“稿件概览”点“复制听力原文”，直接粘贴到 Word。",
    "右侧属性栏可以收起（Ctrl+Alt+B），拖动它的左边缘可以调宽；“显示”里可以把稿件宽度设为适中、宽或铺满窗口。",
  ].map((tip) => `<li>${tip}</li>`).join("") }));
  $("helpDialog").showModal();
}
export function openDisplay() {
  $("themeSelect").value = state.prefs.theme;
  $("fontSizeSelect").value = String(state.prefs.editorFontSize);
  $("fontFaceSelect").value = state.prefs.scriptFont;
  $("editorWidthSelect").value = state.prefs.editorWidth;
  openDisplayFonts();
  $("displayDialog").showModal();
}

// ---- project files ------------------------------------------------------------------------------------
/**
 * 保存 (Ctrl+S): a draft saved to, or opened from, a .mvsproj file is written straight back to it, as in Word;
 * a draft that has no file yet, and 另存为 (Ctrl+Shift+S), ask where with the Windows save dialog.
 */
export async function saveProjectFile({ saveAs = false } = {}) {
  const current = tab();
  if (!current) return false;
  await flushSave();
  const target = current.project;
  const stamp = target.updatedAt;
  const content = JSON.stringify({ ...target, schema: "microsoft-voice-studio/v3", app: "声序", appVersion: state.info?.version || "" }, null, 2);
  const filename = `${safeFilename(target.name, "听力稿件")}.mvsproj`;
  const saved = (filePath, fileName) => {
    if (filePath) current.filePath = filePath;
    current.fileName = fileName;
    current.dirty = current.project.updatedAt !== stamp; // edits made while the dialog was open are still unsaved
    scheduleSave();
    emit("tabs");
    emit("save", state.saveState);
  };
  if (state.info?.features?.saveDialog) {
    try {
      const result = await api.saveProjectAs({ filename, content, path: current.filePath || "", direct: !saveAs && Boolean(current.filePath) });
      if (!result.path) return false; // dialog cancelled
      saved(result.path, result.path.split(/[\\/]/).pop());
      if (result.direct) toast(`已保存 ${current.fileName}`, { detail: result.path });
      else toast(`已保存 ${current.fileName}`, { detail: result.path, actions: [{ label: "打开文件夹", run: () => api.reveal(result.path).catch((error) => toast(error.message, { error: true })) }] });
      return true;
    } catch (error) {
      toast(`保存失败：${error.message}`, { error: true, actions: saveAs ? [] : [{ label: "另存为…", run: () => saveProjectFile({ saveAs: true }) }] });
      return false;
    }
  }
  const blob = new Blob([content], { type: "application/json" });
  const link = el("a", { href: URL.createObjectURL(blob), download: filename });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  saved("", filename);
  toast(`已保存 ${filename}`, { detail: "文件在浏览器的下载目录中" });
  return true;
}
