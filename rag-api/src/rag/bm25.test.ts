import test from "node:test";
import assert from "node:assert/strict";
import { buildBm25, bm25Search, tokenize } from "./bm25";

test("BM25 ranks exact matching terms above unrelated text", () => {
  const index = buildBm25([
    "The company revenue grew by twelve percent.",
    "Weather forecasts predict rain tomorrow.",
  ]);
  const results = bm25Search(index, "company revenue");
  assert.ok((results.get(0) ?? 0) > (results.get(1) ?? 0));
});

test("tokenize removes stop words but retains one-character codes and numbers", () => {
  assert.deepEqual(tokenize("The A policy and revenue"), ["policy", "revenue"]);
  assert.deepEqual(tokenize("Section 9, form X"), ["section", "9", "form", "x"]);
});

test("BM25 prefers rare matching terms and supports repeated query terms", () => {
  const index = buildBm25([
    "Alpha common common",
    "Alpha beta beta beta",
  ]);

  const repeated = bm25Search(index, "alpha alpha beta");
  assert.ok((repeated.get(1) ?? 0) > (repeated.get(0) ?? 0));

  const noMatch = bm25Search(index, "unrelated");
  assert.equal(noMatch.size, 0);
});
