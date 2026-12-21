import { VideoClock } from "./video-clock";

describe("VideoClock", () => {
  it("extrapolates from when the reported time last changed", () => {
    const clock = new VideoClock();
    expect(clock.sample(10, true, 1, 1000)).toBe(10);
    expect(clock.sample(10, true, 1, 1200)).toBeCloseTo(10.2);
    expect(clock.sample(10.25, true, 1, 1250)).toBeCloseTo(10.25);
    expect(clock.sample(10.25, true, 2, 1350)).toBeCloseTo(10.45);
  });

  it("does not extrapolate when paused, nor more than a second", () => {
    const clock = new VideoClock();
    clock.sample(5, false, 1, 0);
    expect(clock.sample(5, false, 1, 5000)).toBe(5);
    expect(clock.sample(5, true, 1, 9000)).toBe(6);
  });
});
