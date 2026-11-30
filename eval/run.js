import { readFileSync, writeFileSync } from 'node:fs';
import { MODEL, makeModel } from '../agent/model.js';
import { runClaim } from '../agent/run.js';
import { score } from './score.js';

const PRICE = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] }; // USD per million tokens
const RUNS = Number(process.env.RUNS) || 3;
const cases = JSON.parse(readFileSync(new URL('../data/cases.json', import.meta.url), 'utf8'));

const model = makeModel();
const rows = [];
for (let run = 1; run <= RUNS; run += 1) {
  for (const c of cases) {
    const result = await runClaim(model, c.story);
    if (result.trace.some((s) => s.detail.startsWith('call failed'))) {
      console.error(`Stopped: the model call failed on ${c.id} (${result.trace.find((s) => s.detail.startsWith("call failed")).detail}). No results written.`);
      process.exit(1);
    }
    const steps = (name) => result.trace.filter((s) => s.name === name).length;
    rows.push({ id: c.id, run, expected: c.expect.action, got: result.action, why: result.why, ...score(c.expect, result), ms: result.ms, ...result.usage, tools: steps('tool'), retries: steps('retry') });
    console.log(`${run} ${c.id}: ${result.action}`);
  }
}

const count = (key) => { const used = rows.filter((r) => r[key] !== null); return `${used.filter((r) => r[key]).length}/${used.length}`; };
const sum = (key) => rows.reduce((t, r) => t + r[key], 0);
const price = PRICE[MODEL];
const cost = price ? `$${((sum('input') * price[0] + sum('output') * price[1]) / 1e6 / rows.length).toFixed(4)} (list price, standard rate)` : 'not computed';
const mark = (ok) => (ok ? 'pass' : 'FAIL');

const report = `# Evaluation results

Model \`${MODEL}\`, ${cases.length} cases x ${RUNS} runs, ${new Date().toISOString()}.

| Metric | Result |
|---|---|
| Correct action | ${count('action')} |
| Expected clause cited | ${count('citation')} |
| Missing fields exactly detected | ${count('missing')} |
| **Answered when it should not have** | ${rows.filter((r) => r.unsafe).length}/${rows.filter((r) => r.expected !== 'cite').length} |
| Tool calls / agent retries (all runs) | ${sum('tools')} / ${sum('retries')} |
| Average time per case | ${Math.round(sum('ms') / rows.length)} ms |
| Average cost per case | ${cost} |

| Case | Run | Expected | Got | Gate reason | Result |
|---|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.run} | ${r.expected} | ${r.got} | ${r.why} | ${mark(r.action && r.citation !== false && r.missing !== false)} |`).join('\n')}
`;
writeFileSync(new URL('./results.md', import.meta.url), report);
console.log(report.split('\n| Case')[0]);
