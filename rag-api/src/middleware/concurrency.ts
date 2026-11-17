import type { NextFunction, Request, Response } from "express";
import { limits } from "../config";

let inFlight = 0;

/** Caps simultaneous questions so a burst can't run up cost or exhaust memory. */
export function concurrencyGuard(_req: Request, res: Response, next: NextFunction) {
  if (inFlight >= limits.maxConcurrent) {
    return res.status(503).json({ error: "Server is busy. Please try again shortly." });
  }
  inFlight++;
  let released = false;
  res.on("close", () => { if (!released) { released = true; inFlight--; } });
  next();
}