import { parseListeningScript, createSpeech } from "../shared/project.js";
import { detectTextLanguage } from "../shared/language.js";

const byId = id => document.getElementById(id);
const castKey = unit => unit.speaker + "/" + detectTextLanguage(unit.text).code;
const samples = {
  dialogue: "A: What time does the train leave?\nB: At half past nine.\nA: Then we have time for coffee.",
  reading: "清晨，图书馆开门了。第一缕阳光穿过书架，落在摊开的地图上。\n\n窗边的同学放下铅笔，开始轻声朗读。",
};

export function connectScriptComposer({ tab, suggest, nameFor, pick, append, listen, save }) {
  const source = byId("draftText");
  const roles = byId("draftCast");
  const preview = byId("draftPreview");
  const modeButtons = [...document.querySelectorAll("[data-draft-mode]")];
  let units = [], cast = new Map(), timer, busy = false;
  function draft() {
    return tab().draft ||= { text: "", mode: "dialogue", pace: "natural", position: "end", choices: {} };
  }
  function remember() {
    draft().text = source.value;
    save();
  }
  function resolve() {
    const d = draft();
    units = parseListeningScript(d.text, { mode: d.mode === "reading" ? "paragraph" : "alternate", skipPureNumber: true });
    cast = new Map();
    const assigned = new Map();
    const previous = new Map();
    for (const s of tab().project.segments) {
      if (s.type === "speech" && s.speaker && s.voice) previous.set(s.speaker + "/" + detectTextLanguage(s.text).code, s.voice);
    }
    for (const unit of units) {
      const key = castKey(unit);
      if (cast.has(key)) continue;
      const chosen = d.choices?.[key] || previous.get(unit.speakerLabel + "/" + detectTextLanguage(unit.text).code);
      cast.set(key, { label: unit.speakerLabel, voice: chosen || suggest(unit, assigned), unit });
    }
  }
  function render() {
    clearTimeout(timer);
    resolve();
    const d = draft();
    for (const b of modeButtons) b.setAttribute("aria-pressed", String(b.dataset.draftMode === d.mode));
    source.placeholder = d.mode === "reading" ? "写下或粘贴朗读稿，用空行分段…" : "写下或粘贴对话，每行一轮。可以用 A:、B: 或姓名标记说话人…";
    byId("draftAdd").disabled = !units.length;
    byId("draftListen").disabled = busy || !units.length;
    byId("draftExample").hidden = Boolean(source.value);
    byId("draftBreakdown").hidden = !units.length;
    byId("draftCount").textContent = units.length + " 段 · " + cast.size + " 组配音";
    roles.replaceChildren();
    const labelCounts = new Map();
    for (const { label } of cast.values()) labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
    for (const [key, entry] of cast) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.cast = key;
      const speaker = document.createElement("strong");
      speaker.textContent = labelCounts.get(entry.label) > 1 ? entry.label + " · " + detectTextLanguage(entry.unit.text).label : entry.label;
      const voice = document.createElement("span");
      voice.textContent = nameFor(entry.voice) || "工程默认";
      button.setAttribute("aria-label", "为" + speaker.textContent + "选择声音，当前为" + voice.textContent);
      button.append(speaker,voice);
      roles.append(button);
    }
    if (byId("draftBreakdown").open) renderPreview();
  }
  function renderPreview() {
    preview.replaceChildren();
    for (const unit of units) {
      const li = document.createElement("li");
      const role = document.createElement("strong");
      role.textContent = unit.speakerLabel;
      li.append(role,document.createTextNode(unit.text));
      preview.append(li);
    }
  }
  function sync() {
    clearTimeout(timer);
    const d = draft();
    source.value = d.text || "";
    byId("draftPace").value = d.pace || "natural";
    byId("draftPosition").value = d.position || "end";
    byId("draftOptions").open = false;
    byId("draftBreakdown").open = false;
    render();
  }
  function draftSegments() {
    resolve();
    const d = draft();
    const counts = new Map();
    for (const s of tab().project.segments) if (s.type === "speech") counts.set(s.speaker,(counts.get(s.speaker)||0)+1);
    return units.map(unit => {
      const seq = (counts.get(unit.speakerLabel) || 0) + 1;
      counts.set(unit.speakerLabel,seq);
      return createSpeech({
        title: unit.speakerLabel + " " + seq, speaker: unit.speakerLabel, text: unit.text,
        voice: cast.get(castKey(unit)).voice, repeat: d.pace === "shadow" ? 2 : 1,
        pauseAfter: d.pace === "answer" ? 3000 : d.pace === "shadow" ? 1500 : d.mode === "reading" ? 850 : 450,
      });
    });
  }
  function submit() {
    remember();
    const segments = draftSegments();
    if (!segments.length) return;
    const d = draft();
    d.text = ""; d.choices = {};
    sync();
    append(segments,d.position);
  }
  source.addEventListener("input", () => {
    remember(); clearTimeout(timer);
    byId("draftAdd").disabled = !source.value.trim();
    byId("draftListen").disabled = busy || !source.value.trim();
    byId("draftExample").hidden = Boolean(source.value);
    timer = setTimeout(render,120);
  });
  source.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229 || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key !== "Enter") return;
    event.preventDefault(); event.stopPropagation(); submit();
  });
  for (const b of modeButtons) b.onclick = () => { draft().mode = b.dataset.draftMode; render(); save(); source.focus(); };
  byId("draftExample").onclick = () => { if (source.value) return; source.value = samples[draft().mode]; remember(); render(); source.focus(); };
  byId("draftAdd").onclick = submit;
  byId("draftListen").onclick = () => {
    const segments = draftSegments();
    if (segments.length && !busy) listen(segments);
  };
  for (const [id, key] of [["draftPace","pace"],["draftPosition","position"]]) byId(id).onchange = () => { draft()[key] = byId(id).value; save(); };
  byId("draftBreakdown").ontoggle = () => { if (byId("draftBreakdown").open) renderPreview(); };
  roles.addEventListener("click", event => {
    const button = event.target.closest("[data-cast]");
    if (button) pick(button.dataset.cast,cast.get(button.dataset.cast));
  });
  document.addEventListener("pointerdown", e => {
    const options = byId("draftOptions");
    if (options.open && !options.contains(e.target)) options.open = false;
  });
  return {
    sync, refresh: render,
    setBusy(value) { busy = value; byId("draftListen").disabled = busy || !units.length; },
    assign(key, id) {
      (draft().choices ||= {})[key] = id;
      render(); save();
      [...roles.children].find(b=>b.dataset.cast===key)?.focus({preventScroll:true});
    }
  };
}
