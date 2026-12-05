import { connectScriptComposer } from "./script-composer.js";
import { accents, accentMatches, regionOptions, voiceRegion } from "../shared/voice-filters.js";
import { configureStudioView, updateOutputSummary } from "./studio-view.js";
import { connectTransport } from "./transport.js";
import { icon, loadIcons } from "./icons.js";
import { makeArrangement } from "./arrangement.js";
import { matchesSegment, splitSpeechAt, mergeSpeechPair, ProjectHistory } from "../shared/editing.js";
import { detectPlatformClient, saveBytes } from "./platform.js";
import {
  newProject, migrateProject, createSpeech, createSilence, createBeep, createMusic, cloneSegment,
  splitImportedText, splitTextIntoCount, formatDuration, buildExamPreset, parseListeningScript,
} from "../shared/project.js";
import { safeFilename } from "../shared/ssml.js";
import { BEEP_PRESETS } from "../shared/beeps.js";
import { localeLabel, voiceLabel, voiceSearchText, voicePersonName } from "../shared/voices.js";
import { detectTextLanguage, dominantProjectLanguage, voiceMatchesLanguage } from "../shared/language.js";

const $ = (id) => document.getElementById(id);
const html = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const numberValue = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const uid = () => globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let client;
let workspace = { schema: "microsoft-voice-studio/workspace-v3", activeTabId: "", tabs: [], preferences: {} };
let project = null;
let voices = [];
let voiceMap = new Map();
let favorites = new Set();
let recents = [];
let voiceGroups = [];
let activeVoiceGroupId = "all"; // legacy workspace fallback only; current selection is stored per project
let voicePickerTarget = null;
let accentFilter = "any";
let auditionVoice = "";
let composer;
let activeAudioUrl = null;
let activeJobId = null;
let previewGeneration = 0;
let previewController = null;
let renderBusy = false;
let autosaveTimer = null;
let saveInFlight = false;
let savePending = false;
let refreshingVoices = false;
let languageSummaryTimer = null;
let pointerDragState = null;
let selectedSegmentIds = new Set();
let focusedId = null;
let displayedTab = null;
let drawFrame = 0;
let drawArrangement;
const histories = new WeakMap();
let currentMediaCategory = "music";
let documentSource = null;
let pendingMediaCategory = "music";
let smartImportUnits = [];

const elements = {
  projectName: $("projectName"), outputName: $("outputName"), quality: $("speechQuality"), concurrency: $("synthesisConcurrency"),
  format: $("outputFormat"), bitrate: $("mp3Bitrate"), leading: $("leadingSilence"), trailing: $("trailingSilence"), normalize: $("normalizeAudio"),
  segments: $("segmentsContainer"), player: $("audioPlayer"), progressFill: $("progressFill"), progressText: $("progressText"), etaText: $("etaText"),
};

const transport = connectTransport(elements.player);

function currentTab() { return workspace.tabs.find((tab) => tab.id === workspace.activeTabId) || workspace.tabs[0] || null; }
function makeTab(inputProject = newProject(), options = {}) { return { id: options.id || uid(), project: migrateProject(inputProject), dirty: options.dirty ?? true, fileName: options.fileName || "", draft: options.draft || null }; }
function validVoiceGroupId(value) { return ["favorite", "recent", "all", ...voiceGroups.map((group) => group.id)].includes(value) ? value : "all"; }
function projectVoiceGroupId() { return validVoiceGroupId(project?.settings?.defaultVoiceGroup || activeVoiceGroupId || "all"); }
function activeGroup(groupId = projectVoiceGroupId()) { return voiceGroups.find((group) => group.id === groupId) || null; }

function ensurePreferences() {
  workspace.preferences ||= {};
  favorites = new Set(Array.isArray(workspace.preferences.favorites) ? workspace.preferences.favorites : []);
  recents = Array.isArray(workspace.preferences.recents) ? workspace.preferences.recents.slice(0, 30) : [];
  voiceGroups = Array.isArray(workspace.preferences.voiceGroups) ? workspace.preferences.voiceGroups.map((group) => ({ id: group.id || uid(), name: String(group.name || "未命名角色组"), voices: [...new Set(Array.isArray(group.voices) ? group.voices : [])] })) : [];
  activeVoiceGroupId = workspace.preferences.activeVoiceGroupId || "all";
  for (const tab of workspace.tabs || []) {
    tab.project.settings ||= {};
    tab.project.settings.defaultVoiceGroup = validVoiceGroupId(tab.project.settings.defaultVoiceGroup || activeVoiceGroupId || "all");
  }
  workspace.preferences.theme = ["studio", "office", "chrome", "graphite", "mint", "paper"].includes(workspace.preferences.theme) ? workspace.preferences.theme : "studio";
}

function persistPreferences() {
  workspace.preferences = { ...(workspace.preferences || {}), favorites: [...favorites], recents, voiceGroups, activeVoiceGroupId: projectVoiceGroupId(), theme: document.body.dataset.theme || "studio" };
  renderVoiceGroupSelects();
  scheduleWorkspaceSave();
}

function historyForTab() {
  const tab = currentTab();
  if (!histories.has(tab)) histories.set(tab, new ProjectHistory(project));
  return histories.get(tab);
}
function updateHistoryButtons() {
  const history = historyForTab();
  $("undoBtn").disabled = !history.index;
  $("redoBtn").disabled = history.index >= history.entries.length - 1;
}
function restoreEdit(direction) {
  const snapshot = historyForTab().step(direction);
  if (!snapshot) return;
  Object.assign(project, snapshot, { updatedAt: new Date().toISOString() });
  currentTab().dirty = true;
  selectedSegmentIds.clear();
  syncUiFromProject();
  composer?.refresh();
  renderTabs();
  scheduleWorkspaceSave();
}
function markDirty(group = null) {
  const tab = currentTab();
  if (!tab) return;
  tab.dirty = true;
  project.updatedAt = new Date().toISOString();
  historyForTab().record(project, group);
  updateHistoryButtons();
  renderTabs();
  scheduleWorkspaceSave();
}
function renderTabs() {
  if ($("projectSwitch").options.length !== workspace.tabs.length || $("projectSwitch").selectedOptions[0]?.textContent !== project.name || $("projectSwitch").value !== workspace.activeTabId) {
    $("projectSwitch").replaceChildren(...workspace.tabs.map(tab => new Option(tab.project.name || "未命名工程", tab.id)));
    $("projectSwitch").value = workspace.activeTabId;
  }
  $("workspaceTitle").textContent = project.name || "未命名工程";
  $("projectTabs").innerHTML = workspace.tabs.map((tab) => `<div class="project-tab ${tab.id === workspace.activeTabId ? "active" : ""} ${tab.dirty ? "dirty" : ""}" data-tab-id="${html(tab.id)}">${icon("file")}<button class="tab-name" data-tab-action="activate">${html(tab.project.name || "未命名工程")}</button><button title="关闭工程" aria-label="关闭工程" class="tab-close" data-tab-action="close">×</button></div>`).join("");
}

function switchTab(tabId) {
  if (tabId === workspace.activeTabId) return;
  syncProjectSettingsFromUi(false);
  const tab = workspace.tabs.find((item) => item.id === tabId); if (!tab) return;
  workspace.activeTabId = tab.id; project = tab.project; selectedSegmentIds.clear(); syncUiFromProject(); renderTabs(); scheduleWorkspaceSave();
  if (!voices.length && project.settings.speechMode !== "offline") void refreshVoices({ quiet:true });
}

function createProjectTab() {
  if (workspace.tabs.length >= 20) return toast("最多同时打开 20 个工程。", "warning");
  syncProjectSettingsFromUi(false);
  const tab = makeTab(newProject({ segments: [], name: `未命名工程 ${workspace.tabs.length + 1}` }), { dirty: true });
  workspace.tabs.push(tab); workspace.activeTabId = tab.id; project = tab.project; selectedSegmentIds.clear(); syncUiFromProject(); renderTabs(); scheduleWorkspaceSave();
  toast("已新建独立工程，原工程仍保留在标签页中。", "success");
}

function closeProjectTab(tabId) {
  const tab = workspace.tabs.find((item) => item.id === tabId); if (!tab) return;
  if ((tab.dirty || tab.draft?.text?.trim()) && !confirm(`“${tab.project.name}”尚未另存工程文件，仍要关闭吗？`)) return;
  const index = workspace.tabs.indexOf(tab); workspace.tabs.splice(index, 1);
  if (!workspace.tabs.length) workspace.tabs.push(makeTab(newProject({segments: []}), { dirty: false }));
  if (workspace.activeTabId === tabId) workspace.activeTabId = workspace.tabs[Math.min(index, workspace.tabs.length - 1)].id;
  project = currentTab().project; selectedSegmentIds.clear(); syncUiFromProject(); renderTabs(); scheduleWorkspaceSave();
}

function syncProjectSettingsFromUi(dirty = true) {
  if (!project) return;
  project.name = elements.projectName.value.trim() || "未命名听力工程";
  Object.assign(project.settings, {
    engine: "edge", speechMode: $("speechMode").value || "online", outputName: elements.outputName.value.trim() || "听力音频",
    speechQuality: elements.quality.value, synthesisConcurrency: numberValue(elements.concurrency.value, 3),
    defaultVoiceGroup: validVoiceGroupId($("activeVoiceGroup")?.value || projectVoiceGroupId()),
    outputFormat: elements.format.value, mp3Bitrate: numberValue(elements.bitrate.value, 192),
    leadingSilence: Math.max(0, numberValue(elements.leading.value)), trailingSilence: Math.max(0, numberValue(elements.trailing.value)),
    normalizeAudio: elements.normalize.checked,
  });
  project.updatedAt = new Date().toISOString(); if (dirty) markDirty();
}

function syncUiFromProject() {
  if (!project) return;
  if (displayedTab !== currentTab()) {
    stopPreview();
    document.body.classList.remove("batch-mode");
    $("batchMode").setAttribute("aria-pressed","false");
    displayedTab = currentTab();
    composer?.sync();
    focusedId = null;
    $("segmentSearch").value = "";
  }
  const s = project.settings;
  $("speechMode").value = s.speechMode || "online";
  elements.projectName.value = project.name || "未命名听力工程"; elements.outputName.value = s.outputName || "听力音频";
  elements.quality.value = s.speechQuality || "high"; elements.concurrency.value = String(s.synthesisConcurrency || 3);
  elements.format.value = s.outputFormat || "mp3"; elements.bitrate.value = String(s.mp3Bitrate || 192);
  elements.leading.value = String(s.leadingSilence ?? 800); elements.trailing.value = String(s.trailingSilence ?? 1000); elements.normalize.checked = s.normalizeAudio !== false;
  s.defaultVoiceGroup = validVoiceGroupId(s.defaultVoiceGroup || "all"); renderVoiceGroupSelects();
  elements.bitrate.disabled = elements.format.value !== "mp3"; updateVoiceSummary(); renderSegments(); updateHistoryButtons();
}

function scheduleWorkspaceSave() {
  if (!client) return;
  savePending = true;
  clearTimeout(autosaveTimer);
  $("autosaveText").textContent = "正在保存…";
  autosaveTimer = setTimeout(flushWorkspace, 350);
}
async function flushWorkspace() {
  if (saveInFlight || !savePending) return;
  saveInFlight = true;
  savePending = false;
  try {
    const preferences = { ...workspace.preferences, favorites: [...favorites], recents, voiceGroups,
      activeVoiceGroupId: projectVoiceGroupId(), theme: document.body.dataset.theme || "studio" };
    await client.saveWorkspace({ ...workspace, preferences });
    if (!savePending) $("autosaveText").textContent = "已自动保存";
  } catch (error) {
    $("autosaveText").textContent = "自动保存失败";
    console.error(error);
  } finally {
    saveInFlight = false;
    if (savePending) void flushWorkspace();
  }
}

async function loadWorkspace() {
  try {
    const saved = await client.loadWorkspace();
    if (saved?.tabs?.length) workspace = { schema: "microsoft-voice-studio/workspace-v3", activeTabId: saved.activeTabId, tabs: saved.tabs.slice(0, 20).map((item) => makeTab(item.project, { id: item.id, dirty: Boolean(item.dirty), fileName: item.fileName, draft: item.draft })), preferences: saved.preferences || {} };
  } catch (error) { console.warn("workspace restore failed", error); }
  if (!workspace.tabs.length) {
    const tab = makeTab(newProject({ name: "未命名工程", segments: [] }), { dirty: false }); workspace.tabs = [tab]; workspace.activeTabId = tab.id; }
  if (!workspace.tabs.some((tab) => tab.id === workspace.activeTabId)) workspace.activeTabId = workspace.tabs[0].id;
  ensurePreferences(); project = currentTab().project;
}

function openDemo() {
  if (workspace.tabs.length >= 20) return toast("最多同时打开 20 个工程。", "warning");
    const demo = newProject({ name: "城市漫游 · 双语导览", segments: [
      createSpeech({title: "开场旁白", speaker: "旁白", voice: "zh-CN-XiaoxiaoNeural", text: "清晨的第一班电车缓缓驶过街角。戴上耳机，和我们一起，听见这座城市。"}),
      createBeep({title: "转场提示音", pattern: "double", duration: 680}),
      createSpeech({title: "街区导览", speaker: "向导", voice: "en-US-JennyNeural", text: "Welcome to the old town. Follow the sound of the tram, and turn left at the flower market."}),
      createSpeech({title: "下一站", speaker: "旁白", voice: "zh-CN-XiaoxiaoNeural", text: "下一站，我们沿着河岸散步，去寻找老街尽头的那家唱片店。"})
    ]});
    demo.settings.outputName = demo.name;
  const tab = makeTab(demo, { dirty: false });
  workspace.tabs.push(tab); switchTab(tab.id);
}

function languageMatches(voice, mode) {
  const locale = String(voice.locale || "").toLowerCase();
  if (mode === "all") return true; if (mode === "zh-en") return /^(zh|yue|en)-/.test(locale); if (mode === "zh") return /^(zh|yue)-/.test(locale); if (mode === "en") return /^en-/.test(locale); if (mode === "other") return !/^(zh|yue|en)-/.test(locale); return true;
}

function scopeVoiceNames(scope) {
  if (scope === "all") return null;
  if (scope === "favorite") return favorites;
  if (scope === "recent") return new Set(recents);
  const group = voiceGroups.find((item) => item.id === scope); return group ? new Set(group.voices) : null;
}

function filteredVoices({ mode = $("voicePickerLanguage")?.value || "zh-en", locale = $("voicePickerLocale")?.value || "all", gender = $("voicePickerGender")?.value || "all", query = $("voicePickerSearch")?.value || "", scope = $("voicePickerScope")?.value || projectVoiceGroupId() } = {}) {
  const normalizedQuery = String(query).trim().toLowerCase(); const scoped = scopeVoiceNames(scope);
  const selected = selectedVoiceNameForPicker();
  const priority = v => v.shortName === selected ? 0 : favorites.has(v.shortName) ? 1 : v.locale === "zh-CN" ? 2 : v.locale === "en-US" ? 3 : v.locale === "en-GB" ? 4 : 5;
  return voices.filter((voice) => languageMatches(voice, mode) && (locale === "all" || voiceRegion(voice.locale) === locale) && accentMatches(voice,accentFilter) && (gender === "all" || voice.gender === gender) && (!scoped || scoped.has(voice.shortName)) && (!normalizedQuery || voiceSearchText(voice).includes(normalizedQuery))).sort((a, b) => {
    if (scope === "recent") return recents.indexOf(a.shortName) - recents.indexOf(b.shortName);
    return priority(a) - priority(b) || a.locale.localeCompare(b.locale) || voiceLabel(a).localeCompare(voiceLabel(b), "zh-CN");
  });
}

function populateLocaleSelect(select, selected = "all") {
  const language = $("voicePickerLanguage").value;
  const options = regionOptions(voices.filter(voice => languageMatches(voice,language) && accentMatches(voice,accentFilter)));
  select.replaceChildren(new Option("全部大区","all"), ...options.map(item => new Option(item.label,item.id)));
  select.value = options.some(item => item.id === selected) ? selected : "all";
}

function renderVoiceGroupSelects() {
  const options = [`<option value="favorite">我的收藏</option>`, `<option value="recent">最近使用</option>`, `<option value="all">全部角色</option>`, ...voiceGroups.map((group) => `<option value="${html(group.id)}">${html(group.name)}（${group.voices.length}）</option>`)].join("");
  const projectScope = projectVoiceGroupId();
  $("voicePickerScope").hidden = !voiceGroups.length;
  $("activeVoiceGroup").innerHTML = options; $("activeVoiceGroup").value = projectScope;
  const pickerScope = validVoiceGroupId($("voicePickerScope")?.value || projectScope);
  $("voicePickerScope").innerHTML = options; $("voicePickerScope").value = pickerScope;
}

function renderVoiceGroupsDialog() {
  $("voiceGroupsList").innerHTML = voiceGroups.length ? voiceGroups.map((group) => `<div class="group-row" data-group-id="${html(group.id)}"><input data-group-name value="${html(group.name)}" maxlength="30"><span>${group.voices.length} 个角色</span><button type="button" data-group-open>查看角色</button><button type="button" class="delete" data-group-delete>删除</button></div>`).join("") : `<div class="empty-mini">还没有自定义角色组。新建后可在角色选择器中一键加入或移出角色。</div>`;
}

function ensureDefaultVoice() {
  if (!project || !voices.length) return;
  let selected = project.settings.defaultVoice;
  if (!voiceMap.has(selected)) selected = ["en-US-AvaMultilingualNeural", "en-US-JennyNeural", "zh-CN-XiaoxiaoNeural", "en-US-AriaNeural"].find((name) => voiceMap.has(name)) || voices[0].shortName;
  project.settings.defaultVoice = selected;
}

function scheduleLanguageSummary() { clearTimeout(languageSummaryTimer); languageSummaryTimer = setTimeout(updateVoiceSummary, 220); }

function updateVoiceSummary() {
  if (!project) return; ensureDefaultVoice(); const selected = voiceMap.get(project.settings.defaultVoice);
  $("defaultVoiceText").textContent = selected ? voiceLabel(selected) : "请先加载声音";
  const scope = projectVoiceGroupId(); const group = activeGroup(scope); const groupCount = scope === "favorite" ? favorites.size : scope === "recent" ? recents.length : scope === "all" ? voices.length : group?.voices.length || 0;
  const dominant = dominantProjectLanguage(project.segments);
  $("voiceSummary").textContent = voices.length ? `在线 ${voices.length} 个 · 本工程角色组 ${groupCount} 个 · 主语言 ${dominant.label}` : "尚未加载声音";
}

async function refreshVoices({ quiet = false } = {}) {
  if (refreshingVoices) return;
  refreshingVoices = true;
  try {
    $("refreshVoicesBtn").disabled = true; $("connectionDot").className = "status-dot"; if (!renderBusy) setProgress(0, "正在连接声音库…", null);
    const result = await client.getVoices(); voices = result.voices || []; voiceMap = new Map(voices.map((voice) => [voice.shortName, voice]));
    populateLocaleSelect($("voicePickerLocale"), $("voicePickerLocale").value); ensureDefaultVoice();
    const cache = result.source === "cache"; $("connectionDot").className = cache ? "status-dot warning" : "status-dot online";
    $("voiceConnectHint").textContent = cache ? `在线连接失败，已载入 ${voices.length} 个缓存声音` : `${result.source === "azure" ? "Azure Speech" : "Edge"} 已加载 ${voices.length} 个角色，发声状态以试听为准`;
    updateVoiceSummary(); renderInspector(); updateEstimate(); composer?.refresh(); if (!renderBusy) setProgress(0, project.settings.speechMode === "offline" ? "就绪 · 离线校听" : cache ? "已载入本机声音清单" : `就绪 · ${voices.length} 个在线声音`, null);
    if (!quiet) toast(cache ? result.warning || "已使用缓存声音" : `已动态获取全部 ${voices.length} 个当前兼容声音。`, cache ? "warning" : "success", cache ? 8000 : 3200);
  } catch (error) {
    $("connectionDot").className = "status-dot error"; $("voiceConnectHint").textContent = `连接失败：${error.message}`; if (!renderBusy) setProgress(0, "声音库连接失败，可在「声音与角色」重试", null); if (!quiet) toast(error.message, "error", 7000);
  } finally { refreshingVoices = false; if ($("voiceDialog").open) renderVoicePicker(); $("refreshVoicesBtn").disabled = renderBusy; }
}

function rememberRecentVoice(shortName) {
  if (!shortName) return;
  recents = [shortName, ...recents.filter((item) => item !== shortName)].slice(0, 30);
}

function preferredLocaleForLanguage(code) {
  const current = voiceMap.get(project?.settings?.defaultVoice);
  if (current && voiceMatchesLanguage(current, code)) return current.locale;
  if (code === "zh") return "zh-CN";
  if (code === "en") return "en-US";
  if (code === "ja") return "ja-JP";
  if (code === "ko") return "ko-KR";
  return current?.locale || "en-US";
}

function recommendVoiceForSegment(segment) {
  if (!voices.length || !segment || segment.type !== "speech") return null;
  let detected = detectTextLanguage(segment.text);
  if (detected.code === "neutral") detected = dominantProjectLanguage(project.segments);
  if (detected.code === "neutral") detected = { code: "en", label: "英语" };
  const preferredLocale = preferredLocaleForLanguage(detected.code);
  const scoped = scopeVoiceNames(projectVoiceGroupId());
  const current = voiceMap.get(segment.voice || project.settings.defaultVoice);
  const candidates = voices.filter((voice) => voiceMatchesLanguage(voice, detected.code)).map((voice) => {
    let score = 0;
    if (scoped?.has(voice.shortName)) score += 160;
    if (voice.locale === preferredLocale) score += 80;
    else if (String(voice.locale).split("-")[0] === String(preferredLocale).split("-")[0]) score += 30;
    const recentIndex = recents.indexOf(voice.shortName);
    if (recentIndex >= 0) score += Math.max(8, 58 - recentIndex * 2);
    if (voice.shortName === current?.shortName) score += 22;
    if (/Ava|Aria|Jenny|Andrew|Brian|Sonia|Ryan|Xiaoxiao|Xiaoyi|Yunxi|Yunjian/i.test(voice.shortName)) score += 8;
    if (/multilingual/i.test(voice.shortName)) score += detected.code === "en" ? 4 : -2;
    return { voice, score };
  }).sort((a, b) => b.score - a.score || voiceLabel(a.voice).localeCompare(voiceLabel(b.voice), "zh-CN"));
  return candidates[0] ? { ...candidates[0], language: detected } : null;
}

function recommendationMarkup(segment) {
  if (project.settings.speechMode === "offline") return '<div data-recommendation class="language-recommendation">离线朗读会按正文选用普通话或英语音色。</div>';
  const recommendation = recommendVoiceForSegment(segment);
  if (!String(segment.text || "").trim()) return `<div class="language-recommendation muted" data-recommendation>输入文字后自动检测语言并推荐角色</div>`;
  if (!recommendation) return `<div class="language-recommendation muted" data-recommendation>自动识别：${html(detectTextLanguage(segment.text).label)} · 暂无匹配角色</div>`;
  return `<div class="language-recommendation" data-recommendation><span>自动识别：<b>${html(recommendation.language.label)}</b> · 推荐：${html(voiceLabel(recommendation.voice))}</span><button type="button" data-action="apply-recommended">应用推荐</button></div>`;
}

function updateSegmentRecommendation(card, segment) {
  const target = card?.querySelector("[data-recommendation]");
  if (!target) return;
  const wrapper = document.createElement("div"); wrapper.innerHTML = recommendationMarkup(segment);
  target.replaceWith(wrapper.firstElementChild);
}

function applyRecommendedVoice(segment, { silent = false } = {}) {
  const recommendation = recommendVoiceForSegment(segment);
  if (!recommendation) return false;
  segment.voice = recommendation.voice.shortName;
  rememberRecentVoice(segment.voice);
  if (!silent) toast(`已为“${segment.title}”应用 ${voiceLabel(recommendation.voice)}`, "success");
  return true;
}

function sampleTextForVoice(voice) {
  const locale = String(voice?.locale || "").toLowerCase();
  if (/^(zh|yue)-/.test(locale)) return locale.startsWith("yue-") || locale.includes("hk") ? "你好，欢迎试听这个语音角色。请检查发音、音色和清晰度。" : "你好，欢迎试听这个语音角色。这是一段清晰度与自然度测试。";
  if (locale.startsWith("ja-")) return "こんにちは。この音声キャラクターの自然さと明瞭さを確認してください。";
  if (locale.startsWith("ko-")) return "안녕하세요. 이 음성의 자연스러움과 명료도를 확인해 주세요.";
  return "Hello. This is a voice preview for clarity, pronunciation, and naturalness.";
}

async function previewVoice(shortName) {
  const voice = voiceMap.get(shortName);
  if (!voice) return toast("该语音角色当前不可用。", "warning");
  const segment = createSpeech({ title: "角色试听", text: sampleTextForVoice(voice), voice: shortName, pauseAfter: 0 });
  return requestPreview(project.settings, segment, voice, project.settings.speechMode === "offline" ? "离线示例（机械音色）" : voicePersonName(voice));
}

function autoAssignProjectVoices(segmentIds = null) {
  if (!voices.length) return toast("请先刷新在线声音。", "warning");
  const scope = segmentIds ? new Set(segmentIds) : null;
  let changed = 0;
  for (const segment of project.segments) {
    if (segment.type !== "speech" || (scope && !scope.has(segment.id))) continue;
    if (applyRecommendedVoice(segment, { silent: true })) changed += 1;
  }
  if (!changed) return toast("没有可匹配的语音段。", "warning");
  markDirty(); persistPreferences(); renderSegments(); updateVoiceSummary();
  toast(`已根据段落语言为 ${changed} 个语音段匹配推荐角色。`, "success", 4800);
}

const typeNames = { speech: "语音", beep: "提示音", silence: "静音", music: "音乐" };
const typeIcons = { speech: "mic", beep: "wave", silence: "pause", music: "music" };

function segmentRow(segment, index) {
  const title = html(segment.title || typeNames[segment.type]);
  const active = segment.id === focusedId;
  const selected = selectedSegmentIds.has(segment.id);
  const number = String(index + 1).padStart(2, "0");
  const meta = segment.type === "speech" ? (segment.speaker || "朗读") : typeNames[segment.type];
  const body = segment.type === "speech"
    ? `<textarea data-field="text" aria-label="${title}正文" rows="2" placeholder="输入要朗读的文字…">${html(segment.text)}</textarea>`
    : `<button class="special-summary" data-action="inspect">${icon(typeIcons[segment.type])}${html(segment.fileName || (segment.type === "music" ? "选择音频素材" : segment.duration + " ms"))}</button>`;
  return `<article class="segment-card ${active ? "focused" : ""} ${segment.enabled ? "" : "disabled"} ${selected ? "batch-selected" : ""}" data-id="${html(segment.id)}">
    <div class="segment-head"><span class="segment-index">${number}</span><button class="card-title" data-action="inspect">${title}</button>
    <span class="type-chip ${html(segment.type)}">${icon(typeIcons[segment.type])}${html(meta)}</span>
    <button class="card-play" data-action="preview" aria-label="试听${title}" title="试听">${icon("play")}<span>试听</span></button></div>
    ${body}<div class="card-foot"><label><input type="checkbox" data-select-segment ${selected ? "checked" : ""}>选择</label><button type="button" class="drag-handle" data-drag-handle aria-label="拖动排序" title="拖动排序">⠿</button>
    <span class="card-stat">${segment.enabled ? "" : "已停用 · "}${segment.type === "speech" ? `<span data-chars>${Array.from(segment.text || "").length}</span> 字符 · ` : ""}${html(String(segment.repeat))} 次</span></div></article>`;
}

function numeric(segment, field, label, min, max, step = 1) {
  return `<label>${label}<input type="number" data-field="${field}" min="${min}" max="${max}" step="${step}" value="${Number(segment[field]) || 0}"></label>`;
}
function slider(segment, field, label, min, max, unit) {
  const value = Number(segment[field]) || 0;
  const pos = 100 * (value - min) / (max - min);
  return `<label class="range-row"><span>${label}<output>${value > 0 ? "+" : ""}${value}${unit}</output></span><input style="--fill:${pos}%" type="range" data-field="${field}" min="${min}" max="${max}" value="${value}"></label>`;
}
function inspectorBody(segment) {
  if (segment.type === "speech") {
    const voice = voiceMap.get(segment.voice || project.settings.defaultVoice);
    const offline = project.settings.speechMode === "offline";
    const voiceName = offline ? "离线校听" : voice ? voicePersonName(voice) : (segment.voice || "工程默认声音");
    return `<div class="field-heading">朗读声音</div><button class="voice-tile" data-action="${offline ? "engine" : "pick-voice"}"><span class="voice-avatar">${icon("wave")}</span><span><strong>${html(voiceName)}</strong><small>${offline ? "普通话 / 英语 · 机械音色" : voice ? html(localeLabel(voice.locale)) : "选择朗读角色"}</small></span>${icon("chevron")}</button>
      <div class="voice-sliders">${slider(segment, "rate", "语速", -60, 100, "%")}${slider(segment, "pitch", "音调", -50, 50, " Hz")}${slider(segment, "volume", "音量", -80, 50, "%")}</div>
      <div class="fields two">${numeric(segment,"pauseAfter","段后停顿 (ms)",0,30000,100)}${numeric(segment,"repeat","重复次数",1,20)}</div>
      <details class="advanced-box" ${segment.advancedOpen ? "open" : ""}><summary>更多朗读参数</summary><div class="fields two"><label>说话人<input data-field="speaker" value="${html(segment.speaker)}"></label>${numeric(segment,"pauseBefore","段前停顿 (ms)",0,30000,100)}</div>${recommendationMarkup(segment)}</details>`;
  }
  const repeat = numeric(segment, "repeat", "重复次数", 1, 20);
  if (segment.type === "silence") return `<div class="fields two">${numeric(segment,"duration","时长 (ms)",10,600000,10)}${repeat}</div>`;
  if (segment.type === "beep" && !segment.mediaId) return `<div class="fields two"><label>提示音<select data-field="pattern">${beepPresetOptions(segment.pattern)}</select></label>${numeric(segment,"duration","时长 (ms)",120,10000,10)}${numeric(segment,"frequency","频率 (Hz)",100,5000)}${numeric(segment,"gain","音量 (dB)",-40,0)}${repeat}</div><button data-action="choose-cue">选择自定义提示音</button>`;
  return `<button data-action="choose-${segment.type === "beep" ? "cue" : "music"}">${html(segment.fileName || "从素材库选择")}</button><div class="fields two">${numeric(segment,"trimStart","起点 (秒)",0,86400,.1)}${numeric(segment,"trimDuration","截取秒数 (0=全部)",0,86400,.1)}${numeric(segment,"gain","音量 (dB)",-40,18)}${numeric(segment,"fadeIn","淡入 (ms)",0,30000,100)}${numeric(segment,"fadeOut","淡出 (ms)",0,30000,100)}${repeat}</div>${segment.type === "beep" ? '<button data-action="use-built-in-cue">改用内置提示音</button>' : ""}`;
}
function beepPresetOptions(current) {
  return Object.entries(BEEP_PRESETS).map(([id, preset]) => `<option value="${html(id)}" ${id === current ? "selected" : ""}>${html(preset.label)}</option>`).join("");
}
function renderInspector() {
  const index = project.segments.findIndex(s => s.id === focusedId);
  const segment = project.segments[index];
  $("inspectorIndex").textContent = segment ? "SEG / " + String(index + 1).padStart(2, "0") : "";
  if (!segment) { $("inspectorContent").innerHTML = '<p class="empty-mini">选择段落后可调整参数。</p>'; return; }
  const next = project.segments[index + 1];
  const canMerge = next?.type === "speech" && matchesSegment(next, $("segmentSearch").value);
  $("inspectorContent").innerHTML = `<label class="title-field">段落名称<input data-field="title" maxlength="120" value="${html(segment.title)}"></label>${inspectorBody(segment)}
    <div class="inspector-actions">
      <button data-action="insert-after" title="在当前段落之后插入语音；在正文内按 Alt+Enter 也可插入">${icon("plus")}在下方插段</button>
      ${segment.type === "speech" ? `<button data-action="split" title="在正文中放置光标后拆分">${icon("split")}按光标拆段</button>
      <button data-action="merge-next" ${canMerge ? "" : "disabled"} title="${canMerge ? "合并下一段「" + html(next.title || "语音") + "」" : "需要紧邻且在列表中可见的下一语音段"}">合并下一段</button>` : ""}<button data-action="duplicate">复制</button><button data-action="up" ${index ? "" : "disabled"} aria-label="上移">↑</button><button data-action="down" ${index + 1 < project.segments.length ? "" : "disabled"} aria-label="下移">↓</button><button data-action="toggle">${segment.enabled ? "停用" : "启用"}</button><button class="delete" data-action="delete">删除</button></div>`;
}
function focusSegment(id, reveal = false) {
  if (reveal && $("segmentSearch").value) { $("segmentSearch").value = ""; renderSegments(); }
  if (focusedId !== id) {
    focusedId = id;
    for (const row of elements.segments.children) row.classList.toggle("focused", row.dataset.id === id);
    for (const clip of $("timeClips").children) if (clip.dataset.clip) clip.setAttribute("aria-pressed", String(clip.dataset.clip === id));
    renderInspector();
  }
  if (reveal) elements.segments.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
}

function updateBatchToolbar() {
  const validIds = new Set(project?.segments?.map((segment) => segment.id) || []);
  selectedSegmentIds = new Set([...selectedSegmentIds].filter((id) => validIds.has(id)));
  const count = selectedSegmentIds.size;
  $("batchSelectionText").textContent = count ? `已选择 ${count} 段` : "未选择段落";
  $("batchToolbar").classList.toggle("has-selection", count > 0);
  if (count > 0) {
    document.body.classList.add("batch-mode");
    $("batchMode").setAttribute("aria-pressed", "true");
  }
  for (const id of ["clearSegmentSelectionBtn", "batchEnableBtn", "batchDisableBtn", "batchApplyRecommendedBtn", "batchMoveTopBtn", "batchMoveBottomBtn", "batchDeleteBtn"]) $(id).disabled = count === 0;
}

function renderSegments() {
  if (!project) return;
  const validIds = new Set(project.segments.map((segment) => segment.id));
  selectedSegmentIds = new Set([...selectedSegmentIds].filter((id) => validIds.has(id)));
  const query = $("segmentSearch").value;
  const visible = project.segments.filter(s => matchesSegment(s, query));
  if (!visible.some(s => s.id === focusedId)) focusedId = visible[0]?.id || null;
  elements.segments.innerHTML = project.segments.map((segment, index) => matchesSegment(segment, query) ? segmentRow(segment, index) : "").join("");
  document.querySelector(".desk").classList.toggle("no-segments", !project.segments.length);
  $("timelineFold").hidden = !project.segments.length;
  $("emptyState").classList.toggle("hidden", project.segments.length > 0);
  $("searchEmpty").classList.toggle("hidden", !project.segments.length || visible.length > 0);
  $("segmentCount").textContent = query ? visible.length + " / " + project.segments.length : project.segments.length;
  renderInspector(); updateBatchToolbar(); updateEstimate();
}
function updateEstimate() {
  updateOutputSummary(project, client.info.provider);
  if (drawFrame) return;
  drawFrame = requestAnimationFrame(() => { drawFrame = 0; drawArrangement(project, voiceMap, focusedId); });
}
function findSegment(target) {
  const id = target.closest("[data-id]")?.dataset.id || (target.closest("#inspectorContent") ? focusedId : null);
  return project.segments.find(s => s.id === id);
}
function setProgress(percent, message, etaSeconds) {
  elements.progressFill.style.width = `${Math.max(0, Math.min(100, Number(percent) || 0))}%`; elements.progressText.textContent = message || "就绪";
  elements.progressText.title = message || "";
  elements.etaText.textContent = etaSeconds == null ? "" : `预计剩余：${formatDuration(etaSeconds)}`;
}
function setRenderBusy(busy) { renderBusy = busy; composer?.setBusy(busy); $("renderAllBtn").disabled = busy; $("previewAllBtn").disabled = busy; $("refreshVoicesBtn").disabled = busy; $("cancelRenderBtn").classList.toggle("hidden", !busy); }
function toast(message, type = "", duration = 3400) {
  const stack = $("toastStack");
  if (type === "success") stack.querySelector(".toast.success")?.remove();
  const node = document.createElement("div");
  node.className = `toast ${type}`; node.textContent = message;
  stack.appendChild(node); setTimeout(() => node.remove(),duration);
}

function stopPreview() {
  if (auditionVoice) { auditionVoice = ""; syncAuditionButtons(); }
  previewController?.abort();
  previewController = null;
  previewGeneration++;
  elements.player.pause();
  if (activeAudioUrl) {
    elements.player.removeAttribute("src");
    elements.player.load();
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  transport.clear();
}
function playBlob(blob, title = "试听播放器") {
  if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
  activeAudioUrl = URL.createObjectURL(blob);
  elements.player.src = activeAudioUrl;
  transport.setTrack(title, blob.type);
  elements.player.play().catch(() => {});
}

function offerOffline(error, action) {
  return /\b403\b/.test(error.message) && confirm("在线发声请求被拒绝（403）。本次改用普通话 / 英语离线机械音色" + action + "？工程中的角色设置将保留。");
}
async function requestPreview(settings, segment, voice, title) {
  if (renderBusy) return toast("当前正在合成整篇音频。", "warning");
  stopPreview();
  const generation = previewGeneration;
  previewController = new AbortController();
  transport.setLoading(true);
  try {
    setProgress(10, "正在生成试听 · " + title, null);
    let blob;
    try {
      blob = await client.preview({ settings }, segment, voice, previewController.signal);
    } catch (error) {
      if (generation !== previewGeneration || settings.speechMode === "offline" || !offerOffline(error, "试听")) throw error;
      title = "离线校听 · " + title;
      blob = await client.preview({ settings: { ...settings, speechMode: "offline" } }, segment, null, previewController.signal);
    }
    if (generation !== previewGeneration) return;
    playBlob(blob, title);
    setProgress(100, "试听已就绪 · " + title, null);
  } catch (error) {
    if (generation !== previewGeneration) return;
    setProgress(0, "试听失败", null);
    toast(error.message, "error", 7000);
  } finally {
    if (generation === previewGeneration) {
      previewController = null;
      transport.setLoading(false);
    }
  }
}
function previewSegment(segment) {
  if (segment.type === "silence") return toast("静音段可在完整预览中检查。", "warning");
  const voice = voiceMap.get(segment.voice || project.settings.defaultVoice);
  if (segment.type === "speech") {
    if (!String(segment.text || "").trim()) return toast("请先输入要试听的文字。", "warning");
    if (!voice && project.settings.speechMode !== "offline") return toast("请在「声音与角色」加载在线声音或选择离线校听。", "warning");
  }
  return requestPreview(project.settings, segment, voice, segment.title);
}

function validateProject(snapshot) {
  const active = snapshot.segments.filter((segment) => segment.enabled); if (!active.length) throw new Error("没有启用的段落");
  for (const segment of active) {
    if (segment.type === "speech" && !String(segment.text || "").trim()) throw new Error(`“${segment.title}”没有文字`);
    if (segment.type === "speech" && snapshot.settings.speechMode !== "offline" && !voiceMap.has(segment.voice || snapshot.settings.defaultVoice)) throw new Error(`“${segment.title}”没有有效声音`);
    if ((segment.type === "music" || (segment.type === "beep" && segment.mediaId)) && !segment.mediaId) throw new Error(`“${segment.title}”没有关联音频文件`);
  }
}

async function runWholeProject(purpose, draftSegments = null) {
  if (renderBusy) return;
  try {
    syncProjectSettingsFromUi(false);
    const snapshot = structuredClone(draftSegments ? { ...project, segments: draftSegments } : project);
    if (draftSegments) snapshot.settings.outputName = (project.name || "听力") + " · 草稿试听";
    validateProject(snapshot); stopPreview(); setRenderBusy(true);
    setProgress(1, draftSegments ? "正在生成草稿试听…" : purpose === "preview" ? "正在创建完整预览任务……" : "正在创建导出任务……", null);
    const generation = previewGeneration;
    const catalog = voices;
    try {
      await renderSnapshot(snapshot, catalog, purpose, generation);
    } catch (error) {
      if (generation !== previewGeneration || snapshot.settings.speechMode === "offline" || !offerOffline(error, purpose === "preview" ? "完整预览" : "导出整篇")) throw error;
      snapshot.settings.speechMode = "offline";
      snapshot.settings.outputName = (snapshot.settings.outputName || "音频") + "-离线校听";
      await renderSnapshot(snapshot, catalog, purpose, generation);
    }
  } catch (error) { setProgress(0, error.message, null); if (error.message !== "任务已取消") toast(error.message, "error", 7000); }
  finally { activeJobId = null; setRenderBusy(false); }
}
async function renderSnapshot(snapshot, catalog, purpose, generation) {
  const { jobId } = await client.startRender(snapshot, catalog, purpose); activeJobId = jobId;
  while (true) {
    const job = await client.getJob(jobId); setProgress(job.percent, job.message, job.etaSeconds);
    if (job.status === "done") {
      if (purpose === "preview") { const audio = await client.getJobAudio(jobId); if (generation === previewGeneration) playBlob(audio, job.filename); toast(job.renderCacheHit ? "完整预览已从整工程缓存秒开。" : `完整预览已生成${job.cacheHits ? `，缓存命中 ${job.cacheHits} 段` : ""}。`, "success"); }
      else { const saved = await client.saveJobToExportDirectory(jobId, job.filename); toast(saved.method === "directory" ? `音频已保存到“${saved.directoryName}”：${saved.filename}` : "音频已合成，正在弹出保存下载。", "success", 5200); }
      break;
    }
    if (job.status === "failed") throw new Error(job.error || job.message || "合成失败");
    if (job.status === "cancelled") throw new Error("任务已取消");
    await sleep(400);
  }
}
async function cancelRender() { if (!activeJobId) return; try { await client.cancelJob(activeJobId); setProgress(0, "正在取消任务……", null); } catch (error) { toast(error.message, "error"); } }

async function saveProjectFile() {
  syncProjectSettingsFromUi(false); const bytes = new TextEncoder().encode(JSON.stringify(project, null, 2)); const filename = `${safeFilename(project.name, "听力工程")}.mvsproj`;
  await saveBytes(bytes, filename, "application/json"); const tab = currentTab(); tab.dirty = false; tab.fileName = filename; renderTabs(); scheduleWorkspaceSave(); toast(`已保存：${filename}`, "success");
}

function openVoicePicker(kind, segmentId = null, forcedScope = null, castEntry = null) {
  if (!voices.length && !refreshingVoices) void refreshVoices({ quiet:true });
  voicePickerTarget = { kind, segmentId, castEntry };
  accentFilter = "any";
  $("advancedVoiceFilters").open = false;
  $("applySpeakerScope").checked = false;
  const target = kind === "segment" ? project.segments.find(s => s.id === segmentId) : null;
  const matching = target?.speaker ? project.segments.filter(s => s.type === "speech" && s.speaker === target.speaker).length : 0;
  $("speakerScopeWrap").hidden = matching < 2;
  $("speakerScopeLabel").textContent = matching > 1 ? `应用到「${target.speaker}」的全部 ${matching} 段` : "";
  $("voicePickerSearch").value = ""; $("voicePickerLanguage").value = "all"; $("voicePickerLocale").value = "all"; $("voicePickerGender").value = "all";
  populateLocaleSelect($("voicePickerLocale"));
  renderVoiceGroupSelects(); $("voicePickerScope").value = validVoiceGroupId(forcedScope || projectVoiceGroupId());
  $("voiceDialogSubtitle").textContent = kind === "cast" ? "为草稿中的「" + castEntry.label + "」选择声音" : kind === "default" ? "工程默认角色" : "当前语音段的朗读角色";
  const auditionText = castEntry?.unit?.text || target?.text || "";
  $("auditionLine").textContent = auditionText;
  $("auditionLine").hidden = !auditionText;
  $("auditionStatus").textContent = "";
  renderVoicePicker(); $("voiceDialog").showModal(); $("voicePickerSearch").focus();
}
function selectedVoiceNameForPicker() { if (!voicePickerTarget) return ""; if (voicePickerTarget.kind === "cast") return voicePickerTarget.castEntry.voice; if (voicePickerTarget.kind === "default") return project.settings.defaultVoice; return project.segments.find((item) => item.id === voicePickerTarget.segmentId)?.voice || project.settings.defaultVoice; }

function renderVoicePicker() {
  const scope = $("voicePickerScope").value; const list = filteredVoices({ scope }); const selected = selectedVoiceNameForPicker(); const group = voiceGroups.find((g) => g.id === scope);
  for (const button of $("accentFilters").children) button.setAttribute("aria-pressed",String(button.dataset.accent === accentFilter));
  const filters = ["voicePickerLanguage","voicePickerLocale","voicePickerGender"].map($).filter(el => el.value !== "all").map(el => el.selectedOptions[0].textContent);
  $("voiceFilterSummary").textContent = filters.length ? " · " + filters.join(" / ") : "";
  for (const button of document.querySelectorAll("[data-voice-scope]")) {
    button.setAttribute("aria-pressed", String(button.dataset.voiceScope === scope));
  }
  if (!voices.length) {
    $("voicePickerCount").textContent = refreshingVoices ? "正在加载声音…" : "暂时无法载入声音";
    $("voicePickerList").innerHTML = refreshingVoices ? "" : '<button type="button" data-reload-voices>重新加载声音</button>';
    return;
  }
  $("voicePickerCount").textContent = `${list.length} 个结果${group ? " · " + group.name : scope === "recent" ? " · 按最近使用排序" : ""}`;
  $("voicePickerList").innerHTML = list.length ? list.map(voice => {
    const id = html(voice.shortName);
    const name = html(voicePersonName(voice));
    const favorite = favorites.has(voice.shortName);
    const active = voice.shortName === selected;
    const gender = voice.gender === "Female" ? "女声" : voice.gender === "Male" ? "男声" : "";
    const subtitle = [localeLabel(voice.locale), gender].filter(Boolean).join(" · ");
    return `<div class="voice-row ${active ? "selected" : ""}">
      <button type="button" class="favorite-button ${favorite ? "active" : ""}" data-favorite="${id}" aria-label="${favorite ? "取消收藏" : "收藏"} ${name}" aria-pressed="${favorite}">${favorite ? "★" : "☆"}</button>
      <button type="button" class="voice-main" data-voice-select="${id}" title="${id}" aria-pressed="${active}"><strong>${name}${active ? '<span class="voice-current">已选</span>' : ""}</strong><small>${html(subtitle)}</small></button>
      <button type="button" class="voice-preview-button" data-voice-preview="${id}" aria-label="试听 ${name}">▷ 试听</button>
      ${group ? `<button type="button" class="group-toggle" data-group-toggle="${id}">移出当前组</button>` : ""}
    </div>`;
  }).join("") : `<div class="empty-mini">${scope === "favorite" && !favorites.size ? "还没有收藏。点击角色旁的星标即可收藏。" : scope === "recent" && !recents.length ? "所选的朗读角色会出现在这里。" : "没有匹配的角色。可以调整搜索词或筛选条件。"}</div>`;

  if (auditionVoice) syncAuditionButtons();
}

function syncAuditionButtons() {
  for (const button of $("voicePickerList").querySelectorAll("[data-voice-preview]")) {
    const active = button.dataset.voicePreview === auditionVoice;
    button.textContent = active ? "■ 停止" : "▷ 试听";
    button.setAttribute("aria-pressed",String(active));
    button.setAttribute("aria-label",(active ? "停止试听 " : "试听 ") + voicePersonName(voiceMap.get(button.dataset.voicePreview)));
  }
}
async function audition(shortName) {
  if (renderBusy) { $("auditionStatus").textContent = "正在合成音频，请稍后试听。"; return; }
  if (auditionVoice === shortName) { stopPreview(); $("auditionStatus").textContent = "已停止试听"; return; }
  const voice = voiceMap.get(shortName);
  if (!voice) return;
  const text = $("auditionLine").textContent.trim() || sampleTextForVoice(voice);
  const name = voicePersonName(voice);
  const segment = createSpeech({ text, voice:shortName, pauseAfter:0 });
  const pending = requestPreview(project.settings,segment,voice,name);
  const version = previewGeneration;
  auditionVoice = shortName; syncAuditionButtons();
  $("auditionStatus").textContent = "正在生成 · " + name;
  await pending;
  if (version !== previewGeneration || !$("voiceDialog").open) return;
  if (activeAudioUrl) $("auditionStatus").textContent = "正在试听 · " + name;
  else { auditionVoice = ""; syncAuditionButtons(); $("auditionStatus").textContent = $("progressText").textContent; }
}

function chooseVoice(shortName) {
  if (!voiceMap.has(shortName) || !voicePickerTarget) return;
  if (voicePickerTarget.kind === "cast") {
    $("voiceDialog").close();
    rememberRecentVoice(shortName); composer.assign(voicePickerTarget.segmentId, shortName);
    persistPreferences(); return;
  }
  if (voicePickerTarget.kind === "default") project.settings.defaultVoice = shortName;
  else { const segment = project.segments.find((item) => item.id === voicePickerTarget.segmentId); if (segment) {
    if (segment.speaker && $("applySpeakerScope").checked) {
      for (const s of project.segments) if (s.type === "speech" && s.speaker === segment.speaker) s.voice = shortName;
    } else segment.voice = shortName;
  } }
  rememberRecentVoice(shortName); composer.refresh(); markDirty(); persistPreferences(); updateVoiceSummary(); renderSegments(); $("voiceDialog").close();
}
function toggleFavorite(shortName) { favorites.has(shortName) ? favorites.delete(shortName) : favorites.add(shortName); persistPreferences(); updateVoiceSummary(); renderVoicePicker(); }
function toggleCurrentGroup(shortName) {
  const group = voiceGroups.find((item) => item.id === $("voicePickerScope").value); if (!group) return;
  group.voices.includes(shortName) ? group.voices = group.voices.filter((name) => name !== shortName) : group.voices.push(shortName);
  persistPreferences(); updateVoiceSummary(); renderVoicePicker();
}

async function openMediaLibrary(category, selectForSegmentId = null) {
  currentMediaCategory = category; $("mediaLibraryDialog").dataset.selectForSegmentId = selectForSegmentId || "";
  $("mediaLibraryTitle").textContent = category === "cue" ? "自定义提示音库" : "音乐素材库"; $("mediaLibraryUploadBtn").textContent = category === "cue" ? "上传提示音" : "上传音乐";
  await refreshMediaLibrary(); $("mediaLibraryDialog").showModal();
}
async function refreshMediaLibrary() {
  try {
    const { items } = await client.listMedia(currentMediaCategory); $("mediaLibraryCount").textContent = `${items.length} 个已保存素材`;
    $("mediaLibraryList").innerHTML = items.length ? items.map((item) => `<div class="media-library-row" data-media-id="${html(item.id)}"><div><strong>${html(item.filename)}</strong><small>${(item.size / 1024 / 1024).toFixed(1)} MB · ${new Date(item.createdAt).toLocaleString()}</small></div><audio controls preload="none" src="${html(client.mediaUrl(item.id))}"></audio><button type="button" data-media-add>加入工程</button><button type="button" class="delete" data-media-delete>删除</button></div>`).join("") : `<div class="empty-mini">还没有已保存素材，点击上传即可永久保存在便携目录。</div>`;
  } catch (error) { toast(error.message, "error"); }
}
function mediaItemToSegment(item, category) {
  if (category === "cue") return createBeep({ title: item.filename.replace(/\.[^.]+$/, ""), mediaId: item.id, fileName: item.filename, mime: item.mime, size: item.size, gain: 0 });
  return createMusic({ title: item.filename.replace(/\.[^.]+$/, ""), mediaId: item.id, fileName: item.filename, mime: item.mime, size: item.size });
}
async function uploadMedia(file, category) { if (!file) return; try { setProgress(5, `正在保存${category === "cue" ? "提示音" : "音乐"}……`, null); await client.uploadMedia(file, category); setProgress(100, "素材已保存", null); toast("素材已保存到便携目录。", "success"); await refreshMediaLibrary(); } catch (error) { toast(error.message, "error", 7000); } }



function applyTheme(theme, save = true) {
  const selected = ["studio", "office", "chrome", "graphite", "mint", "paper"].includes(theme) ? theme : "studio";
  document.body.dataset.theme = selected;
  document.documentElement.dataset.theme = selected;
  if ($("themeSelect")) $("themeSelect").value = selected;
  if (save && workspace?.preferences) { workspace.preferences.theme = selected; scheduleWorkspaceSave(); }
}

async function refreshExportDirectoryLabel() {
  try {
    const info = await client.getExportDirectoryInfo();
    $("exportDirectoryLabel").textContent = info.name || "未选择，将弹出保存下载";
    $("chooseExportDirBtn").disabled = !info.supported;
    $("clearExportDirBtn").disabled = !info.supported || !info.hasHandle;
  } catch (error) {
    $("exportDirectoryLabel").textContent = "目录读取失败，将使用保存下载";
    console.warn(error);
  }
}

function smartModeOptions() {
  return {
    mode: $("smartImportMode").value,
    alternateRoles: $("smartImportMode").value === "alternate",
    skipPureNumber: $("smartImportSkipNumbers").checked,
  };
}

function analyzeSmartImport() {
  smartImportUnits = parseListeningScript($("smartImportText").value, smartModeOptions());
  const speakers = new Set(smartImportUnits.map((unit) => unit.speaker));
  const characters = smartImportUnits.reduce((sum, unit) => sum + Array.from(unit.text).length, 0);
  $("smartImportSummary").textContent = smartImportUnits.length ? `识别结果：${smartImportUnits.length} 个语音段 · ${speakers.size} 个角色 · ${characters} 字` : "尚未识别到可导入内容";
  $("smartImportPreview").innerHTML = smartImportUnits.length ? smartImportUnits.map((unit, index) => {
    const text = Array.from(unit.text.replace(/\s+/g, " ")).slice(0, 110).join("");
    return `<div class="smart-preview-row"><span>${String(index + 1).padStart(2, "0")}</span><strong>${html(unit.speakerLabel || "旁白")}</strong><p>${html(text)}${Array.from(unit.text).length > 110 ? "…" : ""}</p></div>`;
  }).join("") : '<div class="empty-mini">请检查文本格式，或切换“无标签男女声交替 / 每行一段”。</div>';
  return smartImportUnits;
}

function detectScriptLanguage(text) {
  const source = String(text || "");
  const chinese = (source.match(/[\u3400-\u9fff]/g) || []).length;
  const latin = (source.match(/[A-Za-z]/g) || []).length;
  return chinese > latin * 0.18 ? "zh" : "en";
}

function stableHash(value) {
  let hash = 2166136261;
  for (const char of String(value || "")) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return hash >>> 0;
}

function preferredGenderForUnit(unit) {
  if (unit.speaker === "male" || unit.speaker === "speaker-a") return "Male";
  if (unit.speaker === "female" || unit.speaker === "speaker-b") return "Female";
  if (unit.speaker?.startsWith("named:")) return stableHash(unit.speaker) % 2 ? "Male" : "Female";
  const current = voiceMap.get(project.settings.defaultVoice);
  return current?.gender || "Female";
}

function chooseImportedVoice(unit, accent, assigned) {
  const language = detectScriptLanguage(unit.text);
  const key = `${unit.speaker}:${language}:${accent}`;
  if (assigned.has(key)) return assigned.get(key);
  const gender = preferredGenderForUnit(unit);
  const defaultVoice = voiceMap.get(project.settings.defaultVoice);
  const defaultLocale = defaultVoice?.locale || "";
  let desiredLocale = language === "zh" ? (/^(zh|yue)-/i.test(defaultLocale) ? defaultLocale : "zh-CN") : accent === "gb" ? "en-GB" : accent === "us" ? "en-US" : (/^en-/i.test(defaultLocale) ? defaultLocale : "en-US");
  const languagePrefix = language === "zh" ? /^(zh|yue)-/i : /^en-/i;
  const pool = voices.filter((voice) => languagePrefix.test(voice.locale || ""));
  const ranked = pool.map((voice) => {
    let score = 0;
    if (voice.locale === desiredLocale) score += 90;
    else if (String(voice.locale).split("-")[0] === desiredLocale.split("-")[0]) score += 30;
    if (voice.gender === gender) score += 45;
    if (/multilingual/i.test(voice.shortName)) score -= 4;
    if (/Ava|Aria|Jenny|Andrew|Brian|Sonia|Ryan|Xiaoxiao|Yunxi|Xiaoyi/i.test(voice.shortName)) score += 8;
    return { voice, score };
  }).sort((a, b) => b.score - a.score || voiceLabel(a.voice).localeCompare(voiceLabel(b.voice), "zh-CN"));
  const used = new Set(assigned.values());
  const distinct = ranked.filter(item => item.voice.locale === desiredLocale && item.voice.gender === gender && !used.has(item.voice.shortName));
  const poolByScore = distinct.length ? distinct : ranked;
  const candidates = poolByScore.filter(item => item.score === poolByScore[0]?.score).slice(0, 4);
  const selected = candidates.length ? candidates[stableHash(key) % candidates.length].voice.shortName : project.settings.defaultVoice;
  assigned.set(key, selected);
  return selected;
}

function importedPause(unit, preset) {
  if (preset === "none") return 0;
  if (preset === "compact") return unit.speaker === "narrator" ? 650 : 350;
  if (preset === "primary") return unit.speaker === "narrator" ? 1000 : 650;
  if (unit.itemStart) return 1300;
  return unit.speaker === "narrator" ? 950 : 480;
}

function importSmartScript() {
  const units = analyzeSmartImport();
  if (!units.length) return toast("没有可导入的语音内容。", "warning");

  const assigned = new Map();
  const accent = $("smartImportAccent").value;
  const pausePreset = $("smartImportPause").value;
  const counters = new Map();
  const created = units.map((unit) => {
    const label = unit.speakerLabel || "旁白";
    const count = (counters.get(label) || 0) + 1; counters.set(label, count);
    return createSpeech({
      title: `${label} ${count}`,
      speaker: label,
      text: unit.text,
      voice: chooseImportedVoice(unit, accent, assigned),
      pauseAfter: importedPause(unit, pausePreset),
    });
  });
  if ($("smartImportPosition").value === "replace") {
    if (project.segments.length && !confirm(`确定用识别出的 ${created.length} 个语音段替换当前全部脚本？`)) return;
    project.segments = created;
  } else project.segments.push(...created);
  markDirty(); renderSegments(); $("smartImportDialog").close();
  toast(voices.length ? `已导入 ${created.length} 段，为 ${assigned.size} 组角色匹配了声音。` : `已导入 ${created.length} 段，连网后可匹配角色，也可使用离线校听。`, "success", 5600);
}

function openSmartImport(initialText = "") {
  $("smartImportText").value = initialText || "";
  smartImportUnits = [];
  $("smartImportSummary").textContent = "尚未分析";
  $("smartImportPreview").innerHTML = '<div class="empty-mini">输入脚本后点击“分析预览”。</div>';
  $("smartImportDialog").showModal();
  if (initialText) analyzeSmartImport();
}

function finishSegmentEdit(segment, caret = 0) {
  focusedId = segment.id;
  $("segmentSearch").value = "";
  markDirty();
  renderSegments();
  focusSegment(segment.id, true);
  const field = elements.segments.querySelector(`[data-id="${CSS.escape(segment.id)}"] textarea`);
  if (field) {
    field.focus({ preventScroll: true });
    field.setSelectionRange(caret, caret);
  }
}

function addSegment(segment, index = project.segments.length) {
  project.segments.splice(index, 0, segment);
  finishSegmentEdit(segment);
}

function insertSpeechAfter(segment) {
  const index = project.segments.indexOf(segment);
  if (index < 0) return;
  const title = `语音段 ${project.segments.length + 1}`;
  const next = segment.type === "speech"
    ? { ...cloneSegment(segment), title, text: "", pauseBefore: 0, repeat: 1, enabled: true }
    : createSpeech({ title });
  addSegment(next, index + 1);
}


function bindEvents() {
  $("voiceDialog").addEventListener("close", () => { if (auditionVoice) stopPreview(); });
  elements.player.addEventListener("ended", () => {
    if (auditionVoice) { auditionVoice = ""; syncAuditionButtons(); $("auditionStatus").textContent = "试听结束"; }
  });
  $("openDemo").onclick = openDemo;
  $("renameProject").onclick = () => {
    $("manageProjectBtn").click();
    elements.projectName.focus(); elements.projectName.select();
  };
  composer = connectScriptComposer({
    tab: currentTab, save: scheduleWorkspaceSave,
    listen: segments => runWholeProject("preview",segments),
    suggest: (unit,assigned) => chooseImportedVoice(unit,"auto",assigned),
    nameFor: id => voiceMap.has(id) ? voicePersonName(voiceMap.get(id)) : id,
    pick: (key,entry) => openVoicePicker("cast",key,"all",entry),
    append: (segments,position) => {
      const index = project.segments.findIndex(s => s.id === focusedId);
      const at = position === "after" && index >= 0 ? index + 1 : project.segments.length;
      project.segments = project.segments.slice(0,at).concat(segments,project.segments.slice(at));
      focusedId = segments[0].id; $("segmentSearch").value = "";
      markDirty(); renderSegments(); focusSegment(focusedId,true);
      toast("已加入 " + segments.length + " 个语音段。","success");
    }
  });
  $("accentFilters").replaceChildren(...accents.map(([id,label]) => {
    const b = document.createElement("button"); b.type = "button"; b.dataset.accent = id; b.textContent = label;
    b.onclick = () => { accentFilter = id; $("voicePickerLanguage").value = "all"; populateLocaleSelect($("voicePickerLocale")); renderVoicePicker(); }; return b;
  }));
  $("voicePickerLanguage").addEventListener("change", () => { accentFilter = "any"; populateLocaleSelect($("voicePickerLocale"),$("voicePickerLocale").value); });
  loadIcons();
  configureStudioView(() => workspace.preferences, scheduleWorkspaceSave);
  drawArrangement = makeArrangement($("timeClips"), $("timeRuler"), id => focusSegment(id, true));
  $("undoBtn").onclick = () => restoreEdit(-1);
  $("redoBtn").onclick = () => restoreEdit(1);
  $("segmentSearch").oninput = () => { selectedSegmentIds.clear(); renderSegments(); };
  $("batchMode").onclick = () => {
    const enabled = document.body.classList.toggle("batch-mode");
    $("batchMode").setAttribute("aria-pressed", String(enabled));
    if (!enabled) { selectedSegmentIds.clear(); renderSegments(); }
  };
  $("clearSearch").onclick = () => { $("segmentSearch").value = ""; renderSegments(); $("segmentSearch").focus(); };
  $("speechMode").onchange = () => {
    syncProjectSettingsFromUi(); renderInspector(); updateOutputSummary(project, client.info.provider);
    if (!renderBusy) setProgress(0, project.settings.speechMode === "offline" ? "就绪 · 离线校听" : "就绪 · 在线自然语音", null);
    if (project.settings.speechMode === "online" && !voices.length) void refreshVoices({quiet:true});
    toast(project.settings.speechMode === "offline" ? "本工程将使用离线机械音色试听和导出。" : "本工程已切换到在线自然语音。", "success");
  };
  $("quickImport").onclick = () => openSmartImport();
  $("insertMenu").addEventListener("click", e => { if (e.target.closest("button")) $("insertMenu").open = false; });
  const openSettings = key => {
    const panels = document.querySelectorAll("[data-panel]");
    for (const panel of panels) panel.classList.toggle("active", panel.dataset.panel === key);
    $("settingsHeading").textContent = { project: "工程管理", voice: "声音与角色", media: "音频素材", import: "导入脚本", output: "输出设置" }[key];
    $("settingsDialog").showModal();
  };
  $("projectSwitch").onchange = e => switchTab(e.target.value);
  $("manageProjectBtn").onclick = () => openSettings("project");
  $("closeSettings").onclick = () => $("settingsDialog").close();
  $("editorNav").onclick = () => document.querySelector(".shell").scrollTo({ top: 0, behavior: "smooth" });
  $("themeSelect").addEventListener("change", () => applyTheme($("themeSelect").value));
  $("chooseExportDirBtn").addEventListener("click", async () => { try { const info = await client.chooseExportDirectory(); $("exportDirectoryLabel").textContent = info.name; $("clearExportDirBtn").disabled = false; toast(`已选择导出目录：${info.name}`, "success"); } catch (error) { if (error.name !== "AbortError") toast(error.message, "warning", 6000); } });
  $("clearExportDirBtn").addEventListener("click", async () => { await client.forgetExportDirectory(); await refreshExportDirectoryLabel(); toast("已清除固定导出目录，之后将弹出保存下载。", "success"); });
  $("ribbonTabs").addEventListener("click", e => { const button = e.target.closest("[data-ribbon]"); if (button) openSettings(button.dataset.ribbon); });
  $("projectTabs").addEventListener("click", (event) => { const tab = event.target.closest(".project-tab"); if (!tab) return; event.target.dataset.tabAction === "close" ? closeProjectTab(tab.dataset.tabId) : switchTab(tab.dataset.tabId); });
  $("newProjectBtn").addEventListener("click", createProjectTab); $("newTabBtn").addEventListener("click", createProjectTab);
  [elements.projectName, elements.outputName, elements.quality, elements.concurrency, elements.format, elements.bitrate, elements.leading, elements.trailing, elements.normalize].forEach((control) => control.addEventListener("change", () => { syncProjectSettingsFromUi(); elements.bitrate.disabled = elements.format.value !== "mp3"; renderTabs(); updateEstimate(); }));
  elements.projectName.addEventListener("input", () => { project.name = elements.projectName.value; markDirty("projectName"); });
  $("refreshVoicesBtn").addEventListener("click", () => refreshVoices()); $("defaultVoiceBtn").addEventListener("click", () => openVoicePicker("default"));
  $("previewDefaultVoiceBtn").addEventListener("click", () => previewVoice(project.settings.defaultVoice));
  $("autoAssignVoicesBtn").addEventListener("click", () => autoAssignProjectVoices());
  $("activeVoiceGroup").addEventListener("change", () => { project.settings.defaultVoiceGroup = validVoiceGroupId($("activeVoiceGroup").value); activeVoiceGroupId = project.settings.defaultVoiceGroup; markDirty(); persistPreferences(); updateVoiceSummary(); renderSegments(); });
  $("manageVoiceGroupsBtn").addEventListener("click", () => { renderVoiceGroupsDialog(); $("voiceGroupsDialog").showModal(); });
  $("createVoiceGroupBtn").addEventListener("click", () => { const name = $("newVoiceGroupName").value.trim(); if (!name) return toast("请输入角色组名称。", "warning"); const group = { id: uid(), name, voices: [] }; voiceGroups.push(group); project.settings.defaultVoiceGroup = group.id; activeVoiceGroupId = group.id; $("newVoiceGroupName").value = ""; markDirty(); persistPreferences(); renderVoiceGroupSelects(); renderVoiceGroupsDialog(); updateVoiceSummary(); });
  $("voiceGroupsList").addEventListener("change", (event) => { const row = event.target.closest("[data-group-id]"); if (!row || !event.target.matches("[data-group-name]")) return; const group = voiceGroups.find((g) => g.id === row.dataset.groupId); if (group) { group.name = event.target.value.trim() || "未命名角色组"; persistPreferences(); renderVoiceGroupsDialog(); } });
  $("voiceGroupsList").addEventListener("click", (event) => { const row = event.target.closest("[data-group-id]"); if (!row) return; const id = row.dataset.groupId; if (event.target.matches("[data-group-delete]")) { const group = voiceGroups.find((g) => g.id === id); if (confirm(`删除角色组“${group?.name}”？角色本身不会删除。`)) { voiceGroups = voiceGroups.filter((g) => g.id !== id); for (const tab of workspace.tabs) if (tab.project.settings.defaultVoiceGroup === id) tab.project.settings.defaultVoiceGroup = "all"; if (activeVoiceGroupId === id) activeVoiceGroupId = "all"; persistPreferences(); renderVoiceGroupSelects(); renderVoiceGroupsDialog(); updateVoiceSummary(); renderSegments(); } } else if (event.target.matches("[data-group-open]")) { project.settings.defaultVoiceGroup = id; activeVoiceGroupId = id; markDirty(); persistPreferences(); renderVoiceGroupSelects(); $("voiceGroupsDialog").close(); openVoicePicker("default", null, id); } });

  $("addSpeechBtn").addEventListener("click", () => addSegment(createSpeech({ title: `语音段 ${project.segments.length + 1}` })));
  $("addSilenceBtn").addEventListener("click", () => addSegment(createSilence())); $("addBeepBtn").addEventListener("click", () => addSegment(createBeep())); $("addMusicBtn").addEventListener("click", () => openMediaLibrary("music")); $("emptyAddBtn").addEventListener("click", () => addSegment(createSpeech({ title: "语音段 1" })));
  $("selectAllSegmentsBtn").addEventListener("click", () => { selectedSegmentIds = new Set(project.segments.filter(s => matchesSegment(s, $("segmentSearch").value)).map(s => s.id)); renderSegments(); });
  $("invertSegmentsBtn").addEventListener("click", () => { selectedSegmentIds = new Set(project.segments.filter(s => matchesSegment(s, $("segmentSearch").value) && !selectedSegmentIds.has(s.id)).map(s => s.id)); renderSegments(); });
  $("clearSegmentSelectionBtn").addEventListener("click", () => { selectedSegmentIds.clear(); renderSegments(); });
  $("batchEnableBtn").addEventListener("click", () => { for (const segment of project.segments) if (selectedSegmentIds.has(segment.id)) segment.enabled = true; markDirty(); renderSegments(); });
  $("batchDisableBtn").addEventListener("click", () => { for (const segment of project.segments) if (selectedSegmentIds.has(segment.id)) segment.enabled = false; markDirty(); renderSegments(); });
  $("batchApplyRecommendedBtn").addEventListener("click", () => autoAssignProjectVoices(selectedSegmentIds));
  $("batchMoveTopBtn").addEventListener("click", () => { const selected = project.segments.filter((segment) => selectedSegmentIds.has(segment.id)); project.segments = [...selected, ...project.segments.filter((segment) => !selectedSegmentIds.has(segment.id))]; markDirty(); renderSegments(); });
  $("batchMoveBottomBtn").addEventListener("click", () => { const selected = project.segments.filter((segment) => selectedSegmentIds.has(segment.id)); project.segments = [...project.segments.filter((segment) => !selectedSegmentIds.has(segment.id)), ...selected]; markDirty(); renderSegments(); });
  $("batchDeleteBtn").addEventListener("click", () => { if (!selectedSegmentIds.size || !confirm(`确定删除选中的 ${selectedSegmentIds.size} 个段落？`)) return; project.segments = project.segments.filter((segment) => !selectedSegmentIds.has(segment.id)); selectedSegmentIds.clear(); markDirty(); renderSegments(); });

  elements.segments.addEventListener("keydown", event => {
    if (event.key !== "Enter" || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || !event.target.matches("textarea[data-field=text]")) return;
    event.preventDefault();
    if (!event.repeat) insertSpeechAfter(findSegment(event.target));
  });
  elements.segments.addEventListener("focusin", e => { const segment = findSegment(e.target); if (segment) focusSegment(segment.id); });
  const desk = document.querySelector(".desk");
  desk.addEventListener("input", event => {
    const control = event.target;
    const segment = findSegment(control), field = control.dataset.field;
    if (!segment || !field || field === "pattern") return;
    const numeric = ["number", "range"].includes(control.type);
    segment[field] = numeric ? numberValue(control.value) : control.value;
    if (control.type === "range") {
      const unit = field === "pitch" ? " Hz" : "%";
      control.closest("label").querySelector("output").textContent = (segment[field] > 0 ? "+" : "") + segment[field] + unit;
      control.style.setProperty("--fill", 100 * (segment[field] - Number(control.min)) / (control.max - control.min) + "%");
    }
    const card = elements.segments.querySelector(`[data-id="${CSS.escape(segment.id)}"]`);
    if (field === "text") {
      card.querySelector("[data-chars]").textContent = Array.from(control.value).length;
      updateSegmentRecommendation($("inspectorContent"), segment);
    }
    if (field === "title") card.querySelector(".card-title").textContent = control.value || typeNames[segment.type];
    if (field === "speaker") card.querySelector(".type-chip").innerHTML = icon("mic") + html(control.value || "朗读");
    markDirty(segment.id + "/" + field); updateEstimate(); scheduleLanguageSummary();
  });
  desk.addEventListener("focusout", e => { if (project && e.target.dataset.field) historyForTab().group = null; });
  desk.addEventListener("change", (event) => {
    const segment = findSegment(event.target); if (!segment) return;
    if (event.target.matches("[data-select-segment]")) { event.target.checked ? selectedSegmentIds.add(segment.id) : selectedSegmentIds.delete(segment.id); event.target.closest(".segment-card")?.classList.toggle("batch-selected", event.target.checked); updateBatchToolbar(); return; }
    const control = event.target, field = control.dataset.field;
    if (control.type === "number") {
      const value = Math.max(Number(control.min), Math.min(Number(control.max), numberValue(control.value)));
      segment[field] = value; control.value = value;
      if (field === "repeat") {
        const stat = elements.segments.querySelector(`[data-id="${CSS.escape(segment.id)}"] .card-stat`);
        if (stat?.lastChild) stat.lastChild.textContent = (segment.type === "speech" ? " 字符 · " : "") + value + " 次";
      }
      markDirty(segment.id + "/" + field); updateEstimate(); return;
    }
    if (field !== "pattern") return; const preset = BEEP_PRESETS[event.target.value]; segment.pattern = event.target.value; segment.duration = preset.defaultDuration; segment.frequency = preset.defaultFrequency; markDirty(); renderSegments();
  });
  desk.addEventListener("toggle", (event) => { const details = event.target.closest("details.advanced-box"); if (!details) return; const segment = findSegment(details); if (segment) { segment.advancedOpen = details.open; scheduleWorkspaceSave(); } }, true);
  desk.addEventListener("click", (event) => {
    const action = event.target.closest("button[data-action]")?.dataset.action; if (!action) return; const segment = findSegment(event.target); const index = project.segments.indexOf(segment); if (!segment || index < 0) return;
    focusSegment(segment.id);
    if (action === "engine") { document.querySelector('[data-ribbon="voice"]').click(); return; }
    if (action === "inspect") { if (window.innerWidth < 900) document.querySelector(".inspector").scrollIntoView({block:"nearest"}); return; }
    if (action === "insert-after") { insertSpeechAfter(segment); return; }
    if (action === "merge-next") {
      const next = project.segments[index + 1];
      const merge = mergeSpeechPair(segment, next);
      if (!merge || !matchesSegment(next, $("segmentSearch").value)) return;
      if (merge.changes.length) {
        const message = [`将「${next.title}」并入「${segment.title}」？`, ...merge.changes].join("\n");
        if (!confirm(message)) return;
      }
      project.segments.splice(index, 2, merge.segment);
      finishSegmentEdit(merge.segment, merge.caret);
      return;
    }
    if (action === "split") {
      const field = elements.segments.querySelector(`[data-id="${CSS.escape(segment.id)}"] textarea`);
      const pair = splitSpeechAt(segment, field?.selectionStart);
      if (!pair) { field?.focus(); return toast("先在需要分开的两段文字之间放置光标。", "warning"); }
      project.segments.splice(index, 1, ...pair);
      finishSegmentEdit(pair[1]); return;
    }
    if (action === "preview") return previewSegment(segment); if (action === "pick-voice") return openVoicePicker("segment", segment.id); if (action === "apply-recommended") { if (applyRecommendedVoice(segment)) { markDirty(); persistPreferences(); renderSegments(); updateVoiceSummary(); } return; } if (action === "choose-cue") return openMediaLibrary("cue", segment.id); if (action === "choose-music") return openMediaLibrary("music", segment.id);
    if (action === "use-built-in-cue") { Object.assign(segment, { mediaId: "", fileName: "", pattern: "classic", duration: 420, frequency: 880, gain: -12 }); markDirty(); return renderSegments(); }
    if (action === "duplicate") project.segments.splice(index + 1, 0, cloneSegment(segment)); else if (action === "up" && index > 0) [project.segments[index - 1], project.segments[index]] = [project.segments[index], project.segments[index - 1]]; else if (action === "down" && index < project.segments.length - 1) [project.segments[index + 1], project.segments[index]] = [project.segments[index], project.segments[index + 1]]; else if (action === "toggle") segment.enabled = !segment.enabled; else if (action === "delete") project.segments.splice(index, 1); markDirty(); renderSegments();
  });
  elements.segments.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest("[data-drag-handle]");
    if (!handle || event.button !== 0) return;
    const card = handle.closest(".segment-card"); if (!card) return;
    event.preventDefault();
    const sourceId = card.dataset.id;
    const movingIds = selectedSegmentIds.has(sourceId) ? project.segments.filter((item) => selectedSegmentIds.has(item.id)).map((item) => item.id) : [sourceId];
    pointerDragState = { pointerId: event.pointerId, handle, sourceId, movingIds, targetId: null, before: true };
    handle.setPointerCapture?.(event.pointerId);
    document.body.classList.add("segment-sort-active");
    for (const movingId of movingIds) document.querySelector(`.segment-card[data-id="${CSS.escape(movingId)}"]`)?.classList.add("dragging");
  });
  elements.segments.addEventListener("pointermove", (event) => {
    const state = pointerDragState; if (!state || state.pointerId !== event.pointerId) return;
    event.preventDefault();
    const scroller = document.querySelector(".shell");
    const bounds = scroller.getBoundingClientRect();
    if (event.clientY < bounds.top + 50) scroller.scrollBy(0, -18);
    else if (event.clientY > bounds.bottom - 50) scroller.scrollBy(0, 18);
    document.querySelectorAll(".segment-card.drop-before,.segment-card.drop-after").forEach((card) => card.classList.remove("drop-before", "drop-after"));
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest?.(".segment-card");
    if (!target || state.movingIds.includes(target.dataset.id)) { state.targetId = null; return; }
    state.targetId = target.dataset.id;
    state.before = event.clientY < target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
    target.classList.add(state.before ? "drop-before" : "drop-after");
  });
  const finishPointerSort = (event, cancelled = false) => {
    const state = pointerDragState; if (!state || state.pointerId !== event.pointerId) return;
    try { state.handle.releasePointerCapture?.(event.pointerId); } catch { /* already released */ }
    document.body.classList.remove("segment-sort-active");
    document.querySelectorAll(".segment-card").forEach((card) => card.classList.remove("dragging", "drop-before", "drop-after"));
    pointerDragState = null;
    if (cancelled || !state.targetId || state.movingIds.includes(state.targetId)) return;
    const moving = project.segments.filter((item) => state.movingIds.includes(item.id));
    const remaining = project.segments.filter((item) => !state.movingIds.includes(item.id));
    let insertAt = remaining.findIndex((item) => item.id === state.targetId); if (insertAt < 0) return;
    if (!state.before) insertAt += 1;
    remaining.splice(insertAt, 0, ...moving); project.segments = remaining;
    markDirty(); renderSegments(); toast(`已移动 ${moving.length} 个段落。`, "success");
  };
  elements.segments.addEventListener("pointerup", (event) => finishPointerSort(event));
  elements.segments.addEventListener("pointercancel", (event) => finishPointerSort(event, true));

  for (const button of document.querySelectorAll("[data-voice-scope]")) {
    button.addEventListener("click", () => {
      $("voicePickerScope").value = button.dataset.voiceScope;
      renderVoicePicker();
    });
  }
  [$("voicePickerSearch"), $("voicePickerLanguage"), $("voicePickerLocale"), $("voicePickerGender"), $("voicePickerScope")].forEach((control) => control.addEventListener(control.tagName === "INPUT" ? "input" : "change", renderVoicePicker));
  $("voicePickerList").addEventListener("click", (event) => { if (event.target.closest("[data-reload-voices]")) { void refreshVoices({ quiet:true }); renderVoicePicker(); return; } const fav = event.target.closest("[data-favorite]"); if (fav) return toggleFavorite(fav.dataset.favorite); const preview = event.target.closest("[data-voice-preview]"); if (preview) return audition(preview.dataset.voicePreview); const group = event.target.closest("[data-group-toggle]"); if (group) return toggleCurrentGroup(group.dataset.groupToggle); const select = event.target.closest("[data-voice-select]"); if (select) chooseVoice(select.dataset.voiceSelect); });

  $("openCueLibraryBtn").addEventListener("click", () => openMediaLibrary("cue")); $("openMusicLibraryBtn").addEventListener("click", () => openMediaLibrary("music"));
  $("uploadCueBtn").addEventListener("click", () => { pendingMediaCategory = "cue"; $("mediaFileInput").click(); }); $("uploadMusicBtn").addEventListener("click", () => { pendingMediaCategory = "music"; $("mediaFileInput").click(); });
  $("mediaLibraryUploadBtn").addEventListener("click", () => { pendingMediaCategory = currentMediaCategory; $("mediaFileInput").click(); });
  $("mediaFileInput").addEventListener("change", async (event) => { const file = event.target.files[0]; event.target.value = ""; await uploadMedia(file, pendingMediaCategory); });
  $("mediaLibraryList").addEventListener("click", async (event) => { const row = event.target.closest("[data-media-id]"); if (!row) return; const id = row.dataset.mediaId; const { items } = await client.listMedia(currentMediaCategory); const item = items.find((x) => x.id === id); if (!item) return;
    if (event.target.matches("[data-media-delete]")) { if (confirm(`永久删除“${item.filename}”？已引用它的工程段将失效。`)) { await client.deleteMedia(id); await refreshMediaLibrary(); toast("素材已删除。", "success"); } }
    else if (event.target.matches("[data-media-add]")) { const targetId = $("mediaLibraryDialog").dataset.selectForSegmentId; if (targetId) { const segment = project.segments.find((x) => x.id === targetId); if (segment) Object.assign(segment, mediaItemToSegment(item, currentMediaCategory), { id: segment.id, title: segment.title || item.filename }); } else addSegment(mediaItemToSegment(item, currentMediaCategory)); markDirty(); renderSegments(); $("mediaLibraryDialog").close(); toast("素材已加入工程。", "success"); }
  });

  $("smartImportBtn").addEventListener("click", () => openSmartImport());
  $("analyzeSmartImportBtn").addEventListener("click", analyzeSmartImport);
  $("confirmSmartImportBtn").addEventListener("click", importSmartScript);
  $("smartImportMode").addEventListener("change", () => { if ($("smartImportText").value.trim()) analyzeSmartImport(); });
  $("documentSmartImportBtn").addEventListener("click", () => { const text = $("documentPreview").value; if (!text.trim()) return toast("文档中没有可识别文字。", "warning"); $("documentDialog").close(); openSmartImport(text); });
  $("documentImportBtn").addEventListener("click", () => $("documentFileInput").click());
  $("documentFileInput").addEventListener("change", async (event) => { const file = event.target.files[0]; event.target.value = ""; if (!file) return; try { $("documentDialog").showModal(); $("documentMeta").textContent = `正在解析 ${file.name}……`; $("documentPreview").value = ""; documentSource = await client.extractDocument(file); $("documentMeta").textContent = `${documentSource.filename} · ${documentSource.characters.toLocaleString()} 个字符`; $("documentPreview").value = documentSource.text; } catch (error) { $("documentDialog").close(); toast(error.message, "error", 8000); } });
  $("confirmDocumentImportBtn").addEventListener("click", () => { const text = $("documentPreview").value; const parts = splitTextIntoCount(text, numberValue($("documentSegmentCount").value, 10)); if (!parts.length) return toast("没有可导入文字。", "warning"); const pause = Math.max(0, numberValue($("documentPause").value, 800)); const created = parts.map((part, index) => createSpeech({ title: `${documentSource?.filename?.replace(/\.[^.]+$/, "") || "文档"} ${index + 1}`, text: part, pauseAfter: pause })); if ($("documentReplaceExisting").checked) project.segments = created; else project.segments.push(...created); markDirty(); renderSegments(); $("documentDialog").close(); toast(`已生成 ${created.length} 个语音段。`, "success"); });

  $("bulkImportBtn").addEventListener("click", () => $("bulkDialog").showModal()); $("splitMode").addEventListener("change", () => $("customDelimiterWrap").classList.toggle("hidden", $("splitMode").value !== "custom"));
  $("confirmBulkBtn").addEventListener("click", () => { const parts = splitImportedText($("bulkText").value, $("splitMode").value, $("customDelimiter").value); if (!parts.length) return toast("没有可导入文字。", "warning"); const pause = Math.max(0, numberValue($("bulkPause").value, 800)); const created = parts.map((text, index) => createSpeech({ title: `导入段 ${index + 1}`, text, pauseAfter: pause })); if ($("replaceExisting").checked) project.segments = created; else project.segments.push(...created); $("bulkDialog").close(); $("bulkText").value = ""; markDirty(); renderSegments(); toast(`已导入 ${created.length} 段。`, "success"); });
  $("examPresetBtn").addEventListener("click", () => $("presetDialog").showModal()); $("confirmPresetBtn").addEventListener("click", () => { const preset = buildExamPreset($("examType").value, Math.max(1, numberValue($("sectionCount").value, 3)), Math.max(1, numberValue($("sectionRepeat").value, 2)), $("includeBeep").checked); project.segments.push(...preset); $("presetDialog").close(); markDirty(); renderSegments(); toast(`已插入 ${preset.length} 个模板段。`, "success"); });

  $("saveProjectBtn").addEventListener("click", () => saveProjectFile().catch((error) => toast(error.message, "error"))); $("openProjectBtn").addEventListener("click", () => $("projectFileInput").click());
  $("projectFileInput").addEventListener("change", async (event) => { for (const file of [...event.target.files]) { try { if (workspace.tabs.length >= 20) throw new Error("最多同时打开 20 个工程"); const imported = migrateProject(JSON.parse(await file.text())); const tab = makeTab(imported, { dirty: false, fileName: file.name }); workspace.tabs.push(tab); workspace.activeTabId = tab.id; project = tab.project; selectedSegmentIds.clear(); toast(`已打开工程：${file.name}`, "success"); } catch (error) { toast(`无法打开 ${file.name}：${error.message}`, "error", 6500); } } event.target.value = ""; syncUiFromProject(); renderTabs(); scheduleWorkspaceSave(); });
  $("helpBtn").addEventListener("click", () => $("helpDialog").showModal()); $("stopAudioBtn").addEventListener("click", () => { stopPreview(); if (!renderBusy) setProgress(0, "试听已停止", null); }); $("previewAllBtn").addEventListener("click", () => runWholeProject("preview")); $("renderAllBtn").addEventListener("click", () => runWholeProject("export")); $("cancelRenderBtn").addEventListener("click", cancelRender);
  document.addEventListener("keydown", (event) => {
    if (!project || event.isComposing || document.querySelector("dialog[open]") || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === "f") { event.preventDefault(); $("segmentSearch").focus(); $("segmentSearch").select(); return; }
    if ((key === "z" || key === "y") && !event.target.closest("#segmentSearch,#draftText")) {
      event.preventDefault(); restoreEdit(key === "y" || event.shiftKey ? 1 : -1); return;
    }
 if (event.key.toLowerCase() === "s") { event.preventDefault(); saveProjectFile().catch((error) => toast(error.message, "error")); } else if (event.key.toLowerCase() === "n") { event.preventDefault(); createProjectTab(); } else if (event.key.toLowerCase() === "o") { event.preventDefault(); $("projectFileInput").click(); } else if (event.key === "Enter" && event.shiftKey) { event.preventDefault(); runWholeProject("export"); } else if (event.key === "Enter") { event.preventDefault(); runWholeProject("preview"); } });
}

function populateHelp() {
  $("helpBody").innerHTML = `<h3>听力编稿</h3><p>在「听力对话」中一行写一轮，可以标注 A、B 或姓名；未署名的独立对白按男女声交替。「文章朗读」按空行分段。点说话人按钮即可一次为多句配音。在草稿框内按 Ctrl+Enter 将整批内容加入脚本。编稿设置可选择留白、跟读和插入位置。</p><h3>编辑与编排</h3><p>点击时间轨可定位段落。轨道宽度按预计时长分配，节奏图用于浏览脚本。点选卡片后可在右侧调整音色、语速、音调、音量、停顿与重复次数。把光标放在正文中间，点击「按光标拆段」。正文内按 Alt+Enter，可在本段下方插入新段并继续输入。相邻语音可合并，合并会保留本段的朗读参数和两侧的外部停顿。</p>
  <h3>多选与查找</h3><p>勾选卡片后可批量移动、停用或删除。拖动 ⠿ 调整顺序。Ctrl+F 查找标题、说话人或正文，搜索中的全选只选中匹配段落。每个工程独立支持 Ctrl+Z 撤销、Ctrl+Shift+Z 重做。</p>
  <h3>在线配音与离线校听</h3><p>在「声音与角色」选择本工程的合成模式。在线模式使用微软 Edge 自然语音，需要联网。离线模式使用 eSpeak NG 的普通话或英语机械音色，可在无网络时试听和导出。切换回在线模式可继续使用原先的角色分配。</p>
  <h3>导入与保存</h3><p>支持智能粘贴、DOC、DOCX 和 TXT，可按说话人或段落拆分。便携目录中的 UserData 保存工程、素材、角色组和缓存。Ctrl+S 可另存 .mvsproj 工程。</p>
  <h3>预览与导出</h3><p>Ctrl+Enter 生成完整预览，Ctrl+Shift+Enter 导出。可在「输出设置」选择 MP3 / WAV、码率、响度和导出目录。成品会复用缓存，选定目录下重名文件会自动编号。</p>`;
}

async function init() {
  populateHelp(); client = await detectPlatformClient();
  if (client.info.provider === "azure") $("speechMode").options[0].textContent = "在线自然语音 · Azure Speech"; $("platformLabel").textContent = `Windows · v${client.info.version}`;
  await loadWorkspace(); project = currentTab().project; bindEvents(); applyTheme(workspace.preferences.theme || "studio", false); renderVoiceGroupSelects(); syncUiFromProject(); renderTabs(); await refreshExportDirectoryLabel();
  if (project.settings.speechMode === "offline") setProgress(0, "就绪 · 离线校听", null);
  else await refreshVoices({ quiet: true });
  scheduleWorkspaceSave();
}

init().catch((error) => { setProgress(0, `初始化失败：${error.message}`, null); toast(error.message, "error", 10000); });
