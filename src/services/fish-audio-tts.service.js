"use strict";

const ENDPOINT = "https://api.fish.audio/v1/tts";
const TIMEOUT_MS = 20000;
const MAX_TEXT_LENGTH = 1000;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

function getConfig() {
  const apiKey = process.env.FISH_AUDIO_API_KEY;
  const voiceId = process.env.FISH_AUDIO_VOICE_ID;
  return apiKey && voiceId ? { apiKey, voiceId } : null;
}

function configured() {
  return process.env.CHATBOT_ENABLED === "true" && Boolean(getConfig());
}

async function synthesize(text, fetchImpl = globalThis.fetch) {
  const input = typeof text === "string" ? text.trim() : "";
  if (!input || input.length > MAX_TEXT_LENGTH) {
    const error = new Error("INVALID_SPEECH_TEXT");
    error.code = "INVALID_SPEECH_TEXT";
    throw error;
  }
  const config = getConfig();
  if (process.env.CHATBOT_ENABLED !== "true" || !config) {
    const error = new Error("TTS_UNAVAILABLE");
    error.code = "TTS_UNAVAILABLE";
    throw error;
  }
  if (typeof fetchImpl !== "function") throw new Error("TTS_UNAVAILABLE");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({ text: input, reference_id: config.voiceId, format: "mp3" }),
    });
    if (!response.ok) {
      const error = new Error("TTS_PROVIDER_ERROR");
      error.code = "TTS_PROVIDER_ERROR";
      throw error;
    }
    const contentType = String(response.headers?.get?.("content-type") || "").toLowerCase();
    if (!contentType.includes("audio/")) {
      const error = new Error("TTS_INVALID_RESPONSE");
      error.code = "TTS_INVALID_RESPONSE";
      throw error;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_AUDIO_BYTES) {
      const error = new Error("TTS_INVALID_RESPONSE");
      error.code = "TTS_INVALID_RESPONSE";
      throw error;
    }
    return bytes;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { configured, synthesize, MAX_TEXT_LENGTH, MAX_AUDIO_BYTES };