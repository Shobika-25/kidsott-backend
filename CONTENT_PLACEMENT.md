# Content placement — local implementation and deployment handoff

## Activation and compatibility

Set `ENABLE_CONTENT_PLACEMENT=false` (or leave it unset) until placement rollout is separately approved. The additive migration is applied to the documented Aiven target; the flag remains disabled. With the flag off, existing discovery behavior is
preserved and placement predicates do not reference the new column. The Admin
placement API rejects management while disabled. Do not enable the flag against
an unmigrated database: management returns `PLACEMENT_SCHEMA_REQUIRED`, and
discovery queries require the new column.

Migration: `scripts/migrations/20261218_content_placement.sql`.
It adds `videos.content_placement`, initializes existing catalog-linked Reels as
`both`, other videos as `regular`, and adds a discovery index. This is a one-time
migration, not an idempotent script. Do not rerun its initialization UPDATE after
editorial placement decisions have been made. No migration is executed by app
startup. Obtain production approval, verify the target schema, and take and
verify a current backup before applying it.

## Admin workflow

In Reels, open **Content placement and existing Reel assignments**, then load
placements. Existing Reel ID and publication status are displayed. Choose
Regular Only, Reels Only, or Both. Changes affect discovery, not publication,
underlying video identity, engagement records, or the catalog-link relationship.

Draft creation does not hide a video from the catalog. Publish and activate its
Reel first, then select Reels Only and explicitly confirm catalog removal. This
two-step safety rule prevents a draft-only assignment making content disappear
from both surfaces. Both requires an existing assignment. Regular Only preserves
the assignment but excludes it from public Reels when placement is enabled.

The API is authenticated and Admin-protected:

- `GET /api/reels/admin/content-placement`
- `PUT /api/reels/admin/content-placement/:id`
  with `{contentPlacement: "regular" | "reels" | "both",
  confirmCatalogRemoval: boolean}`.

Only the placement column is updated in a transaction. Publication and assignment
are not modified. Missing schema, missing video, missing/pending assignment,
invalid placement, and missing removal confirmation produce explicit errors.

## Deployment order (not performed)

1. Review source changes and approved schema evidence; verify discovery endpoint
   coverage against the deployed API routes.
2. Deploy backend with placement disabled; legacy clients remain compatible.
3. Back up the intended DB and apply the reviewed additive migration with approval.
4. Enable the backend flag and restart. Build/deploy Admin separately.
5. Test all three modes with approved test records, including counts/pagination,
   home sections, category/search, related recommendations, history/favorites,
   Reels feed, saves and engagement eligibility. Test synchronization preserves
   the placement column and older clients retain hosted-only Reels capability.

## Rollback

Disable `ENABLE_CONTENT_PLACEMENT` and restart the backend. Keep the additive
column and saved decisions; do not delete records, remove assignments or reset
publication. Regular discovery returns to pre-feature visibility. Disablement
does not remove the independent Shorts feature gates. A schema rollback requires
separate review; it is not necessary for application rollback.

## Validation scope

Completion checks also cover invalid video identifiers and inventory requests
against an unmigrated database. Both reject before placement data can be read
or written. Backups of this final test/documentation update are stored under
`C:\Users\Admin\AppData\Local\Temp\KidsOTT-placement-completion-20261218-150016`.

Controller tests use a mocked database: they verify transaction boundaries,
publication-preserving updates, explicit removal confirmation, assignment
requirements, missing-schema failure, rollback, and invalid inputs. These do not
prove production schema compatibility or end-to-end playback. Production writes,
migrations, deployment, and actual device placement verification are not part of
this handoff. Player engines and experimental geometry are unchanged.

## Completed wiring update ? 18 December 2026

Backup: `D:\KidsOTTPlacementBackup-20261218-152117` (source snapshot and SHA-256 manifest).

Regular discovery now uses the shared SQL predicate in video listing/search,
Home source queries and manually assigned Home rows, library listings, and
assistant recommendations. Video category filtering uses the same video listing
query before count/pagination. Direct video-detail playback remains available
for linked Reels. Public category enumeration contains no video listings.

Reels feed and saved hosted Reels use the Reels placement predicate. Engagement
and hosted comments also reject Regular Only assignments. Existing Shorts gates
and old-client hosted-only capability negotiation remain unchanged.

The migration now also adds nullable `reels.requested_content_placement`.
This stores editorial intent separately from effective visibility. New confirmed
YouTube assignments default to pending Reels Only; hosted assignments default to
Both. Saving a draft never updates video placement. Publishing/activating applies
and clears the pending preference in the publication transaction. Explicit later
placement edits clear any pending preference to prevent it overriding the editor.

Admin assignment displays already assigned records (disabled for duplicate creation),
and loads authoritative Reel IDs/status when placement management is enabled.
Regular Only does not create an assignment. Existing assignments can change
placement through the manager without changing publication or engagement data.

Aiven migration record (applied 18 December 2026 after verified backup):
- Target: database `kidsott_prod_v1` on Aiven MySQL 8.4.
- Backup: `D:\KidsOTTBackups\kidsott_prod_v1_2026-12-18_153530.sql`
- Backup: 175039 bytes; SHA-256 `12EDD48A73D56430E958EE186B91690261595A46454574B6047929660E4F41DB`.
- Added `videos.content_placement`, backfilled linked catalog Reels as `both`,
  added the placement index, and added nullable `reels.requested_content_placement`.
- Post-check: 49 videos; 47 regular, 2 both, 0 reels-only. Both existing linked
  catalog Reels (IDs 1 and 4) verified as `both`.
- `ENABLE_CONTENT_PLACEMENT` was not changed or enabled. Application deployment
  and production feature activation remain pending. Do not rerun this non-idempotent
  migration or its initialization UPDATE.

Validation uses mocked database transactions and SQL/source wiring checks.
An isolated migrated-database/browser acceptance run is still required before
enabling production. No actual production assignment or placement was written.
