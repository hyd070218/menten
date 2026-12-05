export const BEEP_PRESETS = Object.freeze({
  classic: { label: "经典提示", description: "清晰单音，适合题目开始", defaultDuration: 420, defaultFrequency: 880 },
  soft: { label: "柔和提示", description: "音调偏柔，适合段落切换", defaultDuration: 520, defaultFrequency: 660 },
  high: { label: "高音提示", description: "短促醒目，适合重要提醒", defaultDuration: 300, defaultFrequency: 1200 },
  low: { label: "低音提示", description: "低沉稳重，适合章节结束", defaultDuration: 520, defaultFrequency: 440 },
  double: { label: "双响提示", description: "两次短音，适合换题", defaultDuration: 620, defaultFrequency: 880 },
  attention: { label: "上扬提示", description: "由低到高，适合开始作答", defaultDuration: 700, defaultFrequency: 700 },
  countdown: { label: "倒计时提示", description: "三短一长，适合考试倒计时", defaultDuration: 1450, defaultFrequency: 760 },
});

export function beepSequence(pattern = "classic", duration = 420, frequency = 880) {
  const total = Math.max(120, Number(duration) || BEEP_PRESETS[pattern]?.defaultDuration || 420);
  const base = Math.max(100, Math.min(5000, Number(frequency) || BEEP_PRESETS[pattern]?.defaultFrequency || 880));
  if (pattern === "double") {
    const tone = Math.max(100, Math.min(240, (total - 100) / 2));
    return [{ start: 0, duration: tone, frequency: base }, { start: tone + 100, duration: tone, frequency: base }];
  }
  if (pattern === "attention") {
    const first = Math.max(160, total * .42);
    return [{ start: 0, duration: first, frequency: base }, { start: first + 70, duration: Math.max(180, total - first - 70), frequency: Math.min(5000, base * 1.42) }];
  }
  if (pattern === "countdown") {
    const short = Math.max(90, Math.min(170, total * .1));
    const gap = Math.max(90, total * .08);
    const lastStart = (short + gap) * 3;
    return [
      { start: 0, duration: short, frequency: base },
      { start: short + gap, duration: short, frequency: base },
      { start: (short + gap) * 2, duration: short, frequency: base },
      { start: lastStart, duration: Math.max(260, total - lastStart), frequency: Math.min(5000, base * 1.45) },
    ];
  }
  const ratio = pattern === "soft" ? .76 : pattern === "high" ? 1.35 : pattern === "low" ? .55 : 1;
  return [{ start: 0, duration: total, frequency: Math.max(100, Math.min(5000, base * ratio)) }];
}

export function beepPatternPcm(pattern = "classic", duration = 420, frequency = 880, gainDb = -12, sampleRate = 24000) {
  const tones = beepSequence(pattern, duration, frequency);
  const totalMs = Math.max(Number(duration) || 0, ...tones.map((tone) => tone.start + tone.duration));
  const length = Math.max(1, Math.round(sampleRate * totalMs / 1000));
  const pcm = new Int16Array(length);
  const gain = Math.pow(10, Math.min(0, Number(gainDb) || -12) / 20);
  for (const tone of tones) {
    const start = Math.max(0, Math.round(sampleRate * tone.start / 1000));
    const samples = Math.max(1, Math.round(sampleRate * tone.duration / 1000));
    const fade = Math.min(Math.round(sampleRate * .014), Math.floor(samples / 3));
    for (let i = 0; i < samples && start + i < pcm.length; i += 1) {
      const envelope = Math.max(0, Math.min(1, fade ? i / fade : 1, fade ? (samples - 1 - i) / fade : 1));
      const value = Math.sin(2 * Math.PI * tone.frequency * i / sampleRate) * 32767 * gain * envelope;
      const mixed = pcm[start + i] + Math.round(value);
      pcm[start + i] = Math.max(-32768, Math.min(32767, mixed));
    }
  }
  return pcm;
}
