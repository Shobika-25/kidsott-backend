-- Apply once after 20261216 and 20261217; back up and inspect first.
-- No content is imported, repaired or published by this migration.
ALTER TABLE youtube_channel_configs
  ADD COLUMN publishing_mode ENUM('review','automatic') NOT NULL DEFAULT 'review',
  ADD COLUMN publishing_approved_by BIGINT UNSIGNED NULL,
  ADD COLUMN publishing_approved_at TIMESTAMP NULL;
ALTER TABLE youtube_channel_video_sync
  ADD COLUMN missing_checks INT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN disabled_by_sync TINYINT(1) NOT NULL DEFAULT 0;
-- Code rollback: disable sync before reverting. Retain these additive columns.