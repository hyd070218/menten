// Right-hand properties pane, laid out like an Office format pane: a title, then collapsible groups with the
// label on the left and the control on the right. Every number is "exact value box + one-click presets".
import { $, el, fmtSeconds, fmtTime } from "./dom.js";
import { icon } from "./icons.js";
import { tab, project, commit, castInfo, castEntry, speakerColor, voiceForSegment, emit, rememberMedia } from "./store.js";
import { voiceSummary } from "./voice-model.js";
import { BEEP_PRESETS } from "../shared/beeps.js";
import { estimateProjectSeconds } from "../shared/project.js";
import { libraryChoices, libraryItem } from "./dialogs.js";
import { segmentFlow } from "./ops.js";
import { RATE, PITCH, VOLUME, pauseSpec, group, row, actions, segmented, valueField, stepper, check } from "./fields.js";

let ctx = null;
export let inspectorEditing = false;

export function initInspector(context) { ctx = context; }

function edit(ids, mutate, key) {
  inspectorEditing = true;
  try {
    const set = new Set(ids);
    commit((p) => { for (const segment of p.segments) if (set.has(segment.id)) mutate(segment, p); }, { kind: "line", ids, group: key ? `${key}:${ids.join(",")}` : null });
  } finally { inspectorEditing = false; }
}

const GAIN = { min: -30, max: 12, step: 1, unit: "dB", presets: [{ value: -12, label: "-12" }, { value: -6, label: "-6" }, { value: 0, label: "0" }, { value: 3, label: "+3" }, { value: 6, label: "+6" }] };
const FLOW_OPTIONS = [
  { value: "dialogue", label: "对话", icon: "chat", title: "对话中的一句：回车后自动换人" },
  { value: "reading", label: "朗读", icon: "book", title: "朗读段落：回车后由同一人接着读" },
];

// "整稿" in the header shows the whole-script pane while a line is selected; picking another line returns.
let overviewFor;
function head(title, { color = "", badges = [], overview = false } = {}) {
  const current = tab().ui.current;
  const toggle = overview
    ? (current ? el("button", { class: "pane-switch", type: "button", title: "回到当前句的设置", text: "当前句", onclick: () => { overviewFor = undefined; renderInspector(); } }) : null)
    : el("button", { class: "pane-switch", type: "button", title: "整稿设置：全部台词的语速、音调、音量，导出与听力原文", html: `${icon("layout", 13)}<span>整稿</span>`, onclick: () => { overviewFor = current ?? null; renderInspector(); } });
  return el("div", { class: "pane-header" }, [
    color ? el("span", { class: "pane-dot", style: { background: color } }) : null,
    el("h3", { text: title }),
    ...badges.filter(Boolean).map((text) => el("span", { class: "pane-badge", text })),
    toggle,
    el("button", { class: "icon-btn ghost pane-hide", type: "button", title: "收起属性栏（Ctrl+Alt+B）", "aria-label": "收起属性栏", html: icon("panelRight", 16), onclick: () => ctx.setInspectorShown(false) }),
  ]);
}

function voiceButton(voice, color, onClick, { note = "", name = "" } = {}) {
  const summary = voiceSummary(voice);
  return el("button", { class: "voice-pick", type: "button", style: { "--spk": color }, onclick: onClick, "data-focus": "voice", title: "换一个声音" }, [
    el("span", { class: "avatar", html: icon("mic", 13) }),
    el("span", { class: "voice-text" }, [el("b", { text: name || summary.name }), el("small", { text: note || summary.meta })]),
    el("span", { class: "muted", html: icon("chevron", 13) }),
  ]);
}

export function renderInspector() {
  const host = $("inspector");
  if (!host) return;
  const current = tab();
  const target = project();
  const scroll = host.scrollTop;
  host.textContent = "";
  const ids = current.ui.selected.size > 1 ? target.segments.filter((segment) => current.ui.selected.has(segment.id)).map((segment) => segment.id) : [];
  const segment = target.segments.find((item) => item.id === current.ui.current);
  const index = segment ? target.segments.indexOf(segment) : -1;
  let parts;
  if (overviewFor !== undefined && overviewFor !== (current.ui.current ?? null)) overviewFor = undefined;
  if (overviewFor !== undefined || (!segment && ids.length <= 1)) parts = projectInspector(target);
  else if (ids.length > 1) parts = multiInspector(ids, target);
  else if (segment.type === "speech") parts = speechInspector(segment, index, target);
  else if (segment.type === "silence") parts = silenceInspector(segment, index);
  else if (segment.type === "beep") parts = beepInspector(segment, index);
  else parts = musicInspector(segment, index);
  host.append(...parts.filter(Boolean));
  host.scrollTop = scroll;
}

// ---- one line ---------------------------------------------------------------------------------------------
function speechInspector(segment, index, target) {
  const ids = [segment.id];
  const color = speakerColor(segment.speaker, target);
  const castVoice = castEntry(segment.speaker, target)?.voice || "";
  const voice = voiceForSegment(segment, target);
  const override = Boolean(segment.voice && castVoice && segment.voice !== castVoice);
  const flow = segmentFlow(index, target);
  const speakerSelect = el("select", { "aria-label": "说话人" }, castInfo(target).map((entry) => el("option", { value: entry.name, text: entry.name, selected: entry.name === segment.speaker || null })));
  speakerSelect.append(el("option", { value: "__new", text: "新角色…" }));
  speakerSelect.addEventListener("change", () => {
    if (speakerSelect.value === "__new") { speakerSelect.value = segment.speaker; return ctx.addSpeakerFlow(ids); }
    ctx.setSpeaker(ids, speakerSelect.value);
  });
  const summary = voiceSummary(voice);
  return [
    head(`第 ${index + 1} 句`, { color, badges: [flow === "reading" ? "朗读段落" : "对话", segment.enabled === false ? "已停用" : ""] }),
    group("voice", "说话人与声音", [
      row("说话人", speakerSelect),
      row("写法", segmented(FLOW_OPTIONS, flow, (value) => ctx.setLineFlow(ids, value), { label: "这一句的写法" }), { title: "对话：回车自动换人；朗读：同一人接着读" }),
      row("声音", [
        voiceButton(voice, color, () => ctx.pickLineVoice(segment.id), { note: `${summary.meta} · ${override ? "单独设置" : "跟随角色"}` }),
        override ? el("button", { class: "link-btn", type: "button", text: "恢复角色声音", onclick: () => edit(ids, (s) => { s.voice = castVoice; }) }) : null,
      ]),
      actions([
        el("button", { class: "btn small", type: "button", html: `${icon("play", 13)}试听这一句`, title: "Ctrl+Enter", onclick: () => ctx.playLine(segment.id) }),
        el("button", { class: "btn small ghost", type: "button", html: `${icon("play", 13)}从这里播放`, title: "Shift+F5", onclick: () => ctx.playFrom(segment.id) }),
      ]),
    ]),
    group("tone", "语气", [
      valueField({ label: "语速", name: "rate", spec: RATE, value: Number(segment.rate) || 0, onChange: (v) => edit(ids, (s) => { s.rate = v; }, "rate") }),
      valueField({ label: "音调", name: "pitch", spec: PITCH, value: Number(segment.pitch) || 0, onChange: (v) => edit(ids, (s) => { s.pitch = v; }, "pitch") }),
      valueField({ label: "音量", name: "volume", spec: VOLUME, value: Number(segment.volume) || 0, onChange: (v) => edit(ids, (s) => { s.volume = v; }, "volume") }),
    ], { aside: toneReset(ids, segment) }),
    group("timing", "节奏", [
      valueField({ label: "句后停顿", name: "pauseAfter", spec: pauseSpec(), value: Number(segment.pauseAfter) || 0, onChange: (ms) => edit(ids, (s) => { s.pauseAfter = ms; }, "pauseAfter") }),
      valueField({ label: "句前停顿", name: "pauseBefore", spec: pauseSpec([0, 300, 500, 1000, 2000]), value: Number(segment.pauseBefore) || 0, onChange: (ms) => edit(ids, (s) => { s.pauseBefore = ms; }, "pauseBefore") }),
      row("播放", [
        stepper({ label: "播放次数", value: Number(segment.repeat) || 1, max: 10, suffix: "遍", onChange: (n) => edit(ids, (s) => { s.repeat = n; }) }),
        check("导出", segment.enabled !== false, (on) => edit(ids, (s) => { s.enabled = on; })),
      ]),
    ]),
    group("note", "备注", [
      (() => {
        const input = el("input", { class: "pane-input", value: segment.title || "", placeholder: "例如：第 1 题、Section A（只自己看得到）", "aria-label": "备注" });
        input.addEventListener("input", () => edit(ids, (s) => { s.title = input.value; }, "title"));
        return input;
      })(),
    ]),
  ];
}

/** "重置" in the 语气 header when anything differs from normal. */
function toneReset(ids, ...segments) {
  const changed = segments.some((segment) => Number(segment.rate) || Number(segment.pitch) || Number(segment.volume));
  if (!changed) return null;
  return el("button", { class: "link-btn", type: "button", text: "全部恢复正常", onclick: () => { edit(ids, (s) => { s.rate = 0; s.pitch = 0; s.volume = 0; }); ctx.refreshInspector(); } });
}

// ---- several lines ----------------------------------------------------------------------------------------
function multiInspector(ids, target) {
  const segments = target.segments.filter((segment) => ids.includes(segment.id));
  const speech = segments.filter((segment) => segment.type === "speech");
  const speechIds = speech.map((segment) => segment.id);
  const same = (key) => speech.every((segment) => (Number(segment[key]) || 0) === (Number(speech[0]?.[key]) || 0));
  const out = [head(`已选 ${ids.length} 项`, { badges: [speech.length !== ids.length ? `${speech.length} 句台词` : ""] })];
  if (speech.length) {
    const speakers = new Set(speech.map((segment) => segment.speaker));
    const select = el("select", { "aria-label": "说话人" }, [el("option", { value: "", text: speakers.size > 1 ? "多个角色" : "", hidden: speakers.size === 1 || null }), ...castInfo(target).map((entry) => el("option", { value: entry.name, text: entry.name, selected: (speakers.size === 1 && speakers.has(entry.name)) || null }))]);
    select.addEventListener("change", () => select.value && ctx.setSpeaker(speechIds, select.value));
    const flows = new Set(speech.map((segment) => segmentFlow(target.segments.indexOf(segment), target)));
    const voices = new Set(speech.map((segment) => voiceForSegment(segment, target)));
    out.push(group("voice", "说话人与声音", [
      row("说话人", select),
      row("写法", segmented([{ ...FLOW_OPTIONS[0], label: "两人轮流", title: "所选句子改为两人轮流对话" }, { ...FLOW_OPTIONS[1], label: "旁白朗读", title: "所选句子改由旁白连续朗读" }], flows.size === 1 ? [...flows][0] : "", (value) => ctx.setLineFlow(speechIds, value), { label: "所选句子的写法" })),
      row("声音", voiceButton(voices.size === 1 ? voiceForSegment(speech[0], target) : "", "var(--text-3)", () => ctx.pickVoiceForLines(speechIds), { note: "为所选台词统一换声音", name: voices.size > 1 ? `${voices.size} 个不同的声音` : "" })),
    ]));
    out.push(group("tone", "语气", [
      valueField({ label: "语速", name: "rate", spec: RATE, value: Number(speech[0].rate) || 0, mixed: !same("rate"), onChange: (v) => edit(speechIds, (s) => { s.rate = v; }, "rate") }),
      valueField({ label: "音调", name: "pitch", spec: PITCH, value: Number(speech[0].pitch) || 0, mixed: !same("pitch"), onChange: (v) => edit(speechIds, (s) => { s.pitch = v; }, "pitch") }),
      valueField({ label: "音量", name: "volume", spec: VOLUME, value: Number(speech[0].volume) || 0, mixed: !same("volume"), onChange: (v) => edit(speechIds, (s) => { s.volume = v; }, "volume") }),
    ], { aside: toneReset(speechIds, ...speech) }));
    out.push(group("timing", "节奏", [
      valueField({ label: "句后停顿", name: "pauseAfter", spec: pauseSpec(), value: Number(speech[0].pauseAfter) || 0, mixed: !same("pauseAfter"), onChange: (ms) => edit(speechIds, (s) => { s.pauseAfter = ms; }, "pauseAfter") }),
      row("播放", stepper({ label: "播放次数", value: Number(speech[0].repeat) || 1, max: 10, suffix: "遍", onChange: (n) => edit(speechIds, (s) => { s.repeat = n; }) })),
    ]));
  }
  out.push(actions([
    el("button", { class: "btn small", type: "button", html: `${icon("play", 13)}试听所选`, onclick: () => ctx.playSelection() }),
    el("button", { class: "btn small ghost", type: "button", html: `${icon("repeat", 13)}再读一遍`, title: "把所选句子复制一遍放在后面（考试“播放两遍”）", onclick: () => ctx.repeatBlock(ids) }),
  ]));
  return out;
}

// ---- cues -------------------------------------------------------------------------------------------------
function silenceInspector(segment, index) {
  const ids = [segment.id];
  return [
    head(`第 ${index + 1} 项 · 停顿`),
    group("silence", "停顿", [
      valueField({ label: "时长", name: "duration", spec: { ...pauseSpec([1000, 2000, 3000, 5000, 10000, 15000, 30000]), min: 0.1 }, value: Number(segment.duration) || 0, onChange: (ms) => edit(ids, (s) => { s.duration = Math.max(100, ms); }, "duration") }),
      row("重复", [stepper({ label: "重复", value: Number(segment.repeat) || 1, max: 20, suffix: "次", onChange: (n) => edit(ids, (s) => { s.repeat = n; }) }), check("导出", segment.enabled !== false, (on) => edit(ids, (s) => { s.enabled = on; }))]),
      el("p", { class: "pane-note", text: "常用于作答留白：例如每道题后留 5–15 秒。" }),
    ]),
  ];
}

function beepInspector(segment, index) {
  const ids = [segment.id];
  // Swap the sound right here: every library chime is one pick away. Picking does not play it
  // (试听 does), and the pick becomes the cue that 插入 offers first next time.
  const groups = libraryChoices("cue");
  const known = !segment.mediaId || groups.some((item) => item.items.some((entry) => entry.id === segment.mediaId));
  const choice = el("select", { "aria-label": "提示音", class: "cue-choice" }, [
    el("option", { value: "", text: "合成嘀声（可调样式与音高）", selected: !segment.mediaId || null }),
    ...(known ? [] : [el("option", { value: segment.mediaId, text: segment.fileName || "音效文件", selected: true })]),
    ...groups.map((item) => el("optgroup", { label: item.group }, item.items.map((entry) => el("option", { value: entry.id, text: entry.title, selected: entry.id === segment.mediaId || null })))),
  ]);
  choice.addEventListener("change", () => {
    const item = libraryItem(choice.value);
    edit(ids, (s) => {
      if (!choice.value) { s.mediaId = ""; s.fileName = ""; s.gain = -12; return; }
      if (!item) return;
      Object.assign(s, { mediaId: item.id, fileName: item.title || item.filename || "音效文件", sourceDuration: item.duration || 0, trimStart: 0, trimDuration: 0, gain: 0 });
    });
    if (item) rememberMedia("cue", item.id);
  });
  const sound = [
    row("声音", choice),
    actions([
      el("button", { class: "btn small", type: "button", html: `${icon("play", 13)}试听`, onclick: () => ctx.playLine(segment.id) }),
      el("button", { class: "btn small ghost", type: "button", html: `${icon("bell", 13)}提示音库…`, onclick: () => ctx.openLibrary("cue", segment.id) }),
    ]),
  ];
  const out = [head(`第 ${index + 1} 项 · 提示音`), group("cue", "提示音", sound)];
  if (segment.mediaId) {
    out.push(group("cue-level", "音量与重复", [
      valueField({ label: "音量", name: "gain", spec: GAIN, value: Number(segment.gain) || 0, onChange: (v) => edit(ids, (s) => { s.gain = v; }, "gain") }),
      row("重复", stepper({ label: "重复", value: Number(segment.repeat) || 1, max: 10, suffix: "次", onChange: (n) => edit(ids, (s) => { s.repeat = n; }) })),
    ]));
  } else {
    const pattern = el("select", { "aria-label": "提示音样式" }, Object.entries(BEEP_PRESETS).map(([key, preset]) => el("option", { value: key, text: `${preset.label} · ${preset.description}`, selected: key === segment.pattern || null })));
    pattern.addEventListener("change", () => edit(ids, (s) => { s.pattern = pattern.value; s.mediaId = ""; s.fileName = ""; s.duration = BEEP_PRESETS[pattern.value].defaultDuration; s.frequency = BEEP_PRESETS[pattern.value].defaultFrequency; }));
    out.push(group("beep", "合成嘀声", [
      row("样式", pattern),
      valueField({ label: "时长", name: "duration", spec: { min: 0.12, max: 3, step: 0.05, unit: "秒", scale: 1000, decimals: 2, presets: [200, 420, 700, 1000, 2000].map((ms) => ({ value: ms, label: String(ms / 1000) })) }, value: Number(segment.duration) || 420, onChange: (ms) => edit(ids, (s) => { s.duration = ms; }, "duration") }),
      valueField({ label: "音高", name: "frequency", spec: { min: 200, max: 2000, step: 10, unit: "Hz", presets: [440, 660, 880, 1000, 1320].map((hz) => ({ value: hz, label: String(hz) })) }, value: Number(segment.frequency) || 880, onChange: (v) => edit(ids, (s) => { s.frequency = v; }, "frequency") }),
      valueField({ label: "音量", name: "gain", spec: { ...GAIN, max: 0, presets: [-18, -12, -6, -3, 0].map((db) => ({ value: db, label: String(db) })) }, value: Number(segment.gain) || -12, onChange: (v) => edit(ids, (s) => { s.gain = v; }, "gain") }),
      row("重复", stepper({ label: "重复", value: Number(segment.repeat) || 1, max: 10, suffix: "次", onChange: (n) => edit(ids, (s) => { s.repeat = n; }) })),
    ]));
  }
  return out;
}

function musicInspector(segment, index) {
  const ids = [segment.id];
  const out = [head(`第 ${index + 1} 项 · 音乐`)];
  out.push(group("music", "文件", [
    row("音频", el("div", { class: "file-cell" }, [el("b", { text: segment.mediaId ? segment.fileName : "还没有选择音频" }), segment.mediaId ? el("small", { text: `原长 ${fmtTime(segment.sourceDuration || 0)}` }) : null])),
    actions([
      el("button", { class: "btn small", type: "button", html: `${icon("music", 13)}${segment.mediaId ? "换一个…" : "从音乐库选择…"}`, onclick: () => ctx.openLibrary("music", segment.id) }),
      segment.mediaId ? el("button", { class: "btn small ghost", type: "button", html: `${icon("play", 13)}试听`, onclick: () => ctx.playLine(segment.id) }) : null,
    ]),
  ]));
  if (segment.mediaId) {
    const max = Math.max(1, Math.ceil(Number(segment.sourceDuration) || 60));
    const fades = [0, 500, 1000, 2000, 3000].map((ms) => ({ value: ms, label: ms ? String(ms / 1000) : "无" }));
    out.push(group("clip", "剪辑", [
      valueField({ label: "开始于", name: "trimStart", spec: { min: 0, max, step: 0.5, unit: "秒", decimals: 1, presets: [0, 5, 10, 30].filter((v) => v < max).map((v) => ({ value: v, label: v ? String(v) : "开头" })) }, value: Number(segment.trimStart) || 0, onChange: (v) => edit(ids, (s) => { s.trimStart = v; }, "trimStart") }),
      valueField({ label: "时长", name: "trimDuration", spec: { min: 0, max, step: 0.5, unit: "秒", decimals: 1, presets: [0, 5, 10, 15, 30].filter((v) => v < max).map((v) => ({ value: v, label: v ? String(v) : "到结尾" })), describe: (v) => (v ? "" : "播到结尾") }, value: Number(segment.trimDuration) || 0, onChange: (v) => edit(ids, (s) => { s.trimDuration = v; }, "trimDuration") }),
      // Fades are stored in milliseconds (as in 3.x projects) and shown in seconds.
      valueField({ label: "淡入", name: "fadeIn", spec: { min: 0, max: 10, step: 0.5, unit: "秒", scale: 1000, decimals: 1, presets: fades }, value: Number(segment.fadeIn) || 0, onChange: (ms) => edit(ids, (s) => { s.fadeIn = ms; }, "fadeIn") }),
      valueField({ label: "淡出", name: "fadeOut", spec: { min: 0, max: 10, step: 0.5, unit: "秒", scale: 1000, decimals: 1, presets: fades }, value: Number(segment.fadeOut) || 0, onChange: (ms) => edit(ids, (s) => { s.fadeOut = ms; }, "fadeOut") }),
      valueField({ label: "音量", name: "gain", spec: GAIN, value: Number(segment.gain) || 0, onChange: (v) => edit(ids, (s) => { s.gain = v; }, "gain") }),
    ]));
  }
  return out;
}

const PRESET_NAMES = { standard: "标准", high: "高清", ultra: "极高", lossless: "无损" };
function exportSummary(settings) {
  const wav = settings.outputFormat === "wav";
  const spec = wav ? `WAV ${Number(settings.sampleRate) === 48000 ? "48" : "24"} kHz` : `MP3 ${settings.mp3Bitrate} kbps`;
  const name = PRESET_NAMES[settings.exportPreset] || (!settings.exportPreset && !wav && Number(settings.mp3Bitrate) === 192 ? "高清" : "");
  return name ? `${name} · ${spec}` : spec;
}

// ---- nothing selected: the whole script ---------------------------------------------------------------------
function projectInspector(target) {
  const speech = target.segments.filter((segment) => segment.type === "speech" && segment.enabled !== false);
  const words = speech.reduce((sum, segment) => sum + (segment.text.match(/[A-Za-z0-9']+/g) || []).length + (segment.text.match(/[㐀-鿿]/g) || []).length, 0);
  const seconds = estimateProjectSeconds(target);
  const settings = target.settings;
  const all = target.segments.filter((segment) => segment.type === "speech");
  // Applies to every line and becomes the default for new lines.
  const applyAll = (key, value) => {
    inspectorEditing = true;
    try { commit((p) => { for (const segment of p.segments) if (segment.type === "speech") segment[key] = value; p.settings[key] = value; for (const entry of p.cast) delete entry[key]; }, { kind: "structure", group: `all-${key}` }); } finally { inspectorEditing = false; }
  };
  const shared = (key) => (all.length ? (all.every((segment) => (Number(segment[key]) || 0) === (Number(all[0][key]) || 0)) ? Number(all[0][key]) || 0 : null) : Number(settings[key]) || 0);
  const tone = (label, key, spec) => { const value = shared(key); return valueField({ label, name: `all-${key}`, spec, value: value ?? 0, mixed: value == null, onChange: (v) => applyAll(key, v) }); };
  return [
    head("稿件概览", { overview: true }),
    el("div", { class: "pane-stats" }, [
      stat(String(speech.length), "句台词"), stat(String(target.cast.length), "个角色"), stat(fmtTime(seconds), "预计时长"), stat(String(words), "词 / 字"),
    ]),
    group("all-tone", "整稿语气（全部台词）", [
      tone("语速", "rate", RATE), tone("音调", "pitch", PITCH), tone("音量", "volume", VOLUME),
      el("p", { class: "pane-note", text: "同时作为新加句子的默认值。听力材料常用 -10% 到 -20% 的语速。按角色或所选句子设置：工具栏「语速」。" }),
    ]),
    group("export", "导出", [
      row("音质", el("span", { class: "pane-value", text: exportSummary(settings) })),
      row("首尾静音", el("span", { class: "pane-value", text: `${fmtSeconds(settings.leadingSilence)} / ${fmtSeconds(settings.trailingSilence)}` })),
      el("div", { class: "prop-actions flush" }, [
        el("button", { class: "btn small", type: "button", html: `${icon("export", 13)}导出设置…`, onclick: () => ctx.openExport() }),
        el("button", { class: "btn small ghost", type: "button", title: "复制整稿文字（对话标 W: / M:），可粘贴到 Word 做听力原文", html: `${icon("copy", 13)}复制听力原文`, onclick: () => ctx.copyTranscript() }),
      ]),
    ]),
    group("tips", "提示", [el("p", { class: "pane-note", html: "点任意一句查看它的声音、语速和停顿。<br>勾选句子左侧的小方框可以多选（按住向下拖连续勾选），再统一修改；拖动序号调整顺序。<br>按 <kbd>F1</kbd> 查看全部快捷键。" })]),
  ];
}
const stat = (value, label) => el("div", { class: "pane-stat" }, [el("b", { text: value }), el("span", { text: label })]);

export function focusInspectorField(name) {
  const host = $("inspector");
  const field = name ? host.querySelector(`[data-focus="${name}"]`) : null;
  if (field) {
    // Open the group it sits in, if collapsed.
    const section = field.closest(".pane-group.collapsed");
    if (section) section.querySelector(".pane-title").click();
    field.focus();
    field.select?.();
  } else host.querySelector("input, select, button")?.focus();
  emit("inspector-focus", name);
}
