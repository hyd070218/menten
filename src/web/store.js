import { api } from "./api.js";
import { migrateProject, newProject, createSpeech, DEFAULT_SETTINGS, roleTone } from "../shared/project.js";
import { ProjectHistory } from "../shared/editing.js";
import { voicePersonName } from "../shared/voices.js";
import { debounce } from "./dom.js";
import { getVoice, suggestVoice, languageOf } from "./voice-model.js";

export const SPEAKER_COLORS = ["#c96442", "#4f6d8f", "#6b7f45", "#8a5a83", "#b8862d", "#3f7e7a", "#a0524f", "#5a6b9a"];
const WORKSPACE_SCHEMA = "microsoft-voice-studio/workspace-v3";

class History extends ProjectHistory {
  snapshot({ name, settings, segments, cast }) { return JSON.stringify({ name, settings, segments, cast }); }
}

const listeners = new Map();
export function on(event, fn) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return () => listeners.get(event).delete(fn); }
export function emit(event, detail) { for (const fn of listeners.get(event) || []) fn(detail); }

export const state = {
  info: null,
  tabs: [],
  activeId: "",
  prefs: {
    favorites: [], recents: [], voiceGroups: [], activeVoiceGroupId: "",
    theme: "light", editorFontSize: 17, scriptFont: "serif",
    exportDirectory: "", exportSubtitles: false, exportTranscript: false, sidebarHidden: false, inspectorHidden: false, inspectorWidth: 0, editorWidth: "wide", follow: true, speed: 1,
    defaultCue: "lib:ding-dong-soft", favoriteMedia: [], latinFont: "", cjkFont: "",
    recentCues: [], recentMusic: [], insertPlace: "after", exportPreset: "high",
    guideSeen: false, toursDone: [],
  },
  saveState: "saved",
  // Someone who used an earlier version (a workspace was saved before): offered the guide once, not shown it.
  returning: false,
};

export const tab = () => state.tabs.find((item) => item.id === state.activeId) || state.tabs[0];
export const project = () => tab()?.project;
const uid = () => globalThis.crypto?.randomUUID?.() || `t-${Date.now()}-${Math.random().toString(36).slice(2)}`;

// ---- cast --------------------------------------------------------------------------------
export const NARRATOR = "旁白";
function voiceNameFromShort(shortName) {
  const voice = getVoice(shortName) || { shortName, locale: String(shortName).split("-").slice(0, 2).join("-") };
  return voicePersonName(voice).replace(/·多语言$/, "");
}

/** Normalise speakers and the cast list in place. Old 3.x projects only have per-line voices. */
export function ensureCast(target) {
  const cast = Array.isArray(target.cast) ? target.cast.filter((entry) => entry && String(entry.name || "").trim()).map((entry) => ({ name: String(entry.name).trim().slice(0, 32), voice: String(entry.voice || ""), ...roleTone(entry) })) : [];
  const names = new Set(cast.map((entry) => entry.name));
  for (const segment of target.segments) {
    if (segment.type !== "speech") continue;
    let speaker = String(segment.speaker || "").trim();
    if (!speaker) {
      speaker = segment.voice ? voiceNameFromShort(segment.voice) : NARRATOR;
      segment.speaker = speaker;
    }
    if (!names.has(speaker)) {
      names.add(speaker);
      cast.push({ name: speaker, voice: segment.voice || "" });
    }
  }
  target.cast = cast;
  return cast;
}

export function castInfo(target = project()) {
  const counts = new Map();
  for (const segment of target.segments) if (segment.type === "speech") counts.set(segment.speaker, (counts.get(segment.speaker) || 0) + 1);
  return target.cast.map((entry, index) => ({ ...entry, index, color: SPEAKER_COLORS[index % SPEAKER_COLORS.length], count: counts.get(entry.name) || 0 }));
}
export function castEntry(name, target = project()) { return target.cast.find((entry) => entry.name === name) || null; }
export function speakerColor(name, target = project()) {
  const index = target.cast.findIndex((entry) => entry.name === name);
  return index < 0 ? "var(--text-3)" : SPEAKER_COLORS[index % SPEAKER_COLORS.length];
}
export function voiceForSegment(segment, target = project()) {
  return segment.voice || castEntry(segment.speaker, target)?.voice || target.settings.defaultVoice || "";
}

/** Add a speaker (if missing) and give it a natural, unused voice. */
export function addSpeaker(name, { texts = [], voice = "", target = project() } = {}) {
  const clean = String(name || "").trim().slice(0, 32) || NARRATOR;
  const existing = castEntry(clean, target);
  if (existing) { if (!existing.voice) existing.voice = voice || suggestFor(clean, texts, target); return existing; }
  const entry = { name: clean, voice: voice || suggestFor(clean, texts, target) };
  target.cast.push(entry);
  return entry;
}
export function suggestFor(name, texts, target = project()) {
  const used = new Set(target.cast.map((entry) => entry.voice).filter(Boolean));
  return suggestVoice({ label: name, language: languageOf(texts.length ? texts : ["hello"]), accent: target.settings.accent, used });
}

// ---- tabs ---------------------------------------------------------------------------------
function makeTab(projectData, extra = {}) {
  const projectValue = migrateProject(projectData);
  ensureCast(projectValue);
  return {
    id: extra.id || uid(),
    project: projectValue,
    dirty: Boolean(extra.dirty),
    fileName: extra.fileName || "",
    filePath: typeof extra.filePath === "string" ? extra.filePath : "",
    // Drafts saved before 4.1 have no "cleanup" flag; let them use automatic recognition.
    draft: { text: "", mode: "auto", pace: "natural", position: "end", split: "paragraph", count: 6, choices: {}, cleanup: true, repeat: true, include: [], overrides: {}, renames: {}, ...(extra.draft || {}), ...(extra.draft && !("cleanup" in extra.draft) ? { mode: "auto" } : {}) },
    history: null,
    ui: { current: null, selected: new Set(), anchor: null, find: "" },
  };
}
export function blankProject(mode = "dialogue", accent = state.prefs.lastAccent || "us") {
  const base = newProject({ name: mode === "reading" ? "未命名朗读稿" : "未命名听力对话", segments: [] });
  base.settings = { ...DEFAULT_SETTINGS, scriptMode: mode, accent, outputName: base.name };
  base.cast = [];
  return base;
}

export function openTab(projectData, extra = {}) {
  if (state.tabs.length >= 30) throw new Error("最多同时打开 30 份稿件，请先关闭一些");
  const item = makeTab(projectData, extra);
  item.history = new History(item.project);
  state.tabs.push(item);
  state.activeId = item.id;
  scheduleSave();
  emit("tabs");
  emit("switch");
  return item;
}
export function switchTab(id) {
  if (!state.tabs.some((item) => item.id === id) || id === state.activeId) return;
  state.activeId = id;
  scheduleSave();
  emit("tabs");
  emit("switch");
}
export function closeTab(id) {
  const index = state.tabs.findIndex((item) => item.id === id);
  if (index < 0) return;
  state.tabs.splice(index, 1);
  if (!state.tabs.length) openTab(blankProject());
  else if (state.activeId === id) state.activeId = state.tabs[Math.max(0, index - 1)].id;
  scheduleSave();
  emit("tabs");
  emit("switch");
}

// ---- edits -----------------------------------------------------------------------------------
/**
 * Apply a change to the active project.
 * kind: "text" (typing: no re-render), "line" (one row), "structure" (rows added/removed/moved), "cast", "settings", "name".
 */
export function commit(mutator, { kind = "structure", group = null, ids = null } = {}) {
  const current = tab();
  if (!current) return;
  const result = mutator(current.project);
  current.project.updatedAt = new Date().toISOString();
  current.history.record(current.project, group);
  current.dirty = true;
  scheduleSave();
  emit("change", { kind, ids });
  return result;
}
export function undo(direction = -1) {
  const current = tab();
  const snapshot = current?.history.step(direction);
  if (!snapshot) return false;
  Object.assign(current.project, snapshot);
  ensureCast(current.project);
  const ids = new Set(current.project.segments.map((segment) => segment.id));
  for (const id of [...current.ui.selected]) if (!ids.has(id)) current.ui.selected.delete(id);
  if (current.ui.current && !ids.has(current.ui.current)) current.ui.current = null;
  current.dirty = true;
  scheduleSave();
  emit("change", { kind: "structure", history: true });
  return true;
}

// ---- persistence ---------------------------------------------------------------------------
function serialise() {
  return {
    schema: WORKSPACE_SCHEMA,
    savedAt: new Date().toISOString(),
    activeTabId: state.activeId,
    tabs: state.tabs.map((item) => ({ id: item.id, project: item.project, dirty: item.dirty, fileName: item.fileName, filePath: item.filePath, draft: item.draft })),
    preferences: state.prefs,
  };
}
let saving = Promise.resolve();
async function persist() {
  setSaveState("saving");
  saving = saving.then(() => api.saveWorkspace(serialise())).then(() => setSaveState("saved"), () => setSaveState("error"));
  return saving;
}
// Saved almost at once: the desktop window can be closed at any moment and takes the page with it.
export const scheduleSave = debounce(persist, 200, 1000);
export function flushSave() { scheduleSave.cancel(); return persist(); }
function setSaveState(value) { state.saveState = value; emit("save", value); }

export async function loadWorkspace() {
  let saved = {};
  try { saved = await api.workspace(); } catch { saved = {}; }
  const prefs = saved.preferences || {};
  Object.assign(state.prefs, {
    favorites: Array.isArray(prefs.favorites) ? prefs.favorites.slice(0, 200) : [],
    recents: Array.isArray(prefs.recents) ? prefs.recents.slice(0, 30) : [],
    voiceGroups: Array.isArray(prefs.voiceGroups) ? prefs.voiceGroups : [],
    activeVoiceGroupId: prefs.activeVoiceGroupId || "",
    theme: ["light", "dark", "system"].includes(prefs.theme) ? prefs.theme : prefs.theme === "graphite" ? "dark" : "light",
    editorFontSize: Math.min(24, Math.max(14, Number(prefs.editorFontSize) || 17)),
    scriptFont: prefs.scriptFont === "sans" ? "sans" : "serif",
    exportDirectory: typeof prefs.exportDirectory === "string" ? prefs.exportDirectory : "",
    exportSubtitles: Boolean(prefs.exportSubtitles),
    exportTranscript: Boolean(prefs.exportTranscript),
    sidebarHidden: Boolean(prefs.sidebarHidden),
    inspectorHidden: Boolean(prefs.inspectorHidden),
    inspectorWidth: Number(prefs.inspectorWidth) >= 260 ? Math.min(560, Math.round(Number(prefs.inspectorWidth))) : 0,
    editorWidth: ["normal", "wide", "full"].includes(prefs.editorWidth) ? prefs.editorWidth : "wide",
    follow: prefs.follow !== false,
    speed: [0.75, 0.9, 1, 1.1, 1.25, 1.5].includes(Number(prefs.speed)) ? Number(prefs.speed) : 1,
    lastAccent: prefs.lastAccent === "gb" ? "gb" : "us",
    defaultCue: typeof prefs.defaultCue === "string" && prefs.defaultCue ? prefs.defaultCue : "lib:ding-dong-soft",
    latinFont: typeof prefs.latinFont === "string" ? prefs.latinFont.slice(0, 120) : "",
    cjkFont: typeof prefs.cjkFont === "string" ? prefs.cjkFont.slice(0, 120) : "",
    favoriteMedia: Array.isArray(prefs.favoriteMedia) ? prefs.favoriteMedia.filter((id) => typeof id === "string").slice(0, 100) : [],
    recentCues: Array.isArray(prefs.recentCues) ? prefs.recentCues.filter((id) => typeof id === "string" && id).slice(0, RECENT_MEDIA) : [],
    recentMusic: Array.isArray(prefs.recentMusic) ? prefs.recentMusic.filter((id) => typeof id === "string" && id).slice(0, RECENT_MEDIA) : [],
    insertPlace: prefs.insertPlace === "before" ? "before" : "after",
    exportPreset: ["standard", "high", "ultra", "lossless", "custom"].includes(prefs.exportPreset) ? prefs.exportPreset : "high",
    guideSeen: Boolean(prefs.guideSeen),
    toursDone: Array.isArray(prefs.toursDone) ? prefs.toursDone.filter((id) => typeof id === "string").slice(0, 30) : [],
  });
  state.returning = Array.isArray(saved.tabs) && saved.tabs.length > 0;
  for (const entry of Array.isArray(saved.tabs) ? saved.tabs.slice(0, 30) : []) {
    try {
      const item = makeTab(entry.project, entry);
      item.history = new History(item.project);
      state.tabs.push(item);
    } catch { /* skip a damaged tab */ }
  }
  if (!state.tabs.length) {
    const item = makeTab(blankProject());
    item.history = new History(item.project);
    state.tabs.push(item);
  }
  state.activeId = state.tabs.some((item) => item.id === saved.activeTabId) ? saved.activeTabId : state.tabs[0].id;
}

export function setPref(key, value) {
  state.prefs[key] = value;
  scheduleSave();
  emit("prefs", key);
}
export function rememberVoice(name) {
  if (!name) return;
  state.prefs.recents = [name, ...state.prefs.recents.filter((item) => item !== name)].slice(0, 16);
  scheduleSave();
}
/** How many recently used cues (and, separately, music files) the 插入 menu keeps. */
export const RECENT_MEDIA = 3;
/** Remember a cue or music file the user picked; the newest cue also becomes the one "插入 → 提示音" uses. */
export function rememberMedia(kind, id) {
  if (!id) return;
  const key = kind === "cue" ? "recentCues" : "recentMusic";
  state.prefs[key] = [id, ...state.prefs[key].filter((item) => item !== id)].slice(0, RECENT_MEDIA);
  if (kind === "cue") state.prefs.defaultCue = id;
  scheduleSave();
  emit("prefs", key);
}
export function toggleFavorite(name) {
  const set = new Set(state.prefs.favorites);
  if (set.has(name)) set.delete(name); else set.add(name);
  state.prefs.favorites = [...set];
  scheduleSave();
  return set.has(name);
}

/** A project file as written to disk (.mvsproj). */
export function projectFile(target = project()) {
  return JSON.stringify({ ...target, schema: "microsoft-voice-studio/v3", app: "声序", appVersion: state.info?.version || "" }, null, 2);
}

export function newLine(overrides = {}) { return createSpeech({ title: "", pauseAfter: 700, ...overrides }); }
