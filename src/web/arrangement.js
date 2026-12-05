import { estimateProjectSeconds, formatDuration } from "../shared/project.js";

const types = { speech: "语音", beep: "提示音", silence: "静音", music: "音乐" };

function clock(seconds) {
  const deciseconds = Math.round(seconds * 10);
  return formatDuration(Math.floor(deciseconds / 10)) + "." + (deciseconds % 10);
}

function rulerTicks(seconds, width, ruler) {
  const fragment = document.createDocumentFragment();
  const ideal = seconds / Math.max(1, Math.floor(width / 86));
  const unit = 10 ** Math.floor(Math.log10(ideal || 1));
  const step = Math.max(0.1, [1, 2, 5, 10].find(n => n * unit >= ideal) * unit);
  const addTick = (time, isEnd = false) => {
    const label = document.createElement("span");
    label.className = isEnd ? "end" : "";
    label.style.left = (seconds ? time / seconds * 100 : 0) + "%";
    label.textContent = step < 1 ? clock(time) : formatDuration(time);
    fragment.append(label);
  };
  addTick(0);
  for (let time = step; time < seconds && (seconds - time) / seconds * width >= 50; time += step) addTick(time);
  if (seconds) addTick(seconds, true);
  ruler.replaceChildren(fragment);
  ruler.style.setProperty("--tick-width", (seconds ? step / seconds * width / 5 : 18) + "px");
}

export function makeArrangement(container, ruler, selectSegment) {
  const panel = container.closest(".arrangement");
  const viewport = panel.querySelector(".arr-viewport");
  const scale = panel.querySelector(".arr-scale");
  const fit = panel.querySelector('[data-zoom="fit"]');
  const zoomIn = panel.querySelector('[data-zoom="in"]');
  const zoomOut = panel.querySelector('[data-zoom="out"]');
  const readout = panel.querySelector("#arrReadout");
  let zoom = 1, total = 0, lastProject = null, entries = new Map();

  const selected = () => container.querySelector('[aria-pressed="true"]');
  function describe(button) {
    const item = entries.get(button?.dataset.clip);
    readout.textContent = item ? item.description : (entries.size ? "选择段落以定位脚本" : "启用段落后可查看时间轨");
    readout.title = readout.textContent;
  }
  function layout() {
    // Cap scroll width so very long scripts retain an inexpensive ruler.
    const limit = Math.max(1, Math.min(64, Math.floor(32000 / Math.max(1, viewport.clientWidth))));
    zoom = Math.min(zoom, limit);
    const width = Math.max(1, viewport.clientWidth * zoom);
    scale.style.width = width + "px";
    rulerTicks(total, width, ruler);
    fit.textContent = zoom === 1 ? "全览" : zoom + "×";
    fit.disabled = zoom === 1;
    zoomOut.disabled = zoom === 1;
    zoomIn.disabled = !entries.size || zoom >= limit;
  }
  function revealClip(button) {
    if (!button || zoom === 1) return;
    const start = button.offsetLeft, end = start + button.offsetWidth;
    if (start < viewport.scrollLeft || end > viewport.scrollLeft + viewport.clientWidth)
      viewport.scrollLeft = Math.max(0, start - viewport.clientWidth / 4);
  }
  panel.querySelector(".arr-zoom").addEventListener("click", e => {
    const action = e.target.closest("button")?.dataset.zoom;
    if (!action) return;
    zoom = action === "fit" ? 1 : action === "in" ? zoom * 2 : Math.max(1, Math.floor(zoom / 2));
    layout(); revealClip(selected());
  });
  new ResizeObserver(layout).observe(viewport);

  container.addEventListener("click", e => {
    const clip = e.target.closest("[data-clip]");
    if (clip) selectSegment(clip.dataset.clip);
  });
  container.addEventListener("keydown", e => {
    const current = e.target.closest("[data-clip]");
    if (!current) return;
    const next = {
      ArrowLeft: current.previousElementSibling, ArrowRight: current.nextElementSibling,
      Home: container.firstElementChild, End: container.lastElementChild
    }[e.key];
    if (next?.dataset.clip) {
      e.preventDefault();
      next.focus({ preventScroll: true });
      revealClip(next);
    }
  });
  container.addEventListener("pointerover", e => describe(e.target.closest("[data-clip]") || selected()));
  container.addEventListener("pointerleave", () => describe(container.contains(document.activeElement) ? document.activeElement : selected()));
  container.addEventListener("focusin", e => describe(e.target));
  container.addEventListener("focusout", e => { if (!container.contains(e.relatedTarget)) describe(selected()); });
  // The script editor also changes aria-pressed when focus moves between cards.
  new MutationObserver(() => {
    const current = selected();
    for (const button of container.children) button.tabIndex = button === (current || container.firstElementChild) ? 0 : -1;
    describe(current);
    revealClip(current);
  }).observe(container, { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });

  return (project, voices, activeId) => {
    if (project.id !== lastProject) { zoom = 1; lastProject = project.id; }
    const settings = { ...project.settings, leadingSilence: 0, trailingSilence: 0 };
    const hasActive = project.segments.some(s => s.enabled);
    let cursor = hasActive ? Math.max(0, Number(project.settings.leadingSilence) || 0) / 1000 : 0;
    total = hasActive ? estimateProjectSeconds(project, voices) : 0;
    const fragment = document.createDocumentFragment();
    const focused = container.contains(document.activeElement) ? document.activeElement.dataset.clip : null;
    const items = new Map();
    project.segments.forEach((segment, index) => {
      if (!segment.enabled) return;
      const secs = Math.max(0, estimateProjectSeconds({ settings, segments: [segment] }, voices));
      const number = String(index + 1).padStart(2, "0");
      const name = segment.title || types[segment.type];
      const description = number + "  " + name + "  ·  " + clock(cursor) + " – " + clock(cursor + secs);
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.clip = segment.id;
      button.className = "clip " + (types[segment.type] ? segment.type : "speech");
      button.setAttribute("aria-pressed", String(activeId === segment.id));
      button.setAttribute("aria-label", "第 " + (index + 1) + " 段，" + name + "，预计 " + secs.toFixed(1) + " 秒");
      button.title = description;
      button.tabIndex = -1;
      button.style.left = (total ? cursor / total * 100 : 0) + "%";
      button.style.width = (total ? secs / total * 100 : 0) + "%";

      const info = document.createElement("span");
      info.className = "clip-info";
      const order = document.createElement("b");
      order.textContent = number;
      const kind = document.createElement("span");
      kind.textContent = segment.type === "speech" ? segment.speaker || types.speech : types[segment.type];
      info.append(order, kind);
      const title = document.createElement("strong");
      title.className = "clip-title";
      title.textContent = name;
      button.append(info, title);
      if (segment.type === "speech" && Number(segment.repeat || 1) === 1 && secs > 0) {
        button.style.setProperty("--pause-tail", Math.min(100, Math.max(0, Number(segment.pauseAfter) || 0) / (secs * 10)) + "%");
      }
      items.set(segment.id, { button, description });
      fragment.append(button);
      cursor += secs;
    });
    entries = items;
    container.replaceChildren(fragment);
    const current = selected() || container.firstElementChild;
    if (current) current.tabIndex = 0;
    if (focused) (entries.get(focused)?.button || current)?.focus({ preventScroll: true });
    panel.querySelector("#estimatedDuration").textContent = formatDuration(total);
    document.getElementById("timelineBrief").textContent = entries.size + " 段 · 约 " + formatDuration(total);
    panel.querySelector("#arrSummary").textContent = entries.size + " 段";
    describe(focused && entries.get(focused)?.button || selected());
    layout();
  };
}
