import fs from "node:fs";
import initialize from "@echogarden/espeak-ng-emscripten";

// One child per uncached segment keeps CPU work off the HTTP thread and allows cancellation.
const input = [];
for await (const chunk of process.stdin) input.push(chunk);
const { text, language, rate, pitch, output } = JSON.parse(Buffer.concat(input).toString("utf8"));
const engine = await initialize();
const speaker = await new engine.eSpeakNGWorker();
speaker.set_voice(language);
speaker.set_rate(Math.round(165 * (1 + rate / 100)));
speaker.set_pitch(Math.max(0, Math.min(99, 50 + pitch)));
const file = fs.openSync(output, "wx");
try {
  const literal = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  speaker.synthesize(literal, samples => {
    if (samples?.length) fs.writeSync(file, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
  });
} finally {
  fs.closeSync(file);
}
