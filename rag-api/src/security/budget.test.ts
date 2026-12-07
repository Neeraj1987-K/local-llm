import test from "node:test";
import assert from "node:assert/strict";
import { recordUsage, tokenUsageToday } from "./budget";

test("token usage totals include recorded model input and output tokens", () => {
  const before = tokenUsageToday();

  recordUsage(3, 5);

  const after = tokenUsageToday();
  assert.equal(after.inputTokens, before.inputTokens + 3);
  assert.equal(after.outputTokens, before.outputTokens + 5);
  assert.equal(after.totalTokens, before.totalTokens + 8);
  assert.equal(after.modelCalls, before.modelCalls + 1);
  assert.ok(after.inputCostUsd > before.inputCostUsd);
  assert.ok(after.outputCostUsd > before.outputCostUsd);
  assert.ok(after.totalCostUsd > before.totalCostUsd);
  assert.ok(Math.abs(after.totalCostUsd - after.inputCostUsd - after.outputCostUsd) < 1e-10);
});
