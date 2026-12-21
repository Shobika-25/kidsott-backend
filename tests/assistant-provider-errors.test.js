"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const provider = require("../src/services/assistant-provider.service");

test("Nemotron requests reserve final-answer budget and never return private reasoning", async () => {
  const keys = ["NODE_ENV", "CHATBOT_ENABLED", "CHATBOT_PROVIDER", "CHATBOT_MODEL", "OPENROUTER_API_KEY"];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalFetch = global.fetch;
  Object.assign(process.env, { NODE_ENV: "production", CHATBOT_ENABLED: "true", CHATBOT_PROVIDER: "openrouter", CHATBOT_MODEL: "nvidia/nemotron-test:free", OPENROUTER_API_KEY: "test-key" });
  let payload = { choices: [{ finish_reason: "length", message: { content: null, reasoning: "private model reasoning" } }], usage: { completion_tokens: 500, completion_tokens_details: { reasoning_tokens: 500 } } };
  global.fetch = async (url, options) => {
    const request = JSON.parse(options.body);
    assert.equal(request.max_tokens, 2048);
    assert.deepEqual(request.reasoning, { enabled: false });
    return { ok: true, status: 200, json: async () => payload };
  };
  try {
    await assert.rejects(provider.generate("system", "child message"), error => {
      assert.equal(error.providerCode, "EMPTY_FINAL_ANSWER");
      assert.match(error.providerMessage, /finish=length.*reasoning_tokens=500/);
      assert.doesNotMatch(error.providerMessage, /private model reasoning|child message/);
      return true;
    });
    payload = { choices: [{ message: { content: [{ type: "text", text: "Draw an elephant with an oval body." }, { type: "reasoning", text: "hidden reasoning" }] } }] };
    assert.equal(await provider.generate("system", "child message"), "Draw an elephant with an oval body.");
    payload = { choices: [{ message: { content: "  Draw a lion with a fluffy mane.  " } }] };
    assert.equal(await provider.generate("system", "child message"), "Draw a lion with a fluffy mane.");
    payload = { error: { code: "upstream_error", message: "Provider unavailable" } };
    await assert.rejects(provider.generate("system", "child message"), error => error.providerCode === "upstream_error");
  } finally {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("OpenRouter rejection exposes safe upstream diagnostics without prompt or key", async () => {
  const before = {
    nodeEnv: process.env.NODE_ENV,
    enabled: process.env.CHATBOT_ENABLED,
    provider: process.env.CHATBOT_PROVIDER,
    model: process.env.CHATBOT_MODEL,
    key: process.env.OPENROUTER_API_KEY,
    fetch: global.fetch,
  };
  process.env.NODE_ENV = "production";
  process.env.CHATBOT_ENABLED = "true";
  process.env.CHATBOT_PROVIDER = "openrouter";
  process.env.CHATBOT_MODEL = "nvidia/nemotron-test";
  process.env.OPENROUTER_API_KEY = "sk-or-v1-secret-test-token";
  global.fetch = async () => ({
    ok: false,
    status: 400,
    json: async () => ({ error: { code: "invalid_request", message: "messages: child-private-text; Bearer sk-or-v1-secret-test-token" } }),
  });
  try {
    await assert.rejects(provider.generate("system prompt must not be logged", "private child message"), error => {
      assert.equal(error.name, "AssistantProviderError");
      assert.equal(error.provider, "openrouter");
      assert.equal(error.status, 400);
      assert.equal(error.providerCode, "invalid_request");
      assert.doesNotMatch(error.providerMessage, /child-private-text|sk-or-v1-secret-test-token|private child message|system prompt/);
      assert.match(error.providerMessage, /REDACTED/);
      return true;
    });
  } finally {
    global.fetch = before.fetch;
    for (const [name, value] of Object.entries({ NODE_ENV: before.nodeEnv, CHATBOT_ENABLED: before.enabled, CHATBOT_PROVIDER: before.provider, CHATBOT_MODEL: before.model, OPENROUTER_API_KEY: before.key })) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});