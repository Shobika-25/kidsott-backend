-- Content placement is editorial discovery policy, independent of publication.
-- Apply only after backing up and checking the target schema.
ALTER TABLE videos
  ADD COLUMN content_placement ENUM('regular', 'reels', 'both') NOT NULL DEFAULT 'regular';

-- Existing catalogue-linked Reels keep their current visibility in both surfaces.
UPDATE videos v
LEFT JOIN reels r ON r.video_id = v.id AND r.source_type = 'catalog'
SET v.content_placement = CASE WHEN r.id IS NOT NULL THEN 'both' ELSE 'regular' END;

CREATE INDEX idx_videos_content_placement_status ON videos (content_placement, status, is_active);
-- Draft intent is separate from effective catalog visibility. Apply on publication.
ALTER TABLE reels
  ADD COLUMN requested_content_placement ENUM('regular', 'reels', 'both') NULL DEFAULT NULL;
