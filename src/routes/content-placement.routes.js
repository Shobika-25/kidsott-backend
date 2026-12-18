"use strict";
const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const requireAdmin = require("../middleware/admin.middleware");
const controller = require("../controllers/content-placement.controller");
router.use(authenticate, requireAdmin);
router.get("/", controller.list);
router.put("/:id", controller.update);
module.exports = router;
