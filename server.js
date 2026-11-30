import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { MODEL, makeModel } from './agent/model.js';
import { MAX_STORY, POLICY, runClaim } from './agent/run.js';
import { makeMemory } from './agent/memory.js';
import { makeBudget } from './agent/budget.js';
import { accessFromEnv } from './agent/access.js';

const REFUSALS = {
  locked: [503, 'the demo is closed: no access code is configured'],
  too_many: [429, 'too many wrong codes, wait a minute'],
  denied: [401, 'wrong or missing access code'],
};

const page = readFileSync(new URL('./web/index.html', import.meta.url));
const cases = JSON.parse(readFileSync(new URL('./data/cases.json', import.meta.url), 'utf8'));

/** Spend guard: a per-address and a global daily cap, kept in memory. Also set a limit on the API key. */
export function makeLimiter({ perAddress = 15, perDay = Number(process.env.DAILY_LIMIT) || 40, perMinute = 6, now = () => Date.now() } = {}) {
  let recent = [];
  let day = null;
  let total = 0;
  const seen = new Map();
  return (address) => {
    const today = Math.floor(now() / 86_400_000);
    if (today !== day) { day = today; total = 0; seen.clear(); }
    const mine = seen.get(address) ?? 0;
    recent = recent.filter((at) => now() - at < 60_000);
    if (total >= perDay || mine >= perAddress || recent.length >= perMinute) return false;
    recent.push(now());
    seen.set(address, mine + 1);
    total += 1;
    return true;
  };
}

const SECURITY = {
  'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { ...SECURITY, 'content-type': type, 'cache-control': 'no-store' });
  res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readBody(req, max = 10_000) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new Error('too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function makeApp(model, allow = makeLimiter(), memory = makeMemory(), budget = makeBudget(), access = () => 'ok') {
  return createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/') return send(res, 200, page, 'text/html; charset=utf-8');
    if (req.method === 'GET' && req.url === '/api/demo') return send(res, 200, { policy: POLICY, examples: cases.map(({ id, story }) => ({ id, story })) });
    if (req.method !== 'POST' || req.url !== '/api/claim') return send(res, 404, { error: 'not_found' });

    // Checked first: without the code nothing else is read, counted or sent to the model.
    const refusal = REFUSALS[access(req.headers['x-access-code'])];
    if (refusal) return send(res, refusal[0], { error: refusal[1] });

    let story;
    let caseId;
    try {
      ({ story, caseId } = JSON.parse(await readBody(req)) ?? {});
    } catch {
      return send(res, 400, { error: 'bad_request' });
    }
    if (typeof story !== 'string' || story.trim().length < 10 || story.length > MAX_STORY) {
      return send(res, 400, { error: `story must be 10 to ${MAX_STORY} characters` });
    }
    // Behind a proxy, the last x-forwarded-for entry is the one the proxy added.
    const address = String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() || req.socket.remoteAddress;
    const earlier = typeof caseId === 'string' ? memory.read(caseId) : undefined;
    if (caseId && earlier === undefined) return send(res, 410, { error: 'this case expired, start again' });
    const full = earlier ? `${earlier}\nFollow-up from the customer: ${story.trim()}` : story.trim();
    if (full.length > MAX_STORY) return send(res, 400, { error: 'this case is too long, start again' });
    if (!allow(address)) return send(res, 429, { error: 'demo limit reached, wait a minute or try again tomorrow' });
    if (!budget.start()) return send(res, 429, { error: 'the demo budget for today is used up, try again tomorrow' });
    const result = await runClaim(model, full);
    budget.finish(result.usage);
    // Only an incomplete case is remembered.
    const next = result.action === 'need_info' ? memory.save(full, caseId) : null;
    // The reviewer note and the draft of a handed-over case are for the reviewer, not for the browser.
    const { reviewer_note: _note, ...visible } = result;
    if (visible.action === 'handoff') visible.draft = null;
    return send(res, 200, { ...visible, caseId: next });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.ANTHROPIC_API_KEY) console.warn('ANTHROPIC_API_KEY is not set: unless another SDK credential exists, every claim goes to a person.');
  const port = Number(process.env.PORT) || 3000;
  if (process.env.RENDER && !((process.env.ACCESS_CODE ?? '').length >= 12)) console.warn('ACCESS_CODE is missing or shorter than 12 characters: the demo is closed.');
  makeApp(makeModel(), makeLimiter(), makeMemory(), makeBudget(), accessFromEnv(process.env)).listen(port, () => console.log(`Claim Check on :${port} using ${MODEL}`));
}
