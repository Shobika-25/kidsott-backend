"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dbPath = require.resolve("../src/config/db");
const providerPath = require.resolve("../src/services/assistant-provider.service");
const originalDb = require.cache[dbPath];
const originalProvider = require.cache[providerPath];
let dbCalls = [];

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query(sql) {
      dbCalls.push(sql);
      if (sql.includes("FROM videos v")) return [[{
        id: 31,
        title: "Animal Story",
        description: "A gentle forest tale",
        ageRating: "U",
        durationSeconds: 90,
        thumbnailUrl: null,
        category: "Stories",
      }]];
      throw new Error("Unexpected database query");
    },
  },
};
require.cache[providerPath] = {
  id: providerPath,
  filename: providerPath,
  loaded: true,
  exports: { configured: () => false, generate: async () => { throw new Error("Provider must not run"); } },
};

const controller = require("../src/controllers/assistant.controller");
if (originalDb) require.cache[dbPath] = originalDb;
else delete require.cache[dbPath];
if (originalProvider) require.cache[providerPath] = originalProvider;
else delete require.cache[providerPath];

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function ask(message, history = []) {
  const res = response();
  await controller.postAssistantMessage({ body: { message, history }, user: { id: 9001 }, ip: "test" }, res);
  return res;
}

test("safe learning and policy-location answers work when the LLM provider is unavailable", async () => {
  let res = await ask("Teach me the alphabet");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.intent, "learning");
  assert.match(res.body.message, /A B C D E F/);
  assert.doesNotMatch(res.body.message, /temporarily unavailable/i);

  res = await ask("Where can I read KidsOTT terms?");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.intent, "faq");
  assert.match(res.body.message, /Help & Support/);
  assert.ok(res.body.actions.some(action => action.type === "help_support"));
});

test("simple learning follow-up uses history and returns a matching safe fallback without a provider", async () => {
  const res = await ask("Why?", [{ role: "user", content: "Teach me about planets" }]);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.intent, "learning");
  assert.match(res.body.message, /temporarily unavailable/i);
});

test("explicit blocked follow-up cannot inherit an allowed topic from history", async () => {
  dbCalls = [];
  const res = await ask("Explain the election", [{ role: "user", content: "Teach me about planets" }]);
  assert.equal(res.body.intent, "out_of_scope");
  assert.equal(dbCalls.length, 0);
});

test("out-of-scope questions remain refused without requiring provider availability", async () => {
  const res = await ask("Explain the election");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.intent, "out_of_scope");
  assert.match(res.body.message, /politics/i);
  assert.equal(dbCalls.length, 0);
});

test("catalog fallback returns only eligible catalog candidates when the LLM provider is unavailable", async () => {
  dbCalls = [];
  const res = await ask("Find an animal story");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.intent, "catalog_recommendation");
  assert.deepEqual(res.body.videos.map(video => video.id), [31]);
  assert.match(dbCalls[0], /status = 'published'/);
  assert.match(dbCalls[0], /is_active = 1/);
  assert.match(dbCalls[0], /video_url IS NOT NULL/);
});

test("app-specific questions without a provider use safe parent/support handoff", async () => {
  const res = await ask("Where are my downloads?");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.intent, "handoff");
  assert.ok(res.body.actions.some(action => action.type === "ask_parent"));
});

test("reported lessons work without a provider", async () => {
  for (const [prompt, expected] of [
    ["Teach me animal names", /elephant.*lion/i],
    ["Teach me rhymes", /cat.*hat/i],
  ]) {
    const res = response();
    await controller.postAssistantMessage({ body: { message: prompt }, user: { id: prompt }, ip: "test" }, res);
    assert.equal(res.statusCode, 200);
    assert.match(res.body.message, expected);
    assert.doesNotMatch(res.body.message, /temporarily unavailable|garden/i);
  }
  const res = response();
  await controller.postAssistantMessage({ body: { message: "yes", history: [
    { role: "user", content: "Teach me rhymes" },
    { role: "assistant", content: "Would you like another rhyme?" },
    { role: "user", content: "yes" },
  ] }, user: { id: "follow-up-regression" } }, res);
  assert.equal(res.body.intent, "learning");
  assert.match(res.body.message, /rhyming/i);
});

test("unavailable drawing generation never substitutes a generic garden", async () => {
  const res = response();
  await controller.postAssistantMessage({ body: { message: "How to draw an elephant" }, user: { id: "elephant-offline" } }, res);
  assert.equal(res.body.intent, "drawing_art");
  assert.match(res.body.message, /couldn't prepare/i);
  assert.doesNotMatch(res.body.message, /garden|rainbow/i);
});