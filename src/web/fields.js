// Compact property-pane controls, laid out like an Office format pane: collapsible groups, the label on the
// left and the control on the right, and every number setting as "exact value box + one-click presets".
import { el } from "./dom.js";
import { icon } from "./icons.js";
import { state, setPref } from "./store.js";

// ---- presets ------------------------------------------------------------------------------------------------
export const RATE = {
  min: -50, max: 50, step: 5, unit: "%",
  presets: [
    { value: -30, label: "-30", title: "很慢：初学者、听写" },
    { value: -20, label: "-20", title: "慢：初中听力常用" },
    { value: -10, label: "-10", title: "稍慢：高中听力常用" },
    { value: 0, label: "正常", title: "原始语速" },
    { value: 10, label: "+10", title: "稍快" },
    { value: 20, label: "+20", title: "快：泛听、复习" },
  ],
  describe: (v) => (v ? `${(1 + v / 100).toFixed(2).replace(/0$/, "").replace(/\.$/, "")} 倍速` : "正常语速"),
};
export const PITCH = {
  min: -30, max: 30, step: 2, unit: "Hz",
  presets: [
    { value: -20, label: "-20", title: "低沉" },
    { value: -10, label: "-10", title: "稍低" },
    { value: 0, label: "正常", title: "原始音调" },
    { value: 10, label: "+10", title: "稍高" },
    { value: 20, label: "+20", title: "明亮" },
  ],
  describe: (v) => (!v ? "原始音调" : v <= -15 ? "低沉" : v < 0 ? "稍低" : v >= 15 ? "明亮" : "稍高"),
};
export const VOLUME = {
  min: -50, max: 50, step: 5, unit: "%",
  presets: [
    { value: -30, label: "-30", title: "轻声" },
    { value: -15, label: "-15", title: "稍轻" },
    { value: 0, label: "正常", title: "原始音量" },
    { value: 15, label: "+15", title: "稍响" },
    { value: 30, label: "+30", title: "响亮" },
  ],
  describe: (v) => (!v ? "原始音量" : v <= -20 ? "轻声" : v < 0 ? "稍轻" : v >= 20 ? "响亮" : "稍响"),
};
/** Pauses are stored in milliseconds and shown in seconds. */
export const pauseSpec = (values = [0, 300, 500, 800, 1200, 2000, 3000, 5000]) => ({
  min: 0, max: 600, step: 0.1, unit: "秒", scale: 1000, decimals: 1,
  presets: values.map((ms) => ({ value: ms, label: ms ? String(ms / 1000) : "无", title: ms ? `${ms / 1000} 秒` : "不停顿" })),
});

export const signed = (value, unit = "") => (value ? `${value > 0 ? "+" : ""}${value}${unit}` : "0");

// ---- layout -------------------------------------------------------------------------------------------------
/** A collapsible group whose open/closed state is remembered (like the Office format pane). */
export function group(id, title, children, { aside = null } = {}) {
  const collapsed = new Set(state.prefs.paneCollapsed || []);
  const body = el("div", { class: "pane-body" }, children.filter(Boolean));
  const node = el("section", { class: `pane-group${collapsed.has(id) ? " collapsed" : ""}`, dataset: { group: id } });
  const toggle = el("button", { class: "pane-title", type: "button", "aria-expanded": String(!collapsed.has(id)), onclick: () => {
    const now = new Set(state.prefs.paneCollapsed || []);
    const close = !node.classList.contains("collapsed");
    node.classList.toggle("collapsed", close);
    toggle.setAttribute("aria-expanded", String(!close));
    if (close) now.add(id); else now.delete(id);
    setPref("paneCollapsed", [...now]);
  } }, [el("span", { class: "chev", html: icon("chevron", 13) }), el("span", { text: title })]);
  node.append(el("div", { class: "pane-head" }, [toggle, aside]), body);
  return node;
}

/** label | control */
export function row(label, control, { title = "", wide = false } = {}) {
  return el("div", { class: `prop${wide ? " wide" : ""}`, title: title || null }, [el("span", { class: "prop-label", text: label }), el("div", { class: "prop-control" }, [].concat(control).filter(Boolean))]);
}

/** One line of small buttons (actions). */
export function actions(buttons) {
  return el("div", { class: "prop-actions" }, buttons.filter(Boolean));
}

/** A segmented choice (two or three options). */
export function segmented(options, value, onPick, { label = "" } = {}) {
  const box = el("div", { class: "seg-mini", role: "group", "aria-label": label || null });
  for (const option of options) {
    const button = el("button", { type: "button", "aria-pressed": String(option.value === value), title: option.title || null, html: `${option.icon ? icon(option.icon, 13) : ""}<span>${option.label}</span>` });
    button.addEventListener("click", () => {
      for (const other of box.children) other.setAttribute("aria-pressed", String(other === button));
      onPick(option.value);
    });
    box.append(button);
  }
  return box;
}

/**
 * Number setting: exact value box (type a number, ↑↓ steps, Enter applies) + preset bar + short description.
 * @param {object} o
 * @param {string} o.label
 * @param {object} o.spec      RATE / PITCH / VOLUME / pauseSpec(...) or a custom { min, max, step, unit, scale, decimals, presets, describe }
 * @param {number} o.value     stored value (for pauses: milliseconds)
 * @param {boolean} [o.mixed]  several lines with different values
 * @param {(value:number)=>void} o.onChange
 * @param {string} [o.name]    data-focus name
 */
export function valueField({ label, spec, value = 0, mixed = false, onChange, name = "" }) {
  const scale = spec.scale || 1;
  const decimals = spec.decimals || 0;
  const toDisplay = (v) => Number((v / scale).toFixed(decimals));
  const toStored = (v) => Math.round(Math.max(spec.min, Math.min(spec.max, Number(v) || 0)) * scale);
  const input = el("input", { class: "num-box", type: "number", min: spec.min, max: spec.max, step: spec.step, "data-focus": name || null, "aria-label": `${label}（${spec.unit}）`, title: `输入 ${spec.min} 到 ${spec.max} 之间的数，回车确定；↑↓ 微调` });
  const note = el("span", { class: "num-note" });
  const bar = el("div", { class: "preset-bar", role: "group", "aria-label": `${label}常用值` });
  const paint = () => {
    input.value = mixed ? "" : String(toDisplay(value));
    input.placeholder = mixed ? "多个" : "";
    note.textContent = mixed ? "多个值" : spec.describe ? spec.describe(value) : "";
    for (const button of bar.children) button.setAttribute("aria-pressed", String(!mixed && Number(button.dataset.value) === value));
  };
  const set = (next) => {
    const changed = mixed || next !== value;
    mixed = false;
    value = next;
    paint();
    if (changed) onChange(value);
  };
  for (const preset of spec.presets || []) bar.append(el("button", { type: "button", text: preset.label, title: preset.title || null, dataset: { value: preset.value }, onclick: () => set(preset.value) }));
  input.addEventListener("change", () => { if (input.value.trim() === "") paint(); else set(toStored(input.value)); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); input.dispatchEvent(new Event("change")); input.select(); }
    if (event.key === "Escape") paint();
  });
  // Office-style spin arrows (the browser's own are too small to hit).
  const nudge = (direction) => set(toStored((mixed ? 0 : toDisplay(value)) + direction * spec.step));
  const spin = el("span", { class: "spin" }, [
    el("button", { type: "button", tabindex: "-1", "aria-label": `${label}增加`, html: icon("chevron", 10), onclick: () => nudge(1) }),
    el("button", { type: "button", tabindex: "-1", "aria-label": `${label}减少`, html: icon("chevron", 10), onclick: () => nudge(-1) }),
  ]);
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); nudge(event.key === "ArrowUp" ? 1 : -1); }
  });
  input.addEventListener("wheel", (event) => { if (document.activeElement === input) { event.preventDefault(); nudge(event.deltaY < 0 ? 1 : -1); } }, { passive: false });
  paint();
  return el("div", { class: "prop value-prop" }, [
    el("span", { class: "prop-label", text: label }),
    el("div", { class: "prop-control" }, [
      el("div", { class: "num-line" }, [el("div", { class: "num-wrap" }, [input, el("span", { class: "num-unit", text: spec.unit }), spin]), note]),
      spec.presets?.length ? bar : null,
    ]),
  ]);
}

/** − n + */
export function stepper({ label, value, min = 1, max = 10, suffix = "", onChange }) {
  const input = el("input", { class: "num-box", type: "number", min, max, value, "aria-label": label });
  const apply = (next) => { next = Math.max(min, Math.min(max, Math.round(Number(next) || min))); input.value = next; onChange(next); };
  input.addEventListener("change", () => apply(input.value));
  return el("div", { class: "mini-stepper" }, [
    el("button", { type: "button", text: "−", "aria-label": `${label}减少`, onclick: () => apply(Number(input.value) - 1) }),
    input,
    el("button", { type: "button", text: "+", "aria-label": `${label}增加`, onclick: () => apply(Number(input.value) + 1) }),
    suffix ? el("span", { class: "num-unit", text: suffix }) : null,
  ]);
}

export function check(label, checked, onChange) {
  const input = el("input", { type: "checkbox", checked: checked || null });
  input.addEventListener("change", () => onChange(input.checked));
  return el("label", { class: "mini-check" }, [input, el("span", { text: label })]);
}
