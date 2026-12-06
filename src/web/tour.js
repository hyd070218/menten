// Guided tours: the window dims, one part of it is lit up, and a card beside it explains what it is and what to do.
// A step can just point something out, or ask the user to do it ("点一下高亮的按钮"): the hole in the dimming then
// lets clicks through, and the tour moves on by itself once it is done. "帮我做" does it for them.
//
// Step fields
//   target       selector, element, or () => element: what to light up (missing or hidden: the card sits in the middle)
//   title, body  card text (body is HTML: <b>, <kbd>, <p>); either may be a function of env
//   noBack       no 上一步 on this step (what came before cannot be shown again, e.g. the box that became the script)
//   placement    "auto" (default), "bottom", "top", "left", "right" or "center"
//   prepare(env) runs before the step is shown (open a panel, select a line…); may be async
//   cleanup(env, direction) runs when the step is left
//   interactive  the lit-up part can be clicked and typed into
//   task         { text, done(env), assist: { label, run(env) }, advance = true, delay = 900, doneText }: something
//                for the user to do; 下一步 runs the assist when it has not been done yet
//   focusTarget  with interactive: put the cursor in the lit-up part (a text box) instead of on 下一步
//   skipLabel    text of the exit link on this step (default 退出指引)
//   optional     skip the step when its target is not there
//   skipIf(env)  skip the step
//   buttons      replace 上一步 / 下一步: [{ label, primary, run(env) }] (run may return "stay")
//   padding      space around the lit-up part (px)
import { el, menuOpen } from "./dom.js";
import { icon } from "./icons.js";

let run = null;

export const tourActive = () => Boolean(run);

export function startTour(tour, env = {}, { onEnd } = {}) {
  if (run) stopTour({ completed: false });
  run = { tour, env, onEnd, index: -1, token: 0, target: null, done: false, rect: null, frame: 0, doneTimer: 0, shownAt: 0, pct: 0 };
  run.env.tour = { next, prev, stop: stopTour, go: (id) => go(tour.steps.findIndex((step) => step.id === id), 1) };
  build();
  document.body.classList.add("touring");
  window.addEventListener("keydown", onKey, true);
  Promise.resolve(tour.setup?.(env)).catch(() => {}).then(() => { if (run) go(0, 1); });
  tick();
}

export async function stopTour({ completed = false } = {}) {
  const current = run;
  if (!current) return;
  run = null;
  cancelAnimationFrame(current.frame);
  clearTimeout(current.doneTimer);
  window.removeEventListener("keydown", onKey, true);
  document.body.classList.remove("touring");
  const step = current.tour.steps[current.index];
  try { await step?.cleanup?.(current.env, 0); } catch { /* the window may have changed under the tour */ }
  current.root.classList.add("leaving");
  setTimeout(() => current.root.remove(), 320);
  try { await current.tour.teardown?.(current.env, completed); } catch { /* ignore */ }
  current.onEnd?.(completed);
}

// ---- building ----------------------------------------------------------------------------------------
function build() {
  const blocker = (name) => el("div", { class: `tour-block ${name}`, onpointerdown: nudge });
  const root = el("div", { class: "tour", role: "dialog", "aria-modal": "true", "aria-labelledby": "tourTitle", "aria-describedby": "tourBody" });
  const parts = {
    top: blocker("t"), bottom: blocker("b"), left: blocker("l"), right: blocker("r"), hole: blocker("h"),
    spot: el("div", { class: "tour-spot" }),
    card: el("div", { class: "tour-card", tabindex: "-1" }),
  };
  root.append(parts.top, parts.bottom, parts.left, parts.right, parts.hole, parts.spot, parts.card);
  run.root = root;
  run.parts = parts;
  document.body.append(root);
  requestAnimationFrame(() => root.classList.add("on"));
}

function nudge(event) {
  event.preventDefault();
  if (!run) return;
  const card = run.parts.card;
  card.classList.remove("nudge");
  void card.offsetWidth;
  card.classList.add("nudge");
  const task = run.tour.steps[run.index]?.task;
  if (task && !run.done) card.querySelector(".tour-do")?.classList.add("flash");
}

// ---- navigation --------------------------------------------------------------------------------------
async function go(index, direction) {
  const current = run;
  if (!current) return;
  const steps = current.tour.steps;
  const token = ++current.token;
  clearTimeout(current.doneTimer);
  const previous = steps[current.index];
  if (previous && current.index !== index) {
    try { await previous.cleanup?.(current.env, direction); } catch { /* ignore */ }
  }
  let i = index;
  while (i >= 0 && i < steps.length && steps[i].skipIf?.(current.env)) i += direction || 1;
  if (i >= steps.length) return stopTour({ completed: true });
  if (i < 0) i = 0;
  const step = steps[i];
  current.index = i;
  current.direction = direction;
  current.done = false;
  current.root.classList.add("busy");
  try { await step.prepare?.(current.env); } catch { /* a step that cannot get ready is shown without its target */ }
  await frames(2);
  if (run !== current || token !== current.token) return;
  const target = resolve(step);
  if (!target && step.optional) return go(i + (direction || 1), direction || 1);
  current.target = target;
  if (target) reveal(target);
  current.root.classList.remove("busy");
  current.shownAt = performance.now();
  renderCard(step, i);
}

function next() {
  const current = run;
  if (!current) return;
  const step = current.tour.steps[current.index];
  if (step?.task && !current.done && step.task.assist && !step.task.done?.(current.env)) {
    Promise.resolve(step.task.assist.run(current.env)).catch(() => {}).then(() => setTimeout(() => { if (run === current) go(current.index + 1, 1); }, 380));
    return;
  }
  go(current.index + 1, 1);
}
function prev() {
  if (!run || run.index <= 0 || run.tour.steps[run.index]?.noBack) return;
  let i = run.index - 1;
  while (i > 0 && run.tour.steps[i].skipIf?.(run.env)) i -= 1;
  go(i, -1);
}

function onKey(event) {
  if (!run) return;
  if (event.key === "Escape") {
    if (menuOpen()) return; // the menu closes first
    event.preventDefault(); event.stopPropagation(); stopTour({ completed: false }); return;
  }
  if (event.target.closest?.("input, textarea, select, [contenteditable='true']")) return;
  if (event.key === "ArrowRight" || event.key === "PageDown") { event.preventDefault(); event.stopPropagation(); next(); }
  else if (event.key === "ArrowLeft" || event.key === "PageUp") { event.preventDefault(); event.stopPropagation(); prev(); }
}

// ---- the card ----------------------------------------------------------------------------------------
function renderCard(step, index) {
  const { card } = run.parts;
  const steps = run.tour.steps;
  const total = steps.filter((item) => !item.skipIf?.(run.env)).length;
  const position = steps.slice(0, index + 1).filter((item) => !item.skipIf?.(run.env)).length;
  card.textContent = "";
  card.classList.remove("swap", "nudge");
  void card.offsetWidth;
  card.classList.add("swap");
  card.classList.toggle("wide", Boolean(step.wide));
  const head = el("div", { class: "tour-head" }, [
    el("span", { class: "tour-kicker", text: run.tour.title }),
    el("span", { class: "tour-count", text: `${position} / ${total}` }),
  ]);
  const pct = (position / total) * 100;
  const bar = el("i", { style: { width: `${run.pct}%` } });
  const progress = el("div", { class: "tour-progress" }, [bar]);
  requestAnimationFrame(() => { bar.style.width = `${pct}%`; });
  run.pct = pct;
  const body = el("div", { class: "tour-text" }, [
    el("h3", { id: "tourTitle", text: text(step.title) }),
    el("div", { id: "tourBody", class: "tour-body", html: text(step.body) }),
  ]);
  card.append(head, progress, body);
  if (step.task) {
    const doRow = el("div", { class: "tour-do" }, [
      el("span", { class: "tour-do-icon", html: icon("pointer", 15) }),
      el("span", { class: "tour-do-text", html: step.task.text }),
    ]);
    if (step.task.assist) doRow.append(el("button", { type: "button", class: "tour-assist", text: step.task.assist.label, onclick: () => runAssist(step) }));
    card.append(doRow);
  }
  const foot = el("div", { class: "tour-foot" });
  if (step.buttons) {
    foot.classList.add("choices");
    for (const button of step.buttons) {
      const current = run;
      foot.append(el("button", { type: "button", class: `btn small${button.primary ? " primary" : button.quiet ? " ghost" : ""}`, text: button.label, onclick: async () => {
        const result = await button.run?.(current.env);
        if (result !== "stay" && run === current) stopTour({ completed: true });
      } }));
    }
  } else {
    const last = position === total;
    foot.append(
      el("button", { type: "button", class: "tour-skip", text: step.skipLabel || "退出指引", title: "Esc", onclick: () => stopTour({ completed: false }) }),
      el("span", { class: "toolbar-gap" }),
    );
    if (index > 0 && !step.noBack) foot.append(el("button", { type: "button", class: "btn small ghost", html: `${icon("arrowLeft", 14)}<span>上一步</span>`, title: "←", onclick: prev }));
    foot.append(el("button", { type: "button", class: "btn small primary tour-next", html: `<span>${last ? "完成" : index === 0 && !step.target ? "开始" : "下一步"}</span>${last ? "" : icon("arrowRight", 14)}`, title: "→", onclick: next }));
  }
  card.append(foot);
  const focusTarget = step.interactive && step.focusTarget ? run.target : card.querySelector(".tour-next, .tour-foot .btn.primary");
  focusTarget?.focus?.({ preventScroll: true });
  run.rect = null; // place the card on the next frame
}

function text(value) {
  try { return (typeof value === "function" ? value(run.env) : value) || ""; } catch { return ""; }
}

async function runAssist(step) {
  const current = run;
  try { await step.task.assist.run(current.env); } catch { /* ignore */ }
}

function markDone(step) {
  const current = run;
  current.done = true;
  const row = current.parts.card.querySelector(".tour-do");
  if (row) {
    row.classList.add("done");
    row.querySelector(".tour-do-icon").innerHTML = icon("check", 15);
    row.querySelector(".tour-do-text").textContent = step.task.doneText || "做得好！";
    row.querySelector(".tour-assist")?.remove();
  }
  current.parts.spot.classList.remove("pulse");
  if (step.task.advance !== false && current.direction !== -1) current.doneTimer = setTimeout(() => { if (run === current) go(current.index + 1, 1); }, step.task.delay ?? 900);
}

// ---- placement ---------------------------------------------------------------------------------------
function resolve(step) {
  let target = step.target;
  try { if (typeof target === "function") target = target(run.env); } catch { target = null; }
  if (typeof target === "string") target = document.querySelector(target);
  if (!(target instanceof Element)) return null;
  const box = target.getBoundingClientRect();
  if (!box.width && !box.height) return null;
  if (target.closest("[hidden]") || getComputedStyle(target).visibility === "hidden") return null;
  return target;
}

function reveal(target) {
  const box = target.getBoundingClientRect();
  const margin = 72;
  if (box.top < margin || box.bottom > innerHeight - margin || box.left < 0 || box.right > innerWidth) {
    target.scrollIntoView({ block: box.height > innerHeight * 0.6 ? "start" : "center", inline: "nearest", behavior: "smooth" });
  }
}

const frames = (count) => new Promise((resolve) => { const step = (n) => (n ? requestAnimationFrame(() => step(n - 1)) : resolve()); step(count); });

function tick() {
  if (!run) return;
  run.frame = requestAnimationFrame(tick);
  if (run.index < 0) return;
  // Inside an open modal dialog everything else is inert, so the tour has to live in it.
  const host = document.querySelector("dialog[open]:modal") || document.body;
  if (run.root.parentElement !== host) { host.append(run.root); run.rect = null; }
  // While a dialog is still sliding in, it is what "fixed" is measured against: wait until it has settled.
  const settling = host !== document.body && getComputedStyle(host).transform !== "none";
  run.root.classList.toggle("settling", settling);
  if (settling) { run.rect = null; return; }
  const step = run.tour.steps[run.index];
  const target = resolve(step) || (run.target?.isConnected ? resolve({ target: run.target }) : null);
  // Done, and what was lit up went away with it (the box that became the script): keep the picture as it is.
  if (!target && run.done && run.rect) return;
  run.target = target;
  if (step.task && !run.done && !run.root.classList.contains("busy") && performance.now() - run.shownAt > 250) {
    let done = false;
    try { done = Boolean(step.task.done?.(run.env)); } catch { done = false; }
    if (done) markDone(step);
  }
  const origin = run.root.getBoundingClientRect();
  const width = origin.width, height = origin.height;
  let hole;
  if (target && step.placement !== "center") {
    const box = target.getBoundingClientRect();
    const pad = step.padding ?? 6;
    hole = {
      left: Math.max(4, box.left - origin.left - pad), top: Math.max(4, box.top - origin.top - pad),
      right: Math.min(width - 4, box.right - origin.left + pad), bottom: Math.min(height - 4, box.bottom - origin.top + pad),
    };
    if (hole.right - hole.left < 8 || hole.bottom - hole.top < 8) hole = null;
  }
  const key = hole ? `${Math.round(hole.left)},${Math.round(hole.top)},${Math.round(hole.right)},${Math.round(hole.bottom)},${width},${height}` : `c${width},${height}`;
  const cardKey = `${run.parts.card.offsetWidth}x${run.parts.card.offsetHeight}`;
  if (key === run.rect && cardKey === run.cardKey) return;
  run.rect = key;
  run.cardKey = cardKey;
  layout(hole, width, height, step);
}

function layout(hole, width, height, step) {
  const { top, bottom, left, right, hole: holeBlock, spot, card } = run.parts;
  const box = (node, x, y, w, h) => Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${Math.max(0, w)}px`, height: `${Math.max(0, h)}px` });
  if (hole) {
    box(top, 0, 0, width, hole.top);
    box(bottom, 0, hole.bottom, width, height - hole.bottom);
    box(left, 0, hole.top, hole.left, hole.bottom - hole.top);
    box(right, hole.right, hole.top, width - hole.right, hole.bottom - hole.top);
    box(holeBlock, hole.left, hole.top, hole.right - hole.left, hole.bottom - hole.top);
    holeBlock.hidden = Boolean(step.interactive);
    box(spot, hole.left, hole.top, hole.right - hole.left, hole.bottom - hole.top);
    spot.classList.toggle("pulse", Boolean(step.task) && !run.done);
  } else {
    box(top, 0, 0, width, height);
    for (const node of [bottom, left, right, holeBlock]) box(node, 0, 0, 0, 0);
    box(spot, width / 2, height / 2, 0, 0);
    spot.classList.remove("pulse");
  }
  spot.classList.toggle("empty", !hole);
  placeCard(card, hole, width, height, step.placement || "auto");
}

function placeCard(card, hole, width, height, placement) {
  const gap = 16, edge = 12;
  const w = card.offsetWidth, h = card.offsetHeight;
  let x, y, side = "none";
  if (!hole || placement === "center") {
    x = (width - w) / 2; y = Math.max(edge, (height - h) / 2 - height * 0.04);
  } else {
    const room = {
      bottom: height - hole.bottom - gap - edge, top: hole.top - gap - edge,
      right: width - hole.right - gap - edge, left: hole.left - gap - edge,
    };
    const fits = { bottom: room.bottom >= h, top: room.top >= h, right: room.right >= w, left: room.left >= w };
    const tall = hole.bottom - hole.top > (hole.right - hole.left) * 1.2;
    const order = placement !== "auto" ? [placement, "bottom", "top", "right", "left"] : tall ? ["right", "left", "bottom", "top"] : ["bottom", "top", "right", "left"];
    side = order.find((name) => fits[name]) || "inside";
    const cx = (hole.left + hole.right) / 2, cy = (hole.top + hole.bottom) / 2;
    if (side === "bottom") { x = cx - w / 2; y = hole.bottom + gap; }
    else if (side === "top") { x = cx - w / 2; y = hole.top - gap - h; }
    else if (side === "right") { x = hole.right + gap; y = cy - h / 2; }
    else if (side === "left") { x = hole.left - gap - w; y = cy - h / 2; }
    else { x = hole.right - w - 20; y = hole.bottom - h - 20; } // a big area: the card sits inside its corner
    x = Math.min(Math.max(edge, x), width - w - edge);
    y = Math.min(Math.max(edge, y), height - h - edge);
    const arrow = side === "bottom" || side === "top" ? Math.min(Math.max(18, cx - x), w - 18) : Math.min(Math.max(18, cy - y), h - 18);
    card.style.setProperty("--arrow", `${arrow}px`);
  }
  card.dataset.side = side;
  card.style.left = `${Math.round(x)}px`;
  card.style.top = `${Math.round(y)}px`;
  // The very first frame is put in place directly; from then on the card and the light glide between steps.
  if (!run.root.classList.contains("ready")) requestAnimationFrame(() => run?.root.classList.add("ready"));
}
