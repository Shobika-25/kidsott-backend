-- Requires channel-sync migration. Back up and inspect before applying once.
-- Existing records deliberately retain NULL: unknown manual ownership must not
-- be inferred or overwritten by a refresh.
ALTER TABLE youtube_channel_video_sync ADD COLUMN source_snapshot JSON NULL;
-- Rollback (only after deploying code that does not read this column):
-- ALTER TABLE youtube_channel_video_sync DROP COLUMN source_snapshot;