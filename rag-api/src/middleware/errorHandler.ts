import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { isRateLimit } from "../rag/claude";

/** Log only status and message. Never headers, bodies or whole error objects. */
export function logError(e: any) {
  console.error("[error]", e?.status ?? "", e?.message ?? "unknown");
}

/** A message that is always safe to show a client. */
export function safeMessage(e: unknown): string {
  logError(e);
  return isRateLimit(e) ? "Service is busy. Please try again shortly." : "Something went wrong. Please try again.";
}

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  logError(err);
  if (err instanceof multer.MulterError)
    return res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: "Upload rejected." });
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "Request too large." });
  if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON." });
  if (err?.message === "Origin not allowed") return res.status(403).json({ error: "Forbidden." });
  if (isRateLimit(err)) return res.status(503).json({ error: "Service is busy. Please try again shortly." });
  res.status(500).json({ error: "Something went wrong. Please try again." });
}