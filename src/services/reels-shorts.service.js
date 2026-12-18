"use strict";

function catalogSchemaEnabled() { return process.env.YOUTUBE_CATALOG_SCHEMA_ENABLED === "true"; }

function shortsEnabled() { return process.env.ENABLE_YOUTUBE_SHORTS_REELS === "true" && catalogSchemaEnabled(); }

function shortWritesEnabled() { return shortsEnabled() && process.env.ENABLE_YOUTUBE_SHORTS_REELS_ADMIN === "true"; }

function wantsShorts(query) {
  return shortsEnabled() && query?.playbackSources === "hosted,youtube";
}

const eligibleYouTube = `v.playback_source = 'youtube'
  AND v.youtube_reviewed = 1
  AND REGEXP_LIKE(v.youtube_video_id, '^[A-Za-z0-9_-]{11}$', 'c')`;

const providerFields = `CASE WHEN r.source_type = 'catalog' AND v.playback_source = 'youtube'
  THEN 'youtube' ELSE 'hosted' END AS playbackSource,
  CASE WHEN r.source_type = 'catalog' AND v.playback_source = 'youtube'
  THEN v.youtube_video_id ELSE NULL END AS youtubeVideoId`;

const catalogFields = `v.playback_source AS playbackSource,
  v.youtube_reviewed AS youtubeReviewed, v.youtube_video_id AS youtubeVideoId`;

function catalogPlayable(video, allowShorts) {
  if (!video || video.status !== "published" || Number(video.isActive) !== 1 ||
      Number(video.categoryActive) !== 1) return false;
  if (video.playbackSource === "youtube") {
    return allowShorts && Number(video.youtubeReviewed) === 1 &&
      typeof video.youtubeVideoId === "string" && /^[A-Za-z0-9_-]{11}$/.test(video.youtubeVideoId);
  }
  return typeof video.videoUrl === "string" && Boolean(video.videoUrl.trim());
}

module.exports = { catalogSchemaEnabled, shortsEnabled, shortWritesEnabled, wantsShorts, eligibleYouTube, providerFields, catalogFields, catalogPlayable };