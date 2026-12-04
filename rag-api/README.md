# rag-api

A question-answering API over your own documents. It reads PDFs (text-based or scanned), images, and
plain text files, splits them into chunks, indexes them locally, and answers questions by retrieving the
most relevant chunks and asking Claude to answer using only those chunks, with source citations.

**The only external service is the Claude API.** Embeddings (the model that turns text into vectors),
OCR, and the vector index all run inside this Node process, using files on disk.

---

## 1. How it works

### Ingestion (offline, run by `npm run ingest` or automatically at server start)

```
data/*.pdf|txt|md|csv|png|jpg|bmp|webp
   │  listFiles()              ingestion/files.ts       (recursive; symlinks ignored)
   ▼
 hash each file (sha256)       dedupes identical files
   │  readText()               ingestion/readers/       text cache: .text_cache/<hash>.<ocr|noocr>.txt
   │     ├─ .txt/.md/.csv  → read as UTF-8
   │     ├─ .pdf           → pdf.js text; pages with < 30 chars are rendered and OCR'd
   │     └─ images         → OCR (tesseract.js, local language data)
   ▼
 chunkText()                   ingestion/chunker.ts     ~1200 chars, 150 overlap, breaks on whitespace
   ▼
 embedDocuments()              rag/embeddings.ts        bge-small-en-v1.5, 384 dims, normalized
   ▼
 writeCache()                  rag/store.ts             cache/index.json (chunks) + cache/vecs.bin (vectors)
```

The index is rebuilt only when a **signature** changes. The signature covers: every file's path, size and
modified time, the chunk size and overlap, the OCR settings, whether OCR is available, and the embedding
model name. Otherwise the cache is loaded from disk in seconds.

### Answering (online)

```
POST /ask {question}
   │ validate (zod) → check index ready → check daily budget
   ▼
 embedQuery()                  question + the bge query prefix, embedded locally
   ▼
 retrieve()                    dot product against all vectors, keep top K, drop scores < MIN_SCORE
   │  no hits → return "I couldn't find that in the documents." WITHOUT calling Claude (free)
   ▼
 buildPrompt()                 chunks wrapped in <doc id= source=> tags, marked as untrusted data
   ▼
 Claude (rag/claude.ts)        system prompt: answer only from documents, cite [doc id], say "don't know"
   ▼
 { answer, sources: [{file, score}] }
```

---

## 2. Project layout and responsibilities

| Path | Responsibility |
|---|---|
| `src/server.ts` | Entry point. Creates folders, starts the HTTP server, builds the index in the background, handles shutdown. |
| `src/app.ts` | Builds the Express app: security headers, CORS, body limit, global rate limit, routes, error handler. |
| `src/config.ts` | All tunable constants and paths. No secrets. Safe to import from scripts. |
| `src/env.ts` | Validates environment variables and secrets at startup. Stops the process with a clear message if invalid. |
| `src/types.ts` | Shared TypeScript types. |
| `src/ingestion/files.ts` | Listing files, hashing, safe upload names, content (magic-byte) checks. |
| `src/ingestion/chunker.ts` | Text to overlapping chunks. |
| `src/ingestion/readers/index.ts` | Chooses a reader by file type and manages the extracted-text cache. |
| `src/ingestion/readers/pdf.ts` | PDF text extraction with per-page OCR fallback. |
| `src/ingestion/readers/ocr.ts` | Local OCR worker (tesseract.js). |
| `src/ingestion/indexer.ts` | Builds, loads and rebuilds the index; computes the signature. |
| `src/rag/embeddings.ts` | The local embedding model. |
| `src/rag/store.ts` | The live in-memory index, indexing status, and the disk cache. |
| `src/rag/retriever.ts` | Similarity search and source summaries. |
| `src/rag/prompt.ts` | System prompt and prompt construction. |
| `src/rag/claude.ts` | The only module that calls the Claude API. |
| `src/security/auth.ts` | Admin key and optional chat keys. |
| `src/security/rateLimits.ts` | All rate limiters. |
| `src/security/budget.ts` | Daily spend cap. |
| `src/middleware/concurrency.ts` | Cap on simultaneous questions. |
| `src/middleware/errorHandler.ts` | Safe error responses and logging. |
| `src/routes/ask.ts` | Public question endpoints. |
| `src/routes/admin.ts` | Admin endpoints. |
| `scripts/ingest.ts` | Builds the index without starting the server. |

Generated folders (all git-ignored, all safe to delete and regenerate): `cache/`, `.text_cache/`, `.models/`.

---

## 3. Setup from scratch

Requires Node 20+.

```bash
npm install
mkdir -p data tessdata
curl -L -o tessdata/eng.traineddata \
  https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata
cp .env.example .env        # fill in values
openssl rand -hex 32        # use as ADMIN_API_KEY
```

Put documents in `data/` (subfolders are fine). Then:

```bash
npm run ingest              # optional but recommended: builds the index, shows progress
npm start
```

### Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes | Claude API key from the Claude Console. Billed per token. |
| `ADMIN_API_KEY` | yes | At least 32 characters. Protects `/status`, `/files`, `/reindex`, `/upload`. |
| `CHAT_API_KEYS` | no | Deprecated. `/ask*` is public regardless of this value. |
| `ALLOWED_ORIGINS` | yes | Comma-separated browser origins allowed by CORS. |
| `CLAUDE_MODEL` | no | Default `claude-haiku-5-5`. If you change it, update the prices in `config.ts`. |
| `CLAUDE_MAX_ANSWER_WORDS` | no | Default 600 (allowed 1-2500). The model is instructed to stay within this limit, and the server enforces it. If Claude reaches its internal token ceiling first, the available answer is returned rather than discarded. |
| `ANSWER_CACHE_MIN_SIMILARITY` | no | Default 0.94. Minimum embedding similarity for reusing a semantically similar completed answer. |
| `ANSWER_CACHE_MIN_MARGIN` | no | Default 0.04. A similar cached question must beat the next-best match by this margin; exact normalized matches do not use this check. |
| `DAILY_BUDGET_USD` | no | Default 2. Hard daily cap on Claude spend as seen by this process. |
| `PORT` | no | Default 8000. |
| `DATA_DIR` | no | Default `./data`. |

In GitHub Codespaces, store `ANTHROPIC_API_KEY` and `ADMIN_API_KEY` as **Codespaces secrets** instead of in `.env`.

Successful answers and their supporting chunks are cached locally in `DATA_DIR/answer-cache.json` for up to 30 days (maximum 250 entries). Exact question matches are preferred; semantic matches require the configured threshold and margin, identical numeric details, the same document index, model/prompt policy, and `top_k`. When the documents are reindexed, previous answers are ignored. Cache hits bypass Claude and document retrieval; misses follow the normal retrieval flow. Incomplete generations and no-document responses are not cached.

---

## 4. API reference

Errors are always `{ "error": "..." }` with a generic message. Details go only to the server log.

### Public

**`GET /health`** → `{ "status": "ok" }`

**`POST /ask`** (JSON)
Request: `{ "question": string (1-500 chars), "top_k"?: 1-8, "show_sources"?: boolean (default true) }`
Response: `{ "answer": string, "sources": [{ "file": string, "score": number }] }`

**`POST /ask/stream`** (plain text stream)
Same request. Body is the answer as it is generated. Sources are in the `X-Sources` response header:
file names, URL-encoded, comma-separated (use `decodeURIComponent` on each).

**`POST /ask/events`** (Server-Sent Events)
Same request. Events: `status`, `sources`, `heartbeat` (every 3 s), `token` (`{text}`), `done`, `error`.

All `/ask*` endpoints are protected by: per-IP burst limit (8/min) and daily limit (100/day), a
concurrent-request cap (5), and the daily budget. Chat access is public.
Status codes: 400 invalid request, 401 bad key, 429 rate limited, 503 index building or busy or budget reached.

### Admin (send `Authorization: Bearer <ADMIN_API_KEY>`)

| Endpoint | Purpose |
|---|---|
| `GET /status` | Index state: ready, indexing, chunk count, files indexed, last error, models, spend today. |
| `GET /files` | List the files under the data folder. |
| `POST /reindex?force=true` | Rebuild in the background. `force=true` ignores the cache. Returns 202. |
| `POST /upload` | Multipart upload, field name `files`, up to 5 files of 15 MB each. Validates extension and real content, never overwrites, then reindexes. |

More than 10 failed admin attempts in 15 minutes from one IP locks that IP out for the rest of the window.

---

## 5. Security model

| Threat | Mitigation |
|---|---|
| Claude key leaks | Only `rag/claude.ts` uses it; it is never returned or logged. Use Codespaces secrets; use a dedicated key; set a monthly limit in the Claude Console. |
| Someone drains your Claude budget | Rate limits, concurrency cap, input and output size caps, daily spend cap, no Claude call when nothing relevant is found, streams aborted on disconnect. |
| Admin takeover | 32+ character key, constant-time comparison, failed-attempt limiter, auth runs before upload parsing. |
| Malicious uploads | Extension allowlist, magic-byte checks, size and count limits, sanitized names, never overwrite, pdf.js with `isEvalSupported: false`, PDF page cap. Keep `pdfjs-dist` updated. |
| Prompt injection from documents | Chunks are wrapped in tags and declared untrusted; `<doc` sequences inside chunks are escaped. |
| Error information leaks | Generic client errors; logs contain only status and message. |
| Cache tampering | Cache is JSON plus raw floats (no code execution on load). |

**Not covered:** rate limits and the budget counter live in memory (they reset on restart and are not shared
between instances); `/ask` is public unless `CHAT_API_KEYS` is set; documents are not access-controlled per user.

---

## 6. Cost

Only Claude generation costs money. With defaults (5 chunks of ~300 tokens plus prompt, ~2000 input tokens
and up to 600 output tokens), a question on Haiku 5.5 costs a fraction of a cent. Check current prices on the
Claude pricing page before relying on numbers. The server's budget counter uses the prices in `config.ts`.

---

## 7. Operations

- **Add or change documents:** drop files into `data/` and run `npm run ingest` (or `POST /reindex`).
  Every file change re-embeds everything. Extracted text is cached, so OCR is not repeated.
- **Remove a document:** delete the file from `data/`, then reindex.
- **Rebuild from scratch:** `npm run ingest -- --force`. To also redo OCR, delete `.text_cache/`.
- **Backups:** back up `data/` (the source of truth). `cache/` can always be regenerated.
- **Rotate keys:** change the secret, restart. Rotate immediately if a key ever appears in git, logs or screenshots.
- **Codespaces:** keep the forwarded port private unless you must expose it. Idle Codespaces stop and are
  eventually deleted, so keep documents in the repo or another backup. For a client-facing deployment use an
  always-on host with persistent disk and copy the project there.
- **Fully offline embeddings:** the first run downloads the embedding model from Hugging Face into `.models/`.
  After that it runs offline. To forbid network access entirely, copy the model files into a local folder and
  set `allowRemoteModels = false` and `localModelPath` (see the Transformers.js docs).

---

## 8. Tuning and changing things

| I want to... | Change |
|---|---|
| Fewer "I don't know" answers on good questions | Lower `retrieval.minScore` in `config.ts` |
| Stop it answering unrelated questions | Raise `retrieval.minScore` |
| Answers missing context | Raise `retrieval.topK` or `indexing.chunkSize` (keep chunks under ~512 tokens) |
| Change the Claude model | Set `CLAUDE_MODEL`; update `claude.priceInPerToken` and `claude.priceOutPerToken` |
| Non-English documents | Use a multilingual embedding model in `embedding.model` and add OCR language files to `tessdata/` with `indexing.ocrLang = "eng+xxx"` |
| Swap the embedding model | Change `embedding.model` (and `queryPrefix` if the model needs a different one). The signature changes, so the index rebuilds automatically. |
| Change limits | `rateLimits.ts`, `limits` in `config.ts`, and `CLAUDE_MAX_ANSWER_WORDS` or `DAILY_BUDGET_USD` |
| Add a file type | Add its extension to `fileTypes`, a reader in `ingestion/readers/`, and a signature check in `sniffOk` |

How to tune `minScore`: ask 10 questions that are answered in your documents and 10 that are not, look at the
`score` values returned, and put the threshold between the two groups.

---

## 9. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Server exits with "Invalid configuration" | A missing or short env variable. The message names it. |
| `/ask` returns 503 "Index is still being built" | Normal during the first index build. Poll `/status`. |
| `/status` shows `last_error: No supported files found` | `data/` is empty or has no supported types. |
| Scanned PDFs return little or no text | `tessdata/eng.traineddata` missing (the log says "OCR disabled"), or low scan quality. Try a higher `ocrDpi`. |
| Warning "no text could be read from N file(s)" | Those files had no text layer and OCR was off or found nothing. |
| First question after start is slow | The embedding model is loading. It takes a few seconds once per process. |
| Answers are "I couldn't find that" for questions in the docs | `minScore` too high, or the text was not extracted. Check the cache file `cache/index.json`. |
| 401 on admin endpoints | Missing `Authorization: Bearer ...` header or wrong key. |
| 403 from the browser | The frontend origin is not in `ALLOWED_ORIGINS`. |
| Rate limit errors while testing | The per-IP limits are in memory; restart the server to reset them. |
| OCR or PDF errors on first run | Check the package versions: this project expects `pdfjs-dist` 4.x and a recent `tesseract.js`. |

---

## 10. Known limitations and future work

- No conversation memory. Follow-up questions like "what about its due date?" retrieve poorly. Fix: a cheap
  Claude call that rewrites the follow-up into a standalone question before retrieval.
- Every document change re-embeds everything. Fix: per-file embedding cache keyed by file hash.
- Search is brute force, which is fine up to roughly 100k chunks. Beyond that, use an approximate index.
- Rate limits and budget are per process. For several instances, move them to Redis.
- Retrieval is vector-only. Adding keyword search and a reranker would help exact terms and codes.
- Tables inside PDFs are extracted as flat text.
- No per-user access control or multi-tenancy.
- TIFF images are not supported; convert them to PNG first.

---

## 11. Checklist before changing code a year from now

1. Read sections 1 and 2 of this file.
2. Run `npm install` and `npm run typecheck`.
3. Check that `pdfjs-dist`, `tesseract.js` and `@huggingface/transformers` still match the APIs used in
   `readers/pdf.ts`, `readers/ocr.ts` and `rag/embeddings.ts`.
4. Check current Claude model names and prices; update `.env` and `config.ts`.
5. After any change to chunking, OCR or the embedding model, run `npm run ingest -- --force`.
6. Re-run the smoke tests (health, status, ask, upload) before deploying.