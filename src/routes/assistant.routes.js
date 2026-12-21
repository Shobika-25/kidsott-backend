"use strict";

const express = require("express");
const authenticate = require("../middleware/auth.middleware");
const { getAssistantConfig, postAssistantMessage, postAssistantSpeech } = require("../controllers/assistant.controller");

const router = express.Router();
router.use(authenticate);
router.get("/config", getAssistantConfig);
router.post("/message", postAssistantMessage);
router.post("/speech", postAssistantSpeech);

module.exports = router;