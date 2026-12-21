import { CaptureAssembler } from "./capture-assembler";

const chunk = (n: number, value: number) => new Float32Array(n).fill(value);

describe("CaptureAssembler", () => {
  it("decimates to about 22 kHz and places a run at its median offset", () => {
    const a = new CaptureAssembler(44100);
    expect(a.sampleRate).toBe(22050);
    // Video started at t=30 when the stream was at 1 s; readings jitter by ±50 ms.
    const jitter = [0.05, -0.05, 0, 0.02, -0.01];
    jitter.forEach((j, i) => {
      const frame = 44100 + i * 4410;
      a.add(frame, chunk(4410, i + 1), 30 + (frame + 4410) / 44100 - 1 + j);
    });
    const built = a.build()!;
    expect(built.startT).toBeCloseTo(30, 2);
    expect(built.samples.length).toBe(5 * 2205);
    expect(built.samples[0]).toBe(1);
    expect(built.samples[4 * 2205]).toBe(5);
    expect(built.capturedSec).toBeCloseTo(0.5);
  });

  it("starts a new run after a seek and lays runs on one axis with a silent gap", () => {
    const a = new CaptureAssembler(22050);
    a.add(0, chunk(22050, 1), 11); // t 10..11
    a.add(22050, chunk(22050, 2), 15); // seek: t 14..15
    a.add(44100, chunk(22050, 3), null); // paused: dropped, ends the run
    a.add(66150, chunk(22050, 4), 16); // resumed at t 15..16
    const built = a.build()!;
    expect(built.startT).toBeCloseTo(10);
    expect(built.samples.length).toBe(6 * 22050);
    expect(built.samples[0]).toBe(1);
    expect(built.samples[2 * 22050]).toBe(0);
    expect(built.samples[4 * 22050 + 10]).toBe(2);
    expect(built.samples[5 * 22050 + 10]).toBe(4);
  });

  it("lets a later run overwrite an earlier one", () => {
    const a = new CaptureAssembler(22050);
    a.add(0, chunk(22050, 1), 11);
    a.add(22050, chunk(22050, 2), 11); // went back and played t 10..11 again
    const built = a.build()!;
    expect(built.samples.length).toBe(22050);
    expect(built.samples[100]).toBe(2);
  });

  it("returns null when nothing played", () => {
    const a = new CaptureAssembler(48000);
    a.add(0, chunk(100, 1), null);
    expect(a.build()).toBeNull();
  });
});
