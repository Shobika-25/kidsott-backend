"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isClearlyInScope, classifyRequest, selectRelevantFaqs, parseModelResult, SCOPE_MESSAGE } = require("../src/services/assistant-safety.service");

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

test("tolerantly parses safe model text while keeping the backend's learning intent", () => {
  const candidates = [];
  assert.deepEqual(parseModelResult("A rhyme is a poem with words that have similar ending sounds.", candidates, "learning"), {
    intent: "learning",
    message: "A rhyme is a poem with words that have similar ending sounds.",
    videoIds: [],
    actions: [],
  });
  assert.equal(parseModelResult("plain response", candidates), null);
  const wrapped = 'Preface {"intent":"app_help","message":"Open Downloads.","videoIds":[],"actions":["downloads"]}';
  assert.equal(parseModelResult(wrapped, candidates, "app_help").intent, "app_help");
  assert.equal(parseModelResult(wrapped, candidates, "app_help").message, "Open Downloads.");
  assert.equal(parseModelResult('```json\n{"intent":"learning","message":"unfinished', [], "learning"), null);
  const mislabeledLearning = JSON.stringify({ intent: "app_help", message: "A rhyme uses similar ending sounds.", videoIds: [], actions: [] });
  assert.equal(parseModelResult(mislabeledLearning, candidates, "learning").intent, "learning");
  assert.equal(parseModelResult(JSON.stringify({ intent: "learning", message: "A rhyme has matching sounds.", videoIds: [], actions: [] }), candidates, "drawing_art").intent, "drawing_art");
  assert.equal(parseModelResult(JSON.stringify({ intent: "catalog_recommendation", message: "Invented", videoIds: [999] }), candidates, "catalog_recommendation"), null);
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

test("rhymes and poems are treated as safe learning requests", () => {
  for (const prompt of ["Teach me rhymes", "Tell me a rhyme", "Can you teach me a poem?", "What are nursery rhymes?"]) {
    assert.equal(isClearlyInScope(prompt), true, prompt);
    assert.equal(classifyRequest(prompt), "learning", prompt);
  }
});

test("open-ended learning starters are allowed and classified as learning", () => {
  for (const phrase of ["Teach me something new", "Can you teach me anything new?", "Teach us something interesting"]) {
    assert.equal(isClearlyInScope(phrase), true, phrase);
    assert.equal(classifyRequest(phrase), "learning", phrase);
  }
  assert.equal(isClearlyInScope("Tell me the election news"), false);
});

test("simple follow-ups inherit only the previous allowed topic, never a blocked one", () => {
  const safety = require("../src/services/assistant-safety.service");
  assert.equal(safety.resolveRequestIntent("Why?", [{ role: "user", content: "Teach me about planets" }]), "learning");
  assert.equal(safety.resolveRequestIntent("Tell me more", [{ role: "user", content: "Find an animal story" }]), "catalog_recommendation");
  assert.equal(safety.resolveRequestIntent("Why?", [{ role: "user", content: "Explain the election" }]), "out_of_scope");
  assert.equal(safety.resolveRequestIntent("Explain the election", [{ role: "user", content: "Teach me about planets" }]), "out_of_scope");
  // "What is the capital?" is independently allowed as a simple learning
  // question; history must not be what makes it allowed.
  assert.equal(safety.resolveRequestIntent("What is the capital?", []), "learning");
  assert.equal(safety.resolveRequestIntent("What is the capital?", [{ role: "user", content: "Teach me about planets" }]), "learning");
});

test("learning intent does not return an unrelated canned alphabet lesson", () => {
  const safety = require("../src/services/assistant-safety.service");
  assert.equal(safety.directSafeResponse("learning"), null);
  assert.match(safety.learningUnavailableResponse().message, /temporarily unavailable/i);
});

test("topic backups answer the actual lesson and preserve follow-up context", () => {
  const safety = require("../src/services/assistant-safety.service");
  assert.match(safety.learningUnavailableResponse("Teach me animal names").message, /elephant.*lion/i);
  const history = [{ role: "user", content: "Teach me rhymes" }, { role: "assistant", content: "Would you like another rhyme?" }, { role: "user", content: "yes" }];
  assert.equal(safety.resolveRequestIntent("yes", history), "learning");
  assert.match(safety.learningUnavailableResponse("yes", history).message, /rhyming/i);
  for (const subject of ["lion", "elephant", "apple", "spaceship"]) {
    assert.equal(safety.drawingSubject(`How to draw an ${subject}`), subject);
    assert.equal(safety.matchesDrawingSubject(`Let's draw a ${subject}! Start with an oval.`, subject), true);
    assert.equal(safety.matchesDrawingSubject("Try drawing a happy garden.", subject), false);
  }
  assert.equal(safety.topicLesson("How to draw a lion"), null);
  assert.equal(safety.drawingSubject("Teach me how to draw an lion"), "lion");
  assert.equal(safety.drawingSubject("How to draw an monkey"), "monkey");
  assert.equal(safety.drawingSubject("Help me with elephant drawing"), "elephant");
  assert.equal(safety.matchesDrawingSubject("Let's draw a monkey. Start with a round head.", "monkey"), true);
  assert.equal(safety.topicLesson("Teach me how to use a weapon"), null);
  assert.equal(safety.topicLesson("Teach me planets"), null);
  assert.equal(safety.resolveRequestIntent("yes", [{ role: "user", content: "Teach me rhymes" }, { role: "user", content: "Explain the election" }]), "out_of_scope");
});

test("the three reported child prompts stay in scope with safe fallback responses", () => {
  const safety = require("../src/services/assistant-safety.service");
  const prompts = [
    ["Teach me the alphabet", "learning"],
    ["Find a short animal story", "catalog_recommendation"],
    ["Where can I read KidsOTT terms?", "faq"],
  ];
  for (const [message, intent] of prompts) {
    assert.equal(safety.isClearlyInScope(message), true, message);
    assert.equal(safety.classifyRequest(message), intent, message);
  }
  assert.equal(safety.directSafeResponse("learning"), null);
  assert.equal(safety.isClearlyInScope("Help me with my math homework"), false);
});

test("greetings receive a friendly Tropi introduction rather than an out-of-scope refusal", () => {
  for (const phrase of ["Hi", "Hello!", "Hey Tropi", "Good morning"]) {
    const intent = classifyRequest(phrase);
    assert.equal(intent, "greeting", phrase);
    assert.equal(isClearlyInScope(phrase), true, phrase);
    assert.match(require("../src/services/assistant-safety.service").directSafeResponse(intent).message, /Tropi/);
  }
});

test("drawing lessons are classified as drawing before generic learning", () => {
  assert.equal(classifyRequest("Can u teach me drawings"), "drawing_art");
  assert.equal(classifyRequest("Teach me how to draw a butterfly"), "drawing_art");
});

test("KidsOTT terms questions are FAQ requests and select only relevant approved FAQ entries", () => {
  const question = "Where can I read KidsOTT terms?";
  assert.equal(isClearlyInScope(question), true);
  assert.equal(classifyRequest(question), "faq");
  const rows = [
    { question: "How do I download videos?", answer: "Open Downloads." },
    { question: "Where can I read the terms and conditions?", answer: "Open Help & Support and choose Terms." },
    { question: "How do subscriptions work?", answer: "Ask a parent before subscribing." },
  ];
  assert.deepEqual(selectRelevantFaqs(question, rows), [rows[1]]);
  assert.deepEqual(selectRelevantFaqs("Where can I read the terms and conditions?", rows), [rows[1]]);
  assert.deepEqual(selectRelevantFaqs(question, []), []);
});

test("policy location questions give a specific Help & Support handoff without inventing policy text", () => {
  const safety = require("../src/services/assistant-safety.service");
  for (const question of ["Where can I read KidsOTT terms?", "Where do I find the privacy policy?", "How can I view the terms and conditions?"]) {
    assert.equal(safety.classifyRequest(question), "faq", question);
    assert.equal(safety.isPolicyLocationRequest(question), true, question);
  }
  const response = safety.policyLocationResponse();
  assert.match(response.message, /Help & Support/);
  assert.match(response.message, /ask a parent or contact KidsOTT support/i);
  assert.deepEqual(response.actions, ["help_support", "ask_parent", "contact_support"]);
  assert.equal(safety.isPolicyLocationRequest("What are the exact KidsOTT subscription terms?"), false);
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