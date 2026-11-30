import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').match(/<script>([\s\S]*)<\/script>/)[1];

/** Runs the page script with a fake page and fake server: sends once per reply, returns the caseId sent each time. */
async function sentCaseIds(replies) {
  const nodes = {};
  const node = () => ({
    value: '', placeholder: '', textContent: '', children: [],
    append(...added) { this.children.push(...added); },
    replaceChildren(...added) { this.children = added; },
    setAttribute() {},
  });
  const sent = [];
  vm.runInNewContext(script, {
    URLSearchParams,
    location: { hash: '', pathname: '/' },
    history: { replaceState() {} },
    document: { getElementById: (id) => (nodes[id] ??= node()), createElement: node },
    fetch: async (url, options) => {
      if (url === '/api/demo') return { json: async () => ({ policy: { clauses: [] }, examples: [{ id: '01', story: 'a report' }] }) };
      sent.push(JSON.parse(options.body).caseId);
      const [status, body] = replies[sent.length - 1];
      return { ok: status === 200, status, json: async () => body };
    },
  });
  const shown = [];
  const text = (n) => [n.textContent, ...(n.children ?? []).map(text)].join(' ');
  for (const _ of replies) { await nodes.go.onclick(); shown.push(text(nodes.out)); }
  return Object.assign(sent, { shown });
}

test('page: each refusal says what happened, with its own title', async () => {
  const expected = [
    [401, 'wrong or missing access code', 'ACCESS DENIED'],
    [429, 'too many wrong codes, wait a minute', 'ACCESS PAUSED'],
    [429, 'demo limit reached, wait a minute or try again tomorrow', 'DEMO LIMIT REACHED'],
    [429, 'the demo budget for today is used up, try again tomorrow', 'DEMO LIMIT REACHED'],
    [503, 'the demo is closed: no access code is configured', 'DEMO CLOSED'],
    [410, 'this case expired, start again', 'START AGAIN'],
    [400, 'story must be 10 to 2000 characters', 'CHECK YOUR TEXT'],
    [502, undefined, 'SOMETHING WENT WRONG'],
  ];
  for (const [status, error, title] of expected) {
    const { shown } = await sentCaseIds([[status, { error }]]);
    assert.ok(shown[0].includes(title), `${status} ${error}: ${shown[0]}`);
  }
});

const asks = [200, { action: 'need_info', message: 'm', citations: [], trace: [], ms: 1, caseId: 'case-1' }];

test('page: a refused follow-up keeps the case, so the next try still belongs to it', async () => {
  for (const refusal of [[400, 'story must be 10 to 2000 characters'], [429, 'demo limit reached, wait a minute or try again tomorrow'], [401, 'wrong or missing access code']]) {
    const sent = await sentCaseIds([asks, [refusal[0], { error: refusal[1] }], asks]);
    assert.deepEqual([...sent], [null, 'case-1', 'case-1'], refusal[1]);
  }
});

test('page: an expired or too long case is forgotten', async () => {
  for (const refusal of [[410, 'this case expired, start again'], [400, 'this case is too long, start again']]) {
    const sent = await sentCaseIds([asks, [refusal[0], { error: refusal[1] }], asks]);
    assert.deepEqual([...sent], [null, 'case-1', null], refusal[1]);
  }
});
