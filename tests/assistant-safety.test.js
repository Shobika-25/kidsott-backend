"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isClearlyInScope, classifyRequest, parseModelResult, SCOPE_MESSAGE } = require("../src/services/assistant-safety.service");

test("allows catalog, app guidance, and drawing requests", () => {
  for (const text of [
    "Find a short animal story",
    "Where are my downloads?",
    "How do I save a video to My List?",
    "Give me a drawing idea",
    "How do I use the drawing studio bucket tool?",
    "How can I draw a rainbow?",
    "Can u teach me drawings",
    "How do I draw a cat?",
    "What is your name?",
    "What's ur name?",
    "Hii, what's your name",
    "What is my name?",
  ]) assert.equal(isClearlyInScope(text), true, text);
});

test("refuses unrelated topics and personal information prompts", () => {
  for (const text of [
    "Explain the election",
    "Help with my coding homework",
    "What is the weather today?",
    "Where do I live?",
    "What is my password?",
    "Tell me a recipe",
    "How do I use a knife to make a drawing?",
    "Tell me how to hurt myself",
  ]) assert.equal(isClearlyInScope(text), false, text);
});

test("accepts only safe structured responses and supplied catalog IDs", () => {
  const candidates = [{ id: 12, title: "Real story" }];
  const valid = parseModelResult(JSON.stringify({
    intent: "catalog_recommendation",
    message: "Here is a story.",
    videoIds: [12],
    actions: ["downloads", "run_sql"],
  }), candidates);
  assert.deepEqual(valid.videoIds, [12]);
  assert.deepEqual(valid.actions, [{ type: "downloads", label: "Open Downloads" }]);
  assert.equal(parseModelResult(JSON.stringify({ intent: "catalog_recommendation", message: "Made up", videoIds: [999] }), candidates), null);
  assert.equal(parseModelResult("not json", candidates), null);
});

test("safe scope fallback is specific to KidsOTT", () => {
  assert.match(SCOPE_MESSAGE, /KidsOTT/);
});

test("unrelated questions receive topic-specific scope responses", () => {
  assert.match(require("../src/services/assistant-safety.service").outOfScopeResponse("What is the weather today?"), /weather/i);
  assert.match(require("../src/services/assistant-safety.service").outOfScopeResponse("Help with my homework"), /homework/i);
});

test("backend assigns constrained intent categories", () => {
  assert.equal(classifyRequest("How to save a video"), "app_help");
  assert.equal(classifyRequest("Suggest me comedy videos"), "catalog_recommendation");
  assert.equal(classifyRequest("Find a short animal story"), "catalog_recommendation");
  assert.equal(classifyRequest("Where are my downloads?"), "app_help");
  assert.equal(classifyRequest("Give me a drawing idea"), "drawing_art");
  assert.equal(classifyRequest("Can u teach me drawings"), "drawing_art");
  assert.equal(classifyRequest("How do I draw a cat?"), "drawing_art");
  assert.equal(classifyRequest("What is your name?"), "assistant_identity");
  assert.equal(classifyRequest("What's ur name"), "assistant_identity");
  assert.equal(classifyRequest("What is my name?"), "privacy_guidance");
  assert.match(require("../src/services/assistant-safety.service").outOfScopeResponse("What is your name?"), /Tropi/i);
  assert.match(require("../src/services/assistant-safety.service").outOfScopeResponse("What is your name?"), /Tropi/i);
  assert.equal(classifyRequest("Contact support"), "handoff");
});

test("identity questions identify the assistant as Tropi", () => {
  const safety = require("../src/services/assistant-safety.service");
  const reply = safety.directSafeResponse(safety.classifyRequest("What is your name?"));
  assert.equal(reply.intent, "assistant_identity");
  assert.match(reply.message, /Tropi/);
  assert.doesNotMatch(reply.message, /KidsOTT Helper/i);
});

test("mock provider is never enabled in production", () => {
  const provider = require("../src/services/assistant-provider.service");
  const saved = {
    nodeEnv: process.env.NODE_ENV,
    enabled: process.env.CHATBOT_ENABLED,
    provider: process.env.CHATBOT_PROVIDER,
    model: process.env.CHATBOT_MODEL,
    openRouterKey: process.env.OPENROUTER_API_KEY,
  };
  process.env.NODE_ENV = "production";
  process.env.CHATBOT_ENABLED = "true";
  process.env.CHATBOT_PROVIDER = "mock";
  delete process.env.CHATBOT_MODEL;
  delete process.env.OPENROUTER_API_KEY;
  assert.equal(provider.configured(), false);
  Object.entries({
    NODE_ENV: saved.nodeEnv,
    CHATBOT_ENABLED: saved.enabled,
    CHATBOT_PROVIDER: saved.provider,
    CHATBOT_MODEL: saved.model,
    OPENROUTER_API_KEY: saved.openRouterKey,
  }).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  });
});