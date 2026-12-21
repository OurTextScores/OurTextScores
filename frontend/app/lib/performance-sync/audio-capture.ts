/**
 * Captures audio in the browser for alignment: this tab's own audio (tab
 * capture, Chrome and Edge) or the microphone. Audio stays on the device; only
 * the timings computed from it are saved.
 */

export type CaptureSource = "tab" | "mic";
export type AudioChunk = { frame: number; samples: Float32Array };

// Mixes the input to mono and posts it in blocks of about 4096 frames with the stream position of the first frame.
const WORKLET = `
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(4096); this.len = 0; this.start = 0; }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const n = input[0].length;
    if (this.len === 0) this.start = currentFrame;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < input.length; c++) s += input[c][i];
      this.buf[this.len++] = s / input.length;
    }
    if (this.len + n > this.buf.length) {
      this.port.postMessage({ frame: this.start, samples: this.buf.slice(0, this.len) });
      this.len = 0;
    }
    return true;
  }
}
registerProcessor('ots-capture', CaptureProcessor);
`;

export function tabCaptureSupported(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";
}

export function micCaptureSupported(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
}

async function openStream(source: CaptureSource): Promise<MediaStream> {
  if (source === "mic") {
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  }
  // Chrome needs video to offer a tab; only the audio is used.
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: { suppressLocalAudioPlayback: false },
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
    systemAudio: "exclude",
  } as DisplayMediaStreamOptions);
  stream.getVideoTracks().forEach((track) => track.stop());
  if (stream.getAudioTracks().length === 0) {
    throw new Error('No audio was shared. Share this tab and keep "Share tab audio" ticked.');
  }
  return stream;
}

export type AudioCapture = { sampleRate: number; stop: () => void; ended: Promise<void> };

/** Opens the source and calls `onChunk` for each block of mono samples until `stop`. */
export async function startAudioCapture(
  source: CaptureSource,
  onChunk: (chunk: AudioChunk) => void,
): Promise<AudioCapture> {
  const stream = await openStream(source);
  const context = new AudioContext();
  const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
  try {
    await context.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const input = context.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(context, "ots-capture", { numberOfOutputs: 0 });
  node.port.onmessage = (event: MessageEvent<AudioChunk>) => onChunk(event.data);
  input.connect(node);
  await context.resume();

  let resolveEnded: () => void = () => {};
  const ended = new Promise<void>((resolve) => (resolveEnded = resolve));
  const stop = () => {
    node.port.onmessage = null;
    input.disconnect();
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
    resolveEnded();
  };
  // The user can end sharing from the browser's own bar.
  stream.getAudioTracks()[0]?.addEventListener("ended", stop);
  return { sampleRate: context.sampleRate, stop, ended };
}
