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
/** `key`: a toast with the same key replaces the previous one instead of stacking on it. */
export function toast(message, { detail = "", actions = [], error = false, timeout, key = "" } = {}) {
  // Edits are undone with Ctrl+Z or the undo button, so "done — 撤销" confirmations are not shown at all.
  if (!error && actions.some((action) => action.label === "撤销")) return () => {};
  const host = $("toasts");
  if (key) for (const old of host.querySelectorAll(`.toast[data-key="${key}"]`)) old.remove();
  const node = el("div", { class: `toast${error ? " error" : ""}`, role: error ? "alert" : "status", dataset: key ? { key } : undefined });
  const msg = el("div", { class: "msg" }, [message]);
  if (detail) msg.append(el("small", { text: detail }));
  node.append(msg);
  const close = () => { node.remove(); clearTimeout(timer); };
  for (const action of actions) node.append(el("button", { text: action.label, onclick: () => { close(); action.run(); } }));
  node.append(el("button", { class: "x", "aria-label": "关闭", html: icon("close", 14), onclick: close }));
  host.append(node);
  while (host.children.length > 3) host.firstElementChild.remove();
  const timer = setTimeout(close, timeout ?? (actions.length ? 9000 : error ? 7000 : 3200));
  return close;
}

// ---- popup menu ------------------------------------------------------------------------
let menuCleanup = null;
export function closeMenu() { if (menuCleanup) menuCleanup(); }
export function openMenu(anchor, items, { align = "start" } = {}) {
  closeMenu();
  const menu = $("menu");
  menu.innerHTML = "";
  for (const item of items) {
    if (item === "-") { menu.append(el("hr")); continue; }
    if (item.label && item.header) { menu.append(el("div", { class: "menu-label", text: item.label })); continue; }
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
  if (top + height > innerHeight - 8) top = Math.max(8, rect.top - height - 4);
  left = clamp(left, 8, innerWidth - width - 8);
  menu.style.left = `${left}px`; menu.style.top = `${top}px`;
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
    menu.hidden = true; menuCleanup = null;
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
