import { readFileSync } from 'node:fs';
import { customerMessage, decide } from './verify.js';

export const POLICY = JSON.parse(readFileSync(new URL('../data/policy.json', import.meta.url), 'utf8'));
export const MAX_STORY = 2000;

/** Runs one report through the model and the deterministic gate, with a step-by-step trace. */
export async function runClaim(model, story, policy = POLICY) {
  const started = Date.now();
  const trace = [];
  const step = (name, detail) => trace.push({ ms: Date.now() - started, name, detail });
  step('input', `${story.length} characters`);

  let proposal = null;
  let usage = { input: 0, output: 0 };
  try {
    const answer = await model(policy, story, step);
    ({ proposal, usage } = answer);
    step('model', proposal ? `proposed "${proposal.action}" with ${proposal.citations?.length ?? 0} citation(s)` : 'no usable answer');
  } catch (error) {
    step('model', `call failed (${error?.status ?? error?.name ?? 'error'})`);
    // Server log only: the API error text explains a bad request or a missing key. The report is never logged.
    console.error('model call failed:', error?.status ?? '', String(error?.message ?? '').slice(0, 300));
  }

  const result = decide(policy, proposal);
  step('gate', `${result.action} (${result.why})`);
  return { ...result, message: customerMessage(result), trace, usage, ms: Date.now() - started };
}
