// Small, dependency-free audio helpers used by the backend.

const MPEG_BITRATES = {
  // [version][layer] tables in kbps; only Layer III is produced by the voice services.
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MPEG_RATES = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 2.5: [11025, 12000, 8000] };

// Duration of an MPEG Layer III stream by walking its frame headers.
export function mp3Duration(buffer) {
  let offset = 0;
  if (buffer.length > 10 && buffer.toString("latin1", 0, 3) === "ID3") {
    const size = (buffer[6] << 21) | (buffer[7] << 14) | (buffer[8] << 7) | buffer[9];
    offset = 10 + size;
  }
  let samples = 0, sampleRate = 0, frames = 0;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff || (buffer[offset + 1] & 0xe0) !== 0xe0) { offset += 1; continue; }
    const versionBits = (buffer[offset + 1] >> 3) & 3;
    const layerBits = (buffer[offset + 1] >> 1) & 3;
    const bitrateIndex = buffer[offset + 2] >> 4;
    const rateIndex = (buffer[offset + 2] >> 2) & 3;
    const padding = (buffer[offset + 2] >> 1) & 1;
    if (versionBits === 1 || layerBits !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) { offset += 1; continue; }
    const version = versionBits === 3 ? 1 : versionBits === 2 ? 2 : 2.5;
    const bitrate = MPEG_BITRATES[version === 1 ? 1 : 2][bitrateIndex] * 1000;
    const rate = MPEG_RATES[version][rateIndex];
    const perFrame = version === 1 ? 1152 : 576;
    const length = Math.floor((version === 1 ? 144 : 72) * bitrate / rate) + padding;
    if (length < 4) { offset += 1; continue; }
    samples += perFrame; sampleRate = rate; frames += 1;
    offset += length;
  }
  return sampleRate ? { seconds: samples / sampleRate, sampleRate, frames } : { seconds: 0, sampleRate: 0, frames: 0 };
}

export function wavHeader(dataBytes, sampleRate, channels = 1) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + dataBytes, 4); header.write("WAVE", 8); header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(channels, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2 * channels, 28); header.writeUInt16LE(2 * channels, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(dataBytes, 40);
  return header;
}

export function pcmToWav(pcm, sampleRate) {
  const body = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  return Buffer.concat([wavHeader(body.length, sampleRate), body]);
}

// Linear-interpolation resampler with gain, for the offline proofreading voice only.
export function resamplePcm(input, fromRate, toRate, gain = 1) {
  if (fromRate === toRate && gain === 1) return input;
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.round(input.length / ratio));
  const output = new Int16Array(length);
  for (let i = 0; i < length; i += 1) {
    const position = i * ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = input[Math.min(index, input.length - 1)] || 0;
    const b = input[Math.min(index + 1, input.length - 1)] || 0;
    output[i] = Math.max(-32768, Math.min(32767, Math.round((a + (b - a) * fraction) * gain)));
  }
  return output;
}

export function silencePcm(milliseconds, sampleRate) {
  return new Int16Array(Math.max(0, Math.round(sampleRate * Math.max(0, Number(milliseconds) || 0) / 1000)));
}
