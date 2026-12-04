import test from "node:test";
import assert from "node:assert/strict";
import {
  detectJurisdiction,
  extractForms,
  extractGstinCodes,
  extractSections,
  inferJurisdiction,
  statesFromGstinCodes,
} from "./jurisdiction";

test("detects a state GSTIN and maps the state code", () => {
  const gstin = "27AAACP1234A1Z5";
  const codes = extractGstinCodes(gstin);
  assert.deepEqual(codes, ["27"]);
  assert.deepEqual(statesFromGstinCodes(codes), ["Maharashtra"]);
  assert.deepEqual(detectJurisdiction(gstin), { kind: "single", states: ["Maharashtra"] });
});

test("detects one named state and rejects ambiguous multi-state questions", () => {
  assert.deepEqual(detectJurisdiction("What is the Gujarat registration fee?"), {
    kind: "single", states: ["Gujarat"],
  });
  assert.equal(detectJurisdiction("Compare Gujarat and Maharashtra rules").kind, "ambiguous");
});

test("extracts exact GST forms and section numbers", () => {
  assert.deepEqual(extractForms("Submit REG-01 and GSTR-3B"), ["GSTR-3B", "REG-01"]);
  assert.deepEqual(extractSections("See Section 25 and sections 16-18"), ["16-18", "25"]);
});

test("classifies central documents separately from state documents", () => {
  const central = inferJurisdiction("cgst-act.pdf", "Central Goods and Services Tax Act, Section 25");
  assert.equal(central.jurisdiction, "central");

  const state = inferJurisdiction("gujarat-registration.md", "Gujarat GST registration under State law");
  assert.equal(state.jurisdiction, "state");
  assert.deepEqual(state.states, ["Gujarat"]);
});
