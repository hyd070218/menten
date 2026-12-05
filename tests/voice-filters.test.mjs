import test from "node:test";
import assert from "node:assert/strict";
import { accentMatches, regionOptions, voiceRegion } from "../src/shared/voice-filters.js";

test("regional choices group voices geographically and only list available regions", () => {
  const voices = ["en-US", "en-CA", "es-419", "zh-Hant-TW", "de-DE", "en-AU", "ar-EG"].map(locale => ({locale}));
  assert.equal(voiceRegion("es-419"), "americas");
  assert.equal(voiceRegion("zh-Hant-TW"), "asia");
  assert.equal(voiceRegion("en"), "other");
  assert.equal(regionOptions(voices).length, 5);
  assert.deepEqual(regionOptions(voices.slice(0,3)), [{id:"americas",label:"美洲"}]);
});

test("common pronunciation shortcuts preserve regional dialect and Cantonese distinctions", () => {
  assert.equal(accentMatches({locale:"zh-CN",shortName:"zh-CN-XiaoxiaoNeural"}, "mandarin"), true);
  assert.equal(accentMatches({locale:"zh-CN-liaoning"}, "mandarin"), false);
  assert.equal(accentMatches({locale:"zh-HK"}, "mandarin"), false);
  assert.equal(accentMatches({locale:"yue-Hant-HK"}, "cantonese"), true);
  assert.equal(accentMatches({locale:"zh-HK"}, "cantonese"), true);
  assert.equal(accentMatches({locale:"en-GB"}, "american"), false);
  assert.equal(accentMatches({locale:"en-GB"}, "british"), true);
});
