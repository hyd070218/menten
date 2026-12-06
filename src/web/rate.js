// The toolbar 语速 dialog: speed, pitch and volume for the whole script, one role or the selected lines.
import { $, el, toast, wireDialog } from "./dom.js";
import { project, commit, castInfo, castEntry, tab } from "./store.js";
import { roleTone } from "../shared/project.js";
import { RATE, PITCH, VOLUME, valueField } from "./fields.js";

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

// ---- the toolbar "语速" dialog: one place to set the whole script, a role, or the selected lines -------------
let dialogCtx = null;
let pending = {}; // only what the user touched is applied
const TONE = [["rate", "语速", RATE], ["pitch", "音调", PITCH], ["volume", "音量", VOLUME]];

const speechLines = (target = project()) => target.segments.filter((segment) => segment.type === "speech");
/** The rate shared by `lines`, or null when they differ. */
function commonRate(lines, key = "rate") {
  if (!lines.length) return 0;
  const first = Number(lines[0][key]) || 0;
  return lines.every((segment) => (Number(segment[key]) || 0) === first) ? first : null;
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
  $("rateControlHost").querySelector(".num-box")?.focus();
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
  const speaker = $("rateSpeaker").value;
  // With no lines to read from, show what new lines would get: the role's own setting, else the script default.
  const own = scope === "speaker" ? roleTone(castEntry(speaker, target)) : {};
  pending = {};
  let differs = false;
  $("rateControlHost").replaceChildren(...TONE.map(([key, label, spec]) => {
    const fallback = own[key] ?? (Number(target.settings[key]) || 0);
    const shared = lines.length ? commonRate(lines, key) : fallback;
    if (shared == null) differs = true;
    return valueField({ label, name: `dialog-${key}`, spec, value: shared ?? fallback, mixed: shared == null, onChange: (value) => { pending[key] = value; } });
  }));
  // 全部台词: the script default for new lines. 某个角色: that role's own default. A role with no lines yet
  // can only be given a default, so the box is ticked and locked.
  const asDefault = $("rateAsDefault");
  asDefault.closest("label").hidden = scope === "selected";
  $("rateAsDefaultText").textContent = scope === "speaker" ? `「${speaker}」以后新加的句子也用这些设置` : "以后新加的句子也用这些设置";
  const locked = scope === "speaker" && !lines.length;
  if (locked) asDefault.checked = true;
  else if (asDefault.disabled) asDefault.checked = true;
  asDefault.disabled = locked;
  $("rateDialogNote").textContent = differs ? "显示“多个”的项目各句不一样；只有改动过的项目会被统一。" : locked ? `「${speaker}」还没有台词：设置会用在之后新写的句子上。` : "";
}

function applyRate() {
  const scope = $("rateScope").querySelector("input:checked").value;
  const ids = new Set(scopeLines(scope).map((segment) => segment.id));
  const changes = Object.entries(pending);
  if (!changes.length) { $("rateDialog").close(); return; }
  const speaker = $("rateSpeaker").value;
  const asDefault = scope !== "selected" && $("rateAsDefault").checked;
  commit((p) => {
    for (const segment of p.segments) if (ids.has(segment.id)) for (const [key, value] of changes) segment[key] = value;
    if (!asDefault) return;
    if (scope === "speaker") { const entry = castEntry(speaker, p); if (entry) for (const [key, value] of changes) entry[key] = value; return; }
    // A new script-wide default replaces the roles' own settings for the same items.
    for (const [key, value] of changes) { p.settings[key] = value; for (const entry of p.cast) delete entry[key]; }
  }, { kind: "structure" });
  $("rateDialog").close();
  const where = scope === "all" ? "全部台词" : scope === "selected" ? `所选 ${ids.size} 句` : ids.size ? `${speaker} 的 ${ids.size} 句` : `「${speaker}」`;
  const what = changes.map(([key, value]) => (key === "rate" ? `语速 ${describeRate(value)}` : key === "pitch" ? `音调 ${value ? `${value > 0 ? "+" : ""}${value} Hz` : "正常"}` : `音量 ${value ? `${value > 0 ? "+" : ""}${value}%` : "正常"}`)).join("，");
  const detail = !asDefault ? "" : scope === "speaker" ? `「${speaker}」以后新加的句子也会使用这些设置` : "以后新加的句子也会使用这些设置";
  toast(`${where}：${what}`, { detail, actions: [{ label: "撤销", run: () => dialogCtx.undo() }] });
}

/** Toolbar button label: the script's rate when all lines agree. */
export function renderRateButton() {
  const lines = speechLines();
  const shared = lines.length ? commonRate(lines) : Number(project().settings.rate) || 0;
  $("rateLabel").textContent = shared == null ? "不一" : shared ? formatRate(shared) : "语速";
  $("rateBtn").classList.toggle("on", shared !== 0);
  $("rateBtn").title = shared == null ? "语速：各句不一样，点此统一设置" : `语速：${describeRate(shared)}（整稿、某个角色或所选句子）`;
}
