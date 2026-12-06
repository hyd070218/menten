import { icon } from "./icons.js";

export const $ = (id) => document.getElementById(id);
export const escapeHtml = (value = "") => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function debounce(fn, ms, maxWait = 0) {
  let timer = 0;
  let first = 0;
  const fire = (args) => { clearTimeout(timer); first = 0; fn(...args); };
  const run = (...args) => {
    clearTimeout(timer);
    const now = Date.now();
    if (!first) first = now;
    const wait = maxWait ? Math.max(0, Math.min(ms, first + maxWait - now)) : ms;
    timer = setTimeout(() => fire(args), wait);
  };
  run.flush = (...args) => fire(args);
  run.cancel = () => { clearTimeout(timer); first = 0; };
  return run;
}

export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "html") node.innerHTML = value;
    else if (key === "style" && typeof value === "object") {
      for (const [prop, val] of Object.entries(value)) {
        if (val == null) continue;
        if (prop.startsWith("--")) node.style.setProperty(prop, val); else node.style[prop] = val;
      }
    }
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else if (key === "dataset") Object.assign(node.dataset, value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of [].concat(children)) if (child != null && child !== false) node.append(child);
  return node;
}

export function fmtTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
export const fmtSeconds = (ms) => {
  const s = (Number(ms) || 0) / 1000;
  return `${s >= 10 ? Math.round(s) : Math.round(s * 10) / 10}s`;
};

// ---- toasts ------------------------------------------------------------------------
/**
 * Feedback without pop-ups: one quiet line of text in the status bar at the bottom of the window (red for
 * errors; actions such as “打开文件夹” become small links in that line). It is replaced by the next message and
 * clears itself after a while. Edits are undone with Ctrl+Z or the toolbar, so "done — 撤销" messages are
 * dropped altogether. Returns a function that clears this message.
 */
let noteSeq = 0;
let noteTimer = 0;
export function toast(message, { detail = "", actions = [], error = false, timeout } = {}) {
  if (!error && actions.some((action) => action.label === "撤销")) return () => {};
  const note = $("statusNote");
  if (!note) return () => {};
  const seq = ++noteSeq;
  const clear = () => { if (seq !== noteSeq) return; clearTimeout(noteTimer); note.hidden = true; note.textContent = ""; };
  note.textContent = "";
  note.classList.toggle("error", error);
  note.setAttribute("role", error ? "alert" : "status");
  note.title = detail ? `${message}\n${detail}` : message;
  note.append(el("span", { class: "sn-text", text: detail ? `${message}　${detail}` : message }));
  for (const action of actions) note.append(el("button", { class: "sn-action", type: "button", text: action.label, onclick: () => { clear(); action.run(); } }));
  note.hidden = false;
  note.classList.remove("enter");
  void note.offsetWidth; // replay the entrance for a new message
  note.classList.add("enter");
  clearTimeout(noteTimer);
  noteTimer = setTimeout(clear, timeout ?? (actions.length ? 20000 : error ? 15000 : 6000));
  return clear;
}

// ---- popup menu ------------------------------------------------------------------------
let menuCleanup = null;
let menuHideTimer = 0;
export function closeMenu() { if (menuCleanup) menuCleanup(); }
/** Whether a popup menu is showing (and not on its way out). */
export const menuOpen = () => { const menu = $("menu"); return Boolean(menu && !menu.hidden && !menu.classList.contains("closing")); };
export function openMenu(anchor, items, { align = "start" } = {}) {
  closeMenu();
  const menu = $("menu");
  clearTimeout(menuHideTimer);
  menu.classList.remove("closing", "opening");
  void menu.offsetWidth; // so the entrance plays again when one menu replaces another
  menu.innerHTML = "";
  for (const item of items) {
    if (item === "-") { menu.append(el("hr")); continue; }
    if (item.label && item.header) { menu.append(el("div", { class: "menu-label", text: item.label })); continue; }
    if (item.info) { menu.append(el("div", { class: `menu-info${item.tone ? ` ${item.tone}` : ""}`, text: item.label, title: item.title || null })); continue; }
    // A row of choices that keeps the menu open (e.g. "插在上方 / 插在下方").
    if (item.choices) {
      const row = el("div", { class: "menu-choice", role: "group", "aria-label": item.label || null });
      if (item.label) row.append(el("span", { class: "menu-choice-label", text: item.label }));
      const box = el("div", { class: "menu-choice-box" });
      for (const choice of item.choices) {
        const button = el("button", { type: "button", role: "menuitemradio", "aria-checked": String(Boolean(choice.active)), class: choice.active ? "on" : null, title: choice.title || null });
        if (choice.icon) button.insertAdjacentHTML("beforeend", icon(choice.icon, 14));
        button.append(el("span", { text: choice.label }));
        button.addEventListener("click", (event) => { event.stopPropagation(); choice.run?.(); });
        box.append(button);
      }
      row.append(box);
      menu.append(row);
      continue;
    }
    const button = el("button", { role: "menuitem", class: [item.checked ? "checked" : "", item.danger ? "danger" : ""].join(" ").trim() || null, disabled: item.disabled || null });
    if (item.color) button.append(el("span", { class: "dot", style: { background: item.color } }));
    else if (item.icon) button.insertAdjacentHTML("beforeend", icon(item.icon, 15));
    button.append(el("span", { text: item.label }));
    if (item.hint) button.append(el("span", { class: "hint", text: item.hint }));
    button.addEventListener("click", (event) => { event.stopPropagation(); closeMenu(); item.run?.(); });
    menu.append(button);
  }
  menu.hidden = false;
  const rect = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  const width = menu.offsetWidth, height = menu.offsetHeight;
  let left = align === "end" ? rect.right - width : rect.left;
  let top = rect.bottom + 4;
  const above = top + height > innerHeight - 8;
  if (above) top = Math.max(8, rect.top - height - 4);
  left = clamp(left, 8, innerWidth - width - 8);
  menu.style.left = `${left}px`; menu.style.top = `${top}px`;
  // Grows out of the button it belongs to.
  const originX = clamp((rect.left + rect.right) / 2 - left, 12, width - 12);
  menu.style.transformOrigin = `${Math.round(originX)}px ${above ? "100%" : "0"}`;
  menu.classList.add("opening");
  const buttons = [...menu.querySelectorAll("button:not([disabled])")];
  let index = -1;
  const onKey = (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeMenu(); anchor.focus?.(); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault(); event.stopPropagation();
      index = (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[index]?.focus();
    }
  };
  const onDown = (event) => { if (!menu.contains(event.target)) closeMenu(); };
  setTimeout(() => { document.addEventListener("pointerdown", onDown, true); }, 0);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("blur", closeMenu);
  menuCleanup = () => {
    menuCleanup = null;
    // A short fade before it goes; a menu opened meanwhile cancels it.
    menu.classList.remove("opening");
    menu.classList.add("closing");
    clearTimeout(menuHideTimer);
    menuHideTimer = setTimeout(() => { menu.hidden = true; menu.classList.remove("closing"); }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 110);
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("blur", closeMenu);
  };
  return menu;
}

// ---- dialogs ------------------------------------------------------------------------
export function wireDialog(dialog) {
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close("cancel");
    if (event.target.closest("[data-close]")) dialog.close("cancel");
  });
}

/**
 * Every dialog keeps its title and buttons in view and scrolls the part in between (see .dialog-card in app.css).
 * This adds the cues: a shadow under the title once scrolled, and one above the buttons while more is below.
 * The wheel over a focused number box scrolls the dialog instead of changing the number.
 */
const SCROLL_BODY = ".form-grid, .confirm-body, .help-body, .rate-dialog, .voice-list, .media-list, .font-list";
export function initDialogScroll() {
  for (const dialog of document.querySelectorAll("dialog.dialog")) {
    const card = dialog.querySelector(".dialog-card");
    const body = card && [...card.children].find((child) => child.matches(SCROLL_BODY));
    if (!body) continue;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        card.classList.toggle("scrolled", body.scrollTop > 1);
        card.classList.toggle("more-below", body.scrollTop + body.clientHeight < body.scrollHeight - 2);
      });
    };
    body.addEventListener("scroll", update, { passive: true });
    new ResizeObserver(update).observe(body);
    // Opening, and content filled in or shown/hidden while open (e.g. the 采样率 field).
    new MutationObserver(() => { if (dialog.open) update(); }).observe(dialog, { attributes: true, attributeFilter: ["open", "hidden"], childList: true, subtree: true });
    dialog.addEventListener("wheel", (event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.type === "number" && document.activeElement === target) target.blur();
    }, { passive: true });
  }
  window.addEventListener("resize", () => {
    for (const dialog of document.querySelectorAll("dialog.dialog[open]")) dialog.querySelector(SCROLL_BODY)?.dispatchEvent(new Event("scroll"));
  });
}

export function confirmDialog({ title, body, ok = "确定", cancel = "取消", danger = false }) {
  const dialog = $("confirmDialog");
  $("confirmTitle").textContent = title;
  const container = $("confirmBody");
  container.innerHTML = "";
  if (typeof body === "string") container.textContent = body; else if (body) container.append(body);
  $("confirmOk").textContent = ok;
  $("confirmCancel").textContent = cancel;
  $("confirmCancel").hidden = !cancel;
  $("confirmOk").classList.toggle("danger", danger);
  dialog.returnValue = "";
  dialog.showModal();
  $("confirmOk").focus();
  return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true }));
}

export function autoGrow(textarea) {
  textarea.style.height = "0px";
  textarea.style.height = `${textarea.scrollHeight}px`;
}

/**
 * The pill of a .segmented switch slides to the chosen option instead of jumping there. Each switch gets one
 * thumb that follows its button with aria-pressed="true" (set by whatever code owns the switch).
 */
export function initSegmentedThumbs(root = document) {
  for (const group of root.querySelectorAll(".segmented")) {
    if (group.querySelector(":scope > .seg-thumb")) continue;
    const thumb = el("i", { class: "seg-thumb", "aria-hidden": "true" });
    group.prepend(thumb);
    group.classList.add("has-thumb");
    let frame = 0;
    const place = () => {
      frame = 0;
      const on = group.querySelector(':scope > button[aria-pressed="true"]');
      if (!on || !on.offsetWidth) { thumb.style.opacity = "0"; return; }
      const first = thumb.style.opacity !== "1"; // just shown: no slide from where it was last time
      if (first) thumb.classList.add("still");
      thumb.style.width = `${on.offsetWidth}px`;
      thumb.style.transform = `translateX(${on.offsetLeft}px)`;
      thumb.style.opacity = "1";
      if (first) { void thumb.offsetWidth; thumb.classList.remove("still"); }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    new MutationObserver(schedule).observe(group, { attributes: true, attributeFilter: ["aria-pressed"], subtree: true, childList: true });
    new ResizeObserver(schedule).observe(group);
    place();
  }
}
