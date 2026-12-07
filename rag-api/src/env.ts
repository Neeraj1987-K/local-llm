import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  ANTHROPIC_API_KEY: z.string().min(20),
  ADMIN_API_KEY: z.string().min(32, "must be at least 32 characters"),
  CHAT_API_KEYS: z.string().optional(),
  ALLOWED_ORIGINS: z.string().min(1),
  CLAUDE_MODEL: z.string().default("claude-haiku-5-5"),
  CLAUDE_MAX_ANSWER_WORDS: z.coerce.number().int().min(1).max(2500).default(600),
  ANSWER_CACHE_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.94),
  ANSWER_CACHE_MIN_MARGIN: z.coerce.number().min(0).max(1).default(0.04),
  DAILY_BUDGET_USD: z.coerce.number().positive().default(2),
  PORT: z.coerce.number().default(8000),
  DATA_DIR: z.string().min(1).default("./data"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid configuration:");
  for (const i of parsed.error.issues) console.error(` - ${i.path.join(".")}: ${i.message}`);
  process.exit(1);
}
const e = parsed.data;
const list = (s?: string) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

export const env = {
  ANTHROPIC_API_KEY: e.ANTHROPIC_API_KEY,
  ADMIN_API_KEY: e.ADMIN_API_KEY,
  CHAT_API_KEYS: list(e.CHAT_API_KEYS),
  ALLOWED_ORIGINS: list(e.ALLOWED_ORIGINS),
  CLAUDE_MODEL: e.CLAUDE_MODEL,
  CLAUDE_MAX_ANSWER_WORDS: e.CLAUDE_MAX_ANSWER_WORDS,
  ANSWER_CACHE_MIN_SIMILARITY: e.ANSWER_CACHE_MIN_SIMILARITY,
  ANSWER_CACHE_MIN_MARGIN: e.ANSWER_CACHE_MIN_MARGIN,
  DAILY_BUDGET_USD: e.DAILY_BUDGET_USD,
  PORT: e.PORT,
  DATA_DIR: e.DATA_DIR,
};