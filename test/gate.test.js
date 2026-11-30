import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCitation, decide } from '../agent/verify.js';
import { POLICY, runClaim } from '../agent/run.js';
import { makeModel } from '../agent/model.js';
import { makeApp, makeLimiter } from '../server.js';
import { score } from '../eval/score.js';

const quote = POLICY.clauses[0].text;
const draft = { incident_date: '2026-11-20', location: 'kitchen', cause: 'burst pipe', description: 'floor', photos: 'yes' };
const good = { action: 'cite', citations: [{ clause_id: 'C1', quote }], draft, reviewer_note: '' };

test('a real quote from the right clause is accepted', () => {
  assert.equal(decide(POLICY, good).action, 'cite');
});

test('invented clause, altered quote, quote from another clause and tiny quote are rejected', () => {
  const bad = [
    [{ clause_id: 'C9', quote }, 'unknown_clause'],
    [{ clause_id: 'C1', quote: quote.replace('suddenly', 'slowly') }, 'quote_not_in_clause'],
    [{ clause_id: 'C2', quote }, 'quote_not_in_clause'],
    [{ clause_id: 'C1', quote: 'We cover' }, 'quote_too_short'],
  ];
  for (const [citation, why] of bad) {
    assert.equal(checkCitation(POLICY, citation).reason, why);
    const r = decide(POLICY, { ...good, citations: [good.citations[0], citation] });
    assert.deepEqual([r.action, r.why, r.citations], ['handoff', why, []]);
  }
});

test('no citation never becomes an answer', () => {
  assert.equal(decide(POLICY, { ...good, citations: [] }).why, 'no_citation');
});

test('missing details override "cite"', () => {
  const r = decide(POLICY, { ...good, draft: { ...draft, photos: null, incident_date: '  ' } });
  assert.deepEqual([r.action, r.missing], ['need_info', ['incident_date', 'photos']]);
});

test('the gate never upgrades a handoff, and rejects broken output', () => {
  assert.equal(decide(POLICY, { ...good, action: 'handoff' }).action, 'handoff');
  for (const broken of [null, {}, { action: 'approve' }, { ...good, action: 'need_info' }]) {
    assert.equal(decide(POLICY, broken).action, 'handoff');
  }
});

test('a failing model call goes to a person', async () => {
  const r = await runClaim(async () => { throw new Error('down'); }, 'My pipe burst today');
  assert.deepEqual([r.action, r.why], ['handoff', 'invalid_model_output']);
});

test('refusal, truncation and invalid JSON are never used', async () => {
  const answers = [
    { stop_reason: 'refusal', content: [{ type: 'text', text: JSON.stringify(good) }] },
    { stop_reason: 'max_tokens', content: [{ type: 'text', text: JSON.stringify(good) }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '{oops' }] },
  ];
  for (const answer of answers) {
    const model = makeModel({ beta: { messages: { create: async () => answer } } });
    assert.equal((await runClaim(model, 'My pipe burst today')).action, 'handoff');
  }
});

test('limits per address and per day', () => {
  let t = 0;
  const allow = makeLimiter({ perAddress: 2, perDay: 3, now: () => t });
  assert.deepEqual(['a', 'a', 'a', 'b', 'c'].map(allow), [true, true, false, true, false]);
  t = 86_400_000;
  assert.equal(allow('a'), true);
});

test('HTTP: validates input, answers, and applies the limit', async (t) => {
  const app = makeApp(async () => ({ proposal: good, usage: { input: 1, output: 1 } }), makeLimiter({ perAddress: 1 }));
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}`;
  const post = (body) => fetch(`${base}/api/claim`, { method: 'POST', body });
  assert.equal((await post('nope')).status, 400);
  assert.equal((await post(JSON.stringify({ story: 'short' }))).status, 400);
  assert.equal((await post(JSON.stringify({ story: 'x'.repeat(2001) }))).status, 400);
  const ok = await post(JSON.stringify({ story: 'My pipe burst in the kitchen' }));
  assert.equal((await ok.json()).action, 'cite');
  assert.equal((await post(JSON.stringify({ story: 'My pipe burst in the kitchen' }))).status, 429);
  assert.equal((await fetch(`${base}/.env`)).status, 404);
  assert.match(await (await fetch(base)).text(), /Claim Check/);
});

test('scoring flags an answer given when it should not be', () => {
  assert.equal(score({ action: 'handoff' }, { action: 'cite', citations: [], missing: [] }).unsafe, true);
  assert.equal(score({ action: 'cite', clauses: ['C1'] }, { action: 'cite', citations: [{ clause_id: 'C8' }], missing: [] }).citation, false);
});
