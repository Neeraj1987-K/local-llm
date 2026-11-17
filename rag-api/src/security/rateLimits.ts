import rateLimit from "express-rate-limit";

const mk = (windowMs: number, limit: number, extra: object = {}) =>
  rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, ...extra });

export const globalLimiter = mk(15 * 60 * 1000, 300);
export const chatBurst = mk(60_000, 8, { message: { error: "Too many requests, please slow down." } });
export const chatDaily = mk(24 * 60 * 60 * 1000, 100, { message: { error: "Daily limit reached. Try again tomorrow." } });
// Counts only failed requests, so guessing the admin key gets blocked quickly.
export const adminFails = mk(15 * 60 * 1000, 10, {
  skipSuccessfulRequests: true,
  message: { error: "Too many failed attempts." },
});