import test from "node:test";
import assert from "node:assert/strict";
import { sourcesOf } from "./retriever";

test("sources preserve distinct relative paths, citation IDs, and openable links", () => {
  const sources = sourcesOf([
    { file: "north/rules.md", text: "One", score: 0.8 },
    { file: "south/rules.md", text: "Two", score: 0.9 },
    { file: "north/rules.md", text: "Three", score: 0.7 },
  ]);
  assert.deepEqual(sources, [
    {
      file: "south/rules.md",
      score: 0.9,
      ids: [2],
      url: "/ask/source?file=south%2Frules.md",
    },
    {
      file: "north/rules.md",
      score: 0.8,
      ids: [1, 3],
      url: "/ask/source?file=north%2Frules.md",
    },
  ]);
});
