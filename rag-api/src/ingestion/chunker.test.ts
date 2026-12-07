import test from "node:test";
import assert from "node:assert/strict";
import { chunkText } from "./chunker";

test("chunkText creates overlapping chunks and preserves text", () => {
  const source = "alpha beta gamma delta epsilon zeta";
  const chunks = chunkText(source, 16, 5);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks[0].text.length <= 16);
  assert.ok(chunks.every((chunk) => chunk.text.length > 0));
});

test("chunkText trims whitespace and handles short text", () => {
  assert.deepEqual(chunkText("  short text  "), [{ text: "short text" }]);
});

test("chunkText preserves headings and page metadata in contextual chunk prefixes", () => {
  const chunks = chunkText("# Registration\n\nHow to apply.\f## Fees\n\nThe fee is 100.", 80, 10);
  assert.equal(chunks[0].heading, "Registration");
  assert.equal(chunks[0].page, 1);
  assert.match(chunks[0].text, /^\[Section: Registration \| Page: 1\]/);
  assert.equal(chunks[1].heading, "Fees");
  assert.equal(chunks[1].page, 2);
  assert.equal(chunkText("\fSecond page")[0].page, 2);
});
