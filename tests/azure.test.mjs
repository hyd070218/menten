import test from "node:test";
import assert from "node:assert/strict";
import { azureSpeech } from "../src/windows/azure-speech.js";

test("Azure lists and synthesizes the selected voice using the configured resource", async () => {
  const calls = [];
  const api = azureSpeech("eastus", "test-key", async (url, options) => {
    calls.push({url, options});
    if (url.endsWith("/list")) return Response.json([{Locale:"zh-CN", ShortName:"zh-CN-XiaoxiaoNeural"}]);
    return new Response(new Uint8Array(512));
  });
  const {voices} = await api.voices();
  const audio = await api.audio({text:"A&B"}, voices[0], "audio-24khz-48kbitrate-mono-mp3");
  assert.equal(audio.length, 512);
  assert.equal(calls[1].url, "https://eastus.tts.speech.microsoft.com/cognitiveservices/v1");
  assert.match(calls[1].options.body, /zh-CN-XiaoxiaoNeural/);
  assert.match(calls[1].options.body, /A&amp;B/);
  assert.equal(calls[1].options.headers["Ocp-Apim-Subscription-Key"], "test-key");
});
test("Azure propagates service denial and validates resource region before sending credentials", async () => {
  await assert.rejects(azureSpeech("eastus", "bad", async () => new Response(null,{status:403})).voices(), /403/);
  await assert.rejects(azureSpeech("invalid.example", "test-key", () => assert.fail()).voices(), /区域/);
});
