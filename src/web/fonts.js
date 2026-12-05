// Script fonts chosen from the fonts installed on this computer: one for English (Latin letters, digits),
// one for Chinese. The browser takes each character from the first font in the list that has it, so
// "English font, Chinese font, built-in fallbacks" gives Latin text the English font and Chinese text the
// Chinese one. English fonts almost never contain Chinese characters, which keeps the two apart.
import { $, el, escapeHtml, toast, wireDialog } from "./dom.js";
import { api } from "./api.js";
import { state, setPref } from "./store.js";

const COMMON_LATIN = ["Times New Roman", "Georgia", "Cambria", "Palatino Linotype", "Book Antiqua", "Garamond", "Constantia", "Charter", "Iowan Old Style", "Arial", "Calibri", "Aptos", "Segoe UI", "Verdana", "Tahoma", "Helvetica Neue", "Helvetica", "Century Gothic", "Comic Sans MS"];
const COMMON_CJK = ["Microsoft YaHei", "SimSun", "SimHei", "KaiTi", "FangSong", "DengXian", "NSimSun", "Microsoft JhengHei", "STSong", "STKaiti", "STFangsong", "STHeiti", "STXihei", "Source Han Serif SC", "Source Han Sans SC", "Noto Serif SC", "Noto Sans SC", "Noto Serif CJK SC", "Noto Sans CJK SC", "LXGW WenKai", "HarmonyOS Sans SC", "MiSans", "PingFang SC", "Songti SC", "Kaiti SC", "Heiti SC"];
const SAMPLE = { latin: "Excuse me, is this seat taken? 0123", cjk: "请问这个座位有人吗？听力原文" };

let ctx = null;
let fonts = null; // [{ family, local, cjk, latin }]
let loading = null;
let picker = { kind: "latin", rows: [], active: 0, all: false };
let observer = null;

export const quoteFamily = (name) => `"${String(name).replace(/["\\]/g, "\\$&")}"`;

/** The CSS font list for the script, or "" for the built-in default. */
export function scriptFontStack(prefs = state.prefs) {
  const chosen = [prefs.latinFont, prefs.cjkFont].filter(Boolean).map(quoteFamily);
  if (!chosen.length) return "";
  return [...chosen, prefs.scriptFont === "sans" ? "var(--font-ui)" : "var(--font-serif)"].join(", ");
}

export function loadFonts(refresh = false) {
  if (!loading || refresh) loading = api.fonts(refresh).then((reply) => { fonts = reply.fonts || []; return fonts; }).catch((error) => { loading = null; throw error; });
  return loading;
}
const installed = (name) => !fonts || fonts.some((font) => font.family.toLowerCase() === String(name).toLowerCase());
const fontInfo = (name) => fonts?.find((font) => font.family.toLowerCase() === String(name).toLowerCase()) || null;
const displayName = (font) => (font.local ? `${font.local}（${font.family}）` : font.family);

export function initFonts(context) {
  ctx = context;
  wireDialog($("fontDialog"));
  $("latinFontBtn").addEventListener("click", () => openPicker("latin"));
  $("cjkFontBtn").addEventListener("click", () => openPicker("cjk"));
  $("fontSearch").addEventListener("input", () => { picker.active = 0; renderList(); });
  $("fontShowAll").addEventListener("change", () => { picker.all = $("fontShowAll").checked; renderList(); });
  $("fontRefresh").addEventListener("click", async () => {
    $("fontRefresh").disabled = true;
    try { await loadFonts(true); renderList(); toast(`已重新读取本机字体：${fonts.length} 个字体家族`); } catch (error) { toast("读取本机字体失败", { detail: error.message, error: true }); }
    $("fontRefresh").disabled = false;
  });
  $("fontSearch").addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); move(event.key === "ArrowDown" ? 1 : -1); }
    else if (event.key === "Enter") { event.preventDefault(); const row = picker.rows[picker.active]; if (row) choose(row.family); }
  });
  $("fontList").addEventListener("click", (event) => { const row = event.target.closest("[data-family]"); if (row) choose(row.dataset.family); });
  $("fontList").addEventListener("mousemove", (event) => { const row = event.target.closest("[data-index]"); if (row && Number(row.dataset.index) !== picker.active) { picker.active = Number(row.dataset.index); paintActive(false); } });
}

/** Fill the display dialog's font fields and preview. */
export function renderFontFields() {
  for (const kind of ["latin", "cjk"]) {
    const name = kind === "latin" ? state.prefs.latinFont : state.prefs.cjkFont;
    const button = $(kind === "latin" ? "latinFontBtn" : "cjkFontBtn");
    const info = name ? fontInfo(name) : null;
    button.querySelector(".font-name").textContent = name ? (info ? displayName(info) : name) : "默认";
    button.querySelector(".font-name").style.fontFamily = name ? `${quoteFamily(name)}, var(--font-ui)` : "";
    button.querySelector(".font-note").textContent = name && !installed(name) ? "本机未安装，暂用默认字体" : name ? "" : kind === "latin" ? "跟随“台词风格”" : "跟随系统";
    button.classList.toggle("missing", Boolean(name && !installed(name)));
  }
  const preview = $("fontPreview");
  preview.style.fontFamily = scriptFontStack() || "var(--font-script)";
  preview.style.fontSize = `${state.prefs.editorFontSize}px`;
}

export async function openDisplayFonts() {
  renderFontFields();
  try { await loadFonts(); renderFontFields(); } catch { /* the fields still work with the saved names */ }
}

async function openPicker(kind) {
  picker = { kind, rows: [], active: 0, all: false };
  $("fontDialogTitle").textContent = kind === "latin" ? "选择英文字体" : "选择中文字体";
  $("fontDialogSub").textContent = kind === "latin" ? "用于英文字母、数字和英文标点" : "用于汉字和中文标点；英文部分仍使用英文字体";
  $("fontSearch").value = "";
  $("fontShowAll").checked = false;
  $("fontShowAllWrap").hidden = kind !== "cjk";
  $("fontList").innerHTML = `<div class="font-empty">正在读取本机字体…</div>`;
  $("fontDialog").showModal();
  $("fontSearch").focus();
  try { await loadFonts(); } catch (error) { $("fontList").innerHTML = `<div class="font-empty">读取本机字体失败：${escapeHtml(error.message)}</div>`; return; }
  const current = kind === "latin" ? state.prefs.latinFont : state.prefs.cjkFont;
  renderList();
  const index = picker.rows.findIndex((row) => row.family === (current || ""));
  picker.active = Math.max(0, index);
  paintActive(true);
}

function candidates() {
  const { kind } = picker;
  const query = $("fontSearch").value.trim().toLowerCase();
  let list = fonts.filter((font) => (kind === "cjk" ? font.cjk || picker.all : font.latin));
  if (query) list = list.filter((font) => `${font.family} ${font.local}`.toLowerCase().includes(query));
  const common = kind === "cjk" ? COMMON_CJK : COMMON_LATIN;
  const rank = (font) => { const at = common.findIndex((name) => name.toLowerCase() === font.family.toLowerCase()); return at < 0 ? Infinity : at; };
  // English list: fonts made for Latin text first; Chinese fonts (whose Latin letters some people like) after them.
  const groups = [
    ["常用", list.filter((font) => rank(font) !== Infinity).sort((a, b) => rank(a) - rank(b))],
    [kind === "cjk" ? (picker.all ? "全部字体" : "含中文的字体") : "英文字体", list.filter((font) => rank(font) === Infinity && (kind === "cjk" || !font.cjk))],
  ];
  if (kind === "latin") groups.push(["中文字体里的英文", list.filter((font) => rank(font) === Infinity && font.cjk)]);
  return groups.filter(([, items]) => items.length);
}

function renderList() {
  const host = $("fontList");
  host.textContent = "";
  observer?.disconnect();
  // Rows take on their font only when they scroll into view: hundreds of fonts are not loaded at once.
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) { entry.target.style.fontFamily = `${quoteFamily(entry.target.dataset.family)}, var(--font-ui)`; observer.unobserve(entry.target); }
  }, { root: host, rootMargin: "200px 0px" });
  const current = picker.kind === "latin" ? state.prefs.latinFont : state.prefs.cjkFont;
  picker.rows = [{ family: "" }];
  const query = $("fontSearch").value.trim();
  if (!query) host.append(row({ family: "", label: "默认", note: picker.kind === "latin" ? "跟随“台词风格”（衬线 / 无衬线）" : "使用系统自带的中文字体" }, 0, current === ""));
  else picker.rows = [];
  for (const [title, items] of candidates()) {
    host.append(el("div", { class: "font-group", text: title }));
    for (const font of items) {
      picker.rows.push(font);
      const node = row({ family: font.family, label: displayName(font), note: font.cjk && picker.kind === "latin" ? "中文字体" : "" }, picker.rows.length - 1, current.toLowerCase() === font.family.toLowerCase());
      host.append(node);
      observer.observe(node.querySelector(".font-sample"));
    }
  }
  if (!picker.rows.length) host.append(el("div", { class: "font-empty", text: "没有找到匹配的字体。新装的字体可以点“重新读取”。" }));
  $("fontCount").textContent = `${picker.rows.filter((item) => item.family).length} 个字体`;
  picker.active = Math.min(picker.active, Math.max(0, picker.rows.length - 1));
  paintActive(false);
}

function row({ family, label, note }, index, selected) {
  const sample = el("div", { class: "font-sample", text: SAMPLE[picker.kind], dataset: { family } });
  if (!family) sample.style.fontFamily = picker.kind === "latin" ? (state.prefs.scriptFont === "sans" ? "var(--font-ui)" : "var(--font-serif)") : "var(--font-ui)";
  return el("button", { class: `font-row${selected ? " selected" : ""}`, type: "button", tabindex: "-1", dataset: { family, index: String(index) } }, [
    el("div", { class: "font-label" }, [el("span", { text: label }), note ? el("small", { text: note }) : null, selected ? el("em", { text: "当前" }) : null]),
    sample,
  ]);
}

function move(step) {
  if (!picker.rows.length) return;
  picker.active = Math.max(0, Math.min(picker.rows.length - 1, picker.active + step));
  paintActive(true);
}
function paintActive(scroll) {
  for (const node of $("fontList").querySelectorAll(".font-row")) node.classList.toggle("active", Number(node.dataset.index) === picker.active);
  if (scroll) $("fontList").querySelector(`.font-row[data-index="${picker.active}"]`)?.scrollIntoView({ block: "nearest" });
}

function choose(family) {
  setPref(picker.kind === "latin" ? "latinFont" : "cjkFont", family);
  ctx.applyDisplay();
  renderFontFields();
  $("fontDialog").close();
}
