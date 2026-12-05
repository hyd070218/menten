import test from "node:test";
import assert from "node:assert/strict";
import { secMsGecV2, SEC_MS_GEC_VERSION, TRUSTED_CLIENT_TOKEN } from "../src/windows/edge-drm.js";
import { buildSsml, escapeText } from "../src/windows/edge-engine.js";
import { mp3Duration, wavHeader, pcmToWav, resamplePcm, silencePcm } from "../src/windows/audio-utils.js";
import { splitLongText, Semaphore } from "../src/windows/speech.js";

test("Sec-MS-GEC v2 token matches edge-tts 7.4.2", () => {
  // Reference values produced by edge_tts.drm.DRM.generate_sec_ms_gec() 7.4.2.
  assert.equal(SEC_MS_GEC_VERSION, "2-143.0.3650.75");
  assert.equal(TRUSTED_CLIENT_TOKEN.length, 32);
  assert.equal(secMsGecV2(1767225600), "723A6EBC411B23BB-214991EA6B1E401F3D777A699DDDEE75E29740EA7A5DCD1007366FA1090DD267");
  assert.equal(secMsGecV2(1767225899.5), "723A6EBC411B23BB-214991EA6B1E401F3D777A699DDDEE75E29740EA7A5DCD1007366FA1090DD267");
  assert.equal(secMsGecV2(1780000000), "FDA8112B8756B195-BA3F4ED428AF8E21948543EAD66D831CEAAFE0A00E5471312ECDDC3C7422E611");
  assert.equal(secMsGecV2(1800000123), "99E54519B490BE5C-E162DB0977FBDCB9B86DD8148BF1BCDC3C0303176CE39852A42B415935C20654");
});

test("SSML escapes text and keeps prosody", () => {
  assert.equal(escapeText(`Tom & "Jerry" <b>`), `Tom &amp; "Jerry" &lt;b&gt;`);
  const ssml = buildSsml({ text: "Hi & bye", voice: "en-US-JennyNeural", rate: -10, pitch: 5, volume: 0 });
  assert.match(ssml, /name='en-US-JennyNeural'/);
  assert.match(ssml, /rate='-10%'/);
  assert.match(ssml, /pitch='\+5Hz'/);
  assert.match(ssml, /Hi &amp; bye/);
});

test("MP3 duration is measured from frames, WAV helpers are consistent", () => {
  const frame = Buffer.alloc(144);
  frame[0] = 0xff; frame[1] = 0xf3; frame[2] = 0x64; frame[3] = 0xc4; // MPEG-2 layer III, 48 kbps, 24 kHz
  const mp3 = Buffer.concat(Array.from({ length: 100 }, () => frame));
  const measured = mp3Duration(mp3);
  assert.equal(measured.frames, 100);
  assert.equal(measured.sampleRate, 24000);
  assert.ok(Math.abs(measured.seconds - 2.4) < 1e-9);
  const header = wavHeader(48000, 24000);
  assert.equal(header.toString("latin1", 0, 4), "RIFF");
  assert.equal(header.readUInt32LE(40), 48000);
  const wav = pcmToWav(new Int16Array([1, -1, 2, -2]), 24000);
  assert.equal(wav.length, 44 + 8);
  assert.equal(resamplePcm(new Int16Array(22050), 22050, 24000).length, 24000);
  assert.equal(silencePcm(500, 24000).length, 12000);
});

test("long text is split under the byte limit without losing words", () => {
  const sentence = "The quick brown fox jumps over the lazy dog. ";
  const text = sentence.repeat(120).trim();
  const parts = splitLongText(text, 600);
  assert.ok(parts.length > 1);
  for (const part of parts) assert.ok(Buffer.byteLength(part) <= 600, `part too long: ${Buffer.byteLength(part)}`);
  assert.equal(parts.join(" ").replace(/\s+/g, " "), text.replace(/\s+/g, " "));
  const chinese = "我们四点半在图书馆门口见面。".repeat(80);
  for (const part of splitLongText(chinese, 300)) assert.ok(Buffer.byteLength(part) <= 300);
  assert.equal(splitLongText(chinese, 300).join(""), chinese);
});

test("semaphore limits concurrency", async () => {
  const gate = new Semaphore(2);
  let running = 0, peak = 0;
  await Promise.all(Array.from({ length: 6 }, () => gate.use(async () => {
    running += 1; peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 10));
    running -= 1;
  })));
  assert.equal(peak, 2);
});
