import { $, el, escapeHtml, fmtTime, toast, confirmDialog, wireDialog } from "./dom.js";
import { icon } from "./icons.js";
import { api } from "./api.js";
import { state, tab, project, commit, setPref, voiceForSegment, addSpeaker, NARRATOR, flushSave } from "./store.js";
import { getVoice } from "./voice-model.js";
import { buildExamPreset, createBeep, createMusic, createSilence, estimateProjectSeconds } from "../shared/project.js";
import { safeFilename } from "../shared/ssml.js";

let ctx = null;
let job = null;

export function initDialogs(context) {
  ctx = context;
  for (const id of ["mediaDialog", "helpDialog", "displayDialog", "templateDialog", "exportDialog"]) wireDialog($(id));
  // export
  $("exportFormat").addEventListener("change", syncExportFields);
  $("pickFolder").addEventListener("click", pickFolder);
  $("exportDialog").addEventListener("close", () => { if ($("exportDialog").returnValue === "ok") startExport(); });
  $("cancelExport").addEventListener("click", cancelExport);
  // media
  $("mediaUpload").addEventListener("click", () => $("mediaFileInput").click());
  $("mediaFileInput").addEventListener("change", uploadMedia);
  // template
  $("templateDialog").addEventListener("close", () => { if ($("templateDialog").returnValue === "ok") insertTemplate(); });
  // display
  $("themeSelect").addEventListener("change", () => { setPref("theme", $("themeSelect").value); ctx.applyDisplay(); });
  $("fontSizeSelect").addEventListener("change", () => { setPref("editorFontSize", Number($("fontSizeSelect").value)); ctx.applyDisplay(); });
  $("fontFaceSelect").addEventListener("change", () => { setPref("scriptFont", $("fontFaceSelect").value); ctx.applyDisplay(); });
}

// ---- export ----------------------------------------------------------------------------------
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
  $("exportLeading").value = (Number(settings.leadingSilence) || 0) / 1000;
  $("exportTrailing").value = (Number(settings.trailingSilence) || 0) / 1000;
  $("exportNormalize").checked = settings.normalizeAudio !== false;
  $("exportSubtitles").checked = state.prefs.exportSubtitles;
  const count = target.segments.filter((segment) => segment.enabled !== false && segment.type === "speech").length;
  $("exportSummary").textContent = `${count} 句台词 · 预计 ${fmtTime(estimateProjectSeconds(target))}`;
  const offline = settings.speechMode === "offline";
  $("exportEngineNote").textContent = offline ? "当前是离线校听模式：导出的是机械音，只适合校对" : "已试听过的句子会直接复用，不再重新合成";
  $("exportEngineNote").style.color = offline ? "var(--warn)" : "";
  $("pickFolder").hidden = !state.info?.features?.pickFolder;
  syncExportFields();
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
      leadingSilence: Math.round(Math.max(0, Math.min(30, Number($("exportLeading").value) || 0)) * 1000),
      trailingSilence: Math.round(Math.max(0, Math.min(30, Number($("exportTrailing").value) || 0)) * 1000),
      normalizeAudio: $("exportNormalize").checked,
    });
  }, { kind: "settings" });
  setPref("exportSubtitles", $("exportSubtitles").checked);
  try {
    if (folder) { await api.checkFolder(folder); setPref("exportDirectory", folder); }
  } catch (error) { toast(`无法写入这个文件夹：${error.message}`, { error: true }); return; }
  runExport({ directory: folder, subtitles: $("exportSubtitles").checked });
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
      toast(`已导出 ${status.filename}`, { detail: `${detail}${status.subtitlePaths?.length ? " · 已生成 SRT/LRC 字幕" : ""}`, actions, timeout: 15000 });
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
let mediaCategory = "music";
let mediaTarget = null;
let mediaAudio = null;
export async function openLibrary(category, targetId = null) {
  mediaCategory = category;
  mediaTarget = targetId;
  $("mediaTitle").textContent = category === "cue" ? "提示音库" : "音乐库";
  $("mediaDialog").showModal();
  $("mediaDialog").addEventListener("close", () => { mediaAudio?.pause(); }, { once: true });
  await refreshMedia();
}
async function refreshMedia() {
  const host = $("mediaList");
  host.textContent = "";
  let items = [];
  try { items = (await api.media(mediaCategory)).items || []; }
  catch (error) { host.append(el("div", { class: "voice-empty", text: error.message })); return; }
  $("mediaCount").textContent = items.length ? `${items.length} 个文件` : "";
  if (!items.length) {
    host.append(el("div", { class: "voice-empty", html: mediaCategory === "cue" ? "还没有提示音文件。<br>稿件里的提示音默认使用内置合成音，也可以上传自己的铃声、哨声等。" : "还没有音乐。上传片头音乐、背景过渡等音频后，可以插入到稿件任意位置。" }));
    return;
  }
  for (const item of items) {
    const play = el("button", { class: "v-play icon-btn", type: "button", title: "试听", html: icon("play", 14) });
    play.addEventListener("click", () => {
      if (!mediaAudio) mediaAudio = new Audio();
      if (mediaAudio.dataset.id === item.id && !mediaAudio.paused) { mediaAudio.pause(); return; }
      mediaAudio.src = `/api/media/${item.id}`; mediaAudio.dataset.id = item.id; mediaAudio.play().catch(() => {});
    });
    const use = el("button", { class: "btn small primary", type: "button", text: mediaTarget ? "使用" : "插入稿件", onclick: () => useMedia(item) });
    const remove = el("button", { class: "icon-btn ghost small", type: "button", title: "删除", html: icon("trash", 14) });
    remove.addEventListener("click", async () => {
      if (!(await confirmDialog({ title: `删除「${item.filename}」？`, body: "已经使用这个文件的稿件将无法再导出这一段。", ok: "删除", danger: true }))) { $("mediaDialog").showModal(); return; }
      await api.deleteMedia(item.id).catch((error) => toast(error.message, { error: true }));
      if (!$("mediaDialog").open) $("mediaDialog").showModal();
      refreshMedia();
    });
    host.append(el("div", { class: "media-row" }, [play, el("div", { style: { minWidth: 0 } }, [el("div", { class: "m-name", text: item.filename }), el("div", { class: "m-meta", text: `${fmtTime(item.duration || 0)} · ${(item.size / 1048576).toFixed(1)} MB` })]), el("div", { class: "actions" }, [use]), remove]));
  }
}
async function uploadMedia() {
  const file = $("mediaFileInput").files?.[0];
  $("mediaFileInput").value = "";
  if (!file) return;
  $("mediaCount").textContent = `正在上传 ${file.name}…`;
  try { await api.uploadMedia(file, mediaCategory); toast(`已添加 ${file.name}`); }
  catch (error) { toast(error.message, { error: true }); }
  refreshMedia();
}
function useMedia(item) {
  const fields = { mediaId: item.id, fileName: item.filename, sourceDuration: item.duration || 0, mime: item.mime, size: item.size, trimStart: 0, trimDuration: 0 };
  if (mediaTarget) {
    commit((p) => { const segment = p.segments.find((s) => s.id === mediaTarget); if (segment) Object.assign(segment, fields); }, { kind: "line", ids: [mediaTarget] });
  } else {
    const segment = mediaCategory === "cue" ? createBeep({ ...fields, title: item.filename }) : createMusic({ ...fields, title: item.filename });
    ctx.insertSegments([segment]);
  }
  mediaAudio?.pause();
  $("mediaDialog").close();
}

export function makeCue(type) {
  if (type === "silence") return createSilence({ duration: 3000, title: "停顿" });
  if (type === "beep") return createBeep({ title: "提示音" });
  return createMusic({ title: "音乐" });
}

// ---- templates ----------------------------------------------------------------------------------------
export function openTemplates() { $("templateDialog").returnValue = ""; $("templateDialog").showModal(); }
function insertTemplate() {
  const segments = buildExamPreset($("examType").value, Math.max(1, Math.min(20, Number($("sectionCount").value) || 3)), Number($("sectionRepeat").value) || 2, $("includeBeep").checked);
  commit((p) => {
    const narrator = addSpeaker(NARRATOR, { texts: ["Listen carefully."], target: p });
    for (const segment of segments) if (segment.type === "speech") { segment.speaker = NARRATOR; segment.voice = narrator.voice; }
  }, { kind: "cast" });
  ctx.insertSegments(segments);
  toast("已插入考试模板", { detail: "把每个题组的原文粘贴到对应位置即可；题组正文默认播放 2 遍" });
}

// ---- help & display -------------------------------------------------------------------------------------
const SHORTCUTS = [
  ["写稿", [["Enter", "下一句（对话自动换人）"], ["Shift Enter", "句内换行"], ["Tab / Shift Tab", "切换说话人"], ["Ctrl 1…9", "指定第 N 个角色"], ["W: / M: / 人名:", "行首输入即可识别角色"], ["Backspace（行首）", "与上一句合并"], ["Alt ↑ / ↓", "上移 / 下移"], ["Ctrl D", "复制当前句"], ["Ctrl Shift K", "删除当前句"]]],
  ["试听与导出", [["Ctrl Enter", "试听当前句"], ["空格", "播放 / 暂停（不在输入时）"], ["F5", "从头试听整稿"], ["Shift F5", "从当前句开始播放"], ["Esc", "停止播放"], ["Ctrl E", "导出音频"]]],
  ["稿件", [["Ctrl N", "新建稿件"], ["Ctrl O", "打开工程文件"], ["Ctrl S", "保存工程文件（.mvsproj）"], ["Ctrl Shift V", "粘贴整稿"], ["Ctrl Z / Ctrl Y", "撤销 / 重做"], ["Ctrl F", "查找台词"], ["Ctrl A（未在输入时）", "全选"]]],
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
    "在线语音遇到 403 时会自动切换到兼容通道重试同一个声音，无需任何操作。",
    "没有网络时，切换到顶部的“离线校听”，用本机机械音检查脚本、角色和停顿。",
    "已经试听过的句子会缓存在本机，导出时直接复用，整稿导出通常只需几秒。",
    "考试音频常用做法：选中整段对话 → 选择栏里点“再读一遍”，即可得到“播放两遍”。",
  ].map((tip) => `<li>${tip}</li>`).join("") }));
  $("helpDialog").showModal();
}
export function openDisplay() {
  $("themeSelect").value = state.prefs.theme;
  $("fontSizeSelect").value = String(state.prefs.editorFontSize);
  $("fontFaceSelect").value = state.prefs.scriptFont;
  $("displayDialog").showModal();
}

// ---- project files ------------------------------------------------------------------------------------
export async function saveProjectFile() {
  const target = project();
  await flushSave();
  const content = JSON.stringify({ ...target, schema: "microsoft-voice-studio/v3", app: "声序", appVersion: state.info?.version || "" }, null, 2);
  const filename = `${safeFilename(target.name, "听力稿件")}.mvsproj`;
  if (state.info?.features?.saveDialog) {
    try {
      const result = await api.saveProjectAs({ filename, content, path: tab().filePath || "" });
      if (result.path) {
        tab().filePath = result.path; tab().fileName = result.path.split(/[\\/]/).pop(); tab().dirty = false;
        ctx.renderTabs();
        toast(`已保存 ${tab().fileName}`, { detail: result.path });
      }
      return;
    } catch (error) { toast(error.message, { error: true }); return; }
  }
  const blob = new Blob([content], { type: "application/json" });
  const link = el("a", { href: URL.createObjectURL(blob), download: filename });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  tab().dirty = false;
  tab().fileName = filename;
  ctx.renderTabs();
  toast(`已保存 ${filename}`, { detail: "文件在浏览器的下载目录中" });
}
