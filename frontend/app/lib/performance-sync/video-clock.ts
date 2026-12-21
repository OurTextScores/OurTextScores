/**
 * A fresher reading of a video's current time than the YouTube API gives.
 *
 * The IFrame API's getCurrentTime() returns the value from the player's last
 * status message, which can be a few hundred milliseconds old. While the video
 * plays, the moment the reported value changes is when it was fresh; from
 * there, time advances with the wall clock at the playback rate.
 */
export class VideoClock {
  private value = Number.NaN;
  private changedAt = 0;

  /**
   * @param read the player's reported time (seconds)
   * @param playing whether the video is playing now
   * @param rate playback rate
   * @param nowMs wall clock in ms (performance.now())
   */
  sample(read: number, playing: boolean, rate: number, nowMs: number): number {
    if (read !== this.value) {
      this.value = read;
      this.changedAt = nowMs;
    }
    if (!playing) return read;
    const extrapolated = read + ((nowMs - this.changedAt) / 1000) * rate;
    // Never run more than a second ahead of a report: a stalled player must not drift.
    return Math.min(extrapolated, read + rate);
  }
}
