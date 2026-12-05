// Installed fonts, read straight from the font files: family names (English and Chinese), whether the font
// covers Chinese, and whether it is a symbol font. Only the table directory, `name` and `OS/2` are read, so
// scanning a Windows font folder (hundreds of files, some of them 20 MB) takes a fraction of a second.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FONT_FILE = /\.(ttf|otf|ttc|otc)$/i;
const CHINESE_LANGS = new Map([[0x0804, "zh-CN"], [0x1004, "zh-SG"], [0x0404, "zh-TW"], [0x0c04, "zh-HK"], [0x1404, "zh-MO"]]);

export function fontDirectories(platform = process.platform, env = process.env) {
  const home = os.homedir();
  if (platform === "win32") {
    const windows = env.WINDIR || env.SystemRoot || "C:\\Windows";
    const dirs = [path.join(windows, "Fonts")];
    // Fonts installed "for this user only" (Windows 10 1809 and later).
    if (env.LOCALAPPDATA) dirs.push(path.join(env.LOCALAPPDATA, "Microsoft", "Windows", "Fonts"));
    return dirs;
  }
  if (platform === "darwin") return ["/System/Library/Fonts", "/Library/Fonts", path.join(home, "Library", "Fonts")];
  return ["/usr/share/fonts", "/usr/local/share/fonts", path.join(home, ".fonts"), path.join(home, ".local", "share", "fonts")];
}

function decodeName(buffer, platformID, encodingID) {
  if (platformID === 0 || (platformID === 3 && (encodingID === 0 || encodingID === 1 || encodingID === 10))) {
    let text = "";
    for (let i = 0; i + 1 < buffer.length; i += 2) text += String.fromCharCode(buffer.readUInt16BE(i));
    return text;
  }
  if (platformID === 1 && encodingID === 0) return buffer.toString("latin1");
  return "";
}

/** Parse one font (sfnt) whose table directory starts at `offset`; `read(position, length)` returns bytes. */
function parseFace(read, offset) {
  const head = read(offset, 12);
  const tag = head.toString("latin1", 0, 4);
  if (!["\0\x01\0\0", "OTTO", "true", "typ1"].includes(tag)) return null;
  const numTables = head.readUInt16BE(4);
  if (!numTables || numTables > 200) return null;
  const directory = read(offset + 12, numTables * 16);
  const tables = new Map();
  for (let i = 0; i < numTables; i += 1) {
    const at = i * 16;
    tables.set(directory.toString("latin1", at, at + 4), { offset: directory.readUInt32BE(at + 8), length: directory.readUInt32BE(at + 12) });
  }
  const nameTable = tables.get("name");
  if (!nameTable || nameTable.length < 6 || nameTable.length > 4 << 20) return null;
  const name = read(nameTable.offset, nameTable.length);
  const count = name.readUInt16BE(2);
  const stringOffset = name.readUInt16BE(4);
  const names = new Map(); // nameID -> { en, zh, any }
  let symbol = false;
  for (let i = 0; i < count && 6 + i * 12 + 12 <= name.length; i += 1) {
    const at = 6 + i * 12;
    const platformID = name.readUInt16BE(at), encodingID = name.readUInt16BE(at + 2), languageID = name.readUInt16BE(at + 4);
    const nameID = name.readUInt16BE(at + 6), length = name.readUInt16BE(at + 8), start = stringOffset + name.readUInt16BE(at + 10);
    if (![1, 2, 4, 16, 17].includes(nameID) || start + length > name.length) continue;
    if (platformID === 3 && encodingID === 0) symbol = true;
    const text = decodeName(name.subarray(start, start + length), platformID, encodingID).replace(/\0/g, "").trim();
    if (!text) continue;
    const entry = names.get(nameID) || {};
    if (platformID === 3 && languageID === 0x0409) entry.en = text;
    else if (platformID === 3 && CHINESE_LANGS.has(languageID)) entry.zh = entry.zh && languageID !== 0x0804 ? entry.zh : text;
    else if (platformID === 1 && languageID === 0 && !entry.mac) entry.mac = text;
    else if (!entry.any) entry.any = text;
    names.set(nameID, entry);
  }
  const pick = (id) => { const entry = names.get(id); return entry ? entry.en || entry.mac || entry.any || "" : ""; };
  // CSS matches the typographic family (name 16) where there is one: "Source Han Sans SC", not "… Medium".
  const family = pick(16) || pick(1);
  if (!family) return null;
  const local = names.get(16)?.zh || names.get(1)?.zh || "";
  let cjk = false, latin = true;
  const os2 = tables.get("OS/2");
  if (os2 && os2.length >= 58) {
    const table = read(os2.offset, Math.min(os2.length, 86));
    const unicode1 = table.readUInt32BE(42), unicode2 = table.readUInt32BE(46);
    latin = Boolean(unicode1 & 1) || unicode1 === 0;
    // Unicode range bit 59 (CJK Unified Ideographs); code pages 936 / 950 (bits 18 and 20).
    cjk = Boolean(unicode2 & (1 << (59 - 32)));
    if (table.readUInt16BE(0) >= 1 && table.length >= 82) {
      const pages = table.readUInt32BE(78);
      if (pages & ((1 << 18) | (1 << 20))) cjk = true;
      if (pages & (1 << 31)) symbol = true;
    }
  }
  if (!cjk && /[\u3400-\u9fff]/.test(local)) cjk = true;
  return { family, local: local && local !== family ? local : "", style: pick(17) || pick(2) || "", cjk, latin, symbol };
}

/** All faces in one font file (a .ttc collection holds several). */
export function readFontFile(file) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const read = (position, length) => {
      if (position < 0 || length < 0 || position + length > size) throw new RangeError("font table outside the file");
      const buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, position);
      return buffer;
    };
    const head = read(0, 12);
    const offsets = head.toString("latin1", 0, 4) === "ttcf" ? Array.from({ length: Math.min(64, head.readUInt32BE(8)) }, (_, i) => read(12 + i * 4, 4).readUInt32BE(0)) : [0];
    const faces = [];
    for (const offset of offsets) {
      try { const face = parseFace(read, offset); if (face) faces.push(face); } catch { /* skip a damaged face */ }
    }
    return faces;
  } finally {
    fs.closeSync(fd);
  }
}

function* fontFiles(dir, depth = 0) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && depth < 4) yield* fontFiles(full, depth + 1);
    else if ((entry.isFile() || entry.isSymbolicLink()) && FONT_FILE.test(entry.name)) yield full;
  }
}

/**
 * Font families installed on this computer, one entry per family:
 * { family (name to use in CSS), local (Chinese name, if any), cjk, latin }.
 */
export function listFonts(dirs = fontDirectories()) {
  const families = new Map();
  for (const dir of dirs) {
    for (const file of fontFiles(dir)) {
      let faces = [];
      try { faces = readFontFile(file); } catch { continue; }
      for (const face of faces) {
        // Symbol fonts, vertical "@" fonts and hidden system faces (".SF NS") cannot set text.
        if (face.symbol || /^[@.]/.test(face.family) || /emoji/i.test(face.family)) continue;
        const key = face.family.toLowerCase();
        const known = families.get(key);
        if (known) {
          known.cjk ||= face.cjk;
          known.latin ||= face.latin;
          if (!known.local && face.local) known.local = face.local;
          known.faces += 1;
        } else families.set(key, { family: face.family, local: face.local, cjk: face.cjk, latin: face.latin, faces: 1 });
      }
    }
  }
  return [...families.values()].sort((a, b) => a.family.localeCompare(b.family, "en", { sensitivity: "base" }));
}

let cached = null;
/** Scanned once per run; `refresh` rescans (after the user installs a font). */
export function installedFonts({ refresh = false } = {}) {
  if (!cached || refresh) {
    const started = Date.now();
    const fonts = listFonts();
    cached = { fonts, scannedAt: new Date().toISOString(), ms: Date.now() - started };
  }
  return cached;
}
