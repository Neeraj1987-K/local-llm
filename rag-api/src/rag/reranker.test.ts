import test from "node:test";
import assert from "node:assert/strict";
import { orderByRerankScore, scoresFromLogits } from "./reranker";

test("cross-encoder scores determine evidence order without losing retrieval scores", () => {
  const hits = [
    { file: "a.md", text: "general", score: 0.9 },
    { file: "b.md", text: "exact", score: 0.7 },
  ];
  const ranked = orderByRerankScore(hits, [0.1, 0.95]);
  assert.equal(ranked[0].file, "b.md");
  assert.equal(ranked[0].score, 0.7);
  assert.equal(ranked[0].rerankScore, 0.95);
});

test("cross-encoder rejects malformed scores rather than silently reverting to initial ranking", () => {
  assert.throws(() => orderByRerankScore([{ file: "a.md", text: "text", score: 0.8 }], [Number.NaN]));
});

test("cross-encoder uses raw model logits rather than one-class softmax probabilities", () => {
  const scores = scoresFromLogits({ dims: [2, 1], data: new Float32Array([7.4, 3.2]) }, 2);
  assert.ok(Math.abs(scores[0] - 7.4) < 0.00001);
  assert.ok(Math.abs(scores[1] - 3.2) < 0.00001);
  assert.throws(() => scoresFromLogits({ dims: [1, 2], data: new Float32Array([0.4, 0.6]) }, 1));
});
