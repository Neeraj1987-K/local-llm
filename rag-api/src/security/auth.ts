import type { NextFunction, Request, Response } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "../env";

const sha = (s: string) => createHash("sha256").update(s).digest();
const adminKeys = [sha(env.ADMIN_API_KEY)];
const chatKeys = env.CHAT_API_KEYS.map(sha);

/** Constant-time comparison: hashing first makes lengths equal, and we never exit early. */
function keyMatches(provided: string, allowed: Buffer[]): boolean {
  const p = sha(provided);
  let ok = false;
  for (const a of allowed) ok = timingSafeEqual(p, a) || ok;
  return ok;
}

const bearer = (req: Request) => (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  return keyMatches(bearer(req), adminKeys) ? next() : res.status(401).json({ error: "Unauthorized." });
}

/** If CHAT_API_KEYS is empty, /ask is public (still rate-limited and budget-capped). */
export function chatAuth(req: Request, res: Response, next: NextFunction) {
  if (chatKeys.length === 0 || keyMatches(bearer(req), chatKeys)) return next();
  return res.status(401).json({ error: "Unauthorized." });
}