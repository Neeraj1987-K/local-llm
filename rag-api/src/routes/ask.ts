import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { retrieval, limits } from "../config";
import { sourcesOf } from "../rag/retriever";
import { search } from "../rag/search";
import { buildPrompt, NO_ANSWER } from "../rag/prompt";
import { ask, streamAnswer, isAbort } from "../rag/claude";
import { store, isReady } from "../rag/store";
import { budgetAvailable } from "../security/budget";
import { chatAuth } from "../security/auth";
import { chatBurst, chatDaily } from "../security/rateLimits";
import { concurrencyGuard } from "../middleware/concurrency";
import { safeMessage } from "../middleware/errorHandler";

const router = Router();
router.use(chatBurst, chatDaily, chatAuth, concurrencyGuard);

const askSchema = z.object({
  question: z.string().trim().min(1).max(limits.maxQuestionChars),
  top_k: z.number().int().min(1).max(retrieval.maxTopK).optional(),
  show_sources: z.boolean().default(true),
});

/** Validate input and service state. Sends the error response itself and returns null on failure. */
function gate(req: Request, res: Response) {
  const p = askSchema.safeParse(req.body);
  if (!p.success) { res.status(400).json({ error: "Invalid request." }); return null; }
  if (!isReady()) {
    res.status(503).json({ error: store.indexing ? "Index is still being built. Try again shortly." : "Service is not ready." });
    return null;
  }
  if (!budgetAvailable()) { res.status(503).json({ error: "Service is busy. Please try again later." }); return null; }
  return p.data;
}

/** Abort signal that fires if the client disconnects before we finish. */
function abortOnClose(res: Response): AbortSignal {
  const ac = new AbortController();
  res.on("close", () => { if (!res.writableEnded) ac.abort(); });
  return ac.signal;
}

// POST /ask: full answer as JSON
router.post("/", async (req, res, next) => {
  try {
    const body = gate(req, res);
    if (!body) return;
    const hits = await search(body.question, body.top_k ?? retrieval.topK);
    if (!hits.length) return void res.json({ answer: NO_ANSWER, sources: [] });
    const answer = await ask(buildPrompt(body.question, hits));
    res.json({ answer, sources: body.show_sources ? sourcesOf(hits) : [] });
  } catch (e) { next(e); }
});

// POST /ask/stream: plain-text token stream; sources in the X-Sources header (URL-encoded, comma-separated)
router.post("/stream", async (req, res, next) => {
  try {
    const body = gate(req, res);
    if (!body) return;
    const hits = await search(body.question, body.top_k ?? retrieval.topK);
    res.status(200).set({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      ...(body.show_sources ? { "X-Sources": sourcesOf(hits).map((s) => encodeURIComponent(s.file)).join(",") } : {}),
    });
    if (!hits.length) return void res.end(NO_ANSWER);
    await streamAnswer(buildPrompt(body.question, hits), (t) => res.write(t), abortOnClose(res));
    res.end();
  } catch (e) {
    if (res.headersSent) {
      if (!isAbort(e)) res.write("\n[error]");
      return void res.end();
    }
    next(e);
  }
});

// POST /ask/events: Server-Sent Events (status, sources, heartbeat, token, done, error)
router.post("/events", async (req, res) => {
  const body = gate(req, res);
  if (!body) return;

  res.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  const t0 = Date.now();
  let step = "searching";
  const elapsed = () => Math.floor((Date.now() - t0) / 1000);
  const send = (ev: string, data: unknown) => {
    if (!res.writableEnded && !res.destroyed) res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const heartbeat = setInterval(() => send("heartbeat", { step, elapsed: elapsed() }), 3000);
  res.on("close", () => clearInterval(heartbeat));

  try {
    send("status", { step: "searching", message: "Searching your documents" });
    const hits = await search(body.question, body.top_k ?? retrieval.topK);
    if (body.show_sources) send("sources", sourcesOf(hits));

    if (!hits.length) {
      send("token", { text: NO_ANSWER });
    } else {
      step = "thinking";
      send("status", { step: "thinking", message: "Generating the answer" });
      await streamAnswer(buildPrompt(body.question, hits), (text) => send("token", { text }), abortOnClose(res));
    }
    send("done", { elapsed: elapsed() });
  } catch (e) {
    if (!isAbort(e)) send("error", { message: safeMessage(e) });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

export default router;