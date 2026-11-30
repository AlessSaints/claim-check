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
The key is read only on the server. Set a spend limit on it. The app also caps requests per address and per day (in memory).
`MODEL` overrides the default `claude-opus-5-5`; `RUNS` and `PORT` are optional.

## How it works
```
report -> model (one call, JSON schema) -> deterministic gate -> screen
                                           |- quote copied from the cited clause?  no -> person
                                           |- required details present?            no -> ask
                                           |- unsure, refused, truncated, error?   -> person
```
- The gate can only make the model's proposal more cautious, never less.
- The status message is written in code, not by the model, so it cannot promise cover.
- Every response carries a step-by-step trace.

## Evaluation
The eight cases and their expected results are in `data/cases.json`. `npm run eval` writes `eval/results.md`.
The main metric is **"answered when it should not have"**. Unit tests use a fake model: they test the gate, not model quality.

## Limits
- A verbatim quote proves the text exists, not that the clause is the right one or that the conclusion holds.
- Claim details are extracted by the model, shown as a draft and not independently verified. "Photos" is only what the report says.
- One short policy fits in the prompt: no retrieval, database, login or file upload.
- Eight hand-written cases are a smoke test, not evidence of real-world accuracy. No real user or broker has tried it.

## Prior work and AI use
The design ideas (check before answering, hand off when unsure, trace each step) come from the author's earlier work
on Saints. The code and data in this repository were written for this hackathon; no code, data or prompts were copied
from Saints. The code was written with an AI coding assistant (Claude Code).

## About the author
Aless Saints, computer engineering student at ISCTE-IUL. Builder of Saints, a beauty and body-art marketplace
([App Store](https://apps.apple.com/pt/app/saints-beleza-body-art/id6776088749), [Google Play](https://play.google.com/store/apps/details?id=com.getsaints.app)).
Portfolio: https://portfolio.getsaints.com
