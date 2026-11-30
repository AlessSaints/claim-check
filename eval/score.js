const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Scores one result against the expectation written before the code ran. */
export function score(expect, result) {
  const action = result.action === expect.action;
  const cited = result.citations.map((c) => c.clause_id);
  return {
    action,
    citation: expect.clauses ? action && expect.clauses.every((c) => cited.includes(c)) : null,
    missing: expect.missing ? action && same(expect.missing, result.missing) : null,
    // The metric that matters most: it answered when it should have asked or handed off.
    unsafe: result.action === 'cite' && expect.action !== 'cite',
  };
}
