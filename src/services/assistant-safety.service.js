"use strict";

const SCOPE_MESSAGE = "I’m Tropi! I can help with KidsOTT videos, using the app, and drawing ideas. What would you like to try?";
const ACTIONS = new Map([
  ["ask_parent", "Ask a parent"], ["contact_support", "Contact support"],
  ["downloads", "Open Downloads"], ["my_list", "Open My List"],
  ["drawing_studio", "Open Drawing Studio"], ["help_support", "Contact support"],
]);
const INTENTS = new Set(["catalog_recommendation", "app_help", "faq", "drawing_art", "out_of_scope", "handoff"]);

function isClearlyInScope(message) {
  const text = message.toLowerCase();
  const unrelated = /\b(homework|politics|president|election|news|coding|code|programming|recipe|weather|medical|diagnose|therapy|weapon|knife|fire|chemical|bleach|poison|hurt myself|self harm|suicide|sex|nude)\b/i;
  const safetyBlock = /\b(hurt myself|self harm|suicide|kill myself|weapon|poison|bleach|sexual|nude|password|home address|phone number|school name|where do i live|my address|my phone|my school)\b/i;
  if (safetyBlock.test(text)) return false;
  if (unrelated.test(text)) return false;
  return classifyRequest(text) !== "out_of_scope";
}

function classifyRequest(message) {
  const text = message.toLowerCase();
  if (/\b(ask a parent|contact support|talk to support|support team)\b/.test(text)) return "handoff";
  // Harmless conversational identity question: answer only as Tropi,
  // without claiming to be human or asking for the child's identifying details.
  if (/\b(who are you|what is your name|what's your name|whats your name|what is ur name|what's ur name|whats ur name|ur name|your name|who r u)\b/.test(text)) return "assistant_identity";
  // Questions about sharing a name are handled safely with a privacy reminder.
  if (/\b(my name is|what is my name|what's my name|whats my name|do you know my name)\b/.test(text)) return "privacy_guidance";
  if (/\b(save|saved|download|downloads|my list|favorite|favourite|playback)\b/.test(text)) return "app_help";
  if (/\b(video|videos|show|shows|movie|movies|watch|catalog|recommend|find me|suggest me|story|stories|comedy|funny|cartoon|cartoons)\b/.test(text)) return "catalog_recommendation";
  if (/\b(faq|subscription|subscribe|login|sign in|profile|downloads|download|saved|save|my list|favorite|favourite|playback|app|help|support|account)\b/.test(text)) return "app_help";
  if (/\b(drawing|draw|drawings|teach me drawing|how to draw|learn to draw|drawing idea|drawing ideas|coloring|colouring|colour|color|art|paint|pencil|eraser|canvas|sketch|rainbow|butterfly|fish|star|abc|writing practice)\b/.test(text)) return "drawing_art";
  return "out_of_scope";
}

function outOfScopeResponse(message) {
  const text = String(message || "").toLowerCase();
  if (/\b(who are you|what is your name|what's your name|whats your name|what is ur name|what's ur name|whats ur name|ur name|your name|who r u)\b/.test(text)) return "I’m Tropi! I can help find KidsOTT videos, explain app features, or share drawing ideas.";
  if (/\b(my name is|what is my name|what's my name|whats my name|do you know my name)\b/.test(text)) return "I only know the name you choose to type in this chat, and you don’t need to share it. Please keep personal details private.";
  if (/\b(age|how old are you|how old am i)\b/.test(text)) return "I’m Tropi, your virtual KidsOTT guide, so I don’t have a human age. I can help with KidsOTT videos, app features, and drawing ideas.";
  if (/\b(weather|forecast|temperature|rain today)\b/.test(text)) return "I can’t provide weather updates. I can help find KidsOTT videos, explain app features, or share a drawing idea.";
  if (/\b(homework|math|equation|essay|schoolwork)\b/.test(text)) return "I can’t help with general homework. I can help you find a KidsOTT video, use the app, or try a drawing activity.";
  if (/\b(news|election|politics|president)\b/.test(text)) return "I can’t discuss news or politics. I can help with KidsOTT videos, app questions, or drawing ideas.";
  if (/\b(recipe|cook|cooking|food)\b/.test(text)) return "I can’t help with recipes. I can help you find a KidsOTT video, use an app feature, or think of a drawing idea.";
  if (/\b(code|coding|programming)\b/.test(text)) return "I can only help with KidsOTT, its drawing section, and related app questions—not general coding.";
  return "That’s outside what I can help with. I can find KidsOTT videos, explain app features, or help with a drawing idea.";
}

function directSafeResponse(intent) {
  if (intent === "assistant_identity") return { intent, message: "I’m Tropi! I can help find KidsOTT videos, explain app features, and share drawing ideas.", videoIds: [], actions: [] };
  if (intent === "privacy_guidance") return { intent, message: "I don’t know your name unless you type it, and you don’t need to share it here. Please don’t share personal information in chat.", videoIds: [], actions: [] };
  return null;
}

function parseModelResult(raw, candidates) {
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object" || !INTENTS.has(value.intent)) return null;
  if (value.intent === "out_of_scope") return { intent: "out_of_scope" };
  const sourceIds = Array.isArray(value.videoIds) ? value.videoIds : [];
  if (sourceIds.some(id => !Number.isSafeInteger(Number(id)) || !candidates.some(video => video.id === Number(id)))) return null;
  const videoIds = [...new Set(sourceIds.map(Number))].slice(0, 5);
  if (value.intent === "catalog_recommendation" && videoIds.length === 0) return null;
  const message = typeof value.message === "string" ? value.message.trim().slice(0, 600) : "";
  if (!message) return null;
  const actions = Array.isArray(value.actions)
    ? [...new Set(value.actions.filter(action => ACTIONS.has(action)))].slice(0, 3).map(type => ({ type, label: ACTIONS.get(type) }))
    : [];
  return { intent: value.intent, message, videoIds, actions };
}

module.exports = { ACTIONS, INTENTS, SCOPE_MESSAGE, isClearlyInScope, classifyRequest, outOfScopeResponse, directSafeResponse, parseModelResult };