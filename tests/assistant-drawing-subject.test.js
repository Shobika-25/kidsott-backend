"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dbPath = require.resolve("../src/config/db");
const providerPath = require.resolve("../src/services/assistant-provider.service");
let calls = [];
let wrongOnly = false;
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  query: async () => { throw new Error("Drawing must not query the catalog"); },
} };
require.cache[providerPath] = { id: providerPath, filename: providerPath, loaded: true, exports: {
  configured: () => true,
  generate: async (system, input) => {
    const request = JSON.parse(input);
    calls.push({ system, request });
    const message = wrongOnly || calls.length === 1
      ? "Try drawing a happy garden."
      : `Let's draw an ${request.drawingSubject}! 1. Start with an oval. 2. Add details and color it.`;
    return JSON.stringify({ intent: "drawing_art", message, videoIds: [], actions: ["drawing_studio"] });
  },
} };
const controller = require("../src/controllers/assistant.controller");

async function ask(subject, message = `How to draw an ${subject}`, history = []) {
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await controller.postAssistantMessage({ body: { message, history }, user: { id: subject } }, res);
  return res.body;
}

test("drawing generation uses arbitrary requested subjects and retries unrelated responses once", async () => {
  for (const subject of ["lion", "elephant", "apple", "spaceship"]) {
    calls = [];
    const result = await ask(subject);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].request.drawingSubject, subject);
    assert.match(calls[0].system, /exact requested subject/);
    assert.ok(result.message.includes(subject));
    assert.doesNotMatch(result.message, /garden/);
  }
});

test("equivalent drawing wording preserves the current subject across history", async () => {
  for (const message of ["Help me with elephant drawing", "Teach me how to draw a elephant", "How to draw elephant"]) {
    calls = [];
    const result = await ask("elephant", message, [{ role: "user", content: "Draw a lion" }, { role: "assistant", content: "Draw a lion with a fluffy mane." }]);
    assert.equal(calls[0].request.message, message);
    assert.equal(calls[0].request.drawingSubject, "elephant");
    assert.match(calls[0].request.drawingTask, /^How to draw elephant\./);
    assert.match(result.message, /elephant/);
    assert.doesNotMatch(result.message, /lion|garden|couldn't prepare/);
  }
});

test("repeated unrelated drawing output is not shown to the child", async () => {
  calls = [];
  wrongOnly = true;
  const result = await ask("apple");
  assert.equal(calls.length, 2);
  assert.match(result.message, /couldn't prepare/);
  assert.doesNotMatch(result.message, /garden/);
});