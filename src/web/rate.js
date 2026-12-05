// One speech-rate control used everywhere: a line, several lines, a role, the whole script.
// Common presets as buttons, an exact number box (%), and the slider for fine dragging.
import { $, el, toast, wireDialog } from "./dom.js";
import { project, commit, castInfo, tab } from "./store.js";

export const RATE_MIN = -50;
export const RATE_MAX = 50;
export const RATE_PRESETS = [
  { value: -30, label: "-30%", title: "很慢：初学者、听写" },
  { value: -20, label: "-20%", title: "慢：初中听力常用" },
  { value: -10, label: "-10%", title: "稍慢：高中听力常用" },
  { value: 0, label: "正常", title: "原始语速" },
  { value: 10, label: "+10%", title: "稍快" },
  { value: 20, label: "+20%", title: "快：泛听、复习" },
];

export const clampRate = (value) => Math.max(RATE_MIN, Math.min(RATE_MAX, Math.round(Number(value) || 0)));
export const formatRate = (value) => (value ? `${value > 0 ? "+" : ""}${value}%` : "正常");
/** "-20% · 0.8 倍速" — teachers think in both. */
export const describeRate = (value) => (value ? `${formatRate(value)} · ${(1 + value / 100).toFixed(2).replace(/0$/, "").replace(/\.$/, "")} 倍速` : "正常语速");

/**
 * @param {object} options
 * @param {string} options.label
 * @param {number} options.value       current rate (%), ignored when `mixed`
 * @param {boolean} [options.mixed]    the lines have different rates
 * @param {(value:number, live:boolean)=>void} options.onChange  live=true while dragging the slider
 * @param {string} [options.name]      data-focus name, so other UI can jump here
 * @param {boolean} [options.compact]  no slider (menus, narrow places)
 */
export function rateControl({ label = "语速", value = 0, mixed = false, onChange, name = "rate", compact = false }) {
  value = clampRate(value);
  const output = el("output", { class: "rate-output" });
  const chips = el("div", { class: "chips rate-presets", role: "group", "aria-label": `${label}预设` });
  const number = el("input", { class: "rate-number", type: "number", min: RATE_MIN, max: RATE_MAX, step: 5, inputmode: "numeric", "data-focus": name, "aria-label": `${label}（百分比）`, title: "输入 -50 到 50 之间的数，回车确定；↑↓ 每次 5" });
  const range = compact ? null : el("input", { type: "range", min: RATE_MIN, max: RATE_MAX, step: 1, "aria-label": `${label}滑块` });
  const paint = () => {
    output.textContent = mixed ? "多个值" : describeRate(value);
    number.value = mixed ? "" : String(value);
    number.placeholder = mixed ? "多个" : "";
    if (range) range.value = mixed ? 0 : value;
    for (const chip of chips.children) chip.setAttribute("aria-pressed", String(!mixed && Number(chip.dataset.value) === value));
  };
  const set = (next, live = false) => {
    next = clampRate(next);
    const changed = mixed || next !== value;
    mixed = false;
    value = next;
    paint();
    if (changed || !live) onChange(value, live);
  };
  for (const preset of RATE_PRESETS) chips.append(el("button", { class: "chip", type: "button", text: preset.label, title: preset.title, dataset: { value: preset.value }, onclick: () => set(preset.value) }));
  number.addEventListener("change", () => { if (number.value.trim() !== "") set(number.value); else paint(); });
  number.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); number.dispatchEvent(new Event("change")); number.select(); }
    if (event.key === "Escape") { paint(); }
  });
  // Typing "-15%" or "0.8" (a speed factor) works too.
  number.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text") || "";
    const factor = /^\s*([01](?:\.\d+)?)\s*[x×倍]?\s*$/i.exec(text);
    const percent = /^\s*([+-]?\d+)\s*%?\s*$/.exec(text);
    if (factor && Number(factor[1]) > 0 && Number(factor[1]) <= 2) { event.preventDefault(); set(Math.round((Number(factor[1]) - 1) * 100)); }
    else if (percent) { event.preventDefault(); set(percent[1]); }
  });
  if (range) {
    range.addEventListener("input", () => set(range.value, true));
    range.addEventListener("dblclick", () => set(0));
  }
  paint();
  const field = el("label", { class: "rate-field" }, [number, el("span", { text: "%" })]);
  return el("div", { class: `insp-row rate-control${compact ? " compact" : ""}` }, [
    el("div", { class: "label" }, [el("span", { text: label }), output]),
    chips,
    el("div", { class: "rate-line" }, [field, range]),
  ]);
}

// ---- the toolbar "语速" dialog: one place to set the whole script, a role, or the selected lines -------------
let dialogCtx = null;
let pending = 0;

const speechLines = (target = project()) => target.segments.filter((segment) => segment.type === "speech");
/** The rate shared by `lines`, or null when they differ. */
function commonRate(lines) {
  if (!lines.length) return 0;
  const first = Number(lines[0].rate) || 0;
  return lines.every((segment) => (Number(segment.rate) || 0) === first) ? first : null;
}

export function initRateDialog(context) {
  dialogCtx = context;
  wireDialog($("rateDialog"));
  $("rateBtn").addEventListener("click", () => openRateDialog());
  $("rateScope").addEventListener("change", () => renderRateDialog());
  $("rateSpeaker").addEventListener("change", () => { $("rateScope").querySelector('[value="speaker"]').checked = true; renderRateDialog(); });
  $("rateApply").addEventListener("click", (event) => { event.preventDefault(); applyRate(); });
}

function scopeLines(scope = $("rateScope").querySelector("input:checked")?.value || "all") {
  const target = project();
  if (scope === "selected") { const ids = new Set(dialogCtx.selectedIds()); return speechLines(target).filter((segment) => ids.has(segment.id)); }
  if (scope === "speaker") return speechLines(target).filter((segment) => segment.speaker === $("rateSpeaker").value);
  return speechLines(target);
}

/** @param {"all"|"selected"|"speaker"} [scope] opens on that scope; by default the selection when there is one. */
export function openRateDialog(scope, speaker = "") {
  const target = project();
  const selected = new Set(dialogCtx.selectedIds());
  const selectedSpeech = speechLines(target).filter((segment) => selected.has(segment.id));
  const many = tab().ui.selected.size > 1;
  $("rateSpeaker").textContent = "";
  for (const entry of castInfo(target)) $("rateSpeaker").append(el("option", { value: entry.name, text: `${entry.name}（${speechLines(target).filter((segment) => segment.speaker === entry.name).length} 句）` }));
  const currentLine = target.segments.find((segment) => segment.id === tab().ui.current);
  if (speaker || currentLine?.speaker) $("rateSpeaker").value = speaker || currentLine.speaker;
  const pick = scope || (many && selectedSpeech.length ? "selected" : "all");
  $("rateScope").querySelector(`[value="${pick}"]`).checked = true;
  renderRateDialog();
  $("rateDialog").showModal();
  $("rateControlHost").querySelector(".rate-number")?.focus();
}

function renderRateDialog() {
  const target = project();
  const all = speechLines(target);
  const selected = new Set(dialogCtx.selectedIds());
  const selectedCount = all.filter((segment) => selected.has(segment.id)).length;
  $("rateScopeAll").textContent = `${all.length} 句 · 现在 ${commonRate(all) == null ? "各不相同" : formatRate(commonRate(all))}`;
  $("rateScopeSelected").textContent = selectedCount ? `${selectedCount} 句` : "先在稿件里选中句子";
  const selectedRadio = $("rateScope").querySelector('[value="selected"]');
  selectedRadio.disabled = !selectedCount;
  if (selectedRadio.checked && !selectedCount) $("rateScope").querySelector('[value="all"]').checked = true;
  $("rateScope").querySelector('[value="speaker"]').disabled = !castInfo(target).length;
  const scope = $("rateScope").querySelector("input:checked").value;
  const lines = scopeLines(scope);
  const shared = commonRate(lines);
  {
    pending = shared ?? (Number(target.settings.rate) || 0);
    $("rateControlHost").replaceChildren(rateControl({ label: "语速", name: "dialog-rate", value: pending, mixed: shared == null && lines.length > 0, onChange: (value) => { pending = value; } }));
  }
  $("rateAsDefault").closest("label").hidden = scope !== "all";
  $("rateDialogNote").textContent = shared == null && lines.length ? "这些句子目前语速不一，应用后会统一。" : "";
}

function applyRate() {
  const scope = $("rateScope").querySelector("input:checked").value;
  const ids = new Set(scopeLines(scope).map((segment) => segment.id));
  const value = clampRate(pending);
  const asDefault = scope === "all" && $("rateAsDefault").checked;
  commit((p) => {
    for (const segment of p.segments) if (ids.has(segment.id)) segment.rate = value;
    if (asDefault) p.settings.rate = value;
  }, { kind: "structure" });
  $("rateDialog").close();
  const where = scope === "all" ? "全部台词" : scope === "selected" ? `所选 ${ids.size} 句` : `${$("rateSpeaker").value} 的 ${ids.size} 句`;
  toast(`${where}的语速已设为 ${describeRate(value)}`, { detail: asDefault ? "以后新加的句子也会使用这个语速" : "", actions: [{ label: "撤销", run: () => dialogCtx.undo() }] });
}

/** Toolbar button label: the script's rate when all lines agree. */
export function renderRateButton() {
  const lines = speechLines();
  const shared = lines.length ? commonRate(lines) : Number(project().settings.rate) || 0;
  $("rateLabel").textContent = shared == null ? "不一" : shared ? formatRate(shared) : "语速";
  $("rateBtn").classList.toggle("on", shared !== 0);
  $("rateBtn").title = shared == null ? "语速：各句不一样，点此统一设置" : `语速：${describeRate(shared)}（整稿、某个角色或所选句子）`;
}
