"""Prepare an ASAP + MAESTRO sample for the performance-sync accuracy test.

For each selected performance this writes, into OUT_DIR:
  <id>.wav        the MAESTRO audio, cropped to the ASAP performance, 22.05 kHz mono
  <id>.json       score note events (from ASAP's unfolded MIDI score) and the
                  paired beat annotations: score time <-> performance time

Audio is read from the MAESTRO v2.0.0 zip with HTTP range requests, one member
at a time, so the 110 GB archive is never downloaded whole.

Usage:
  python prepare_asap.py ASAP_DIR OUT_DIR [--count N] [--seed S] [--max-seconds M]

Needs: remotezip, mido, ffmpeg on PATH.
"""
import argparse
import csv
import json
import os
import random
import subprocess
import sys
import tempfile
from collections import defaultdict

import io

import mido
from remotezip import RemoteZip

MAESTRO_ZIP = "https://storage.googleapis.com/magentadata/datasets/maestro/v2.0.0/maestro-v2.0.0.zip"
SAMPLE_RATE = 22050


def read_annotations(path):
    """Return [(time_sec, kind)] with kind 'db', 'b' or 'bR'."""
    out = []
    with open(path) as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 3:
                continue
            kind = parts[2].split(",")[0]
            if kind in ("db", "b", "bR"):
                out.append((float(parts[0]), kind))
    return out


def midi_notes(path):
    """Note events of a MIDI file in seconds: [{startMs, endMs, pitch}]."""
    mid = mido.MidiFile(path)
    notes, active, t = [], {}, 0.0
    for msg in mid:  # merged tracks, msg.time is delta seconds (tempo-aware)
        t += msg.time
        if msg.type == "note_on" and msg.velocity > 0:
            active.setdefault((msg.channel, msg.note), []).append(t)
        elif msg.type in ("note_off", "note_on"):
            starts = active.get((msg.channel, msg.note))
            if starts:
                s = starts.pop(0)
                notes.append({"startMs": round(s * 1000, 3), "endMs": round(max(t, s + 0.01) * 1000, 3), "pitch": msg.note})
    notes.sort(key=lambda n: (n["startMs"], n["pitch"]))
    return notes


def onsets(mid):
    out, t = [], 0.0
    for msg in mid:
        t += msg.time
        if msg.type == "note_on" and msg.velocity > 0:
            out.append((t, msg.note))
    return out


def lead_in_offset(asap_perf_midi, maestro_midi_bytes, start):
    """Seconds of lead-in ASAP added before its cut of the MAESTRO performance.

    ASAP time 0 is documented as MAESTRO time `start`, but some cut performances
    are padded (for example ASAP's first note at 0.5 s where MAESTRO's is at
    `start`). Candidate offsets come from pairing ASAP's first note with
    same-pitch MAESTRO notes near `start`; the one under which most of ASAP's
    first 30 notes find a same-pitch MAESTRO note within 10 ms wins.
    """
    asap = onsets(mido.MidiFile(asap_perf_midi))[:30]
    maestro = onsets(mido.MidiFile(file=io.BytesIO(maestro_midi_bytes)))
    if not asap:
        return 0.0
    t0, p0 = asap[0]
    candidates = {0.0}
    for t, p in maestro:
        if p == p0 and abs(t - start) < 5:
            candidates.add(round(t0 - (t - start), 4))

    def score(offset):
        hits = 0
        for t, p in asap:
            target = t - offset + start
            if any(q == p and abs(u - target) < 0.01 for u, q in maestro if abs(u - target) < 0.02):
                hits += 1
        return hits

    best = max(sorted(candidates, key=abs), key=score)  # ties go to the smallest |offset|
    return round(best, 3)


def select(rows, count, seed, max_seconds):
    """Spread the sample over composers; one performance per score folder."""
    rng = random.Random(seed)
    by_folder = {}
    for r in rows:
        if not r["maestro_audio_performance"]:
            continue
        by_folder.setdefault(r["folder"], []).append(r)
    by_composer = defaultdict(list)
    for folder, perfs in sorted(by_folder.items()):
        by_composer[perfs[0]["composer"]].append(rng.choice(perfs))
    for c in by_composer:
        rng.shuffle(by_composer[c])
    picked = []
    while len(picked) < count and any(by_composer.values()):
        for c in sorted(by_composer):
            if by_composer[c] and len(picked) < count:
                picked.append(by_composer[c].pop())
    return picked


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("asap_dir")
    ap.add_argument("out_dir")
    ap.add_argument("--count", type=int, default=40)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--max-seconds", type=float, default=900)
    ap.add_argument("--exclude-dir", help="skip pieces (score folders) already prepared in this directory, for a held-out set")
    args = ap.parse_args()

    with open(os.path.join(args.asap_dir, "metadata.csv")) as f:
        rows = list(csv.DictReader(f))
    with open(os.path.join(args.asap_dir, "asap_annotations.json")) as f:
        ann_json = json.load(f)

    rows = [r for r in rows if ann_json.get(r["midi_performance"], {}).get("score_and_performance_aligned")]
    if args.exclude_dir:
        used_titles = set()
        for f in os.listdir(args.exclude_dir):
            if f.endswith(".json"):
                with open(os.path.join(args.exclude_dir, f)) as fh:
                    meta = json.load(fh)
                used_titles.add((meta["composer"], meta["title"]))
        # Exclude by (composer, title), not folder: "17_1" and "17_1_no_repeat" are the same piece.
        rows = [r for r in rows if (r["composer"], r["title"]) not in used_titles]
    picked = select(rows, args.count, args.seed, args.max_seconds)
    os.makedirs(args.out_dir, exist_ok=True)

    with RemoteZip(MAESTRO_ZIP) as zf:
        names = {n.split("/", 1)[1]: n for n in zf.namelist() if "/" in n}
        for r in picked:
            perf_id = r["midi_performance"].replace("/", "__").removesuffix(".mid")
            wav_out = os.path.join(args.out_dir, perf_id + ".wav")
            json_out = os.path.join(args.out_dir, perf_id + ".json")
            if os.path.exists(wav_out) and os.path.exists(json_out):
                continue

            score_ann = read_annotations(os.path.join(args.asap_dir, r["midi_score_annotations"]))
            perf_ann = read_annotations(os.path.join(args.asap_dir, r["performance_annotations"]))
            if len(score_ann) != len(perf_ann):
                print(f"skip {perf_id}: {len(score_ann)} score vs {len(perf_ann)} performance beats", file=sys.stderr)
                continue
            start = float(r["start"]) if r["start"] else 0.0
            midi_member = names.get(r["maestro_midi_performance"].replace("{maestro}/", ""))
            offset = lead_in_offset(os.path.join(args.asap_dir, r["midi_performance"]), zf.read(midi_member), start) if midi_member else 0.0
            if abs(offset) > 0.02:
                print(f"{perf_id}: ASAP lead-in {offset:+.3f} s", flush=True)
            start -= offset  # audio time 0 must equal ASAP annotation time 0
            end = float(r["end"]) if r["end"] else None
            if end is not None and end - start > args.max_seconds:
                continue

            member = names.get(r["maestro_audio_performance"].replace("{maestro}/", ""))
            if not member:
                print(f"skip {perf_id}: audio not in zip", file=sys.stderr)
                continue
            with tempfile.TemporaryDirectory() as tmp:
                zf.extract(member, tmp)
                src = os.path.join(tmp, member)
                # Input options: -ss/-to are positions in the MAESTRO file (sample-accurate for WAV).
                cmd = ["ffmpeg", "-v", "error", "-y"]
                if start > 0:
                    cmd += ["-ss", f"{start:.6f}"]
                if end is not None:
                    cmd += ["-to", f"{end:.6f}"]
                cmd += ["-i", src]
                if start < 0:  # lead-in reaches before the recording begins: pad with silence
                    cmd += ["-af", f"adelay={round(-start * 1000)}:all=1"]
                cmd += ["-ac", "1", "-ar", str(SAMPLE_RATE), "-sample_fmt", "s16", wav_out]
                subprocess.run(cmd, check=True)

            meta = {
                "id": perf_id,
                "composer": r["composer"],
                "title": r["title"],
                "folder": r["folder"],
                "notes": midi_notes(os.path.join(args.asap_dir, r["midi_score"])),
                "beats": [
                    {"scoreMs": round(s * 1000, 3), "perfMs": round(p * 1000, 3), "kind": k}
                    for (s, k), (p, _) in zip(score_ann, perf_ann)
                ],
            }
            with open(json_out, "w") as f:
                json.dump(meta, f)
            print(f"ok {perf_id} ({len(meta['notes'])} notes, {len(meta['beats'])} beats)", flush=True)


if __name__ == "__main__":
    main()
