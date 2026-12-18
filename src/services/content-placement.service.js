"use strict";

const VALID_PLACEMENTS = new Set(["regular", "reels", "both"]);

function enabled() {
  return process.env.ENABLE_CONTENT_PLACEMENT === "true";
}

function normalizePlacement(value, fallback = "regular") {
  return VALID_PLACEMENTS.has(value) ? value : fallback;
}

function regularVideoPredicate(alias = "v") {
  if (!enabled()) return "1 = 1";
  return `COALESCE(${alias}.content_placement, 'regular') IN ('regular', 'both')`;
}

function reelPlacementPredicate(alias = "v") {
  if (!enabled()) return "1 = 1";
  return `COALESCE(${alias}.content_placement, 'both') IN ('reels', 'both')`;
}

function reelAccessPredicate(alias = "r") {
  if (!enabled()) return "";
  return `AND (${alias}.source_type <> 'catalog' OR EXISTS (SELECT 1 FROM videos pv WHERE pv.id = ${alias}.video_id AND ${reelPlacementPredicate('pv')}))`;
}

function catalogReelEligibility(video, { confirmedYouTubeShort = false } = {}) {
  if (!video) return { eligible: false, code: "VIDEO_NOT_FOUND", message: "Catalog video was not found." };
  if (Number(video.is_active) !== 1) return { eligible: false, code: "VIDEO_INACTIVE", message: "Activate the catalog video before assigning it to Reels." };
  if (video.status !== "published") return { eligible: false, code: "VIDEO_NOT_PUBLISHED", message: "Publish the catalog video before assigning it to Reels." };
  if (Number(video.category_is_active) !== 1) return { eligible: false, code: "CATEGORY_INACTIVE", message: "The video's category is inactive. Choose an active category first." };
  if (video.playback_source === "youtube") {
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(video.youtube_video_id || ""))) return { eligible: false, code: "YOUTUBE_ID_INVALID", message: "This catalog entry does not have a valid YouTube video ID." };
    if (Number(video.youtube_reviewed) !== 1) return { eligible: false, code: "YOUTUBE_REVIEW_REQUIRED", message: "Approve this YouTube video in the catalog before assigning it to Reels." };
    if (!confirmedYouTubeShort) return { eligible: false, code: "YOUTUBE_SHORT_CONFIRMATION_REQUIRED", message: "Confirm that this YouTube video is a Short before assigning it to Reels." };
    return { eligible: true, code: "ELIGIBLE", message: "YouTube Short is eligible for Reels." };
  }
  if (typeof video.video_url !== "string" || !video.video_url.trim()) return { eligible: false, code: "HOSTED_URL_MISSING", message: "This catalog video has no hosted playback URL." };
  return { eligible: true, code: "ELIGIBLE", message: "Catalog video is eligible for Reels." };
}

module.exports = { enabled, reelAccessPredicate, normalizePlacement, regularVideoPredicate, reelPlacementPredicate, catalogReelEligibility };