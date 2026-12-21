"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const provider = require("../src/services/assistant-provider.service");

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