import { env } from "../env";
import { claude } from "../config";

let day = new Date().toISOString().slice(0, 10);
let spentUsd = 0;
let inputSpentUsd = 0;
let outputSpentUsd = 0;
let inputTokens = 0;
let outputTokens = 0;
let modelCalls = 0;

function rollDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    spentUsd = 0;
    inputSpentUsd = 0;
    outputSpentUsd = 0;
    inputTokens = 0;
    outputTokens = 0;
    modelCalls = 0;
  }
}

export function budgetAvailable(): boolean {
  rollDay();
  return spentUsd < env.DAILY_BUDGET_USD;
}

export function recordUsage(inputTokenCount: number, outputTokenCount: number) {
  rollDay();
  inputSpentUsd += inputTokenCount * claude.priceInPerToken;
  outputSpentUsd += outputTokenCount * claude.priceOutPerToken;
  spentUsd = inputSpentUsd + outputSpentUsd;
  inputTokens += inputTokenCount;
  outputTokens += outputTokenCount;
  modelCalls++;
}

export const spentTodayUsd = () => Math.round(spentUsd * 1e4) / 1e4;

export function tokenUsageToday() {
  rollDay();
  const roundUsd = (amount: number) => Math.round(amount * 1e8) / 1e8;
  return {
    date: day,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    modelCalls,
    inputCostUsd: roundUsd(inputSpentUsd),
    outputCostUsd: roundUsd(outputSpentUsd),
    totalCostUsd: roundUsd(spentUsd),
  };
}