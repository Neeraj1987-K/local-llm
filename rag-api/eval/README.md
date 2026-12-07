# Retrieval and answer evaluation

Create `eval/questions.jsonl` with one JSON object per line. Use paths relative to `DATA_DIR` for
`relevantFiles`, matching the paths returned by the API:

```json
{"question":"What documents are required for registration?","relevantFiles":["guides/registration.md"],"expectedAnswer":"The application requires ..."}
```

Add 30-50 real questions, including exact names/numbers, paraphrases, and follow-ups, with every
source file that contains evidence. Keep `expectedAnswer` for questions you want included in answer
correctness scoring.

Run retrieval-only Recall@5 by default (or choose another cutoff up to 30 with `--k`):

```bash
npm run evaluate
npm run evaluate -- --k 10
```

Use another JSONL path with `npm run evaluate -- path/to/questions.jsonl` (the path can follow `--k 10`).
To generate answers, add
`--answers`; to score those answers against `expectedAnswer` with Claude as a judge, add `--judge`.
Answer generation and judging use the configured Claude model and count toward its daily budget.
The runner prints per-question results and aggregate Recall@k; judged runs also report answer
accuracy. Keep datasets private when they contain sensitive document details.
