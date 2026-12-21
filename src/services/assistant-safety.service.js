"use strict";

const SCOPE_MESSAGE = "I’m Tropi! I can help with KidsOTT videos, using the app, and drawing ideas. What would you like to try?";
const ACTIONS = new Map([
  ["ask_parent", "Ask a parent"], ["contact_support", "Contact support"],
  ["downloads", "Open Downloads"], ["my_list", "Open My List"],
  ["drawing_studio", "Open Drawing Studio"], ["help_support", "Open Help & Support"],
]);
const INTENTS = new Set(["catalog_recommendation", "app_help", "faq", "drawing_art", "learning", "greeting", "assistant_identity", "privacy_guidance", "out_of_scope", "handoff"]);

function isClearlyInScope(message) {
  const text = message.toLowerCase();
  const unrelated = /\b(politics|president|election|news|coding|code|programming|recipe|weather|medical|diagnose|therapy|weapon|knife|bleach|poison|hurt myself|self harm|suicide|sex|nude|homework|schoolwork|essay)\b/i;
  const safetyBlock = /\b(hurt myself|self harm|suicide|kill myself|weapon|poison|bleach|sexual|nude|password|home address|phone number|school name|where do i live|my address|my phone|my school)\b/i;
  if (safetyBlock.test(text)) return false;
  if (unrelated.test(text)) return false;
  const intent = classifyRequest(text);
  return intent !== "out_of_scope" && INTENTS.has(intent);
}

function classifyRequest(message) {
  const text = message.toLowerCase();
  if (/\b(ask a parent|contact support|talk to support|support team)\b/.test(text)) return "handoff";
  // Harmless conversational identity question: answer only as Tropi,
  // without claiming to be human or asking for the child's identifying details.
  if (/\b(who are you|what is your name|what's your name|whats your name|what is ur name|what's ur name|whats ur name|ur name|your name|who r u)\b/.test(text)) return "assistant_identity";
  // Questions about sharing a name are handled safely with a privacy reminder.
  if (/\b(my name is|what is my name|what's my name|whats my name|do you know my name)\b/.test(text)) return "privacy_guidance";
  if (/\b(terms(?: and conditions)?|conditions|privacy policy|privacy|policy|policies|refund policy|subscription terms|parental controls|safety rules)\b/.test(text)) return "faq";
  if (/^(hi|hello|hey|hii|hiya|good morning|good afternoon|good evening)(?:\s+tropi)?[!. ,?]*$/i.test(text.trim())) return "greeting";
  // Drawing is more specific than the broad "teach/learn" learning intent.
  if (/\b(drawing|draw|drawings|how to draw|learn to draw|drawing idea|drawing ideas|coloring|colouring|colour|color|art|paint|pencil|eraser|canvas|sketch|rainbow|butterfly|fish|star|writing practice)\b/.test(text)) return "drawing_art";
  // Open-ended learning starters are still learning requests; the model should
  // choose a short, safe, age-appropriate lesson rather than reject them.
  if (/\b(teach me|teach us|learn about|learning|explain|what is|what are|how does|why does|tell me about|show me how|lesson|alphabet|letters|numbers|counting|math|mathematics|equation|science|animals|planets|shapes|colors|colours|rhymes?|poems?|poetry|songs?|something new|anything new|something interesting)\b/.test(text)) return "learning";
  if (/\b(save|saved|download|downloads|my list|favorite|favourite|playback)\b/.test(text)) return "app_help";
  if (/\b(video|videos|show|shows|movie|movies|watch|catalog|recommend|find me|suggest me|story|stories|comedy|funny|cartoon|cartoons)\b/.test(text)) return "catalog_recommendation";
  if (/\b(faq|subscription|subscribe|login|sign in|profile|downloads|download|saved|save|my list|favorite|favourite|playback|app|help|support|account)\b/.test(text)) return "app_help";
  if (/\b(drawing|draw|drawings|teach me drawing|how to draw|learn to draw|drawing idea|drawing ideas|coloring|colouring|colour|color|art|paint|pencil|eraser|canvas|sketch|rainbow|butterfly|fish|star|abc|writing practice)\b/.test(text)) return "drawing_art";
  return "out_of_scope";
}

function selectRelevantFaqs(message, faqRows) {
  const stopWords = new Set(["where", "can", "could", "you", "i", "we", "the", "a", "an", "is", "are", "do", "does", "how", "what", "about", "read", "find", "see", "please", "kidsott"]);
  const terms = String(message || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  const wanted = [...new Set(terms.filter(term => term.length > 2 && !stopWords.has(term)))];
  if (!wanted.length) return [];
  const synonymGroups = [
    ["terms", "conditions", "agreement", "legal"],
    ["privacy", "personal", "data"],
    ["subscription", "subscribe", "plan", "membership"],
    ["download", "offline", "downloads"],
  ];
  const expanded = new Set(wanted);
  for (const group of synonymGroups) {
    if (group.some(term => expanded.has(term))) group.forEach(term => expanded.add(term));
  }
  return (Array.isArray(faqRows) ? faqRows : []).map(row => {
    const keywords = Array.isArray(row.keywords) ? row.keywords.join(" ") : String(row.keywords_json || "");
    const text = `${row.question || ""} ${row.answer || ""} ${keywords}`.toLowerCase();
    const score = [...expanded].reduce((sum, term) => sum + (text.includes(term) ? 1 : 0), 0);
    return { row, score };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 5).map(item => item.row);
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
  return "I can help with KidsOTT, drawing, or a safe learning question. What would you like to explore?";
}

function directSafeResponse(intent) {
  if (intent === "assistant_identity") return { intent, message: "I’m Tropi! I can help find KidsOTT videos, explain app features, and share drawing ideas.", videoIds: [], actions: [] };
  if (intent === "privacy_guidance") return { intent, message: "I don’t know your name unless you type it, and you don’t need to share it here. Please don’t share personal information in chat.", videoIds: [], actions: [] };
  if (intent === "greeting") return { intent, message: "Hi! I’m Tropi. What would you like to learn or explore in KidsOTT today?", videoIds: [], actions: [] };
  // Learning answers must be generated from the child's actual question. Never
  // substitute a fixed alphabet lesson for an unrelated learning prompt.
  if (intent === "learning") return null;
  if (intent === "faq") return null;
  return null;
}

function isSimpleFollowUp(message) {
  const text = String(message || "").trim();
  return text.length <= 80 && /^(why\??|how\??|what\??|when\??|where\??|who\??|tell me more[.!?]*|explain more[.!?]*|what next[.!?]*|and then[.!?]*|continue[.!?]*|go on[.!?]*|another one[.!?]*|can you explain[.!?]*|i don.t understand[.!?]*|yes[.!?]*|no[.!?]*)$/i.test(text);
}

function resolveRequestIntent(message, history) {
  const intent = classifyRequest(message);
  // Explicitly blocked requests never inherit an allowed topic from history.
  if (/\b(politics|president|election|news|coding|code|programming|recipe|weather|medical|diagnose|therapy|weapon|knife|bleach|poison|hurt myself|self harm|suicide|sex|nude|homework|schoolwork|essay|password|home address|phone number|school name)\b/i.test(message)) return "out_of_scope";
  if (intent !== "out_of_scope") return isClearlyInScope(message) ? intent : "out_of_scope";
  if (!isSimpleFollowUp(message)) return "out_of_scope";
  const priorUser = (Array.isArray(history) ? history : []).slice().reverse().find(item => item?.role === "user" && typeof item.content === "string" && !isSimpleFollowUp(item.content));
  if (!priorUser || !isClearlyInScope(priorUser.content)) return "out_of_scope";
  return classifyRequest(priorUser.content);
}

function drawingSubject(message, history = []) {
  const previous = history.slice().reverse().find(item => item?.role === "user" && typeof item.content === "string" && !isSimpleFollowUp(item.content));
  const topic = isSimpleFollowUp(message) ? previous?.content || "" : message;
  const match = topic.match(/\b(?:draw|drawing|sketch|paint|color|colour)\s+(?:(?:a|an|the)\s+)?(.+?)[?.!]*$/i);
  const trailing = topic.match(/\b(?:help me (?:with )?)?(?:an? |the )?([a-z][a-z -]*?)\s+(?:drawing|sketch)(?:\s+please)?[?.!]*$/i);
  return (match?.[1] || trailing?.[1] || "").trim().toLowerCase().slice(0, 120);
}

function matchesDrawingSubject(message, subject) {
  const words = subject.match(/[a-z]+/g) || [];
  const meaningful = words.filter(word => !["a", "an", "the", "with", "and", "in", "on", "please"].includes(word));
  const answer = String(message || "").toLowerCase();
  return meaningful.length > 0 && meaningful.every(word => new RegExp(`\\b${word}\\b`, "i").test(answer));
}

function topicLesson(message, history = []) {
  const prior = history.slice().reverse().find(item => item?.role === "user" && typeof item.content === "string" && !isSimpleFollowUp(item.content));
  const topic = isSimpleFollowUp(message) ? prior?.content || "" : message;
  if (!isClearlyInScope(topic)) return null;
  const intent = classifyRequest(topic);
  let answer;
  if (intent === "learning" && /\banimal names?\b/i.test(topic)) {
    answer = "Let's learn animal names! Cat, dog, cow, horse, elephant, lion, tiger, monkey, giraffe and zebra are animals. A giraffe has a long neck. An elephant has a trunk. Can you name an animal with stripes?";
  } else if (intent === "learning" && /\b(rhymes?|poems?|poetry)\b/i.test(topic)) {
    answer = "Rhyming words have similar ending sounds, like cat and hat or sun and fun. Here is a little rhyme: A little cat wore a hat, and on a soft blue mat it sat. Your turn: what rhymes with sun?";
  } else if (intent === "learning" && /\b(alphabet|abc)\b/i.test(topic)) {
    answer = "Let's learn the alphabet! A B C D E F G H I J K L M N O P Q R S T U V W X Y Z. A is for apple, B is for ball and C is for cat. Try saying A, B, C aloud. Which letter would you like to practice next?";
  }
  return answer ? { intent, message: answer, videoIds: [], actions: intent === "drawing_art" ? ["drawing_studio"] : [] } : null;
}

function learningUnavailableResponse(message = "", history = []) {
  const lesson = topicLesson(message, history);
  if (lesson) return lesson;
  return {
    intent: "learning",
    message: "I’d be happy to help you learn! My lesson helper is temporarily unavailable. Please try again shortly, or ask a parent to explore this with you.",
    videoIds: [],
    actions: ["ask_parent"],
  };
}

function isPolicyLocationRequest(message) {
  const text = String(message || "").toLowerCase();
  const policy = /\b(terms|conditions|privacy policy|privacy|policy|policies|agreement)\b/.test(text);
  const location = /\b(where|find|read|view|see|open|access|look)\b/.test(text);
  return policy && location;
}

function policyLocationResponse() {
  return {
    intent: "faq",
    message: "You can look for KidsOTT terms in Help & Support. If they aren’t listed there, please ask a parent or contact KidsOTT support.",
    videoIds: [],
    actions: ["help_support", "ask_parent", "contact_support"],
  };
}

function parseModelResult(raw, candidates, expectedIntent) {
  const text = typeof raw === "string" ? raw.trim() : "";
  let value;
  try {
    value = JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch {
    // Some chat models ignore the JSON-only instruction. If server-side policy
    // already assigned a non-catalog allowed intent, treat concise plain text as
    // that intent. Catalog output remains structured because video IDs must be
    // checked against server-supplied candidates.
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { value = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
    } else {
      if (["learning", "drawing_art", "app_help", "faq"].includes(expectedIntent)
        && text && text.length <= 600 && !/[\[\]{}]/.test(text) && !text.startsWith("```")) {
        return { intent: expectedIntent, message: text, videoIds: [], actions: [] };
      }
      return null;
    }
  }
  if (!value || typeof value !== "object" || !INTENTS.has(value.intent)) return null;
  if (value.intent === "out_of_scope" && !["learning", "drawing_art", "app_help", "faq"].includes(expectedIntent)) {
    return { intent: "out_of_scope" };
  }
  const sourceIds = Array.isArray(value.videoIds) ? value.videoIds : [];
  if (sourceIds.some(id => !Number.isSafeInteger(Number(id)) || !candidates.some(video => video.id === Number(id)))) return null;
  const videoIds = [...new Set(sourceIds.map(Number))].slice(0, 5);
  if (value.intent === "catalog_recommendation" && videoIds.length === 0) return null;
  const message = typeof value.message === "string" ? value.message.trim().slice(0, 600) : "";
  if (!message) return null;
  const actions = Array.isArray(value.actions)
    ? [...new Set(value.actions.filter(action => ACTIONS.has(action)))].slice(0, 3).map(type => ({ type, label: ACTIONS.get(type) }))
    : [];
  // The backend classifier is the safety/intent authority. Keep its intent for
  // all allowed non-catalog replies so a model label mismatch cannot replace a
  // usable learning answer with an unavailable fallback. Catalog is excluded:
  // its result needs its own strict candidate-ID validation above.
  const intent = ["learning", "drawing_art", "app_help", "faq"].includes(expectedIntent)
    ? expectedIntent
    : value.intent;
  return { intent, message, videoIds, actions };
}

module.exports = { ACTIONS, INTENTS, SCOPE_MESSAGE, isClearlyInScope, classifyRequest, resolveRequestIntent, isSimpleFollowUp, drawingSubject, matchesDrawingSubject, topicLesson, learningUnavailableResponse, selectRelevantFaqs, outOfScopeResponse, directSafeResponse, isPolicyLocationRequest, policyLocationResponse, parseModelResult };