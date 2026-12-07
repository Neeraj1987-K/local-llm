import test from "node:test";
import assert from "node:assert/strict";
import { mergeNewHits, parseAdditionalQueries, parseSearchRewrite } from "./refinement";
import type { Hit } from "../types";

test("parseAdditionalQueries accepts unique bounded search requests", () => {
  assert.deepEqual(
    parseAdditionalQueries('{"queries":["registration documents","registration documents","proof of address","extra"]}'),
    ["registration documents", "proof of address"]
  );
});

test("parseAdditionalQueries safely stops on invalid or empty responses", () => {
  assert.deepEqual(parseAdditionalQueries("I have enough information."), []);
  assert.deepEqual(parseAdditionalQueries('{"queries":[]}'), []);
});

test("parseSearchRewrite creates a standalone query and bounded history summary", () => {
  assert.deepEqual(
    parseSearchRewrite('{"standalone_query":"When is GST due?","history_summary":"Discussed monthly returns.","queries":["GST due dates","gst due dates"]}', "follow up"),
    {
      standaloneQuery: "When is GST due?",
      historySummary: "Discussed monthly returns.",
      queries: ["GST due dates"],
    }
  );
  assert.equal(parseSearchRewrite("invalid", "follow up").standaloneQuery, "follow up");
});

test("mergeNewHits ignores duplicate chunks and respects the context cap", () => {
  const first: Hit = { file: "a.txt", text: "first", score: 1 };
  const duplicate: Hit = { file: "a.txt", text: "first", score: 0.9 };
  const second: Hit = { file: "b.txt", text: "second", score: 0.8 };
  const third: Hit = { file: "c.txt", text: "third", score: 0.7 };
  assert.deepEqual(mergeNewHits([first], [duplicate, second, third], 2), [first, second]);
});
