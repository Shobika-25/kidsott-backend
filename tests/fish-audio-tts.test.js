"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const tts = require("../src/services/fish-audio-tts.service");
const saved = {
  CHATBOT_ENABLED: process.env.CHATBOT_ENABLED,
  FISH_AUDIO_API_KEY: process.env.FISH_AUDIO_API_KEY,
  FISH_AUDIO_VOICE_ID: process.env.FISH_AUDIO_VOICE_ID,
};

function configure() {
  process.env.CHATBOT_ENABLED = "true";
  process.env.FISH_AUDIO_API_KEY = "test-key-not-real";
  process.env.FISH_AUDIO_VOICE_ID = "test-voice-id";
}

test.after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("reports speech configured only when enabled and Fish key and voice ID exist", () => {
  configure();
  assert.equal(tts.configured(), true);
  delete process.env.FISH_AUDIO_API_KEY;
  assert.equal(tts.configured(), false);
  configure();
  process.env.CHATBOT_ENABLED = "false";
  assert.equal(tts.configured(), false);
});

test("requests Fish Audio MP3 with server-side bearer auth and configured voice", async () => {
  configure();
  let request;
  const audio = Buffer.from([0x49, 0x44, 0x33, 0x01]);
  const result = await tts.synthesize("Hello, Tropi!", async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      headers: { get: name => name === "content-type" ? "audio/mpeg" : null },
      arrayBuffer: async () => audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength),
    };
  });
  assert.equal(request.url, "https://api.fish.audio/v1/tts");
  assert.equal(request.options.headers.Authorization, "Bearer test-key-not-real");
  assert.equal(request.options.headers.Accept, "audio/mpeg");
  assert.deepEqual(JSON.parse(request.options.body), { text: "Hello, Tropi!", reference_id: "test-voice-id", format: "mp3" });
  assert.deepEqual(result, audio);
});

test("rejects empty or overlong text before calling Fish Audio", async () => {
  configure();
  let calls = 0;
  await assert.rejects(tts.synthesize("  ", async () => { calls += 1; }), { code: "INVALID_SPEECH_TEXT" });
  await assert.rejects(tts.synthesize("x".repeat(tts.MAX_TEXT_LENGTH + 1), async () => { calls += 1; }), { code: "INVALID_SPEECH_TEXT" });
  assert.equal(calls, 0);
});

test("rejects provider errors and non-audio responses without leaking provider details", async () => {
  configure();
  await assert.rejects(tts.synthesize("Hello", async () => ({ ok: false, status: 401 })), { code: "TTS_PROVIDER_ERROR" });
  await assert.rejects(tts.synthesize("Hello", async () => ({ ok: true, headers: { get: () => "application/json" } })), { code: "TTS_INVALID_RESPONSE" });
});