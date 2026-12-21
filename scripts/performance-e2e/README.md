# Performance page: browser checks

Manual end-to-end checks of `/works/:workId/sources/:sourceId/performances`
against a production build of the frontend and the vendored score player, with
a fake backend and a stand-in for the YouTube IFrame API (CI has no YouTube).
See `docs/PERFORMANCE_COMPARISON_DESIGN.md` ("Testing").

- `page.e2e.mjs`: click to seek (both passes of a repeat), the follow cursor
  while paused and playing, no echo, switching and adding performances.
- `capture.e2e.mjs`: the whole microphone path. Chromium's fake microphone
  plays `perf.wav` (made by `synth.py`: the test score, 1 s lead-in, 1.5x
  slower); the page captures, aligns in its worker and saves; the check reads
  the saved anchors from the fake backend.

```bash
# 1. Build the frontend against the fake backend
cd frontend
NEXT_PUBLIC_API_URL=http://127.0.0.1:4555/api INTERNAL_API_URL=http://127.0.0.1:4555/api npx next build

# 2. Start the fake backend and the app (a throwaway NextAuth secret; nothing real signs in)
node ../scripts/performance-e2e/fake-backend.mjs &
NEXTAUTH_SECRET=local-e2e-only NEXTAUTH_URL=http://127.0.0.1:3000 \
  INTERNAL_API_URL=http://127.0.0.1:4555/api NEXT_PUBLIC_API_URL=http://127.0.0.1:4555/api \
  npx next start -p 3000 -H 127.0.0.1 &

# 3. Run the checks from the repo root (needs numpy for synth.py)
cd ..
python3 scripts/performance-e2e/synth.py
node scripts/performance-e2e/page.e2e.mjs
node scripts/performance-e2e/capture.e2e.mjs
```

Set `CHROMIUM_PATH` if Playwright's own browser is not installed. The capture
check takes about a minute: it listens for 29 s in real time.
