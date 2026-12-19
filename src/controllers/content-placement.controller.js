"use strict";

const db = require("../config/db");
const placement = require("../services/content-placement.service");

async function ready(res) {
  if (!placement.enabled()) {
    res.status(409).json({ success: false, code: "PLACEMENT_DISABLED", message: "Content placement management is disabled." });
    return false;
  }
  const [columns] = await db.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'videos' AND COLUMN_NAME = 'content_placement'");
  if (!columns.length) {
    res.status(503).json({ success: false, code: "PLACEMENT_SCHEMA_REQUIRED", message: "Apply the reviewed content placement migration before enabling placement management." });
    return false;
  }
  return true;
}

exports.list = async (req, res, next) => {
  try {
    if (!await ready(res)) return;
    const [videos] = await db.query(`SELECT v.id, v.title, v.content_placement AS contentPlacement,
      r.id AS reelId, r.status AS reelStatus, r.is_active AS reelActive,
      COALESCE(s.likes_enabled, 0) AS likesEnabled
      FROM videos v
      LEFT JOIN reels r ON r.video_id = v.id AND r.source_type = 'catalog'
      LEFT JOIN reel_interaction_settings s ON s.reel_id = r.id
      ORDER BY v.id DESC`);
    res.json({ success: true, videos });
  } catch (error) { next(error); }
};

exports.update = async (req, res, next) => {
  const value = req.body?.contentPlacement;
  if (!/^[1-9]\d*$/.test(String(req.params.id)) || !["regular", "reels", "both"].includes(value)) {
    return res.status(400).json({ success: false, code: "PLACEMENT_INVALID", message: "A valid video ID and Regular Only, Reels Only or Both placement are required." });
  }
  let connection;
  try {
    if (!await ready(res)) return;
    connection = await db.getConnection();
    await connection.beginTransaction();
    const [videos] = await connection.query("SELECT id FROM videos WHERE id = ? FOR UPDATE", [req.params.id]);
    if (!videos.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, code: "VIDEO_NOT_FOUND", message: "Catalog video was not found." });
    }
    const [reels] = await connection.query("SELECT id, status, is_active FROM reels WHERE video_id = ? AND source_type = 'catalog' FOR UPDATE", [req.params.id]);
    if (value !== "regular" && (!reels.length || (value === "reels" && !reels.some(reel => reel.status === "published" && Number(reel.is_active) === 1)))) {
      await connection.rollback();
      return res.status(409).json({ success: false, code: "REEL_ASSIGNMENT_REQUIRED", message: value === "reels" ? "Publish and activate the assigned Reel before hiding this video from regular discovery." : "Create a Reel assignment before selecting Both." });
    }
    if (value === "reels" && req.body.confirmCatalogRemoval !== true) {
      await connection.rollback();
      return res.status(422).json({ success: false, code: "CATALOG_REMOVAL_CONFIRMATION_REQUIRED", message: "Confirm hiding this video from regular discovery." });
    }
    await connection.query("UPDATE videos SET content_placement = ? WHERE id = ?", [value, req.params.id]);
    await connection.query("UPDATE reels SET requested_content_placement = NULL WHERE video_id = ? AND source_type = 'catalog'", [req.params.id]);
    await connection.commit();
    res.json({ success: true, contentPlacement: value });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    next(error);
  } finally { if (connection) connection.release(); }
};