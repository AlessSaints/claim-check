import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCitation, decide } from '../agent/verify.js';
import { POLICY, runClaim } from '../agent/run.js';
import { makeModel } from '../agent/model.js';
import { makeApp, makeLimiter } from '../server.js';
import { score } from '../eval/score.js';
import { makeMemory } from '../agent/memory.js';
import { makeBudget } from '../agent/budget.js';
import { accessFromEnv, makeAccess } from '../agent/access.js';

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

const toolUse = (name, input, id = name) => ({ type: 'tool_use', id, name, input });
const reply = (...content) => ({ stop_reason: 'tool_use', content, usage: { input_tokens: 10, output_tokens: 5 } });
const fakeClient = (replies, seen = []) => ({ beta: { messages: { create: async (req) => { seen.push(structuredClone(req.messages)); return replies[Math.min(seen.length - 1, replies.length - 1)]; } } } });

test('agent loop: reads a clause, gets an error for a bad quote, corrects it, then submits', async () => {
  const seen = [];
  const client = fakeClient([
    reply(toolUse('read_clause', { clause_id: 'C1' })),
    reply(toolUse('check_quote', { clause_id: 'C1', quote: 'We cover everything, always, with no limits at all' })),
    reply(toolUse('check_quote', { clause_id: 'C1', quote })),
    reply(toolUse('submit_proposal', good)),
  ], seen);
  const r = await runClaim(makeModel(client), 'My pipe burst today');
  assert.equal(r.action, 'cite');
  assert.deepEqual(r.trace.filter((s) => s.name === 'tool').map((s) => s.detail), ['read_clause(C1) ok', 'check_quote(C1) quote_not_in_clause', 'check_quote(C1) ok']);
  assert.deepEqual(r.usage, { input: 40, output: 20 });
  assert.equal(seen[1].at(-1).content[0].content, POLICY.clauses[0].text);
  assert.equal(seen[2].at(-1).content[0].is_error, true);
});

test('agent loop is bounded: never submitting ends with a person', async () => {
  const seen = [];
  const r = await runClaim(makeModel(fakeClient([reply(toolUse('read_clause', { clause_id: 'C1' }))], seen)), 'My pipe burst today');
  assert.deepEqual([r.action, seen.length], ['handoff', 6]);
});

test('a bad quote submitted anyway is still blocked by the gate', async () => {
  const bad = { ...good, citations: [{ clause_id: 'C1', quote: 'We cover everything, always, with no limits at all' }] };
  const r = await runClaim(makeModel(fakeClient([reply(toolUse('submit_proposal', bad))])), 'My pipe burst today');
  assert.deepEqual([r.action, r.why], ['handoff', 'quote_not_in_clause']);
});

test('memory: a follow-up sees the earlier report; unknown or expired cases are refused', async (t) => {
  let time = 0;
  const stories = [];
  const app = makeApp(async (_policy, story) => {
    stories.push(story);
    return { proposal: stories.length === 1 ? { ...good, draft: { ...draft, photos: null } } : good, usage: { input: 1, output: 1 } };
  }, makeLimiter(), makeMemory({ ttlMs: 1000, now: () => time }));
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const post = (body) => fetch(`http://127.0.0.1:${app.address().port}/api/claim`, { method: 'POST', body: JSON.stringify(body) });
  const first = await (await post({ story: 'My pipe burst in the kitchen' })).json();
  assert.equal(first.action, 'need_info');
  const second = await (await post({ story: 'I now have the photos', caseId: first.caseId })).json();
  assert.deepEqual([second.action, second.caseId], ['cite', null]);
  assert.match(stories[1], /pipe burst[\s\S]*Follow-up[\s\S]*photos/);
  assert.equal((await post({ story: 'I now have the photos', caseId: 'nope' })).status, 410);
  time = 2000;
  assert.equal((await post({ story: 'I now have the photos', caseId: first.caseId })).status, 410);
});

test('retry: a bad quote at submission gets exactly one repair, visible in the trace', async () => {
  const bad = { ...good, citations: [{ clause_id: 'C1', quote: 'We cover everything, always, with no limits at all' }] };
  const seen = [];
  const r = await runClaim(makeModel(fakeClient([reply(toolUse('submit_proposal', bad)), reply(toolUse('submit_proposal', good))], seen)), 'My pipe burst today');
  assert.deepEqual([r.action, seen.length], ['cite', 2]);
  assert.equal(r.trace.filter((s) => s.name === 'retry').length, 1);
  assert.equal(seen[1].at(-1).content[0].is_error, true);

  const again = [];
  const stubborn = await runClaim(makeModel(fakeClient([reply(toolUse('submit_proposal', bad))], again)), 'My pipe burst today');
  assert.deepEqual([stubborn.action, stubborn.why, again.length], ['handoff', 'quote_not_in_clause', 2]);
});

test('retry: a model that stops without submitting is reminded once; a refusal is not retried', async () => {
  const talk = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] };
  const seen = [];
  const r = await runClaim(makeModel(fakeClient([talk, reply(toolUse('submit_proposal', good))], seen)), 'My pipe burst today');
  assert.deepEqual([r.action, seen.length], ['cite', 2]);
  const silent = [];
  assert.equal((await runClaim(makeModel(fakeClient([talk], silent)), 'My pipe burst today')).action, 'handoff');
  assert.equal(silent.length, 2);
  const refused = [];
  await runClaim(makeModel(fakeClient([{ stop_reason: 'refusal', content: [] }], refused)), 'My pipe burst today');
  assert.equal(refused.length, 1);
});

test('spend guard: stops at the daily budget, counts parallel calls, and resets the next day', () => {
  let time = 0;
  const budget = makeBudget({ dailyUsd: 0.12, reserveUsd: 0.05, now: () => time });
  assert.deepEqual([budget.start(), budget.start(), budget.start()], [true, true, false]);
  budget.finish({ input: 25_000, output: 0 }); // 0.10 USD
  budget.finish(undefined); // unknown usage is charged the reservation
  assert.equal(budget.start(), false);
  time = 86_400_000;
  assert.equal(budget.start(), true);
});

test('burst limit: too many reports in one minute are refused, whatever the address', () => {
  let time = 0;
  const allow = makeLimiter({ perAddress: 100, perDay: 100, perMinute: 2, now: () => time });
  assert.deepEqual(['a', 'b', 'c'].map(allow), [true, true, false]);
  time = 60_000;
  assert.equal(allow('c'), true);
});

test('HTTP: a spent budget answers 429 and the model is not called', async (t) => {
  let calls = 0;
  const app = makeApp(async () => { calls += 1; return { proposal: good, usage: { input: 1_000_000, output: 0 } }; }, makeLimiter(), makeMemory(), makeBudget({ dailyUsd: 1 }));
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const post = () => fetch(`http://127.0.0.1:${app.address().port}/api/claim`, { method: 'POST', body: JSON.stringify({ story: 'My pipe burst in the kitchen' }) });
  assert.deepEqual([(await post()).status, (await post()).status, calls], [200, 429, 1]);
});

const CODE = 'test-code-123456';

test('access: only the exact code passes; hosted without a valid code is closed; guessing is throttled', () => {
  const access = makeAccess(CODE);
  assert.deepEqual([CODE, 'test-code-123457', '', undefined].map(access), ['ok', 'denied', 'denied', 'denied']);
  assert.equal(accessFromEnv({ RENDER: 'true' })('anything'), 'locked');
  assert.equal(accessFromEnv({ RENDER: 'true', ACCESS_CODE: 'short' })('short'), 'locked');
  assert.equal(accessFromEnv({})(undefined), 'ok');
  assert.equal(accessFromEnv({ ACCESS_CODE: CODE })(undefined), 'denied');
  let time = 0;
  const guarded = makeAccess(CODE, { maxWrong: 2, now: () => time });
  assert.deepEqual(['a', 'b', CODE].map(guarded), ['denied', 'denied', 'too_many']);
  time = 60_000;
  assert.equal(guarded(CODE), 'ok');
});

test('HTTP: without the code the model is never called; reviewer text is not sent to the browser', async (t) => {
  let calls = 0;
  const app = makeApp(async () => { calls += 1; return { proposal: { ...good, action: 'handoff', reviewer_note: 'internal note' }, usage: { input: 1, output: 1 } }; },
    makeLimiter(), makeMemory(), makeBudget(), makeAccess(CODE));
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const post = (headers) => fetch(`http://127.0.0.1:${app.address().port}/api/claim`, { method: 'POST', headers, body: JSON.stringify({ story: 'My pipe burst in the kitchen' }) });
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ 'x-access-code': 'wrong' })).status, 401);
  assert.equal(calls, 0);
  const body = await (await post({ 'x-access-code': CODE })).json();
  assert.deepEqual([body.action, body.draft, 'reviewer_note' in body, calls], ['handoff', null, false, 1]);
});
