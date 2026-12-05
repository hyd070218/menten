import fs from "node:fs";
import readline from "node:readline";
import initialize from "@echogarden/espeak-ng-emscripten";

// The eSpeak NG engine stays loaded between requests; loading its WebAssembly
// and voice data is the slow part. One JSON request per line, one reply per line.
// Requests are processed one at a time because the engine is not re-entrant.
const engine = await initialize();
const speaker = await new engine.eSpeakNGWorker();
let currentVoice = "";

function synthesize({ text, language, rate, pitch, output }) {
  if (currentVoice !== language) { speaker.set_voice(language); currentVoice = language; }
  speaker.set_rate(Math.round(165 * (1 + rate / 100)));
  speaker.set_pitch(Math.max(0, Math.min(99, 50 + pitch)));
  const file = fs.openSync(output, "w");
  let bytes = 0;
  try {
    const literal = String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    speaker.synthesize(literal, (samples) => {
      if (samples?.length) {
        const chunk = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
        fs.writeSync(file, chunk);
        bytes += chunk.length;
      }
    });
  } finally {
    fs.closeSync(file);
  }
  return bytes;
}

const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
process.stdout.write(JSON.stringify({ ready: true }) + "\n");
for await (const line of lines) {
  if (!line.trim()) continue;
  let request;
  try { request = JSON.parse(line); } catch { continue; }
  try {
    const bytes = synthesize(request);
    process.stdout.write(JSON.stringify({ id: request.id, ok: true, bytes, sampleRate: 22050 }) + "\n");
  } catch (error) {
    process.stdout.write(JSON.stringify({ id: request.id, ok: false, error: String(error?.message || error) }) + "\n");
  }
}
