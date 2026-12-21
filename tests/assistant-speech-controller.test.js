"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dbPath = require.resolve("../src/config/db");
const providerPath = require.resolve("../src/services/assistant-provider.service");
const fishPath = require.resolve("../src/services/fish-audio-tts.service");
const previous = new Map([[dbPath, require.cache[dbPath]], [providerPath, require.cache[providerPath],], [fishPath, require.cache[fishPath]]]);
let ttsCalls = [];
let enabled = true;
let failure = false;

require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
require.cache[providerPath] = { id: providerPath, filename: providerPath, loaded: true, exports: { configured: () => false } };
require.cache[fishPath] = {
  id: fishPath, filename: fishPath, loaded: true,
  exports: {
    MAX_TEXT_LENGTH: 1000,
    configured: () => enabled,
    async synthesize(text) {
      ttsCalls.push(text);
      if (failure) throw Object.assign(new Error("private provider detail"), { code: "TTS_PROVIDER_ERROR" });
      return Buffer.from("mp3-bytes");
    },
  },
};
const controller = require("../src/controllers/assistant.controller");
for (const [path, cached] of previous) {
  if (cached) require.cache[path] = cached;
  else delete require.cache[path];
}

function response() {
  return {
    statusCode: 200, headers: {}, body: null,
    status(code) { this.statusCode = code; return this; },
    set(values) { Object.assign(this.headers, values); return this; },
    send(body) { this.body = body; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("TTS handler returns MP3 with no-store headers", async () => {
  ttsCalls = [];
  const res = response();
  await controller.postAssistantSpeech({ body: { text: "  Hello, Tropi!  " }, user: { id: 2 } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Type"], "audio/mpeg");
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.deepEqual(ttsCalls, ["Hello, Tropi!"]);
  assert.deepEqual(res.body, Buffer.from("mp3-bytes"));
});

test("TTS handler rejects missing and overlong input without synthesis", async () => {
  ttsCalls = [];
  for (const body of [{}, { text: "x".repeat(1001) }]) {
    const res = response();
    await controller.postAssistantSpeech({ body, user: { id: 2 } }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
  }
  assert.deepEqual(ttsCalls, []);
});

test("config reports speech readiness independently of text provider", () => {
  const res = response();
  controller.getAssistantConfig({}, res);
  assert.equal(res.body.enabled, false);
  assert.equal(res.body.speechEnabled, true);
});

test("unconfigured speech returns 503 without calling Fish", async () => {
  enabled = false;
  ttsCalls = [];
  try {
    const res = response();
    await controller.postAssistantSpeech({ body: { text: "Hello" } }, res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(ttsCalls, []);
  } finally { enabled = true; }
});

test("Fish failure returns a safe error without provider details", async () => {
  failure = true;
  try {
    const res = response();
    await controller.postAssistantSpeech({ body: { text: "Hello" } }, res);
    assert.equal(res.statusCode, 502);
    assert.doesNotMatch(res.body.message, /private provider detail/);
  } finally { failure = false; }
});