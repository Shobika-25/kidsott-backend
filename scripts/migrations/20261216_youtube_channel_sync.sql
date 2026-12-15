-- Additive channel configuration and import tracking for manual-review sync.
-- Apply only after backup and schema review. This migration does not import/publish videos.
CREATE TABLE youtube_channel_configs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  channel_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  channel_name VARCHAR(200) NOT NULL,
  channel_handle VARCHAR(100) NULL,
  channel_thumbnail_url VARCHAR(2048) NULL,
  uploads_playlist_id VARCHAR(64) NOT NULL,
  default_category_id BIGINT UNSIGNED NOT NULL,
  default_language VARCHAR(50) NOT NULL DEFAULT 'Tamil',
  default_content_type VARCHAR(20) NOT NULL DEFAULT 'Episode',
  default_age_rating VARCHAR(30) NOT NULL DEFAULT 'All Ages',
  default_tags JSON NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  next_page_token VARCHAR(512) NULL,
  last_attempt_at TIMESTAMP NULL,
  last_success_at TIMESTAMP NULL,
  last_error VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_youtube_channel_category FOREIGN KEY (default_category_id) REFERENCES categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE youtube_channel_video_sync (
  youtube_video_id CHAR(11) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  channel_config_id BIGINT UNSIGNED NOT NULL,
  video_id BIGINT UNSIGNED NULL,
  youtube_published_at DATETIME NULL,
  last_synced_at TIMESTAMP NULL,
  availability_status ENUM('available','unavailable','pending') NOT NULL DEFAULT 'available',
  manual_override_fields JSON NULL,
  sync_error VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_youtube_sync_channel FOREIGN KEY (channel_config_id) REFERENCES youtube_channel_configs(id) ON DELETE CASCADE,
  CONSTRAINT fk_youtube_sync_video FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;