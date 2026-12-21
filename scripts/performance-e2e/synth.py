"""A 'performance' of playback_timeline.musicxml: 1 s lead-in, played 1.5x slower, piano-like tones, 10 s tail."""
import os, wave, numpy as np
sr = 48000
notes = [(0, 948, 60), (1000, 4798, 62), (5000, 8798, 64), (9000, 12798, 62), (13000, 14899, 65), (15000, 16899, 67)]
lead, slow, tail = 1.0, 1.5, 10.0
total = lead + slow * 17.0 + tail
y = np.zeros(int(total * sr))
rng = np.random.default_rng(1)
for s, e, p in notes:
    a, b = int((lead + slow * s / 1000) * sr), int((lead + slow * e / 1000) * sr)
    t = np.arange(b - a) / sr
    f0 = 440 * 2 ** ((p - 69) / 12)
    tone = sum((0.6 ** k) * np.sin(2 * np.pi * f0 * (k + 1) * t) for k in range(6))
    y[a:b] += 0.25 * tone * np.exp(-t * 1.2) * np.minimum(1, t / 0.005)
y += 0.002 * rng.standard_normal(len(y))
pcm = (np.clip(y, -1, 1) * 32767).astype(np.int16)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'perf.wav')
with wave.open(out, 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())
print('wrote', out, round(total, 1), 's')
