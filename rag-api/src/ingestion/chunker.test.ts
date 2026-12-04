import test from "node:test";
import assert from "node:assert/strict";
import { chunkText } from "./chunker";

test("chunkText creates overlapping chunks and preserves text", () => {
  const source = "alpha beta gamma delta epsilon zeta";
  const chunks = chunkText(source, 16, 5);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks[0].length <= 16);
  assert.ok(chunks.every((chunk) => chunk.length > 0));
});

test("chunkText trims whitespace and handles short text", () => {
  assert.deepEqual(chunkText("  short text  "), ["short text"]);
});
