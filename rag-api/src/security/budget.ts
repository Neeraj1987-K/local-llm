import { env } from "../env";
import { claude } from "../config";

let day = new Date().toISOString().slice(0, 10);
let spentUsd = 0;

function rollDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; spentUsd = 0; }
}

export function budgetAvailable(): boolean {
  rollDay();
  return spentUsd < env.DAILY_BUDGET_USD;
}

export function recordUsage(inputTokens: number, outputTokens: number) {
  rollDay();
  spentUsd += inputTokens * claude.priceInPerToken + outputTokens * claude.priceOutPerToken;
}

export const spentTodayUsd = () => Math.round(spentUsd * 1e4) / 1e4;