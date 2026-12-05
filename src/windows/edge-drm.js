// Sec-MS-GEC v2 token, ported line for line from edge-tts 7.4.2 (drm.py, LGPL-3.0 / GPL-3.0 dual).
// BigInt mirrors Python's unbounded integers so every intermediate value is identical.
// tests/edge-drm.test.mjs compares the output with known Python results.

export const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
export const CHROMIUM_FULL_VERSION = "143.0.3650.75";
export const SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;
const WIN_EPOCH = 11644473600;

const B = (value) => BigInt(value);
const MASK = 0xFFFFFFFFn;
const SHA256_INITIAL = [0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19].map(B);
const SHA256_STATE = [0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2].map(B);
const SHA256_SCHEDULE = [0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6, 0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564].map(B);
const ROUND = [
  0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5,
  0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
  0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
  0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
  0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85,
  0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
  0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
  0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2,
].map(B);
const ADJUSTMENT = 0xC9DC06A7n;
const BLOCK = [...ROUND.slice(0, 14), ADJUSTMENT, ...ROUND.slice(15)];
const SIGMA0_ADJUSTMENT = 0x059C0B80n;
const SIGMA1_ADJUSTMENT = 0x000B92C0n;
const CS64 = [
  [0xE82E91B1, 0xB32700D0], [0x44DE24C6, 0x88DFF51D], [0x3BEB65BC, 0x29514038], [0xC89C5933, 0xB328CBDF],
  [0x8D1EC211, 0xD405B4D5], [0x314EF5D5, 0x26E55F3C], [0xE92491B1, 0x607801C6], [0xF0A5B9D5, 0x82B2C1FB],
  [0x06064CF3, 0xFA51A3DA], [0xDA79FA60, 0x207CC464], [0xBED20560, 0x3C3C74F3], [0x89F9C9F8, 0xD2D14B61],
  [0x35FA38C6, 0xBB04A2C1], [0xCB49E3C6, 0xC5626167],
].map(([a, b]) => [B(a), B(b)]);
const CS64_FACTOR = 0x82893933n;
const CS64_ADJUSTMENT0 = 0xF2F90B1An;
const CS64_ADJUSTMENT1 = 0x0B1A0000n;
const ROT = 0x100000001n;

const rol16 = (v) => { v &= MASK; return ((v << 16n) | (v >> 16n)) & MASK; };
const sigma0 = (v) => ((v >> 7n) ^ (v << 25n) ^ (v >> 18n) ^ (v << 14n) ^ (v >> 3n)) & MASK;
const sigma1 = (v) => ((v >> 17n) ^ (v << 15n) ^ (v >> 19n) ^ (v << 13n) ^ (v >> 10n)) & MASK;
const bigSigma1 = (e) => { const r = e * ROT; return (r >> 6n) ^ (r >> 11n) ^ (r >> 25n); };
const bigSigma0 = (a) => { const r = a * ROT; return (r >> 2n) ^ (r >> 13n) ^ (r >> 22n); };

function sha256Rounds(state, words, firstRound = 0) {
  let [a, b, c, d, e, f, g, h] = state;
  const constants = firstRound === 14 ? BLOCK : ROUND;
  // Python unrolls eight rounds at a time; the plain loop produces the same registers.
  for (let i = firstRound; i < 64; i += 1) {
    const t1 = h + bigSigma1(e) + (g ^ (e & (f ^ g))) + constants[i] + words[i];
    const t2 = bigSigma0(a) + ((a & b) | (c & (a | b)));
    [a, b, c, d, e, f, g, h] = [(t1 + t2) & MASK, a, b, c, (d + t1) & MASK, e, f, g];
  }
  return [a, b, c, d, e, f, g, h];
}

function expandSchedule(words, firstWord = 16) {
  for (let i = firstWord; i < 64; i += 1) {
    const x = words[i - 2], y = words[i - 15];
    const s1 = (x >> 17n) ^ (x << 15n) ^ (x >> 19n) ^ (x << 13n) ^ (x >> 10n);
    const s0 = (y >> 7n) ^ (y << 25n) ^ (y >> 18n) ^ (y << 14n) ^ (y >> 3n);
    words.push((s1 + words[i - 7] + s0 + words[i - 16]) & MASK);
  }
}

const be = (bytes) => bytes.reduce((acc, byte) => (acc << 8n) | B(byte), 0n);

function sha256Init(data) {
  const words = [...Array(14).fill(0n), be(data.subarray(0, 3)), be(data.subarray(3, 7))];
  for (let i = 16; i < 30; i += 1) {
    let value = SHA256_SCHEDULE[i - 16];
    if (i - 2 >= 14) value += i === 16 ? (sigma1(words[i - 2]) ^ SIGMA1_ADJUSTMENT) : sigma1(words[i - 2]);
    if (i - 7 >= 14) value += words[i - 7];
    if (i - 15 >= 14) value += i === 29 ? (sigma0(words[i - 15]) ^ SIGMA0_ADJUSTMENT) : sigma0(words[i - 15]);
    words.push(value & MASK);
  }
  words.push((sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] + ADJUSTMENT - ROUND[14]) & MASK);
  expandSchedule(words, 31);
  const working = sha256Rounds(SHA256_STATE, words, 14);
  return SHA256_INITIAL.map((x, i) => (x + working[i]) & MASK);
}

function sha256Digest(data) {
  if (data.length < 7) throw new Error("Token salt must contain at least seven bytes");
  const length = 57 + data.length;
  const zeros = (((55 - length) % 64) + 64) % 64;
  const bits = Buffer.alloc(8); bits.writeBigUInt64BE(B(length * 8));
  const padded = Buffer.concat([data.subarray(7), Buffer.from([0x80]), Buffer.alloc(zeros), bits]);
  let state = sha256Init(data.subarray(0, 7));
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words = Array.from({ length: 16 }, (_, i) => B(padded.readUInt32BE(offset + i * 4)));
    expandSchedule(words);
    const working = sha256Rounds(state, words);
    state = state.map((x, i) => (x + working[i]) & MASK);
  }
  const out = Buffer.alloc(32);
  state.forEach((word, i) => out.writeUInt32BE(Number(word), i * 4));
  return out;
}

function wordsLe4Even(data) {
  const pad = (4 - (data.length % 4)) % 4;
  const padded = Buffer.concat([data, Buffer.alloc(pad)]);
  const words = [];
  for (let i = 0; i < padded.length; i += 4) words.push(B(padded.readUInt32LE(i)));
  if (words.length % 2) words.push(0n);
  return words;
}

function cs64Digest(data, digest) {
  let keyA = B(digest.readUInt32LE(0)) | 1n;
  let keyB = B(digest.readUInt32LE(4)) | 1n;
  const factors = [(keyA * CS64_FACTOR) & MASK, (keyB * CS64_FACTOR) & MASK];
  const terms = CS64.map(([coefficient], i) => (coefficient * factors[i % 2]) & MASK);
  const offsets = CS64.map(([, offset]) => offset);
  wordsLe4Even(Buffer.concat([Buffer.from([0]), data])).forEach((word, i) => {
    let term = word * (i % 2 === 0 ? keyA : keyB);
    let offset = rol16(word) * (i % 2 === 0 ? 0xEF0569FBn : 0xC31713DBn);
    if (i === 0) { term += CS64_ADJUSTMENT0 * factors[0]; offset += CS64_ADJUSTMENT1; }
    terms.push(term & MASK);
    offsets.push(offset & MASK);
  });
  let swapAcc = 0n, swapLast = 0n, state = 0n, acc = 0n;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i], y = terms[i + 1];
    let t = rol16((offsets[i] + x) & MASK);
    let q = (t * 0x76F50F34n) & MASK;
    swapAcc += (rol16(q) * 0xC3EFEA97n + q) & MASK;
    t = rol16((offsets[i + 1] + y) & MASK);
    q = (t * 0x1881CE3Cn) & MASK;
    swapLast = (rol16(q) * 0x35BD1EC9n + q) & MASK;
    swapAcc = (swapAcc + swapLast) & MASK;
    state = (state * keyA + x) & MASK;
    state = (rol16(state) * 0xCF98B111n) & MASK;
    state = (rol16(state) * 0x87085B9Fn) & MASK;
    state = (rol16(state) * 0x12CEB96Dn) & MASK;
    state = (rol16(state) * 0x257E1D83n) & MASK;
    acc += state;
    t = (state * keyB + y) & MASK;
    t = (rol16(t) * 0xA27416F5n) & MASK;
    t = (rol16(t) * 0xD38396FFn) & MASK;
    state = (rol16((rol16(t) * 0x7C932B89n) & MASK) * 0xBFA49F69n) & MASK;
    acc = (acc + state) & MASK;
  }
  return [swapLast ^ state, swapAcc ^ acc];
}

let memo = { input: "", token: "" };
export function secMsGecV2(unixSeconds) {
  let ticks = Number(unixSeconds) + WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= 1e9 / 100;
  const input = `${ticks.toFixed(0)}${TRUSTED_CLIENT_TOKEN}`;
  if (memo.input === input) return memo.token;
  const data = Buffer.from(input, "ascii");
  const digest = sha256Digest(data);
  const [first, second] = cs64Digest(data, digest);
  const cs = Buffer.alloc(8);
  cs.writeUInt32LE(Number(first), 0); cs.writeUInt32LE(Number(second), 4);
  const token = `${cs.toString("hex").toUpperCase()}-${digest.toString("hex").toUpperCase()}`;
  memo = { input, token };
  return token;
}
