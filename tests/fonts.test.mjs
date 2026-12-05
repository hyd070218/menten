import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readFontFile, listFonts } from "../src/windows/fonts.js";

// A minimal sfnt face: a `name` table (English + Chinese family names) and an `OS/2` table.
function nameTable(records) {
  const strings = records.map((record) => Buffer.from(record.text, "utf16le").swap16());
  const header = Buffer.alloc(6 + records.length * 12);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(records.length, 2);
  header.writeUInt16BE(header.length, 4);
  let offset = 0;
  records.forEach((record, index) => {
    const at = 6 + index * 12;
    header.writeUInt16BE(3, at); header.writeUInt16BE(record.encoding ?? 1, at + 2); header.writeUInt16BE(record.lang, at + 4);
    header.writeUInt16BE(record.id, at + 6); header.writeUInt16BE(strings[index].length, at + 8); header.writeUInt16BE(offset, at + 10);
    offset += strings[index].length;
  });
  return Buffer.concat([header, ...strings]);
}
function os2Table({ cjk = false, latin = true } = {}) {
  const table = Buffer.alloc(86);
  table.writeUInt16BE(1, 0);
  table.writeUInt32BE(latin ? 1 : 0, 42);
  table.writeUInt32BE(cjk ? 1 << 27 : 0, 46);
  table.writeUInt32BE(cjk ? (1 << 18) | 1 : 1, 78);
  return table;
}
function face(tables, base = 0) {
  const tags = Object.keys(tables).sort();
  const head = Buffer.alloc(12 + tags.length * 16);
  head.write("\0\x01\0\0", 0, "latin1");
  head.writeUInt16BE(tags.length, 4);
  let offset = base + head.length;
  const bodies = [];
  tags.forEach((tag, index) => {
    const body = tables[tag];
    const at = 12 + index * 16;
    head.write(tag.padEnd(4, " "), at, "latin1");
    head.writeUInt32BE(offset, at + 8); head.writeUInt32BE(body.length, at + 12);
    const padded = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
    bodies.push(padded);
    offset += padded.length;
  });
  return Buffer.concat([head, ...bodies]);
}

const chinese = { name: nameTable([{ id: 1, lang: 0x409, text: "Test Hei" }, { id: 1, lang: 0x804, text: "测试黑体" }, { id: 2, lang: 0x409, text: "Regular" }]), "OS/2": os2Table({ cjk: true }) };
const english = { name: nameTable([{ id: 1, lang: 0x409, text: "Test Serif Light" }, { id: 16, lang: 0x409, text: "Test Serif" }]), "OS/2": os2Table() };
const symbol = { name: nameTable([{ id: 1, lang: 0x409, text: "Test Symbols", encoding: 0 }]), "OS/2": os2Table() };

test("font files give their CSS family, Chinese name and whether they cover Chinese", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mvs-fonts-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "hei.ttf"), face(chinese));
  fs.writeFileSync(path.join(dir, "serif-light.otf"), face(english));
  fs.writeFileSync(path.join(dir, "symbols.ttf"), face(symbol));
  fs.writeFileSync(path.join(dir, "broken.ttf"), Buffer.from("not a font"));
  // A collection (.ttc) holding two faces of one family.
  const first = face(chinese, 20);
  const second = face(chinese, 20 + first.length);
  const header = Buffer.alloc(20);
  header.write("ttcf", 0, "latin1"); header.writeUInt32BE(0x00010000, 4); header.writeUInt32BE(2, 8);
  header.writeUInt32BE(20, 12); header.writeUInt32BE(20 + first.length, 16);
  fs.mkdirSync(path.join(dir, "sub"));
  fs.writeFileSync(path.join(dir, "sub", "hei.ttc"), Buffer.concat([header, first, second]));

  const [hei] = readFontFile(path.join(dir, "hei.ttf"));
  assert.deepEqual({ family: hei.family, local: hei.local, cjk: hei.cjk, symbol: hei.symbol }, { family: "Test Hei", local: "测试黑体", cjk: true, symbol: false });
  assert.equal(readFontFile(path.join(dir, "sub", "hei.ttc")).length, 2);
  assert.equal(readFontFile(path.join(dir, "serif-light.otf"))[0].family, "Test Serif", "the typographic family (name 16) wins");

  const fonts = listFonts([dir]);
  assert.deepEqual(fonts.map((font) => font.family), ["Test Hei", "Test Serif"], "symbol fonts and broken files are skipped");
  const merged = fonts.find((font) => font.family === "Test Hei");
  assert.equal(merged.faces, 3);
  assert.equal(merged.cjk, true);
  assert.equal(fonts.find((font) => font.family === "Test Serif").cjk, false);
});
