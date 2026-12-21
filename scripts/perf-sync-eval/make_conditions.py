"""Derive test conditions from the clean ASAP sample.

  <id>.mic.wav       simulated "laptop speaker -> room -> microphone":
                     band-limited to 180 Hz - 7 kHz, convolved with a synthetic
                     room response (RT60 0.6 s, direct-to-reverberant ~0 dB),
                     pink noise at 20 dB SNR. A simulation, not a real recording.
  <id>.speed150.wav  played at 1.5x with pitch preserved (ffmpeg atempo),
                     as when a user speeds up the YouTube player.

Usage: python make_conditions.py DATA_DIR
Needs numpy and ffmpeg.
"""
import glob
import os
import subprocess
import sys
import wave

import numpy as np

SR = 22050
rng = np.random.default_rng(7)


def read(path):
    with wave.open(path) as w:
        assert w.getframerate() == SR and w.getnchannels() == 1
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768


def write(path, x):
    x = np.clip(x, -1, 1)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((x * 32767).astype(np.int16).tobytes())


def room_ir(rt60=0.6, length=1.2):
    n = int(length * SR)
    t = np.arange(n) / SR
    tail = rng.standard_normal(n) * np.exp(-6.91 * t / rt60)  # -60 dB at rt60
    tail[: int(0.005 * SR)] = 0  # first reflections arrive after ~5 ms
    tail *= 1 / np.sqrt(np.sum(tail ** 2))
    ir = tail
    ir[0] += 1.0  # direct sound, about equal in energy to the reverberant tail
    return ir


def fft_convolve(x, h, block=1 << 18):
    n = block + len(h) - 1
    nfft = 1 << (n - 1).bit_length()
    H = np.fft.rfft(h, nfft)
    y = np.zeros(len(x) + len(h) - 1)
    for start in range(0, len(x), block):
        seg = x[start : start + block]
        out = np.fft.irfft(np.fft.rfft(seg, nfft) * H, nfft)[: len(seg) + len(h) - 1]
        y[start : start + len(out)] += out
    return y[: len(x)]


def band_limit(x, lo=180.0, hi=7000.0, block=1 << 20):
    # Smooth (raised-cosine) band edges, applied in blocks with overlap-add-free
    # zero-phase filtering: build a short FIR from the desired response.
    taps = 1025
    f = np.fft.rfftfreq(4096, 1 / SR)
    resp = np.clip((f - lo * 0.7) / (lo * 0.6), 0, 1) * np.clip((hi * 1.2 - f) / (hi * 0.4), 0, 1)
    h = np.fft.irfft(resp, 4096)
    h = np.roll(h, taps // 2)[:taps] * np.hanning(taps)
    y = fft_convolve(x, h)
    return np.concatenate([y[taps // 2 :], np.zeros(taps // 2)])  # undo the FIR delay


def pink_noise(n):
    white = rng.standard_normal(n)
    spec = np.fft.rfft(white)
    f = np.arange(len(spec))
    spec[1:] /= np.sqrt(f[1:])
    spec[0] = 0
    p = np.fft.irfft(spec, n)
    return p / np.sqrt(np.mean(p ** 2))


def mic(x):
    y = band_limit(x)
    y = fft_convolve(y, room_ir())  # direct path at sample 0: no added delay
    rms = np.sqrt(np.mean(y[np.abs(y) > 1e-4] ** 2)) if np.any(np.abs(y) > 1e-4) else 1e-3
    y = y + pink_noise(len(y)) * rms / 10 ** (20 / 20)
    return y / max(1e-9, np.max(np.abs(y))) * 0.9


def main():
    d = sys.argv[1]
    for path in sorted(glob.glob(os.path.join(d, "*.wav"))):
        base = os.path.basename(path)
        if base.count(".") > 1:
            continue  # already a derived condition
        stem = path[:-4]
        if not os.path.exists(stem + ".mic.wav"):
            write(stem + ".mic.wav", mic(read(path)))
        if not os.path.exists(stem + ".speed150.wav"):
            subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-i", path, "-af", "atempo=1.5", "-ar", str(SR), stem + ".speed150.wav"],
                check=True,
            )
        print("ok", os.path.basename(stem), flush=True)


if __name__ == "__main__":
    main()
