"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const placement = require("../src/services/content-placement.service");

test("placement values normalize safely", () => {
  assert.equal(placement.normalizePlacement("reels"), "reels");
  assert.equal(placement.normalizePlacement("invalid"), "regular");
});

test("placement predicates stay schema-safe while feature is disabled", () => {
  const before = process.env.ENABLE_CONTENT_PLACEMENT;
  delete process.env.ENABLE_CONTENT_PLACEMENT;
  assert.equal(placement.regularVideoPredicate(), "1 = 1");
  assert.equal(placement.reelPlacementPredicate(), "1 = 1");
  if (before !== undefined) process.env.ENABLE_CONTENT_PLACEMENT = before;
});

test("enabled placement predicates apply defaults and split regular/Reels surfaces", () => {
  const before = process.env.ENABLE_CONTENT_PLACEMENT;
  process.env.ENABLE_CONTENT_PLACEMENT = "true";
  assert.match(placement.regularVideoPredicate("v"), /IN \('regular', 'both'\)/);
  assert.match(placement.reelPlacementPredicate("v"), /IN \('reels', 'both'\)/);
  if (before === undefined) delete process.env.ENABLE_CONTENT_PLACEMENT;
  else process.env.ENABLE_CONTENT_PLACEMENT = before;
});

test("YouTube eligibility returns actionable reasons", () => {
  const result = placement.catalogReelEligibility({ status: "draft" });
  assert.equal(result.code, "VIDEO_INACTIVE");
  assert.match(result.message, /Activate/);
});