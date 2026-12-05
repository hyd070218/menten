# Synthesises the original chimes of the built-in cue library (released as CC0 1.0).
# Usage: python3 scripts/library/synth-chimes.py  (needs numpy; writes WAV files into ./synth/)
# The WAV files it writes are then level-matched and encoded to MP3 with FFmpeg (-18 LUFS, mono, 44.1 kHz).
import numpy as np, wave, sys
SR = 44100
def note_freq(n):  # n like "C5"
    names = {"C":0,"C#":1,"D":2,"D#":3,"E":4,"F":5,"F#":6,"G":7,"G#":8,"A":9,"A#":10,"B":11}
    return 440 * 2 ** ((names[n[:-1]] + 12 * (int(n[-1]) + 1) - 69) / 12)
TIMBRES = {
  # (ratio, amplitude, decay seconds)
  "bell":   [(1, 1.0, 1.6), (2.0, .45, .9), (2.76, .30, .6), (5.40, .12, .3), (8.93, .05, .18)],
  "vibes":  [(1, 1.0, 1.9), (4.0, .22, .5), (10.0, .05, .15)],
  "marimba":[(1, 1.0, .55), (3.93, .30, .12), (9.2, .06, .05)],
  "glock":  [(1, 1.0, 1.2), (2.76, .25, .35), (5.40, .08, .12)],
}
def strike(freq, timbre, length, tremolo=0.0):
    t = np.arange(int(SR * length)) / SR
    out = np.zeros_like(t)
    for ratio, amp, decay in TIMBRES[timbre]:
        f = freq * ratio
        if f > SR / 2.2: continue
        out += amp * np.sin(2 * np.pi * f * t + np.random.uniform(0, 6.28)) * np.exp(-t / decay)
    attack = np.minimum(1, t / 0.004)
    release = np.ones_like(t); r = int(len(t) * .35)
    release[-r:] = .5 * (1 + np.cos(np.linspace(0, np.pi, r)))
    out *= attack * release
    if tremolo: out *= 1 - 0.18 * (1 - np.cos(2 * np.pi * tremolo * t)) / 2
    return out
def sequence(notes, timbre, gap, tail=1.6, tremolo=0.0, velocities=None):
    total = int(SR * (gap * (len(notes) - 1) + tail + .1))
    out = np.zeros(total)
    for i, n in enumerate(notes):
        if n is None: continue
        s = strike(note_freq(n), timbre, tail, tremolo) * (velocities[i] if velocities else 1)
        start = int(SR * (.02 + gap * i))
        out[start:start + len(s)] += s[: total - start]
    # gentle room: two short reflections
    room = out.copy()
    for delay, g in ((0.031, .18), (0.047, .12), (0.083, .07)):
        d = int(SR * delay); room[d:] += g * out[:-d]
    room /= np.abs(room).max() / 0.85
    fade = int(SR * .25); room[-fade:] *= np.linspace(1, 0, fade)
    return room
def write(name, x):
    with wave.open(f"synth/{name}.wav", "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
np.random.seed(7)
write("exam-start-chime", sequence(["C5", "E5", "G5", "C6"], "bell", .42, 2.2))
write("exam-end-chime", sequence(["C6", "G5", "E5", "C5"], "bell", .42, 2.4))
write("westminster", sequence(["E5", "C5", "D5", "G4", None, "G4", "D5", "E5", "C5"], "bell", .55, 2.4, velocities=[1, .9, .9, 1, 0, .9, .9, .95, 1]))
write("ding-dong-soft", sequence(["E5", "C5"], "vibes", .55, 2.0, tremolo=5.5))
write("attention-three", sequence(["G4", "C5", "E5"], "vibes", .32, 2.0, tremolo=5.5))
write("ding-single", sequence(["A5"], "glock", 0, 1.6))
write("page-turn", sequence(["G5", "D6"], "marimba", .14, .8))
write("question-next", sequence(["E5", "A5"], "marimba", .16, .9))
write("section-end", sequence(["A5", "E5"], "marimba", .16, .9))
print("ok")
