import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  ANTHROPIC_API_KEY: z.string().min(20),
  ADMIN_API_KEY: z.string().min(32, "must be at least 32 characters"),
  CHAT_API_KEYS: z.string().optional(),
  ALLOWED_ORIGINS: z.string().min(1),
  CLAUDE_MODEL: z.string().default("claude-haiku-5-5"),
  DAILY_BUDGET_USD: z.coerce.number().positive().default(2),
  PORT: z.coerce.number().default(8000),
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
  DAILY_BUDGET_USD: e.DAILY_BUDGET_USD,
  PORT: e.PORT,
};