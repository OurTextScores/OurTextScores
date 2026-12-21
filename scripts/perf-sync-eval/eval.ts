/**
 * Accuracy test for the performance-sync aligner.
 *
 *   node scripts/perf-sync-eval/eval.ts DATA_DIR [--condition clean|mic|speed150] [--only substring]
 *                                       [--hop 0.02] [--window 0.1] [--onset 1] [--out results.json]
 *
 * DATA_DIR holds <id>.json (from prepare_asap.py) and audio:
 *   clean    <id>.wav
 *   mic      <id>.mic.wav        (from make_conditions.py)
 *   speed150 <id>.speed150.wav   (played at 1.5x; annotation times are divided by 1.5)
 *
 * For every annotated beat the aligner predicts the audio time of the score
 * beat; error = predicted - annotated. Beats marked "bR" (position not
 * determinable from the score) are excluded.
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { audioFeatures, alignScoreToAudio } from '../../frontend/app/lib/performance-sync/aligner.ts';
import type { NoteEvent } from '../../frontend/app/lib/performance-sync/aligner.ts';

type Beat = { scoreMs: number; perfMs: number; kind: 'db' | 'b' | 'bR' };
type Item = { id: string; composer: string; title: string; notes: NoteEvent[]; beats: Beat[] };

const args = process.argv.slice(2);
const dataDir = args[0];
const opt = (name: string, dflt: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const condition = opt('condition', 'clean');
const only = opt('only', '');
const hopSec = Number(opt('hop', '0.02'));
const windowSec = Number(opt('window', '0.1'));
const onsetWeight = Number(opt('onset', '1'));
const releaseMs = Number(opt('release', '200'));
const coarseSlopeConstraint = opt('slope', '1') === '1';
const coarseFactor = Number(opt('coarse', '8'));
const bandRadius = Number(opt('radius', '24'));
const coarseMaxSlope = Number(opt('maxslope', '4'));
const outPath = opt('out', '');
const speed = condition === 'speed150' ? 1.5 : 1;

function readWav(path: string): { samples: Float32Array; sampleRate: number } {
  const buf = readFileSync(path);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`not a WAV: ${path}`);
  let off = 12;
  let sampleRate = 0;
  let channels = 1;
  let bits = 16;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(off + 10);
      sampleRate = buf.readUInt32LE(off + 12);
      bits = buf.readUInt16LE(off + 22);
    } else if (id === 'data') {
      if (bits !== 16 || channels !== 1) throw new Error(`expected 16-bit mono: ${path}`);
      const n = Math.floor(Math.min(size, buf.length - off - 8) / 2);
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) samples[i] = buf.readInt16LE(off + 8 + 2 * i) / 32768;
      return { samples, sampleRate };
    }
    off += 8 + size + (size & 1);
  }
  throw new Error(`no data chunk: ${path}`);
}

function quantile(sorted: number[], q: number) {
  if (sorted.length === 0) return NaN;
  const x = (sorted.length - 1) * q;
  const i = Math.floor(x);
  return sorted[i] + (sorted[Math.min(i + 1, sorted.length - 1)] - sorted[i]) * (x - i);
}

function stats(errs: number[]) {
  const abs = errs.map(Math.abs).sort((a, b) => a - b);
  const mean = errs.reduce((s, e) => s + e, 0) / Math.max(1, errs.length);
  return {
    n: errs.length,
    medianAbsMs: Math.round(quantile(abs, 0.5)),
    p95AbsMs: Math.round(quantile(abs, 0.95)),
    within100: +(abs.filter((e) => e <= 100).length / Math.max(1, abs.length)).toFixed(3),
    within300: +(abs.filter((e) => e <= 300).length / Math.max(1, abs.length)).toFixed(3),
    meanSignedMs: Math.round(mean),
    medianSignedMs: Math.round(quantile([...errs].sort((a, b) => a - b), 0.5)),
  };
}

const audioSuffix = condition === 'clean' ? '.wav' : `.${condition}.wav`;
const ids = readdirSync(dataDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.slice(0, -5))
  .filter((id) => id.includes(only) && existsSync(join(dataDir, id + audioSuffix)))
  .sort();

const perPiece: Array<Record<string, unknown>> = [];
const allBeatErr: number[] = [];
const allDownbeatErr: number[] = [];
// Calibration: one row per downbeat (bar): mean path cost over the bar and the bar's error.
const bars: Array<{ cost: number; tempo: number; absErr: number; id: string }> = [];

for (const id of ids) {
  const item = JSON.parse(readFileSync(join(dataDir, id + '.json'), 'utf8')) as Item;
  const { samples, sampleRate } = readWav(join(dataDir, id + audioSuffix));
  const t0 = performance.now();
  const feats = audioFeatures(samples, sampleRate, { hopSec, windowSec });
  const t1 = performance.now();
  const al = alignScoreToAudio(item.notes, feats, { hopSec, windowSec, onsetWeight, releaseMs, coarseSlopeConstraint, coarseFactor, bandRadius, coarseMaxSlope });
  const t2 = performance.now();

  const beats = item.beats.filter((b) => b.kind !== 'bR');
  const beatErr: number[] = [];
  const dbErr: number[] = [];
  for (const b of beats) {
    const err = al.audioMsForScoreMs(b.scoreMs) - b.perfMs / speed;
    beatErr.push(err);
    if (b.kind === 'db') dbErr.push(err);
  }
  const downbeats = item.beats.filter((b) => b.kind === 'db');
  for (let k = 0; k < downbeats.length; k++) {
    const from = downbeats[k].scoreMs;
    const to = k + 1 < downbeats.length ? downbeats[k + 1].scoreMs : from + 2000;
    bars.push({
      id,
      cost: al.meanCost(from, to),
      tempo: al.tempoRatio(from, to),
      absErr: Math.abs(al.audioMsForScoreMs(from) - downbeats[k].perfMs / speed),
    });
  }
  allBeatErr.push(...beatErr);
  allDownbeatErr.push(...dbErr);
  const row = {
    id,
    composer: item.composer,
    durationSec: Math.round(samples.length / sampleRate),
    featuresMs: Math.round(t1 - t0),
    alignMs: Math.round(t2 - t1),
    beats: stats(beatErr),
    downbeats: stats(dbErr),
  };
  perPiece.push(row);
  console.log(
    `${id.padEnd(70)} ${String(row.durationSec).padStart(4)}s  beats med ${String(row.beats.medianAbsMs).padStart(5)} p95 ${String(row.beats.p95AbsMs).padStart(6)} <=300 ${row.beats.within300}  bias ${row.beats.meanSignedMs}  (${row.featuresMs}+${row.alignMs} ms)`,
  );
}

// Calibration table: bars split into cost deciles.
bars.sort((a, b) => a.cost - b.cost);
const calibration = [];
for (let d = 0; d < 10; d++) {
  const slice = bars.slice(Math.floor((d * bars.length) / 10), Math.floor(((d + 1) * bars.length) / 10));
  const errs = slice.map((b) => b.absErr).sort((a, b) => a - b);
  calibration.push({
    decile: d + 1,
    costFrom: +slice[0]?.cost.toFixed(3),
    costTo: +slice[slice.length - 1]?.cost.toFixed(3),
    medianAbsMs: Math.round(quantile(errs, 0.5)),
    p95AbsMs: Math.round(quantile(errs, 0.95)),
    over300: +(errs.filter((e) => e > 300).length / Math.max(1, errs.length)).toFixed(3),
  });
}

const summary = {
  condition,
  params: { hopSec, windowSec, onsetWeight, releaseMs, coarseSlopeConstraint, coarseFactor, bandRadius, coarseMaxSlope },
  pieces: perPiece.length,
  audioMinutes: Math.round(perPiece.reduce((s, p) => s + (p.durationSec as number), 0) / 60),
  beats: stats(allBeatErr),
  downbeats: stats(allDownbeatErr),
  piecesWithMedianOver300: perPiece.filter((p) => (p.beats as { medianAbsMs: number }).medianAbsMs > 300).map((p) => p.id),
  calibration,
};
console.log('\nSUMMARY ' + JSON.stringify({ ...summary, calibration: undefined }, null, 1));
console.log('CALIBRATION (bars by mean path cost)');
for (const c of calibration) console.log(JSON.stringify(c));
if (outPath) writeFileSync(outPath, JSON.stringify({ summary, perPiece, bars }, null, 1));
