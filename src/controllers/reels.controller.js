"use strict";

// KIDSOTT_REELS_READ_API_V1
// Read-only metadata endpoints.
// Playback authorization will be integrated separately.

const db = require("../config/db");
const placement = require("../services/content-placement.service");
const shorts = require("../services/reels-shorts.service");

function parsePagination(query) {
  const rawPage = query.page === undefined
    ? "1" : query.page;

  const rawLimit = query.limit === undefined
    ? "20" : query.limit;

  if (
    typeof rawPage !== "string" ||
    typeof rawLimit !== "string" ||
    !/^[1-9][0-9]{0,5}$/.test(rawPage) ||
    !/^[1-9][0-9]{0,2}$/.test(rawLimit)
  ) {
    return null;
  }

  const page = Number(rawPage);
  const limit = Number(rawLimit);

  if (limit > 50) {
    return null;
  }

  return {
    page,
    limit,
    offset: (page - 1) * limit
  };
}

const joins = `
  FROM reels r

  LEFT JOIN videos v
    ON r.source_type = 'catalog'
   AND v.id = r.video_id

  LEFT JOIN categories c
    ON c.id = CASE
      WHEN r.source_type = 'catalog'
        THEN v.category_id
      ELSE r.category_id
    END
`;

const fields = `
  r.id,
  r.source_type AS sourceType,
  r.video_id AS videoId,

  CASE
    WHEN r.source_type = 'catalog'
      THEN v.title
    ELSE r.title
  END AS title,

  CASE
    WHEN r.source_type = 'catalog'
      THEN v.description
    ELSE r.description
  END AS description,

  c.id AS categoryId,
  c.name AS category,

  CASE
    WHEN r.source_type = 'catalog'
      THEN COALESCE(
        v.portrait_thumbnail_url,
        v.thumbnail_url
      )
    ELSE r.thumbnail_url
  END AS thumbnailUrl,

  CASE
    WHEN r.source_type = 'catalog'
      THEN v.duration_seconds
    ELSE r.duration_seconds
  END AS durationSeconds,

  CASE
    WHEN r.source_type = 'catalog'
      THEN v.age_rating
    ELSE r.age_rating
  END AS ageRating,

  r.status,
  r.is_active AS isActive,
  r.sort_order AS sortOrder,
  r.created_at AS createdAt
`;

const eligible = (schema, mixed) => `
  r.status = 'published'
  AND r.is_active = 1
  AND c.is_active = 1
  AND (
    (
      r.source_type = 'catalog'
      AND ${placement.reelPlacementPredicate('v')}
      AND v.status = 'published'
      AND v.is_active = 1
      AND ((v.video_url IS NOT NULL AND CHAR_LENGTH(TRIM(v.video_url)) > 0
        ${schema ? "AND COALESCE(v.playback_source, 'hosted') = 'hosted'" : ""})
        ${mixed ? `OR (${shorts.eligibleYouTube})` : ""})
    )
    OR
    (
      r.source_type = 'upload'
      AND r.video_url IS NOT NULL
      AND CHAR_LENGTH(TRIM(r.video_url)) > 0
    )
  )
`;

function mapReel(row) {
  return {
    id: String(row.id),
    sourceType: row.sourceType,
    videoId: row.videoId == null
      ? null : String(row.videoId),
    title: row.title || "",
    description: row.description || "",
    categoryId: row.categoryId == null
      ? null : String(row.categoryId),
    category: row.category || "",
    thumbnailUrl: row.thumbnailUrl || null,
    durationSeconds: Number(row.durationSeconds || 0),
    ageRating: row.ageRating || null,
    status: row.status,
    isActive: Number(row.isActive) === 1,
    sortOrder: Number(row.sortOrder),
    createdAt: row.createdAt,
    ...(row.playbackSource ? { playbackSource: row.playbackSource, youtubeVideoId: row.youtubeVideoId || null } : {}),
    ...(Object.prototype.hasOwnProperty.call(row, "videoUrl")
      ? { videoUrl: row.videoUrl || null }
      : {})
  };
}

function failure(res, error) {
  console.error(
    "REELS_READ_ERROR:",
    error.code || error.message
  );

  return res.status(500).json({
    success: false,
    message: "Unable to load reels."
  });
}

async function getPublishedReels(req, res) {
  const pagination = parsePagination(req.query);

  if (!pagination) {
    return res.status(400).json({
      success: false,
      message: "Invalid page or limit."
    });
  }

  try {
    const mixed = shorts.wantsShorts(req.query);
    const schema = shorts.catalogSchemaEnabled();
    const filter = eligible(schema, mixed);
    const [rows] = await db.query(
      `SELECT ${fields},
        ${mixed ? `${shorts.providerFields},` : ""}
        /* KIDSOTT_REELS_PUBLIC_VIDEO_SOURCE_06EE: eligible public feed only */
        CASE ${mixed ? "WHEN r.source_type = 'catalog' AND v.playback_source = 'youtube' THEN NULL" : ""}
             WHEN r.source_type = 'catalog' THEN v.video_url
             ELSE r.video_url END AS videoUrl
        ${joins}
        WHERE ${filter}
       ORDER BY r.sort_order ASC, r.id DESC
       LIMIT ? OFFSET ?`,
      [pagination.limit, pagination.offset]
    );

    const [[totalRow]] = await db.query(
      `SELECT COUNT(*) AS total
       ${joins}
       WHERE ${filter}`
    );

    return res.json({
      success: true,
      data: rows.map(mapReel),
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total: Number(totalRow.total)
      }
    });
  } catch (error) {
    return failure(res, error);
  }
}

async function getAdminReels(req, res) {
  const pagination = parsePagination(req.query);

  if (!pagination) {
    return res.status(400).json({
      success: false,
      message: "Invalid page or limit."
    });
  }

  try {
    const [rows] = await db.query(
      `SELECT ${fields},
         ${shorts.catalogSchemaEnabled() ? `${shorts.providerFields},` : ""}
         -- KIDSOTT_REELS_ADMIN_VIDEO_SOURCE_V1
         CASE
           WHEN r.source_type = 'catalog'
             THEN v.video_url
           ELSE r.video_url
         END AS videoUrl
       ${joins}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT ? OFFSET ?`,
      [pagination.limit, pagination.offset]
    );

    const [[totalRow]] = await db.query(
      "SELECT COUNT(*) AS total FROM reels"
    );

    return res.json({
      success: true,
      data: rows.map(mapReel),
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total: Number(totalRow.total)
      }
    });
  } catch (error) {
    return failure(res, error);
  }
}

// KIDSOTT_REELS_CATALOG_DRAFT_V1

async function createCatalogDraftReel(req, res) {
  const body = req.body;

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    !Object.prototype.hasOwnProperty.call(body, "videoId")
  ) {
    return res.status(400).json({
      success: false,
      message: "A valid videoId is required."
    });
  }

  const rawId = body.videoId;

  if (
    (typeof rawId !== "string" && typeof rawId !== "number") ||
    (typeof rawId === "number" && !Number.isSafeInteger(rawId))
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid video ID."
    });
  }

  const videoId = String(rawId);

  if (
    !/^[1-9][0-9]*$/.test(videoId) ||
    videoId.length > 20 ||
    BigInt(videoId) > 18446744073709551615n
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid video ID."
    });
  }

  try {
    const [videos] = await db.query(
      `
      SELECT
        v.id,
        v.status,
        v.is_active AS isActive,
        v.video_url AS videoUrl,
        ${shorts.catalogSchemaEnabled() ? `${shorts.catalogFields},` : ""}
        c.is_active AS categoryActive
      FROM videos v
      LEFT JOIN categories c
        ON c.id = v.category_id
      WHERE v.id = ?
      LIMIT 1
      `,
      [videoId]
    );

    if (videos.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Catalog video not found."
      });
    }

    const video = videos[0];

    const eligibility = placement.catalogReelEligibility({
      ...video, is_active: video.isActive, category_is_active: video.categoryActive,
      playback_source: video.playbackSource, youtube_video_id: video.youtubeVideoId,
      youtube_reviewed: video.youtubeReviewed, video_url: video.videoUrl,
    }, { confirmedYouTubeShort: body.confirmYouTubeShort === true });
    if (!eligibility.eligible) return res.status(422).json({ success: false, code: eligibility.code, message: eligibility.message });
    if (video.playbackSource === "youtube" && !shorts.shortWritesEnabled()) {
      return res.status(409).json({ success: false, code: "SHORTS_MANAGEMENT_DISABLED", message: "YouTube Shorts management is disabled on this backend. Enable the existing Shorts schema and management flags." });
    }
    const [assigned] = await db.query("SELECT id, status FROM reels WHERE video_id = ? AND source_type = 'catalog' LIMIT 1", [videoId]);
    if (assigned.length) return res.status(409).json({ success: false, code: "REEL_ALREADY_ASSIGNED", message: `Already assigned to Reel #${assigned[0].id} (${assigned[0].status}). Update its placement instead.`, reelId: String(assigned[0].id), reelStatus: assigned[0].status });

    let requestedPlacement = null;
    if (placement.enabled()) {
      requestedPlacement = body.contentPlacement ?? (video.playbackSource === "youtube" ? "reels" : "both");
      if (!["regular", "reels", "both"].includes(requestedPlacement)) return res.status(400).json({ success: false, code: "PLACEMENT_INVALID", message: "Choose Regular Only, Reels Only or Both." });
      if (requestedPlacement === "regular") return res.status(422).json({ success: false, code: "REGULAR_ONLY_NO_ASSIGNMENT", message: "Regular Only does not require a Reel assignment. Use content placement management instead." });
      const [columns] = await db.query("SHOW COLUMNS FROM reels LIKE 'requested_content_placement'");
      if (!columns.length) return res.status(503).json({ success: false, code: "PLACEMENT_SCHEMA_REQUIRED", message: "Apply the reviewed placement migration before assigning placement." });
    }
    const [result] = await db.query(
      `INSERT INTO reels (source_type, video_id, status, is_active, sort_order${placement.enabled() ? ", requested_content_placement" : ""})
       VALUES ('catalog', ?, 'draft', 0, 0${placement.enabled() ? ", ?" : ""})`,
      placement.enabled() ? [videoId, requestedPlacement] : [videoId]
    );

    return res.status(201).json({
      success: true,
      message: "Catalog reel draft created.",
      data: {
        id: String(result.insertId),
        sourceType: "catalog",
        videoId,
        status: "draft",
        isActive: false
      }
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        code: "REEL_ALREADY_ASSIGNED",
        message: "This video is already linked to Reels. Refresh the assignment inventory to edit its placement."
      });
    }

    if (
      error.code === "ER_NO_REFERENCED_ROW_2" ||
      error.code === "ER_NO_REFERENCED_ROW"
    ) {
      return res.status(409).json({
        success: false,
        message: "The referenced video is no longer available."
      });
    }

    console.error(
      "REELS_CATALOG_CREATE_ERROR:",
      error.code || error.message
    );

    return res.status(500).json({
      success: false,
      message: "Unable to create catalog reel draft."
    });
  }
}

// KIDSOTT_REELS_ACTIONS_API_05F_V1
// Admin-only, exact hosted-Aiven connection, explicitly enabled in local dev.
function reelsManagementEnabled() {
  const approvedHost = "kids-ott-zr253907-90e3.d.aivencloud.com";
  const actual = (db.pool || db)?.config?.connectionConfig;
  return String(process.env.DB_HOST || "").trim().toLowerCase() === approvedHost &&
    actual && actual.host === approvedHost &&
    Number(actual.port) === 20541 &&
    actual.database === "kidsott_prod_v1" &&
    Boolean(actual.ssl) && actual.ssl.rejectUnauthorized !== false;
}
function reelMutationId(value) {
  if (!/^[1-9][0-9]*$/.test(String(value || ""))) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
function reelMutationError(res, error) {
  console.error("REELS_ADMIN_MUTATION_ERROR:", error.code || "unknown");
  return res.status(500).json({ success: false, message: "Unable to update Reel." });
}
async function reelRowForUpdate(conn, id) {
  const [rows] = await conn.query(
    `SELECT id, source_type AS sourceType, video_id AS videoId,
      video_url AS videoUrl, category_id AS categoryId,
      status, is_active AS isActive, sort_order AS sortOrder
     FROM reels WHERE id = ? FOR UPDATE`, [id]
  );
  return rows[0] || null;
}
async function eligibleForPublication(conn, reel, overrideCategory) {
  if (reel.sourceType === "catalog") {
    const [rows] = await conn.query(
      `SELECT v.status, v.is_active AS isActive, v.video_url AS videoUrl,
         ${shorts.catalogSchemaEnabled() ? `${shorts.catalogFields},` : ""}
         c.is_active AS categoryActive
       FROM videos v INNER JOIN categories c ON c.id = v.category_id
       WHERE v.id = ? LIMIT 1`, [reel.videoId]
    );
    const v = rows[0];
    return shorts.catalogPlayable(v, shorts.shortWritesEnabled());
  }
  if (reel.sourceType !== "upload") return false;
  const categoryId = overrideCategory || reel.categoryId;
  const [categories] = await conn.query(
    "SELECT id FROM categories WHERE id = ? AND is_active = 1 LIMIT 1",
    [categoryId]
  );
  if (categories.length !== 1) return false;
  const match = String(reel.videoUrl || "").match(
    /^\/api\/media\/files\/videos\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.mp4)$/i
  );
  if (!match) return false;
  const uploads = require("./reels-upload.controller");
  if (typeof uploads.verifyPrivateMp4ForPublication !== "function") return false;
  return Boolean(await uploads.verifyPrivateMp4ForPublication(match[1]));
}
async function updateAdminReel(req, res) {
  if (!reelsManagementEnabled()) return res.status(404).json({ success: false, message: "Unavailable." });
  const id = reelMutationId(req.params.id);
  const input = req.body;
  if (!id || !input || typeof input !== "object" || Array.isArray(input)) {
    return res.status(400).json({ success: false, message: "Invalid Reel update." });
  }
  let conn, transaction = false;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction(); transaction = true;
    const reel = await reelRowForUpdate(conn, id);
    if (!reel) return res.status(404).json({ success: false, message: "Reel not found." });
    const catalog = reel.sourceType === "catalog";
    // Optional cover is editable only for uploaded Reels. Keep the existing
    // strict five-field metadata contract when no cover is supplied.
    const hasCoverUpdate = !catalog &&
      Object.prototype.hasOwnProperty.call(input, "thumbnailUrl");
    const allowed = catalog ? ["sortOrder"] :
      ["title", "description", "categoryId", "ageRating", "sortOrder",
        ...(hasCoverUpdate ? ["thumbnailUrl"] : [])];
    if (Object.keys(input).length !== allowed.length ||
        Object.keys(input).some(key => !allowed.includes(key))) {
      return res.status(400).json({ success: false, message: "Unexpected or missing editable fields." });
    }
    const sortOrder = Number(input.sortOrder);
    if (!Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 1000000) {
      return res.status(400).json({ success: false, message: "Invalid sort order." });
    }
    if (catalog) {
      await conn.query(
        "UPDATE reels SET sort_order = ? WHERE id = ? AND source_type = 'catalog'",
        [sortOrder, id]
      );
    } else {
      const title = input.title, description = input.description;
      const categoryId = reelMutationId(input.categoryId);
      const rating = input.ageRating;
      if (typeof title !== "string" || title.trim().length < 2 || title.trim().length > 100 ||
          typeof description !== "string" || description.length > 500 ||
          !categoryId || !["3+", "7+", "13+"].includes(rating)) {
        return res.status(400).json({ success: false, message: "Invalid Reel metadata." });
      }
      const [categories] = await conn.query(
        "SELECT id FROM categories WHERE id = ? AND is_active = 1 LIMIT 1",
        [categoryId]
      );
      if (categories.length !== 1) {
        return res.status(422).json({ success: false, message: "Choose an active category." });
      }
      if (reel.status === "published" && Number(reel.isActive) === 1 &&
          !await eligibleForPublication(conn, reel, categoryId)) {
        return res.status(422).json({ success: false, message: "Published Reel is no longer eligible." });
      }
      // Do not accept arbitrary remote URLs, Supabase signed links, or
      // unpublished file paths as Reel covers. Use the existing backend route.
      let normalizedCoverUrl = null;
      if (hasCoverUpdate) {
        const value = input.thumbnailUrl;
        const origin = "https://kidsott-backend.onrender.com";
        const relative = typeof value === "string" && value.startsWith(origin + "/")
          ? value.slice(origin.length) : value;
        if (typeof relative !== "string" ||
            !/^\/api\/media\/files\/images\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:jpg|jpeg|png|webp)$/i.test(relative)) {
          return res.status(400).json({ success: false, message: "Invalid Reel cover image URL." });
        }
        normalizedCoverUrl = origin + relative;
      }
      await conn.query(
        `UPDATE reels SET title = ?, description = ?, category_id = ?,
         age_rating = ?, sort_order = ? WHERE id = ? AND source_type = 'upload'`,
        [title.trim(), description.trim(), categoryId, rating, sortOrder, id]
      );
      if (hasCoverUpdate) {
        await conn.query(
          "UPDATE reels SET thumbnail_url = ? WHERE id = ? AND source_type = 'upload'",
          [normalizedCoverUrl, id]
        );
      }
    }
    await conn.commit(); transaction = false;
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, data: { id: String(id), status: reel.status,
      isActive: Number(reel.isActive) === 1 } });
  } catch (error) { return reelMutationError(res, error); }
  finally {
    if (conn) {
      if (transaction) await conn.rollback().catch(() => {});
      conn.release();
    }
  }
}
async function changeReelVisibility(req, res) {
  if (!reelsManagementEnabled()) return res.status(404).json({ success: false, message: "Unavailable." });
  const id = reelMutationId(req.params.id);
  const body = req.body;
  if (!id || !body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== 1 || typeof body.action !== "string" ||
      !["publish", "unpublish", "activate", "deactivate"].includes(body.action)) {
    return res.status(400).json({ success: false, message: "Invalid visibility action." });
  }
  let conn, transaction = false;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction(); transaction = true;
    const reel = await reelRowForUpdate(conn, id);
    if (!reel) return res.status(404).json({ success: false, message: "Reel not found." });
    const action = body.action;
    if ((action === "publish" && reel.status !== "draft") ||
        (action === "activate" && (reel.status !== "published" || Number(reel.isActive) === 1)) ||
        (action === "deactivate" && (reel.status !== "published" || Number(reel.isActive) !== 1)) ||
        (action === "unpublish" && reel.status !== "published")) {
      return res.status(409).json({ success: false, message: "Reel state changed. Refresh and retry." });
    }
    if ((action === "publish" || action === "activate") &&
        !await eligibleForPublication(conn, reel)) {
      return res.status(422).json({ success: false,
        message: "Reel cannot become public: catalog, category or private MP4 is not eligible." });
    }
    const status = action === "unpublish" ? "draft" : "published";
    const active = action === "publish" || action === "activate" ? 1 : 0;
    await conn.query(
      "UPDATE reels SET status = ?, is_active = ? WHERE id = ?",
      [status, active, id]
    );
    if (placement.enabled() && reel.sourceType === "catalog" && active === 1) {
      const [preferences] = await conn.query("SELECT requested_content_placement FROM reels WHERE id = ?", [id]);
      const requested = preferences[0]?.requested_content_placement;
      if (["reels", "both"].includes(requested)) {
        await conn.query("UPDATE videos SET content_placement = ? WHERE id = ?", [requested, reel.videoId]);
        await conn.query("UPDATE reels SET requested_content_placement = NULL WHERE id = ?", [id]);
      }
    }
    await conn.commit(); transaction = false;
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, data: { id: String(id), status, isActive: active === 1 } });
  } catch (error) { return reelMutationError(res, error); }
  finally {
    if (conn) {
      if (transaction) await conn.rollback().catch(() => {});
      conn.release();
    }
  }
}
module.exports = {
  getPublishedReels,
  getAdminReels,
  updateAdminReel,
  changeReelVisibility,
  createCatalogDraftReel
};