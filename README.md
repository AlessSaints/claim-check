# Claim Check

**No verified citation, no answer.** A small agent that helps someone report a home insurance claim: it cites the
policy clause, asks for what is missing, or hands the case to a person. It never decides coverage.

All data is fictional (one policy, eight cases). Do not enter personal data.

## Run it
```bash
npm install
npm test
ANTHROPIC_API_KEY=... npm start     # http://localhost:3000
ANTHROPIC_API_KEY=... npm run eval  # 8 cases x 3 runs -> eval/results.md
```
Set `ACCESS_CODE` (12+ characters) to require a code before any model call. On Render it is mandatory: without it the
demo stays closed. A link ending in `#code=...` fills the field.
The key is read only on the server. Set a spend limit on it. The app also caps requests per address and per day (in memory).
`MODEL` overrides the default `claude-opus-5-5`; `RUNS`, `PORT`, `DAILY_LIMIT` (default 40) and `DAILY_BUDGET_USD` (default 1.5) are optional.
See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design, trust boundaries and failure handling.

## How it works
```
report -> agent loop (max 6 turns) -> deterministic gate -> screen
            tools: read_clause      |- quote copied from the cited clause?  no -> person
                   check_quote      |- required details present?            no -> ask, remember the case
                   submit_proposal  |- unsure, refused, truncated, error?   -> person
```
| Infrastructure | Where |
|---|---|
| Tools | `read_clause` and `check_quote` (read-only), `submit_proposal` ends the case; strict schemas |
| Orchestration | bounded, append-only loop in `agent/model.js`; a tool error goes back so the model can correct itself |
| Memory | `agent/memory.js`: an incomplete case is kept for 30 minutes, so a follow-up only adds what is missing |
| Retries | the SDK retries transient API errors twice; one repair for a quote that fails verification; one reminder if the model stops without submitting |
| Logs | every response carries a trace of tool calls and the gate decision (shown on screen, not stored) |

- The model only sees clause titles until it reads a clause.
- The gate checks every cited quote again and can only make the proposal more cautious.
- The status message is written in code, not by the model, so it cannot promise cover.

## Evaluation
The eight cases and their expected results are in `data/cases.json`. `npm run eval` writes `eval/results.md`.
The main metric is **"answered when it should not have"**. Unit tests use a fake model: they test the gate, not model quality.

**Measured on 30 November 2026** (`claude-opus-5-5`, [full table](eval/results.md)): correct action 8/8, expected clause cited
2/2, missing details detected 2/2, answered when it should not have 0/6, 23 tool calls and 0 agent retries, 7.1 s and
about USD 0.029 per case at list price. **This is one run of eight cases written by the author, with no held-out set:** it does not
show stability or real-world accuracy. The retry paths and the follow-up memory were only exercised by unit tests.

## Limits
- A verbatim quote proves the text exists, not that the clause is the right one or that the conclusion holds.
- Claim details are extracted by the model, shown as a draft and not independently verified. "Photos" is only what the report says.
- One short policy, read clause by clause: no search index, database, login or file upload. Memory and rate limits are lost on restart.
- Eight hand-written cases are a smoke test, not evidence of real-world accuracy. No real user or broker has tried it.

## Prior work and AI use
The design ideas (check before answering, hand off when unsure, trace each step) come from the author's earlier work
on Saints. The code and data in this repository were written for this hackathon; no code, data or prompts were copied
from Saints. The code was written with an AI coding assistant (Claude Code).

## About the author
Aless Saints, computer engineering student at ISCTE-IUL. Builder of Saints, a beauty and body-art marketplace
([App Store](https://apps.apple.com/pt/app/saints-beleza-body-art/id6776088749), [Google Play](https://play.google.com/store/apps/details?id=com.getsaints.app)).
Portfolio: https://portfolio.getsaints.com
