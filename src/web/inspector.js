import { $, el, fmtSeconds, fmtTime } from "./dom.js";
import { icon } from "./icons.js";
import { tab, project, commit, castInfo, castEntry, speakerColor, voiceForSegment, emit } from "./store.js";
import { voiceSummary } from "./voice-model.js";
import { BEEP_PRESETS } from "../shared/beeps.js";
import { estimateProjectSeconds } from "../shared/project.js";
import { libraryChoices, libraryItem } from "./dialogs.js";
import { rateControl } from "./rate.js";

let ctx = null;
export let inspectorEditing = false;

export function initInspector(context) { ctx = context; }

function edit(ids, mutate, group) {
  inspectorEditing = true;
  try {
    const set = new Set(ids);
    commit((p) => { for (const segment of p.segments) if (set.has(segment.id)) mutate(segment, p); }, { kind: "line", ids, group: group ? `${group}:${ids.join(",")}` : null });
  } finally { inspectorEditing = false; }
}

const section = (title, children) => el("div", { class: "insp-section" }, [title ? el("h4", { text: title }) : null, ...children]);

function slider({ label, value, min, max, step = 1, unit = "", format, onInput, mixed = false }) {
  const output = el("output", { text: mixed ? "多个值" : format ? format(value) : `${value > 0 ? "+" : ""}${value}${unit}` });
  const input = el("input", { type: "range", min, max, step, value: mixed ? 0 : value, "aria-label": label });
  const reset = el("button", { class: "reset", type: "button", text: "重置", hidden: !mixed && !value ? true : null });
  input.addEventListener("input", () => {
    const next = Number(input.value);
    output.textContent = format ? format(next) : `${next > 0 ? "+" : ""}${next}${unit}`;
    reset.hidden = !next;
    onInput(next);
  });
  input.addEventListener("dblclick", () => { input.value = 0; input.dispatchEvent(new Event("input")); });
  reset.addEventListener("click", () => { input.value = 0; input.dispatchEvent(new Event("input")); });
  return el("div", { class: "insp-row" }, [el("div", { class: "label" }, [el("span", { text: label }), el("span", {}, [reset, " ", output])]), input]);
}

function pauseChips({ label, value, mixed, onPick, values = [0, 300, 500, 800, 1200, 2000, 3000, 5000], name }) {
  const chips = el("div", { class: "chips" });
  const number = el("input", { type: "number", min: 0, max: 600, step: 0.1, value: mixed ? "" : Math.round((value || 0) / 100) / 10, placeholder: mixed ? "多个值" : "", style: { width: "74px", height: "28px" }, "data-focus": name || null, "aria-label": `${label}（秒）` });
  const paint = (current) => { for (const chip of chips.querySelectorAll(".chip")) chip.setAttribute("aria-pressed", String(!mixed && Number(chip.dataset.value) === current)); };
  for (const ms of values) {
    chips.append(el("button", { class: "chip", type: "button", dataset: { value: ms }, text: ms ? fmtSeconds(ms) : "无", onclick: () => { mixed = false; number.value = ms / 1000; paint(ms); onPick(ms); } }));
  }
  number.addEventListener("change", () => { const ms = Math.round(Math.max(0, Number(number.value) || 0) * 1000); mixed = false; paint(ms); onPick(ms); });
  paint(value);
  return el("div", { class: "insp-row" }, [el("div", { class: "label" }, [el("span", { text: label }), el("span", { class: "muted", text: "秒" })]), el("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } }, [chips, number])]);
}

function stepper({ label, value, min = 1, max = 10, onChange, suffix = "" }) {
  const input = el("input", { type: "number", min, max, value, "aria-label": label });
  const apply = (next) => { next = Math.max(min, Math.min(max, Math.round(Number(next) || min))); input.value = next; onChange(next); };
  input.addEventListener("change", () => apply(input.value));
  return el("div", { class: "insp-row" }, [
    el("div", { class: "label" }, [el("span", { text: label }), suffix ? el("span", { class: "muted", text: suffix }) : null]),
    el("div", { class: "stepper" }, [el("button", { type: "button", text: "−", "aria-label": "减少", onclick: () => apply(Number(input.value) - 1) }), input, el("button", { type: "button", text: "+", "aria-label": "增加", onclick: () => apply(Number(input.value) + 1) })]),
  ]);
}

function toggleRow(label, checked, onChange) {
  const input = el("input", { type: "checkbox", checked: checked || null, "aria-label": label });
  input.addEventListener("change", () => onChange(input.checked));
  return el("label", { class: "switch-row" }, [el("span", { text: label }), el("span", { class: "toggle" }, [input, el("i")])]);
}

function voiceField(voice, color, onClick, note = "", name = "") {
  const summary = voiceSummary(voice);
  if (name) summary.name = name;
  const button = el("button", { class: "voice-field", type: "button", style: { "--spk": color }, onclick: onClick, "data-focus": "voice" }, [
    el("span", { class: "avatar", html: icon("mic", 14) }),
    el("span", { style: { minWidth: 0 } }, [el("div", { class: "v-name", text: summary.name }), el("div", { class: "v-meta", text: note || summary.meta })]),
    el("span", { html: icon("chevron", 14), class: "muted" }),
  ]);
  return button;
}

export function renderInspector() {
  const host = $("inspector");
  if (!host) return;
  const current = tab();
  const target = project();
  host.textContent = "";
  const ids = current.ui.selected.size > 1 ? target.segments.filter((segment) => current.ui.selected.has(segment.id)).map((segment) => segment.id) : [];
  if (ids.length > 1) return host.append(...multiInspector(ids, target));
  const segment = target.segments.find((item) => item.id === current.ui.current);
  if (!segment) return host.append(...projectInspector(target));
  const index = target.segments.indexOf(segment);
  if (segment.type === "speech") return host.append(...speechInspector(segment, index, target));
  if (segment.type === "silence") return host.append(...silenceInspector(segment, index));
  if (segment.type === "beep") return host.append(...beepInspector(segment, index));
  return host.append(...musicInspector(segment, index));
}

function head(title, badge, color) {
  return el("div", { class: "insp-head" }, [
    color ? el("span", { style: { width: "10px", height: "10px", borderRadius: "50%", background: color, flex: "none" } }) : null,
    el("h3", { text: title }), badge ? el("span", { class: "badge", text: badge }) : null,
  ]);
}

function speechInspector(segment, index, target) {
  const ids = [segment.id];
  const color = speakerColor(segment.speaker, target);
  const castVoice = castEntry(segment.speaker, target)?.voice || "";
  const voice = voiceForSegment(segment, target);
  const override = Boolean(segment.voice && castVoice && segment.voice !== castVoice);
  const speakerSelect = el("select", { "aria-label": "说话人" }, castInfo(target).map((entry) => el("option", { value: entry.name, text: entry.name, selected: entry.name === segment.speaker || null })));
  speakerSelect.append(el("option", { value: "__new", text: "新角色…" }));
  speakerSelect.addEventListener("change", () => {
    if (speakerSelect.value === "__new") { speakerSelect.value = segment.speaker; return ctx.addSpeakerFlow(ids); }
    ctx.setSpeaker(ids, speakerSelect.value);
  });
  const voiceNote = override ? `${voiceSummary(voice).meta} · 单独设置` : `${voiceSummary(voice).meta} · 跟随角色`;
  return [
    head(`第 ${index + 1} 句`, segment.enabled === false ? "已停用" : "", color),
    section("", [
      el("div", { class: "insp-row" }, [el("div", { class: "label" }, [el("span", { text: "说话人" })]), speakerSelect]),
      el("div", { class: "insp-row" }, [
        el("div", { class: "label" }, [el("span", { text: "声音" }), override ? el("button", { class: "reset", type: "button", text: "恢复角色声音", onclick: () => edit(ids, (s) => { s.voice = castVoice; }) }) : null]),
        voiceField(voice, color, () => ctx.pickLineVoice(segment.id), voiceNote),
      ]),
      el("div", { class: "insp-actions" }, [
        el("button", { class: "btn small", type: "button", html: `${icon("play", 14)}试听这一句`, onclick: () => ctx.playLine(segment.id) }),
        el("button", { class: "btn small ghost", type: "button", html: `${icon("play", 14)}从这里播放`, onclick: () => ctx.playFrom(segment.id) }),
      ]),
    ]),
    section("语气", [
      rateControl({ label: "语速", value: Number(segment.rate) || 0, onChange: (v) => edit(ids, (s) => { s.rate = v; }, "rate") }),
      slider({ label: "音调", value: Number(segment.pitch) || 0, min: -30, max: 30, unit: " Hz", onInput: (v) => edit(ids, (s) => { s.pitch = v; }, "pitch") }),
      slider({ label: "音量", value: Number(segment.volume) || 0, min: -50, max: 50, unit: "%", onInput: (v) => edit(ids, (s) => { s.volume = v; }, "volume") }),
    ]),
    section("节奏", [
      pauseChips({ label: "之后停顿", value: Number(segment.pauseAfter) || 0, name: "pauseAfter", onPick: (ms) => edit(ids, (s) => { s.pauseAfter = ms; }) }),
      pauseChips({ label: "之前停顿", value: Number(segment.pauseBefore) || 0, values: [0, 300, 500, 1000, 2000], onPick: (ms) => edit(ids, (s) => { s.pauseBefore = ms; }) }),
      stepper({ label: "播放次数", value: Number(segment.repeat) || 1, max: 10, suffix: "遍", onChange: (n) => edit(ids, (s) => { s.repeat = n; }) }),
      toggleRow("导出时包含这一句", segment.enabled !== false, (on) => edit(ids, (s) => { s.enabled = on; })),
    ]),
    section("备注", [
      (() => {
        const input = el("input", { value: segment.title || "", placeholder: "例如：第 1 题、Section A（仅自己可见）", "aria-label": "备注" });
        input.addEventListener("input", () => edit(ids, (s) => { s.title = input.value; }, "title"));
        return input;
      })(),
    ]),
  ];
}

function multiInspector(ids, target) {
  const segments = target.segments.filter((segment) => ids.includes(segment.id));
  const speech = segments.filter((segment) => segment.type === "speech");
  const speechIds = speech.map((segment) => segment.id);
  const same = (key) => speech.every((segment) => (Number(segment[key]) || 0) === (Number(speech[0]?.[key]) || 0));
  const out = [head(`已选 ${ids.length} 项`, speech.length !== ids.length ? `${speech.length} 句台词` : "")];
  if (speech.length) {
    const speakers = new Set(speech.map((segment) => segment.speaker));
    const select = el("select", { "aria-label": "说话人" }, [el("option", { value: "", text: speakers.size > 1 ? "多个角色" : "", hidden: speakers.size === 1 || null }), ...castInfo(target).map((entry) => el("option", { value: entry.name, text: entry.name, selected: speakers.size === 1 && speakers.has(entry.name) || null }))]);
    select.addEventListener("change", () => select.value && ctx.setSpeaker(speechIds, select.value));
    out.push(section("", [
      el("div", { class: "insp-row" }, [el("div", { class: "label" }, [el("span", { text: "说话人" })]), select]),
      el("div", { class: "insp-row" }, [el("div", { class: "label" }, [el("span", { text: "声音" })]), (() => { const voices = new Set(speech.map((s) => voiceForSegment(s, target))); return voiceField(voices.size === 1 ? voiceForSegment(speech[0], target) : "", "var(--text-3)", () => ctx.pickVoiceForLines(speechIds), "为所选台词统一换声音", voices.size > 1 ? `${voices.size} 个不同的声音` : ""); })()]),
    ]));
    out.push(section("语气（批量）", [
      rateControl({ label: "语速", value: Number(speech[0].rate) || 0, mixed: !same("rate"), onChange: (v) => edit(speechIds, (s) => { s.rate = v; }, "rate") }),
      slider({ label: "音调", value: Number(speech[0].pitch) || 0, mixed: !same("pitch"), min: -30, max: 30, unit: " Hz", onInput: (v) => edit(speechIds, (s) => { s.pitch = v; }, "pitch") }),
      slider({ label: "音量", value: Number(speech[0].volume) || 0, mixed: !same("volume"), min: -50, max: 50, unit: "%", onInput: (v) => edit(speechIds, (s) => { s.volume = v; }, "volume") }),
    ]));
    out.push(section("节奏（批量）", [
      pauseChips({ label: "之后停顿", value: Number(speech[0].pauseAfter) || 0, mixed: !same("pauseAfter"), name: "pauseAfter", onPick: (ms) => edit(speechIds, (s) => { s.pauseAfter = ms; }) }),
      stepper({ label: "播放次数", value: Number(speech[0].repeat) || 1, max: 10, suffix: "遍", onChange: (n) => edit(speechIds, (s) => { s.repeat = n; }) }),
    ]));
  }
  out.push(section("", [el("div", { class: "insp-actions" }, [
    el("button", { class: "btn small", type: "button", html: `${icon("play", 14)}试听所选`, onclick: () => ctx.playSelection() }),
    el("button", { class: "btn small ghost", type: "button", html: `${icon("repeat", 14)}再读一遍`, onclick: () => ctx.repeatBlock(ids) }),
  ])]));
  return out;
}

function silenceInspector(segment, index) {
  const ids = [segment.id];
  return [
    head(`第 ${index + 1} 项 · 停顿`),
    section("", [
      pauseChips({ label: "时长", value: Number(segment.duration) || 0, values: [500, 1000, 2000, 3000, 5000, 10000, 15000, 30000], onPick: (ms) => edit(ids, (s) => { s.duration = Math.max(100, ms); }) }),
      stepper({ label: "重复", value: Number(segment.repeat) || 1, max: 20, suffix: "次", onChange: (n) => edit(ids, (s) => { s.repeat = n; }) }),
      toggleRow("导出时包含", segment.enabled !== false, (on) => edit(ids, (s) => { s.enabled = on; })),
      el("p", { class: "insp-note", text: "常用于作答留白：例如每道题后留 5–15 秒。" }),
    ]),
  ];
}

function beepInspector(segment, index) {
  const ids = [segment.id];
  const pattern = el("select", { "aria-label": "提示音样式" }, Object.entries(BEEP_PRESETS).map(([key, preset]) => el("option", { value: key, text: `${preset.label} · ${preset.description}`, selected: key === segment.pattern || null })));
  pattern.addEventListener("change", () => edit(ids, (s) => { s.pattern = pattern.value; s.mediaId = ""; s.fileName = ""; s.duration = BEEP_PRESETS[pattern.value].defaultDuration; s.frequency = BEEP_PRESETS[pattern.value].defaultFrequency; }));
  // Swap the sound right here: every library chime is one pick away and plays at once.
  const groups = libraryChoices("cue");
  const known = !segment.mediaId || groups.some((group) => group.items.some((item) => item.id === segment.mediaId));
  const choice = el("select", { "aria-label": "提示音", class: "cue-choice" }, [
    el("option", { value: "", text: "合成嘀声（可调样式与音高）", selected: !segment.mediaId || null }),
    ...(known ? [] : [el("option", { value: segment.mediaId, text: segment.fileName || "音效文件", selected: true })]),
    ...groups.map((group) => el("optgroup", { label: group.group }, group.items.map((item) => el("option", { value: item.id, text: item.title, selected: item.id === segment.mediaId || null })))),
  ]);
  choice.addEventListener("change", () => {
    const item = libraryItem(choice.value);
    edit(ids, (s) => {
      if (!choice.value) { s.mediaId = ""; s.fileName = ""; s.gain = -12; return; }
      if (!item) return;
      Object.assign(s, { mediaId: item.id, fileName: item.title || item.filename || "音效文件", sourceDuration: item.duration || 0, trimStart: 0, trimDuration: 0, gain: 0 });
    });
    ctx.playLine(segment.id);
  });
  const out = [head(`第 ${index + 1} 项 · 提示音`)];
  out.push(section("", [
    el("div", { class: "insp-row" }, [el("div", { class: "label" }, [el("span", { text: "声音" })]), choice]),
    el("div", { class: "insp-actions" }, [
      el("button", { class: "btn small", type: "button", html: `${icon("play", 14)}试听`, onclick: () => ctx.playLine(segment.id) }),
      el("button", { class: "btn small ghost", type: "button", html: `${icon("bell", 14)}打开提示音库…`, onclick: () => ctx.openLibrary("cue", segment.id) }),
    ]),
  ]));
  if (segment.mediaId) {
    out.push(section("", [
      slider({ label: "音量", value: Number(segment.gain) || 0, min: -30, max: 12, unit: " dB", onInput: (v) => edit(ids, (s) => { s.gain = v; }, "gain") }),
    ]));
  } else {
    out.push(section("合成嘀声", [
      el("div", { class: "insp-row" }, [el("div", { class: "label" }, [el("span", { text: "样式" })]), pattern]),
      slider({ label: "时长", value: Number(segment.duration) || 420, min: 120, max: 3000, step: 20, format: (v) => `${(v / 1000).toFixed(2)} 秒`, onInput: (v) => edit(ids, (s) => { s.duration = v; }, "duration") }),
      slider({ label: "音高", value: Number(segment.frequency) || 880, min: 200, max: 2000, step: 10, format: (v) => `${v} Hz`, onInput: (v) => edit(ids, (s) => { s.frequency = v; }, "frequency") }),
      slider({ label: "音量", value: Number(segment.gain) || -12, min: -30, max: 0, format: (v) => `${v} dB`, onInput: (v) => edit(ids, (s) => { s.gain = v; }, "gain") }),
    ]));
  }
  out.push(section("", [
    stepper({ label: "重复", value: Number(segment.repeat) || 1, max: 10, suffix: "次", onChange: (n) => edit(ids, (s) => { s.repeat = n; }) }),
  ]));
  return out;
}

function musicInspector(segment, index) {
  const ids = [segment.id];
  const out = [head(`第 ${index + 1} 项 · 音乐`)];
  out.push(section("文件", [
    el("div", { class: "insp-row" }, [el("div", { class: "v-name", text: segment.mediaId ? segment.fileName : "还没有选择音频" }), segment.mediaId ? el("div", { class: "muted", text: `原长 ${fmtTime(segment.sourceDuration || 0)}` }) : null]),
    el("button", { class: "btn small", type: "button", html: `${icon("music", 14)}${segment.mediaId ? "换一个文件…" : "从音乐库选择…"}`, onclick: () => ctx.openLibrary("music", segment.id) }),
  ]));
  if (segment.mediaId) {
    const max = Math.max(1, Math.ceil(Number(segment.sourceDuration) || 60));
    out.push(section("剪辑", [
      slider({ label: "从第几秒开始", value: Number(segment.trimStart) || 0, min: 0, max, step: 0.5, format: (v) => `${v} 秒`, onInput: (v) => edit(ids, (s) => { s.trimStart = v; }, "trimStart") }),
      slider({ label: "播放时长", value: Number(segment.trimDuration) || 0, min: 0, max, step: 0.5, format: (v) => (v ? `${v} 秒` : "到结尾"), onInput: (v) => edit(ids, (s) => { s.trimDuration = v; }, "trimDuration") }),
      // Fades are stored in milliseconds (as in 3.x projects); the sliders work in seconds.
      slider({ label: "淡入", value: (Number(segment.fadeIn) || 0) / 1000, min: 0, max: 10, step: 0.5, format: (v) => `${v} 秒`, onInput: (v) => edit(ids, (s) => { s.fadeIn = Math.round(v * 1000); }, "fadeIn") }),
      slider({ label: "淡出", value: (Number(segment.fadeOut) || 0) / 1000, min: 0, max: 10, step: 0.5, format: (v) => `${v} 秒`, onInput: (v) => edit(ids, (s) => { s.fadeOut = Math.round(v * 1000); }, "fadeOut") }),
      slider({ label: "音量", value: Number(segment.gain) || 0, min: -30, max: 12, unit: " dB", onInput: (v) => edit(ids, (s) => { s.gain = v; }, "gain") }),
      el("button", { class: "btn small", type: "button", html: `${icon("play", 14)}试听`, onclick: () => ctx.playLine(segment.id) }),
    ]));
  }
  return out;
}

function projectInspector(target) {
  const speech = target.segments.filter((segment) => segment.type === "speech" && segment.enabled !== false);
  const words = speech.reduce((sum, segment) => sum + (segment.text.match(/[A-Za-z0-9']+/g) || []).length + (segment.text.match(/[㐀-鿿]/g) || []).length, 0);
  const seconds = estimateProjectSeconds(target);
  const settings = target.settings;
  const applyAll = (mutate, group) => { inspectorEditing = true; try { commit((p) => { for (const segment of p.segments) if (segment.type === "speech") mutate(segment, p); if (!p.segments.some((segment) => segment.type === "speech")) mutate({}, p); }, { kind: "structure", group }); } finally { inspectorEditing = false; } };
  let allRate = speech.length && speech.every((segment) => (segment.rate || 0) === (speech[0].rate || 0)) ? speech[0].rate || 0 : 0;
  if (!speech.length) allRate = Number(settings.rate) || 0;
  return [
    head("稿件概览"),
    section("", [el("div", { class: "insp-stats" }, [
      el("div", { class: "insp-stat" }, [el("b", { text: String(speech.length) }), el("span", { text: "句台词" })]),
      el("div", { class: "insp-stat" }, [el("b", { text: String(target.cast.length) }), el("span", { text: "个角色" })]),
      el("div", { class: "insp-stat" }, [el("b", { text: fmtTime(seconds) }), el("span", { text: "预计时长" })]),
      el("div", { class: "insp-stat" }, [el("b", { text: String(words) }), el("span", { text: "词 / 字" })]),
    ])]),
    section("整稿语气", [
      rateControl({ label: "全部台词语速", name: "all-rate", value: allRate, mixed: speech.length > 0 && !speech.every((segment) => (segment.rate || 0) === (speech[0].rate || 0)), onChange: (v) => applyAll((s, p) => { s.rate = v; p.settings.rate = v; }, "all-rate") }),
      el("p", { class: "insp-note", text: "同时作为新加句子的默认语速。听力材料常用 -10% 到 -20%。也可以在工具栏“语速”里按角色或所选句子设置。" }),
    ]),
    section("导出", [
      el("div", { class: "insp-row" }, [el("div", { class: "label" }, [el("span", { text: "格式" }), el("output", { text: `${String(settings.outputFormat).toUpperCase()}${settings.outputFormat === "mp3" ? ` · ${settings.mp3Bitrate} kbps` : ""}` })])]),
      el("div", { class: "insp-row" }, [el("div", { class: "label" }, [el("span", { text: "开头 / 结尾静音" }), el("output", { text: `${fmtSeconds(settings.leadingSilence)} / ${fmtSeconds(settings.trailingSilence)}` })])]),
      el("button", { class: "btn small", type: "button", html: `${icon("export", 14)}导出设置…`, onclick: () => ctx.openExport() }),
    ]),
    section("提示", [el("p", { class: "insp-note", html: "点击任意一句查看它的声音、语速和停顿。<br>勾选行号左边的小方框可以多选（按住向下拖能连续勾选），再统一修改；拖动行号可以调整顺序。<br>按 <kbd>F1</kbd> 查看全部快捷键。" })]),
  ];
}

export function focusInspectorField(name) {
  const host = $("inspector");
  const field = name ? host.querySelector(`[data-focus="${name}"]`) || host.querySelector(`[aria-label="${name}"]`) : null;
  (field || host.querySelector("input, select, button"))?.focus();
  emit("inspector-focus", name);
}
