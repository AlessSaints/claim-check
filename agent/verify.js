// "No verified citation, no answer." Everything here is deterministic and does not trust the model.
export const REQUIRED_FIELDS = ['incident_date', 'location', 'cause', 'description', 'photos'];
export const ACTIONS = ['cite', 'need_info', 'handoff'];
const MIN_QUOTE = 25;

const normalise = (s) => String(s).replace(/\s+/g, ' ').trim();

/** A citation is valid only if the clause exists and the quote is copied from that clause. */
export function checkCitation(policy, citation) {
  const clause = policy.clauses.find((c) => c.id === citation?.clause_id);
  if (!clause) return { ok: false, reason: 'unknown_clause' };
  const quote = normalise(citation.quote ?? '');
  if (quote.length < Math.min(MIN_QUOTE, clause.text.length)) return { ok: false, reason: 'quote_too_short' };
  if (!normalise(clause.text).includes(quote)) return { ok: false, reason: 'quote_not_in_clause' };
  return { ok: true, clause_id: clause.id, title: clause.title, quote };
}

const isEmpty = (v) => v === null || v === undefined || String(v).trim() === '';

export function missingFields(draft) {
  return REQUIRED_FIELDS.filter((f) => isEmpty(draft?.[f]));
}

/** Turns the model proposal into the final decision. It can only make the result more cautious. */
export function decide(policy, proposal) {
  const handoff = (why, extra = {}) => ({ action: 'handoff', why, citations: [], missing: [], draft: proposal?.draft ?? null, ...extra });
  if (!proposal || !ACTIONS.includes(proposal.action)) return handoff('invalid_model_output');
  if (proposal.action === 'handoff') return handoff('model_unsure', { reviewer_note: String(proposal.reviewer_note ?? '') });

  const checked = (proposal.citations ?? []).map((c) => checkCitation(policy, c));
  const bad = checked.find((c) => !c.ok);
  if (bad) return handoff(bad.reason);

  const missing = missingFields(proposal.draft);
  if (missing.length > 0) return { action: 'need_info', why: 'missing_fields', citations: checked, missing, draft: proposal.draft };
  if (proposal.action === 'need_info') return handoff('asked_for_info_but_nothing_missing');
  if (checked.length === 0) return handoff('no_citation');
  return { action: 'cite', why: 'verified_citation', citations: checked, missing: [], draft: proposal.draft };
}

const LABELS = { incident_date: 'the date of the incident', location: 'where in the home it happened', cause: 'what caused it', description: 'what was damaged or lost', photos: 'photographs' };

/** The text shown to the customer is built here, never written by the model: it cannot promise cover. */
export function customerMessage(result) {
  if (result.action === 'handoff') return 'A person will review this claim. We will not guess.';
  if (result.action === 'need_info') return `Before this goes further we need: ${result.missing.map((f) => LABELS[f]).join('; ')}.`;
  return 'These policy clauses are relevant to your report. This is not a coverage decision: a person confirms it.';
}
