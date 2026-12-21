import http from 'node:http';
import { readFileSync } from 'node:fs';

// A pickup, a repeat with first and second endings, and a tempo change: measures 0,1,2,1,3,4 in playback order.
const score = readFileSync(new URL('../../frontend/public/score-editor/test_scores/playback_timeline.musicxml', import.meta.url));
const locator = { bucket: 'b', objectKey: 'k', sizeBytes: 1, contentType: 'application/xml', lastModifiedAt: '2026-01-01', checksum: { algorithm: 'sha256', hexDigest: 'x' } };
const work = {
  workId: 'w1', title: 'Test Sonata', composer: 'Tester', sourceCount: 1, availableFormats: [],
  sources: [{
    sourceId: 's1', label: 'Urtext', sourceType: 'score', format: 'musicxml', originalFilename: 'x.musicxml', isPrimary: true,
    storage: locator, validation: { status: 'passed', issues: [] },
    provenance: { ingestType: 'manual', uploadedAt: '2026-01-01', notes: [] },
    derivatives: { canonicalXml: locator }, latestRevisionId: 'r1', revisions: [],
  }],
};
const state = { performances: [], syncs: {}, saves: [] };
globalThis.state = state;

const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const readBody = (req) => new Promise((r) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => r(d ? JSON.parse(d) : {})); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204, '');
  if (p === '/__state') return send(res, 200, state);
  if (p === '/__seed' && req.method === 'POST') { Object.assign(state, await readBody(req)); return send(res, 200, { ok: true }); }
  if (p === '/api/auth/session') return send(res, 200, { user: { userId: 'u1', email: 'e@x', roles: [] } });
  if (p === '/api/works/w1') return send(res, 200, work);
  if (p === '/api/works/w1/sources/s1/canonical.xml') return send(res, 200, score, 'application/xml');
  if (p === '/api/works/w1/performances' && req.method === 'GET') {
    return send(res, 200, state.performances.map((perf) => ({ ...perf, sync: state.syncs[perf.performanceId] ? { status: state.syncs[perf.performanceId].status, coverage: state.syncs[perf.performanceId].coverage, method: state.syncs[perf.performanceId].method, stale: false } : null })));
  }
  if (p === '/api/works/w1/performances' && req.method === 'POST') {
    const body = await readBody(req);
    const perf = { performanceId: 'p' + (state.performances.length + 1), workId: 'w1', provider: 'youtube', videoId: 'abcdefghijk', title: 'Added video', availability: 'ok', canEdit: true, performer: body.performer };
    state.performances.push(perf);
    return send(res, 201, perf);
  }
  const m = p.match(/^\/api\/works\/w1\/sources\/s1\/performances\/([^/]+)\/sync$/);
  if (m) {
    const perf = state.performances.find((x) => x.performanceId === m[1]);
    if (!perf) return send(res, 404, { message: 'Performance not found' });
    if (req.method === 'GET') return send(res, 200, { performance: perf, sync: state.syncs[m[1]] ?? null });
    const body = await readBody(req);
    state.saves.push(body);
    const sync = { ...body, performanceId: m[1], sourceId: 's1', version: (state.syncs[m[1]]?.version ?? 0) + 1, status: 'published', coverage: 0.95, stale: false, contributors: 1 };
    state.syncs[m[1]] = sync;
    return send(res, 200, sync);
  }
  send(res, 404, { message: 'not found ' + p });
}).listen(4555, '127.0.0.1', () => console.log('fake backend on 4555'));
