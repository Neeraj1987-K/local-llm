import test from "node:test";
import assert from "node:assert/strict";
import { countWords, limitWords } from "./wordLimit";

test("limitWords preserves answers already within the limit", () => {
  const answer = "One short sentence.";
  assert.equal(limitWords(answer, 3), answer);
});

test("limitWords keeps the longest prefix under the word limit", () => {
  const answer = "One two. Three four five. Six seven.";
  const limited = limitWords(answer, 4);
  assert.equal(limited, "One two. Three four");
  assert.ok(countWords(limited) <= 4);
});

test("limitWords enforces the limit when no sentence boundary fits", () => {
  const limited = limitWords("one two three four five", 3);
  assert.equal(limited, "one two three");
  assert.equal(countWords(limited), 3);
});

test("the capped prefix only grows as streamed text arrives", () => {
  const pieces = ["One ", "two three", " four five."];
  let answer = "";
  let previous = "";
  for (const piece of pieces) {
    answer += piece;
    const current = limitWords(answer, 3);
    assert.ok(current.startsWith(previous));
    previous = current;
  }
  assert.equal(previous, "One two three");
});
