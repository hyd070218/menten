import { cloneSegment } from "./project.js";

export function splitSpeechAt(segment, offset) {
  const text = String(segment.text || "");
  if (segment.type !== "speech" || !Number.isInteger(offset) || offset <= 0 || offset >= text.length) return null;
  // A DOM selection is measured in UTF-16 code units.
  if (/^[\uDC00-\uDFFF]$/.test(text[offset])) return null;
  const left = text.slice(0, offset).trimEnd();
  const right = text.slice(offset).trimStart();
  if (!left.trim() || !right.trim()) return null;
  return [
    { ...segment, text: left, pauseAfter: 0 },
    { ...cloneSegment(segment), title: (segment.title || "语音段") + "（续）", text: right, pauseBefore: 0 }
  ];
}

export function mergeSpeechPair(first, next) {
  if (first?.type !== "speech" || next?.type !== "speech") return null;
  const left = String(first.text || "").trimEnd();
  const right = String(next.text || "").trimStart();
  const text = left && right ? left + "\n" + right : left + right;
  const pause = Number(first.pauseAfter || 0) + Number(next.pauseBefore || 0);
  const changes = [];
  if (pause > 0) changes.push(`移除两段之间的 ${pause} ms 停顿。`);
  const differing = [
    ["speaker", "说话人"], ["voice", "声音"], ["rate", "语速"], ["pitch", "音调"],
    ["volume", "音量"], ["style", "风格"], ["styleDegree", "风格强度"], ["role", "角色"],
    ["enabled", "启用状态"], ["repeat", "重复次数"],
  ].filter(([key]) => String(first[key] ?? "") !== String(next[key] ?? ""));
  if (differing.length) changes.push("下一段将沿用本段的" + differing.map(([, label]) => label).join("、") + "。");
  if (Number(first.repeat) > 1) changes.push(`合并后的全文将整体播放 ${first.repeat} 次。`);
  return { segment: { ...first, text, pauseAfter: next.pauseAfter }, changes, caret: left.length };
}

export function matchesSegment(segment, query) {
  const term = query.trim().toLocaleLowerCase();
  return !term || [segment.title, segment.speaker, segment.text, segment.fileName].some(value => String(value || "").toLocaleLowerCase().includes(term));
}

// History is local to a tab. Keep both the number of edits and their combined size bounded.
export class ProjectHistory {
  constructor(project) {
    this.entries = [this.snapshot(project)];
    this.index = 0;
    this.group = null;
  }
  snapshot({ name, settings, segments }) {
    return JSON.stringify({ name, settings, segments });
  }
  record(project, group = null) {
    const next = this.snapshot(project);
    if (next === this.entries[this.index]) return;
    this.entries.length = this.index + 1;
    if (group && group === this.group && this.index > 0) this.entries[this.index] = next;
    else {
      this.entries.push(next);
      this.index++;
    }
    this.group = group;
    let size = this.entries.reduce((sum, item) => sum + item.length, 0);
    while (this.index > 0 && (this.entries.length > 41 || size > 8_000_000)) {
      size -= this.entries.shift().length;
      this.index--;
    }
  }
  step(direction) {
    const next = this.index + direction;
    if (next < 0 || next >= this.entries.length) return null;
    this.group = null;
    this.index = next;
    return JSON.parse(this.entries[next]);
  }
}
