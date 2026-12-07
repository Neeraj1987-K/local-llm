import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { retrieval, limits, fileTypes, paths } from "../config";
import { sourcesOf } from "../rag/retriever";
import { searchWithRefinement } from "../rag/refinedSearch";
import { buildPrompt, NO_ANSWER } from "../rag/prompt";
import { ask, streamAnswer, isAbort } from "../rag/claude";
import { findCachedAnswer, saveAnswerToCache } from "../rag/answerCache";
import { store, isReady } from "../rag/store";
import { budgetAvailable } from "../security/budget";
import { chatAuth } from "../security/auth";
import { chatBurst, chatDaily } from "../security/rateLimits";
import { concurrencyGuard } from "../middleware/concurrency";
import { safeMessage } from "../middleware/errorHandler";
import { detectJurisdiction } from "../rag/jurisdiction";
import { AMBIGUOUS_JURISDICTION } from "../rag/prompt";
import { findRelevantFeedback, saveAnswerFeedback, type AnswerFeedback } from "../rag/feedback";
import fs from "node:fs/promises";
import path from "node:path";

const router = Router();
router.use(chatBurst, chatDaily, chatAuth, concurrencyGuard);

const askSchema = z.object({
  question: z.string().trim().min(1).max(limits.maxQuestionChars),
  history: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(3000),
  })).max(8).optional().default([]),
  browserFeedback: z.array(z.object({
    question: z.string().trim().min(1).max(limits.maxQuestionChars),
    expected: z.string().trim().min(3).max(2_000),
  })).max(10).optional().default([]),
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
  return p.data;
}

function requireBudget(res: Response): boolean {
  if (budgetAvailable()) return true;
  res.status(503).json({ error: "Service is busy. Please try again later." });
  return false;
}

/** Abort signal that fires if the client disconnects before we finish. */
function abortOnClose(res: Response): AbortSignal {
  const ac = new AbortController();
  res.on("close", () => { if (!res.writableEnded) ac.abort(); });
  return ac.signal;
}

const feedbackSchema = z.object({
  question: z.string().trim().min(1).max(limits.maxQuestionChars),
  answer: z.string().trim().min(1).max(15_000),
  expected: z.string().trim().min(3).max(2_000),
});

router.get("/source", async (req, res, next) => {
  const parsed = z.object({ file: z.string().min(1).max(500) }).safeParse(req.query);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid source reference." });

  const relativeFile = parsed.data.file;
  if (!store.index.chunks.some((chunk) => chunk.file === relativeFile)) {
    return void res.status(404).json({ error: "Source document not found." });
  }
  if (!fileTypes.all.includes(path.extname(relativeFile).toLowerCase())) {
    return void res.status(404).json({ error: "Source document not found." });
  }

  try {
    const root = await fs.realpath(paths.data);
    const file = await fs.realpath(path.resolve(root, relativeFile));
    const relativeToRoot = path.relative(root, file);
    if (relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
      return void res.status(404).json({ error: "Source document not found." });
    }
    const info = await fs.stat(file);
    if (!info.isFile()) return void res.status(404).json({ error: "Source document not found." });

    res.set({
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-cache",
      "Content-Disposition": "inline",
    });
    res.type(path.extname(file));
    res.sendFile(file, (error) => {
      if (!error) return;
      if (res.headersSent) res.destroy(error);
      else next(error);
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return void res.status(404).json({ error: "Source document not found." });
    }
    next(error);
  }
});

router.post("/feedback", async (req, res, next) => {
  const parsed = feedbackSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid feedback." });
  try {
    const saved = await saveAnswerFeedback(
      parsed.data.question,
      parsed.data.answer,
      parsed.data.expected
    );
    res.status(201).json({ saved: true, id: saved.id });
  } catch (error) {
    next(error);
  }
});

// POST /ask: full answer as JSON
router.post("/", async (req, res, next) => {
  try {
    const body = gate(req, res);
    if (!body) return;
    const topK = body.top_k ?? retrieval.topK;
    if (detectJurisdiction(body.question).kind === "ambiguous") {
      return void res.json({ answer: AMBIGUOUS_JURISDICTION, sources: [], cached: false });
    }
    const feedback = await findRelevantFeedback(body.question, undefined, body.browserFeedback);
    const cached = body.history.length || feedback.length ? null : await findCachedAnswer(body.question, topK);
    if (cached) {
      return void res.json({
        answer: cached.answer,
        sources: body.show_sources ? sourcesOf(cached.hits) : [],
        cached: true,
      });
    }
    if (!requireBudget(res)) return;
    const prepared = await searchWithRefinement(body.question, topK, body.history, feedback);
    const hits = prepared.hits;
    if (!hits.length) return void res.json({ answer: NO_ANSWER, sources: [] });
    const result = await ask(buildPrompt(prepared.effectiveQuestion, hits, body.history, prepared.historySummary, feedback));
    if (result.complete && !body.history.length && !feedback.length) {
      await saveAnswerToCache(body.question, result.answer, hits, topK);
    }
    res.json({ answer: result.answer, sources: body.show_sources ? sourcesOf(hits) : [], cached: false });
  } catch (e) { next(e); }
});

// POST /ask/stream: plain-text token stream; sources in the X-Sources header (URL-encoded, comma-separated)
router.post("/stream", async (req, res, next) => {
  try {
    const body = gate(req, res);
    if (!body) return;
    const topK = body.top_k ?? retrieval.topK;
    if (detectJurisdiction(body.question).kind === "ambiguous") {
      res.status(200).set({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" });
      return void res.end(AMBIGUOUS_JURISDICTION);
    }
    const feedback = await findRelevantFeedback(body.question, undefined, body.browserFeedback);
    const cached = body.history.length || feedback.length ? null : await findCachedAnswer(body.question, topK);
    if (!cached && !requireBudget(res)) return;
    const prepared = cached
      ? null
      : await searchWithRefinement(body.question, topK, body.history, feedback);
    const hits = cached?.hits ?? prepared?.hits ?? [];
    const effectiveQuestion = prepared?.effectiveQuestion ?? body.question;
    const historySummary = prepared?.historySummary ?? "";
    res.status(200).set({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      ...(body.show_sources ? { "X-Sources": sourcesOf(hits).map((s) => encodeURIComponent(s.file)).join(",") } : {}),
    });
    if (!hits.length) return void res.end(NO_ANSWER);
    if (cached) return void res.end(cached.answer);
    let answer = "";
    const complete = await streamAnswer(buildPrompt(effectiveQuestion, hits, body.history, historySummary, feedback), (text) => {
      answer += text;
      res.write(text);
    }, abortOnClose(res));
    if (complete && !body.history.length && !feedback.length) await saveAnswerToCache(body.question, answer, hits, topK);
    res.end();
  } catch (e) {
    if (res.headersSent) {
      if (!isAbort(e)) res.write(`\n[${safeMessage(e)}]`);
      return void res.end();
    }
    next(e);
  }
});

// POST /ask/events: Server-Sent Events (status, sources, heartbeat, token, done, error)
router.post("/events", async (req, res) => {
  const body = gate(req, res);
  if (!body) return;
  const topK = body.top_k ?? retrieval.topK;
  const ambiguous = detectJurisdiction(body.question).kind === "ambiguous";
  let cached;
  let feedback: AnswerFeedback[] = [];
  try {
    feedback = ambiguous ? [] : await findRelevantFeedback(body.question, undefined, body.browserFeedback);
    cached = ambiguous || body.history.length || feedback.length
      ? null
      : await findCachedAnswer(body.question, topK);
  } catch (e) {
    return void res.status(500).json({ error: safeMessage(e) });
  }
  if (!ambiguous && !cached && !requireBudget(res)) return;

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
    if (ambiguous) {
      send("token", { text: AMBIGUOUS_JURISDICTION });
      send("done", { elapsed: elapsed() });
      clearInterval(heartbeat);
      return void res.end();
    }
    const prepared = cached
      ? null
      : await searchWithRefinement(body.question, topK, body.history, feedback);
    const hits = cached?.hits ?? prepared?.hits ?? [];
    const effectiveQuestion = prepared?.effectiveQuestion ?? body.question;
    const historySummary = prepared?.historySummary ?? "";
    if (body.show_sources) send("sources", sourcesOf(hits));

    if (cached) {
      send("token", { text: cached.answer });
    } else if (!hits.length) {
      send("token", { text: NO_ANSWER });
    } else {
      step = "thinking";
      send("status", { step: "thinking", message: "Generating the answer" });
      let answer = "";
      const complete = await streamAnswer(buildPrompt(effectiveQuestion, hits, body.history, historySummary, feedback), (text) => {
        answer += text;
        send("token", { text });
      }, abortOnClose(res));
      if (complete && !body.history.length && !feedback.length) {
        await saveAnswerToCache(body.question, answer, hits, topK);
      }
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