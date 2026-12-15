-- Additive source metadata for YouTube catalog entries.
-- Apply only after a verified backup and explicit target-environment approval.
-- Existing records default to hosted and their video_url values are untouched.
ALTER TABLE videos
  ADD COLUMN playback_source ENUM('hosted', 'youtube') NOT NULL DEFAULT 'hosted',
  ADD COLUMN youtube_video_id CHAR(11) NULL,
  ADD COLUMN youtube_reviewed TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN youtube_reviewed_by BIGINT UNSIGNED NULL,
  ADD COLUMN youtube_reviewed_at TIMESTAMP NULL DEFAULT NULL,
  ADD CONSTRAINT chk_videos_playback_source CHECK (
    (playback_source = 'hosted' AND youtube_video_id IS NULL)
    OR
    (playback_source = 'youtube' AND youtube_video_id REGEXP '^[A-Za-z0-9_-]{11}$')
  ),
  ADD CONSTRAINT fk_videos_youtube_reviewed_by
    FOREIGN KEY (youtube_reviewed_by) REFERENCES users(id)
    ON DELETE SET NULL ON UPDATE CASCADE;
