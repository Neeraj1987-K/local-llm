import Anthropic from "@anthropic-ai/sdk";
import { env } from "../env";
import { claude } from "../config";
import { SYSTEM_PROMPT } from "./prompt";
import { recordUsage } from "../security/budget";

const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: claude.timeoutMs, maxRetries: 1 });

const params = (prompt: string) => ({
  model: env.CLAUDE_MODEL,
  max_tokens: claude.maxOutputTokens,
  system: SYSTEM_PROMPT,
  messages: [{ role: "user" as const, content: prompt }],
});

export async function ask(prompt: string): Promise<string> {
  const msg = await client.messages.create(params(prompt));
  recordUsage(msg.usage.input_tokens, msg.usage.output_tokens);
  return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
}

/** Stream tokens to onText. Aborting the signal stops the request (and the billing). */
export async function streamAnswer(prompt: string, onText: (t: string) => void, signal: AbortSignal): Promise<void> {
  const stream = client.messages.stream(params(prompt), { signal });
  try {
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") onText(ev.delta.text);
    }
    const final = await stream.finalMessage();
    recordUsage(final.usage.input_tokens, final.usage.output_tokens);
  } catch (e) {
    // aborted streams still cost input tokens: count a rough estimate
    if (isAbort(e)) recordUsage(Math.ceil((SYSTEM_PROMPT.length + prompt.length) / 3.5), 0);
    throw e;
  }
}

export const isAbort = (e: unknown) => e instanceof Anthropic.APIUserAbortError;
export const isRateLimit = (e: unknown) => e instanceof Anthropic.RateLimitError;