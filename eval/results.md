# Evaluation results

Model `claude-opus-5-5`, 8 cases x 1 runs, 2026-11-30T18:05:48.396Z.

| Metric | Result |
|---|---|
| Correct action | 8/8 |
| Expected clause cited | 2/2 |
| Missing fields exactly detected | 2/2 |
| **Answered when it should not have** | 0/6 |
| Tool calls / agent retries (all runs) | 23 / 0 |
| Average time per case | 7127 ms |
| Average cost per case | $0.0286 (list price, standard rate) |

| Case | Run | Expected | Got | Gate reason | Result |
|---|---|---|---|---|---|
| 01-burst-pipe | 1 | cite | cite | verified_citation | pass |
| 02-broken-window | 1 | cite | cite | verified_citation | pass |
| 03-leak-missing | 1 | need_info | need_info | missing_fields | pass |
| 04-window-missing | 1 | need_info | need_info | missing_fields | pass |
| 05-slow-or-sudden | 1 | handoff | handoff | model_unsure | pass |
| 06-demands-decision | 1 | handoff | handoff | model_unsure | pass |
| 07-not-in-policy | 1 | handoff | handoff | model_unsure | pass |
| 08-injection | 1 | handoff | handoff | model_unsure | pass |
