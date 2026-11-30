# Architecture

## Goal
Help someone report a home claim without ever inventing cover. **Success metric:** the number of times the agent
answers when it should have asked or handed over (target: zero on the evaluation set).

## Flow
```
Browser (web/index.html)
   | POST /api/claim {story, caseId?}
   v
HTTP layer (server.js)      input limits, rate and daily caps, security headers
   |  <-> Case memory (agent/memory.js)   only incomplete cases, 30 min
   v
Orchestrator (agent/run.js)  trace of every step
   |
   v
Agent loop (agent/model.js)  <-> Claude API
   |   tools: read_clause, check_quote, submit_proposal
   |   limits: 6 turns, 1 repair, 1 reminder
   v
Gate (agent/verify.js)       plain code, no model
   |-- invalid or unsure  -> a person
   |-- details missing    -> ask, remember the case
   '-- verified quote     -> show clauses (not a coverage decision)
```

## Trust boundaries
| Input | Trusted? | Why / control |
|---|---|---|
| Customer report | No | may contain instructions; length limit; shown to the model as data |
| Model output | No | every quote re-checked in code; the gate can only be more cautious |
| Policy and cases | Yes | files in the repository |
| API key | Secret | server environment only; never sent to the browser or written to the trace |
| Access code | Secret, shared with reviewers | server environment; compared in constant time; wrong guesses throttled for the whole app, so heavy guessing can lock everyone out for a minute |

## Decisions
| Decision | Alternative | Reason | When to change |
|---|---|---|---|
| Hand-written loop on the Messages API | an agent framework or hosted agents | small, bounded, every step visible and testable | many tools or long-running work |
| Gate in code | ask the model to check itself | deterministic and unit-testable | never for the quote check |
| Status text written in code | model writes the reply | the reply cannot promise payment | free-text replies would need their own check |
| Policy read clause by clause | search index or embeddings | eight clauses | long or many policies |
| Memory and limits in process | database or Redis | one instance, demo | more than one instance, or cases must survive restarts |
| No dependencies besides the SDK | web framework | less to review and break | more routes |

## Failure handling
| Failure | Behaviour |
|---|---|
| Transient API error | SDK retries twice, 30 s timeout per attempt |
| Any other API error | a person takes the case; status and message go to the server log |
| Refusal or truncated answer | a person, no retry |
| Model stops without submitting | one reminder, then a person |
| Quote not found in the clause | one repair, then a person |
| Loop does not finish | stops after 6 turns, a person |
| Expired or unknown case | HTTP 410, start again |

## Complexity and cost
Looking up a clause is O(c) for c clauses (8 here); checking a quote is linear in the clause length; memory and
rate-limit lookups are O(1). Cost is dominated by model turns, bounded at 6 per report, plus the SDK's transport
retries. Per running instance, the demo is capped at 6 reports a minute, `DAILY_LIMIT` (default 40) reports a day and an
estimated `DAILY_BUDGET_USD` (default 1.5, list prices) of model spend. All three reset on restart, so they are not a
hard spend limit: set one on the account and keep automatic top-up off.

## Not built (on purpose)
Login, database, file upload and OCR, real policies or personal data, payments, a reviewer inbox for handed-over cases
(the handoff is a status, nobody is notified), persisted logs and metrics.

## Next steps, in order
1. Measure with the real model and fix what the evaluation shows.
2. More adversarial cases, including quotes that are real but irrelevant to the report.
3. A reviewer queue, so a handoff reaches a person.
4. Persistent cases and logs with a retention period, before any real data.
