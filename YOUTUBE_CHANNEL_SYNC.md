# YouTube channel synchronization

## Configuration and deployment prerequisites

This feature is not deployed automatically. Review the existing YouTube source
migration first, then `scripts/migrations/20261216_youtube_channel_sync.sql`.
Back up the intended database and verify referenced ID column types before DDL.
Do not rerun CREATE TABLE statements on existing tables; compare their schema.
The legacy `next_page_token` column is retained but ignored and cleared by sync.
Then apply `scripts/migrations/20261217_youtube_source_snapshot.sql` once.
Then apply `scripts/migrations/20261218_youtube_sync_lifecycle.sql` once.
All three migrations are required before enabling this version. No migration runs at startup.

Configure backend-only variables:

```
YOUTUBE_CATALOG_SCHEMA_ENABLED=true
YOUTUBE_SYNC_ENABLED=true
YOUTUBE_API_KEY=<secret configured outside Git>
```

Disable sync by setting `YOUTUBE_SYNC_ENABLED=false` and restarting. Existing
catalog/playback behavior does not depend on executing this sync service.
`YOUTUBE_SYNC_INTERVAL_MINUTES` controls the minimum interval (5–1440 minutes).
Set `YOUTUBE_SYNC_SCHEDULER_ENABLED=true` to opt into background draft imports.
The timer checks due channels once per minute and processes at most ten channels
sequentially, latest ten uploads per channel. It cannot wake a sleeping Render service;
continuous execution requires an awake hosting plan. Sync Now works without it.

## Admin workflow

Open Videos -> YouTube Channel Sync. Add an official channel ID, handle or
HTTPS channel URL, select an existing active category and metadata defaults.
Enable the configuration, then use Sync Now. Each invocation processes at most
the latest 10 playlist positions only. Repeated invocations check those latest
positions again, never paginate into older history, and do not delete previously
imported records. Manual review is the default. Review imported drafts using
the existing approval controls. Public/embeddable does not mean child-safe.

The API is mounted at `/api/admin/youtube/channels`, protected by existing JWT
authentication and admin authorization. GET lists; POST adds/updates; PATCH
`/:id/enable` enables; DELETE `/:id` disables without deleting content; POST
`/:id/sync` runs a bounded batch. The channel enabled flag permits manual sync
and optional scheduled draft imports when the global scheduler flag is enabled.

## Data safety

Imports reuse `videos`, preserve exact duration seconds and Unicode text, and
assign the selected YouTube thumbnail to both artwork fields. Existing videos
are linked by exact YouTube ID without overwriting metadata or publication state.
Video and import-tracking inserts share a transaction. A database advisory lock
serializes sync runs; the lock is released in finally. No stream URLs or video
bytes are fetched or stored. API calls have a 12-second timeout and generic
upstream errors to avoid disclosing keyed URLs.

## Lifecycle operations

- PATCH `/:id/publishing` accepts `{mode:"automatic", confirmed:true}` from an
  authenticated admin and records actor/time; `mode:"review"` disables it.
  Only newly imported eligible videos auto-publish; existing drafts never do.
- POST `/:id/repair` fills objectively missing metadata on inactive drafts in
  the latest-ten scan. Valid custom fields and ambiguous question-mark titles
  remain untouched. There is no automatic corruption detection or repair preview.
- Availability checks include up to 50 oldest-checked tracked records per sync,
  without importing older uploads. Missing IDs need two successful API responses.
  Provider errors never change availability. Recovery only reactivates previously
  sync-disabled, still-published and reviewed entries; revoked drafts stay hidden.
- POST `/api/admin/youtube/channels/scheduler` accepts an independent bearer
  `YOUTUBE_SYNC_SCHEDULER_SECRET` (at least 32 characters). Configure an external
  scheduler to call this every five minutes if hosting sleeps. Keep credentials
  in that scheduler's secret store. Never use a public browser trigger.
  Authentication uses constant-time comparison. A one-minute per-process trigger
  limit plus database advisory locking prevents overlap. Due checks bound work
  to ten channels; monitor request runtime on your hosting plan.

## Remaining release checks and limitations

- No durable job queue: interrupted runs retry safely on the next trigger.
- No explicit field-override editor controls or repair preview for legacy records.
- Detailed quota accounting and per-channel failure dashboards. Requests retry
  transient network/429/5xx failures at most twice; quota/access errors do not retry.
- Live schema/Unicode round-trip validation or verified Tamil corruption diagnosis.
- Full integration/E2E testing of imports, concurrent jobs and real-channel access.

Inactive drafts with a trusted source snapshot now refresh source-owned titles,
descriptions, durations, release years and artwork. Fields differing from the
previous source snapshot are treated conservatively as Admin edits and preserved.
Updates clear reviewer information and never change publication or active state.
Legacy/manual records without a snapshot are not automatically repaired. Published
records are not refreshed, to avoid invalidating an editorial decision silently.
Disabling a channel does not delete imported content.
Background discovery requires the explicit scheduler flag and an awake backend.
Automatic publication must be explicitly approved per channel in Admin.

## Validation

Run `npm test` for offline tests. The channel-sync tests stub the database and
YouTube transport and do not connect to live services. Run the Admin production
build separately from `D:\KidsOTTAdmin` with `npm run build`.