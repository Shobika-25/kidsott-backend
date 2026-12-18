const placement = require("../services/content-placement.service");
// KIDSOTT_VIDEO_METADATA_WRITE_V1
// KIDSOTT_VIDEO_METADATA_READ_V1
const db =
  require("../config/db");

function makeSlug(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(
      /[^a-z0-9]+/g,
      "-"
    )
    .replace(
      /^-+|-+$/g,
      ""
    );
}

function parseTags(value) {
  if (
    Array.isArray(value)
  ) {
    return value
      .map(item =>
        String(item).trim()
      )
      .filter(Boolean);
  }

  return [];
}

function supportsYouTubeSource(req) {
  return String(req.query?.catalogVersion || "") === "2" &&
    String(req.query?.includeYouTube || "") === "1";
}

function youtubeSchemaIsEnabled() {
  return process.env.YOUTUBE_CATALOG_SCHEMA_ENABLED === "true";
}

function parseYouTubeId(value) {
  if (typeof value !== "string") return null;
  const input = value.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(input)) return input;
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0] || "";
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com") {
      const id = url.pathname === "/watch"
        ? url.searchParams.get("v") || ""
        : /^\/(?:embed|shorts)\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] || "";
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
  } catch { /* invalid URL */ }
  return null;
}

function parseExtendedVideoFields(body, current = null) {
  const has = key =>
    Object.prototype.hasOwnProperty.call(body, key);

  function readText(key, column, limit) {
    const supplied = has(key);
    const raw = supplied
      ? body[key]
      : current
        ? current[column]
        : null;

    if (raw === null || raw === undefined || raw === "") {
      return { value: null };
    }

    if (typeof raw !== "string") {
      return { error: key + " must be text." };
    }

    const value = raw.trim();

    if (value.length > limit || /[\x00-\x1f\x7f]/.test(value)) {
      return { error: key + " has invalid characters or length." };
    }

    return { value: value || null };
  }

  const type = readText("contentType", "content_type", 20);
  const language = readText("language", "language", 50);
  const landscape = readText(
    "landscapeThumbnailUrl",
    "landscape_thumbnail_url",
    2048
  );
  const portrait = readText(
    "portraitThumbnailUrl",
    "portrait_thumbnail_url",
    2048
  );

  for (const field of [type, language, landscape, portrait]) {
    if (field.error) return { error: field.error };
  }

  if (
    type.value !== null &&
    !["Movie", "Episode", "Short"].includes(type.value)
  ) {
    return { error: "Content type must be Movie, Episode or Short." };
  }

  // KIDSOTT_LOCAL_THUMBNAIL_URL_V1
  // Local generated image URLs are allowed for development only.
  // External artwork still requires HTTPS.
  function isLocalUploadedImageUrl(raw) {
    if (process.env.NODE_ENV === "production") {
      return false;
    }

    const dbHost = String(process.env.DB_HOST || "")
      .trim()
      .toLowerCase();

    if (!["localhost", "127.0.0.1", "::1"].includes(dbHost)) {
      return false;
    }

    const port = String(process.env.PORT || "5000");

    if (
      !/^[0-9]{1,5}$/.test(port) ||
      Number(port) < 1 ||
      Number(port) > 65535
    ) {
      return false;
    }

    try {
      const url = new URL(raw);

      const allowedOrigins = new Set([
        "http://127.0.0.1:" + port,
        "http://localhost:" + port,
        "http://[::1]:" + port
      ]);

      if (
        !allowedOrigins.has(url.origin) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      ) {
        return false;
      }

      return /^\/api\/media\/files\/images\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(jpg|jpeg|png|webp)$/i
        .test(url.pathname);
    } catch {
      return false;
    }
  }

  for (const [name, key, field] of [
    ["Landscape thumbnail", "landscapeThumbnailUrl", landscape],
    ["Portrait thumbnail", "portraitThumbnailUrl", portrait]
  ]) {
    // Existing values are retained when the field is omitted.
    if (field.value === null || !has(key)) {
      continue;
    }

    // KIDSOTT_STEP07G15O_HISTORICAL_COMPAT
    const previousColumn = key === "landscapeThumbnailUrl"
      ? "landscape_thumbnail_url"
      : "portrait_thumbnail_url";

    const previousValue = current?.[previousColumn];

    if (
      typeof previousValue === "string" &&
      previousValue.trim() === field.value
    ) {
      continue;
    }

    let url;

    try {
      url = new URL(field.value);
    } catch {
      return {
        error: name + " must be a valid HTTPS URL or local uploaded image."
      };
    }

    const validHttps =
      url.protocol === "https:" &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password;

    if (!validHttps && !isLocalUploadedImageUrl(field.value)) {
      return {
        error: name + " must be a valid HTTPS URL or local uploaded image."
      };
    }
  }

  const activeRaw = has("isActive")
    ? body.isActive
    : current
      ? current.is_active
      : 1;

  let isActive;

  if (activeRaw === true || activeRaw === 1) {
    isActive = 1;
  } else if (activeRaw === false || activeRaw === 0) {
    isActive = 0;
  } else {
    return { error: "isActive must be a boolean." };
  }

  return {
    values: {
      contentType: type.value,
      language: language.value,
      isActive,
      landscapeThumbnailUrl: landscape.value,
      portraitThumbnailUrl: portrait.value
    }
  };
}

function normalizeVideo(row) {
  let tags = [];

  if (
    Array.isArray(row.tags)
  ) {
    tags = row.tags;
  } else if (
    typeof row.tags === "string"
  ) {
    try {
      tags =
        JSON.parse(
          row.tags
        );
    } catch {
      tags = [];
    }
  }

  return {
    id: Number(row.id),
    title: row.title,
    slug: row.slug,
    description:
      row.description,
    categoryId:
      Number(
        row.categoryId
      ),
    category:
      row.category,
    categorySlug:
      row.categorySlug,
    thumbnailUrl:
  row.thumbnailUrl,

landscapeThumbnailUrl:
  row.landscapeThumbnailUrl,

portraitThumbnailUrl:
  row.portraitThumbnailUrl,

videoUrl:
  row.videoUrl,
    playbackSource: row.playbackSource === "youtube" ? "youtube" : "hosted",
    youtubeVideoId: row.playbackSource === "youtube" ? row.youtubeVideoId : null,
    youtubeReviewed: row.youtubeReviewed === true || Number(row.youtubeReviewed) === 1,
    durationSeconds:
      Number(
        row.durationSeconds ||
        0
      ),
    durationLabel:
      row.durationLabel,
    releaseYear:
      row.releaseYear
        ? Number(
            row.releaseYear
          )
        : null,
    ageRating:
      row.ageRating,
    rating: row.rating == null ? null : Number(row.rating),
    tags,
    status: row.status,
    contentType: row.contentType ?? null,
    language: row.language ?? null,
    isActive: Number(row.isActive) === 1,
    isFeatured:
      Boolean(
        row.isFeatured
      ),
    sortOrder:
      Number(
        row.sortOrder ||
        0
      ),
    createdAt:
      row.createdAt,
    updatedAt:
      row.updatedAt,
  };
}

const hostedVideoSelect = `
  SELECT
    v.id,
    v.title,
    v.slug,
    v.description,

    v.category_id
      AS categoryId,

    c.name
      AS category,

    c.slug
      AS categorySlug,

    v.thumbnail_url
  AS thumbnailUrl,

v.landscape_thumbnail_url
  AS landscapeThumbnailUrl,

v.portrait_thumbnail_url
  AS portraitThumbnailUrl,

v.video_url
  AS videoUrl,

    v.duration_seconds
      AS durationSeconds,

    v.duration_label
      AS durationLabel,

    v.release_year
      AS releaseYear,
    v.rating AS rating,

    v.age_rating
      AS ageRating,

    v.tags,

    v.content_type AS contentType,
    v.language AS language,
    v.is_active AS isActive,
    v.status,

    v.is_featured
      AS isFeatured,

    v.sort_order
      AS sortOrder,

    v.created_at
      AS createdAt,

    v.updated_at
      AS updatedAt

  FROM videos v

  INNER JOIN categories c
    ON c.id = v.category_id
`;

const youtubeVideoSelect = hostedVideoSelect.replace(
  "v.video_url\n  AS videoUrl,",
  "v.video_url\n  AS videoUrl,\n    v.playback_source AS playbackSource,\n    v.youtube_video_id AS youtubeVideoId,\n    v.youtube_reviewed AS youtubeReviewed,",
);

function adminCatalogSelect() {
  return youtubeSchemaIsEnabled() ? youtubeVideoSelect : hostedVideoSelect;
}

async function getVideos(
  req,
  res
) {
  try {
    const page =
      Math.max(
        Number(
          req.query.page || 1
        ),
        1
      );

    const limit =
      Math.min(
        Math.max(
          Number(
            req.query.limit || 20
          ),
          1
        ),
        100
      );

    const offset =
      (page - 1) * limit;

    const category =
      String(
        req.query.category ||
        ""
      ).trim();

    const search =
      String(
        req.query.search ||
        ""
      ).trim();

    const featured =
      String(
        req.query.featured ||
        ""
      ).trim();

    const conditions = [
      placement.regularVideoPredicate("v"),
      "v.status = 'published'",
      "v.is_active = 1",
      "c.is_active = 1",
    ];

    // Preserve pre-migration installations: don't reference source columns
    // unless the schema flag is explicitly enabled. Legacy clients receive
    // hosted content only; upgraded clients opt in to approved YouTube items.
    if (youtubeSchemaIsEnabled()) {
      if (!supportsYouTubeSource(req)) {
        conditions.push("COALESCE(v.playback_source, 'hosted') = 'hosted'");
      } else {
        conditions.push("(v.playback_source = 'hosted' OR (v.playback_source = 'youtube' AND v.youtube_reviewed = 1))");
      }
    }

    const params = [];

    if (category) {
      conditions.push(
        "c.slug = ?"
      );

      params.push(category);
    }

    if (search) {
      conditions.push(
        `(
          v.title LIKE ?
          OR v.description LIKE ?
        )`
      );

      params.push(
        `%${search}%`,
        `%${search}%`
      );
    }

    if (
      featured === "1" ||
      featured === "true"
    ) {
      conditions.push(
        "v.is_featured = 1"
      );
    }

    const where =
      conditions.join(
        " AND "
      );

    const [countRows] =
      await db.query(
        `
          SELECT
            COUNT(*) AS total

          FROM videos v

          INNER JOIN categories c
            ON c.id =
              v.category_id

          WHERE ${where}
        `,
        params
      );

    const publicSelect = supportsYouTubeSource(req) && youtubeSchemaIsEnabled()
      ? youtubeVideoSelect
      : hostedVideoSelect;

    const [rows] =
      await db.query(
        `
          ${publicSelect}

          WHERE ${where}

          ORDER BY
            v.is_featured DESC,
            v.sort_order ASC,
            v.created_at DESC

          LIMIT ?
          OFFSET ?
        `,
        [
          ...params,
          limit,
          offset,
        ]
      );

    const total =
      Number(
        countRows[0].total
      );

    return res.json({
      success: true,

      videos:
        rows.map(
          normalizeVideo
        ),

      pagination: {
        page,
        limit,
        total,

        totalPages:
          Math.ceil(
            total / limit
          ),
      },
    });
  } catch (error) {
    console.error(
      "GET VIDEOS ERROR:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to load videos.",
    });
  }
}

async function getVideoById(
  req,
  res
) {
  try {
    const id =
      Number(req.params.id);

    const publicSelect = supportsYouTubeSource(req) && youtubeSchemaIsEnabled()
      ? youtubeVideoSelect
      : hostedVideoSelect;
    const publicConditions = [
      "v.id = ?",
      "v.status = 'published'",
      "v.is_active = 1",
      "c.is_active = 1",
    ];
    if (youtubeSchemaIsEnabled()) {
      publicConditions.push(supportsYouTubeSource(req)
        ? "(COALESCE(v.playback_source, 'hosted') = 'hosted' OR (v.playback_source = 'youtube' AND v.youtube_reviewed = 1))"
        : "COALESCE(v.playback_source, 'hosted') = 'hosted'");
    }

    const [rows] =
      await db.query(
        `
          ${publicSelect}

          WHERE ${publicConditions.join(" AND ")}

          LIMIT 1
        `,
        [id]
      );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message:
          "Video not found.",
      });
    }

    return res.json({
      success: true,
      video:
        normalizeVideo(
          rows[0]
        ),
    });
  } catch (error) {
    console.error(
      "GET VIDEO ERROR:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to load video.",
    });
  }
}

async function getAdminVideos(
  req,
  res
) {
  try {
    const select = adminCatalogSelect();
    const [rows] =
      await db.query(`
        ${select}

        ORDER BY
          v.created_at DESC
      `);

    return res.json({
      success: true,
      videos:
        rows.map(
          normalizeVideo
        ),
    });
  } catch (error) {
    console.error(
      "ADMIN VIDEOS ERROR:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to load admin videos.",
    });
  }
}

// KIDSOTT_STEP07G9_HOSTED_MEDIA_URL_GUARD_V1
// Refuse NEW localhost media values when saving into a hosted catalog.
// Local MySQL and pre-existing records remain unchanged.
function rejectsHostedLoopbackMediaInput(body, current = null) {
  const dbHost = String(process.env.DB_HOST || "").trim().toLowerCase();
  const localDatabase = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(dbHost);
  const hostedDatabase = process.env.NODE_ENV === "production" || (Boolean(dbHost) && !localDatabase);
  if (!hostedDatabase || !body || typeof body !== "object") return false;
  const keys = ["thumbnailUrl", "videoUrl", "landscapeThumbnailUrl", "portraitThumbnailUrl",
    "landscape_thumbnail_url", "portrait_thumbnail_url"];
  const historicalColumns = {
    thumbnailUrl: "thumbnail_url",
    videoUrl: "video_url",
    landscapeThumbnailUrl: "landscape_thumbnail_url",
    portraitThumbnailUrl: "portrait_thumbnail_url",
    landscape_thumbnail_url: "landscape_thumbnail_url",
    portrait_thumbnail_url: "portrait_thumbnail_url",
  };

  return keys.some((key) => {
    if (!Object.prototype.hasOwnProperty.call(body, key) || typeof body[key] !== "string") return false;
    const previousValue = current?.[historicalColumns[key]];

    if (
      typeof previousValue === "string" &&
      previousValue.trim() === body[key].trim()
    ) {
      return false;
    }

    try {
      const url = new URL(body[key].trim());
      const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
      return hostname === "localhost" || hostname === "localhost." || hostname === "::1" ||
        hostname === "0.0.0.0" || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(hostname);
    } catch { return false; }
  });
}
async function createVideo(
  req,
  res
) {
  try {
    if (req.body?.playbackSource === "youtube") {
      if (!youtubeSchemaIsEnabled()) {
        return res.status(503).json({
          success: false,
          message: "YouTube catalog setup is not enabled yet.",
        });
      }
      if (req.body.status && req.body.status !== "draft") {
        return res.status(403).json({ success: false, message: "YouTube entries must be created as drafts." });
      }
      const youtubeVideoId = parseYouTubeId(req.body.youtubeVideoId);
      if (!youtubeVideoId) {
        return res.status(400).json({ success: false, message: "Enter a valid YouTube video ID or URL." });
      }
      const title = String(req.body.title || "").trim();
      if (req.body.status === "published") {
        return res.status(403).json({ success: false, message: "YouTube entries are created as drafts and require separate editorial approval." });
      }
      const categoryId = Number(req.body.categoryId);
      if (title.length < 2 || title.length > 150 || !Number.isSafeInteger(categoryId) || categoryId < 1) {
        return res.status(400).json({ success: false, message: "A valid title and category are required." });
      }
      const [categories] = await db.query("SELECT id FROM categories WHERE id = ? LIMIT 1", [categoryId]);
      if (!categories.length) return res.status(400).json({ success: false, message: "Selected category does not exist." });

      const description = String(req.body.description || "").trim();
      const thumbnailUrl = String(req.body.thumbnailUrl || "").trim();
      const durationSeconds = Math.max(Number(req.body.durationSeconds || 0), 0);
      const releaseYear = req.body.releaseYear ? Number(req.body.releaseYear) : null;
      const tags = parseTags(req.body.tags);
      const slug = makeSlug(req.body.slug || `${title}-${Date.now()}`);
      const parsedMetadata = parseExtendedVideoFields(req.body);
      if (parsedMetadata.error) return res.status(400).json({ success: false, message: parsedMetadata.error });
      const ext = parsedMetadata.values;
      const [result] = await db.query(`
        INSERT INTO videos (
          title, slug, description, category_id, thumbnail_url, video_url,
          duration_seconds, duration_label, release_year, age_rating, tags,
          status, is_featured, sort_order, created_by, content_type, language,
          is_active, landscape_thumbnail_url, portrait_thumbnail_url,
          playback_source, youtube_video_id, youtube_reviewed
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'draft', 0, 0, ?, ?, ?, 0, ?, ?, 'youtube', ?, 0)
      `, [
        title, slug, description || null, categoryId, thumbnailUrl || null,
        durationSeconds, String(req.body.durationLabel || "").trim() || null,
        releaseYear, String(req.body.ageRating || "").trim() || null,
        JSON.stringify(tags), req.user.id, ext.contentType,
        ext.language, ext.landscapeThumbnailUrl,
        ext.portraitThumbnailUrl, youtubeVideoId,
      ]);
      return res.status(201).json({ success: true, message: "YouTube video saved as an unpublished draft for review.", videoId: Number(result.insertId) });
    }

    if (Object.prototype.hasOwnProperty.call(req.body || {}, "playbackSource") ||
        Object.prototype.hasOwnProperty.call(req.body || {}, "youtubeVideoId")) {
      return res.status(400).json({ success: false, message: "Hosted video writes cannot change playback source." });
    }
    const title =
      String(
        req.body.title || ""
      ).trim();

    const categoryId =
      Number(
        req.body.categoryId
      );

    if (
      !title ||
      !categoryId
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Title and category are required.",
      });
    }

    const slug =
      makeSlug(
        req.body.slug ||
        `${title}-${Date.now()}`
      );

    const description =
      String(
        req.body.description ||
        ""
      ).trim();

    const thumbnailUrl =
      String(
        req.body.thumbnailUrl ||
        ""
      ).trim();

    const videoUrl =
      String(
        req.body.videoUrl ||
        ""
      ).trim();

    const durationSeconds =
      Math.max(
        Number(
          req.body.durationSeconds ||
          0
        ),
        0
      );

    const durationLabel =
      String(
        req.body.durationLabel ||
        ""
      ).trim();

    const releaseYear =
      req.body.releaseYear
        ? Number(
            req.body.releaseYear
          )
        : null;

    const ageRating =
      String(
        req.body.ageRating ||
        ""
      ).trim();

    const tags =
      parseTags(
        req.body.tags
      );

    const status =
      req.body.status ===
      "published"
        ? "published"
        : "draft";

    const isFeatured =
      req.body.isFeatured
        ? 1
        : 0;

    const sortOrder =
      Number(
        req.body.sortOrder ||
        0
      );

    const parsedMetadata = parseExtendedVideoFields(req.body);

    if (parsedMetadata.error) {

      return res.status(400).json({

        success: false,

        message: parsedMetadata.error

      });

    }

    const extended = parsedMetadata.values;
    // KIDSOTT_STEP07G9_HOSTED_MEDIA_URL_WRITE_CHECK
    if (rejectsHostedLoopbackMediaInput(req.body)) {
      return res.status(400).json({
        success: false,
        message: "Localhost media URLs cannot be saved to the hosted KidsOTT catalog. Use verified HTTPS media URLs.",
      });
    }

    const [categories] =
      await db.query(
        `
          SELECT id
          FROM categories
          WHERE id = ?
          LIMIT 1
        `,
        [categoryId]
      );

    if (!categories.length) {
      return res.status(400).json({
        success: false,
        message:
          "Selected category does not exist.",
      });
    }

    const [result] =
      await db.query(
        `
          INSERT INTO videos (
            title,
            slug,
            description,
            category_id,
            thumbnail_url,
            video_url,
            duration_seconds,
            duration_label,
            release_year,
            age_rating,
            tags,
            status,
            is_featured,
            sort_order,
            created_by,
            content_type,
            language,
            is_active,
            landscape_thumbnail_url,
            portrait_thumbnail_url
          )
          VALUES (
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?
          )
        `,
        [
          title,
          slug,
          description || null,
          categoryId,
          thumbnailUrl || null,
          videoUrl || null,
          durationSeconds,
          durationLabel || null,
          releaseYear,
          ageRating || null,
          JSON.stringify(tags),
          status,
          isFeatured,
          sortOrder,
          req.user.id,
          extended.contentType,
          extended.language,
          extended.isActive,
          extended.landscapeThumbnailUrl,
          extended.portraitThumbnailUrl,
        ]
      );

    return res.status(201).json({
      success: true,
      message:
        "Video created successfully.",

      videoId:
        Number(
          result.insertId
        ),
    });
  } catch (error) {
    if (
      error.code ===
      "ER_DUP_ENTRY"
    ) {
      return res.status(409).json({
        success: false,
        message:
          "Video slug already exists.",
      });
    }

    console.error(
      "CREATE VIDEO ERROR:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to create video.",
    });
  }
}

async function updateVideo(
  req,
  res
) {
  try {
    if (!youtubeSchemaIsEnabled() && (req.body?.playbackSource === "youtube" || req.body?.youtubeVideoId)) {
      return res.status(503).json({ success: false, message: "YouTube catalog setup is not enabled yet." });
    }
    const id =
      Number(req.params.id);

    const [rows] =
      await db.query(
        `
          SELECT *
          FROM videos
          WHERE id = ?
          LIMIT 1
        `,
        [id]
      );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message:
          "Video not found.",
      });
    }

    const current =
      rows[0];
    if (current.playback_source === "youtube" && !youtubeSchemaIsEnabled()) {
      return res.status(503).json({ success: false, message: "YouTube catalog setup is not enabled yet." });
    }
    if (req.body?.playbackSource === "youtube" || Object.prototype.hasOwnProperty.call(req.body || {}, "youtubeVideoId")) {
      return res.status(400).json({ success: false, message: "Use the YouTube draft creation flow; playback source cannot be changed by editing." });
    }
    if (current.playback_source === "youtube") {
      return res.status(403).json({ success: false, message: "YouTube records cannot be edited through the hosted-video endpoint. Use the separate review or approval action." });
    }
    const parsedMetadata = parseExtendedVideoFields(req.body, current);
    if (parsedMetadata.error) {
      return res.status(400).json({
        success: false, message: parsedMetadata.error
      });
    }
    const extended = parsedMetadata.values;
    // KIDSOTT_STEP07G9_HOSTED_MEDIA_URL_WRITE_CHECK
    if (rejectsHostedLoopbackMediaInput(req.body, current)) {
      return res.status(400).json({
        success: false,
        message: "Localhost media URLs cannot be saved to the hosted KidsOTT catalog. Use verified HTTPS media URLs.",
      });
    }

    const title =
      req.body.title !==
      undefined
        ? String(
            req.body.title
          ).trim()
        : current.title;

    const slug =
      req.body.slug !==
      undefined
        ? makeSlug(
            req.body.slug
          )
        : current.slug;

    const categoryId =
      req.body.categoryId !==
      undefined
        ? Number(
            req.body.categoryId
          )
        : current.category_id;

    const description =
      req.body.description !==
      undefined
        ? String(
            req.body.description
          ).trim()
        : current.description;

    const thumbnailUrl =
      req.body.thumbnailUrl !==
      undefined
        ? String(
            req.body.thumbnailUrl
          ).trim()
        : current.thumbnail_url;

    const videoUrl =
      req.body.videoUrl !==
      undefined
        ? String(
            req.body.videoUrl
          ).trim()
        : current.video_url;

    const durationSeconds =
      req.body.durationSeconds !==
      undefined
        ? Math.max(
            Number(
              req.body.durationSeconds
            ),
            0
          )
        : current.duration_seconds;

    const durationLabel =
      req.body.durationLabel !==
      undefined
        ? String(
            req.body.durationLabel
          ).trim()
        : current.duration_label;

    const releaseYear =
      req.body.releaseYear !==
      undefined
        ? (
            req.body.releaseYear
              ? Number(
                  req.body.releaseYear
                )
              : null
          )
        : current.release_year;

    const ageRating =
      req.body.ageRating !==
      undefined
        ? String(
            req.body.ageRating
          ).trim()
        : current.age_rating;

    const tags =
      req.body.tags !==
      undefined
        ? parseTags(
            req.body.tags
          )
        : (
            typeof current.tags ===
            "string"
              ? JSON.parse(
                  current.tags
                )
              : current.tags
          );

    const status =
      req.body.status !==
      undefined
        ? (
            req.body.status ===
            "published"
              ? "published"
              : "draft"
          )
        : current.status;

    const isFeatured =
      req.body.isFeatured !==
      undefined
        ? (
            req.body.isFeatured
              ? 1
              : 0
          )
        : current.is_featured;

    const sortOrder =
      req.body.sortOrder !==
      undefined
        ? Number(
            req.body.sortOrder
          )
        : current.sort_order;

    await db.query(
      `
        UPDATE videos
        SET
          title = ?,
          slug = ?,
          description = ?,
          category_id = ?,
          thumbnail_url = ?,
          video_url = ?,
          duration_seconds = ?,
          duration_label = ?,
          release_year = ?,
          age_rating = ?,
          tags = ?,
          status = ?,
          is_featured = ?,
          sort_order = ?,
          content_type = ?,
          language = ?,
          is_active = ?,
          landscape_thumbnail_url = ?,
          portrait_thumbnail_url = ?
        WHERE id = ?
      `,
      [
        title,
        slug,
        description || null,
        categoryId,
        thumbnailUrl || null,
        videoUrl || null,
        durationSeconds,
        durationLabel || null,
        releaseYear,
        ageRating || null,
        JSON.stringify(
          tags || []
        ),
        status,
        isFeatured,
        sortOrder,
        extended.contentType,
        extended.language,
        extended.isActive,
        extended.landscapeThumbnailUrl,
        extended.portraitThumbnailUrl,
        id,
      ]
    );

    return res.json({
      success: true,
      message:
        "Video updated successfully.",
    });
  } catch (error) {
    console.error(
      "UPDATE VIDEO ERROR:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to update video.",
    });
  }
}

async function approveYouTubeVideo(req, res) {
  if (!youtubeSchemaIsEnabled()) {
    return res.status(503).json({ success: false, message: "YouTube catalog setup is not enabled yet." });
  }

  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ success: false, message: "Invalid video ID." });
  }
  if (req.body?.confirmEditorialApproval !== true) {
    return res.status(400).json({ success: false, message: "Explicit editorial approval confirmation is required." });
  }

  let connection;
  try {
    connection = await db.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query(
      "SELECT id, playback_source, youtube_video_id, status, is_active, youtube_reviewed FROM videos WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!rows.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Video not found." });
    }

    const video = rows[0];
    if (video.playback_source !== "youtube") {
      await connection.rollback();
      return res.status(400).json({ success: false, message: "This approval action is only for YouTube videos." });
    }
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(video.youtube_video_id || ""))) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: "The YouTube video ID is invalid." });
    }
    if (video.status !== "draft" || Number(video.is_active) !== 0) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: "Only inactive YouTube drafts can be approved." });
    }

    const [metadata] = await connection.query(
      "SELECT title, category_id FROM videos WHERE id = ?",
      [id],
    );
    if (!String(metadata[0]?.title || "").trim() || !Number.isSafeInteger(Number(metadata[0]?.category_id))) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: "Complete required title and category metadata before approval." });
    }
    const [categories] = await connection.query(
      "SELECT id FROM categories WHERE id = ? AND is_active = 1 LIMIT 1",
      [metadata[0].category_id],
    );
    if (!categories.length) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: "Activate the category before approving this YouTube video." });
    }

    await connection.query(
      "UPDATE videos SET youtube_reviewed = 1, youtube_reviewed_by = ?, youtube_reviewed_at = CURRENT_TIMESTAMP, status = 'published', is_active = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      [req.user.id, id],
    );
    await connection.commit();
    return res.json({
      success: true,
      video: {
        id,
        playbackSource: "youtube",
        youtubeVideoId: video.youtube_video_id,
        status: "published",
        isActive: true,
        youtubeReviewed: true,
        youtubeReviewedBy: Number(req.user.id),
      },
    });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    console.error("YOUTUBE APPROVAL ERROR:", error);
    return res.status(500).json({ success: false, message: "Unable to approve YouTube video." });
  } finally {
    connection?.release();
  }
}

async function revokeYouTubeApproval(req, res) {
  if (!youtubeSchemaIsEnabled()) {
    return res.status(503).json({ success: false, message: "YouTube catalog setup is not enabled yet." });
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ success: false, message: "Invalid video ID." });
  }
  try {
    const [result] = await db.query(
      "UPDATE videos SET status = 'draft', is_active = 0, youtube_reviewed = 0, youtube_reviewed_by = NULL, youtube_reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND playback_source = 'youtube' AND youtube_reviewed = 1",
      [id],
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: "Reviewed YouTube video not found." });
    }
    return res.json({ success: true, id, status: "draft", isActive: false, youtubeReviewed: false });
  } catch (error) {
    console.error("YOUTUBE REVIEW REVOKE ERROR:", error);
    return res.status(500).json({ success: false, message: "Unable to revoke YouTube approval." });
  }
}

// Update metadata/artwork for an unpublished YouTube draft only. Source,
// visibility, publication and review fields are intentionally not editable here.
async function updateYouTubeDraftMetadata(req, res) {
  try {
    if (!youtubeSchemaIsEnabled()) {
      return res.status(503).json({ success: false, message: "YouTube catalog setup is not enabled yet." });
    }

    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ success: false, message: "Invalid video ID." });
    }

    const allowed = new Set([
      "title", "description", "categoryId", "thumbnailUrl",
      "landscapeThumbnailUrl", "portraitThumbnailUrl", "durationSeconds",
      "durationLabel", "releaseYear", "ageRating", "tags", "contentType", "language",
    ]);
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    if (Object.keys(body).some((key) => !allowed.has(key))) {
      return res.status(400).json({ success: false, message: "Only YouTube draft metadata and artwork can be updated." });
    }

    const [rows] = await db.query(
      "SELECT * FROM videos WHERE id = ? AND playback_source = 'youtube' AND status = 'draft' AND is_active = 0 LIMIT 1",
      [id],
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: "Unpublished YouTube draft not found." });
    }
    const current = rows[0];
    const parsed = parseExtendedVideoFields(body, current);
    if (parsed.error) return res.status(400).json({ success: false, message: parsed.error });
    if (rejectsHostedLoopbackMediaInput(body, current)) {
      return res.status(400).json({ success: false, message: "Localhost artwork URLs cannot be saved to the hosted catalog." });
    }

    const textField = (key, column, max) => {
      if (body[key] === undefined) return current[column] ?? null;
      if (typeof body[key] !== "string") throw new Error(`${key} must be text.`);
      const value = body[key].trim();
      if (value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new Error(`${key} has invalid length or characters.`);
      return value || null;
    };
    const httpsUrlField = (key, column) => {
      const value = textField(key, column, 2048);
      if (!value) return value;
      let url;
      try { url = new URL(value); } catch { throw new Error(`${key} must be an HTTPS URL.`); }
      if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
        throw new Error(`${key} must be an HTTPS URL.`);
      }
      return value;
    };

    const title = textField("title", "title", 150);
    const description = textField("description", "description", 5000);
    const categoryId = body.categoryId === undefined ? Number(current.category_id) : Number(body.categoryId);
    if (!title || !Number.isSafeInteger(categoryId) || categoryId < 1) {
      return res.status(400).json({ success: false, message: "A valid title and category are required." });
    }
    const [categories] = await db.query("SELECT id FROM categories WHERE id = ? AND is_active = 1 LIMIT 1", [categoryId]);
    if (!categories.length) return res.status(400).json({ success: false, message: "Select an active category." });

    const thumbnailUrl = httpsUrlField("thumbnailUrl", "thumbnail_url");
    const landscapeThumbnailUrl = httpsUrlField("landscapeThumbnailUrl", "landscape_thumbnail_url");
    const portraitThumbnailUrl = httpsUrlField("portraitThumbnailUrl", "portrait_thumbnail_url");
    const durationSeconds = body.durationSeconds === undefined ? Number(current.duration_seconds || 0) : Number(body.durationSeconds);
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0 || durationSeconds > 86400) {
      return res.status(400).json({ success: false, message: "Duration is invalid." });
    }
    const releaseYear = body.releaseYear === undefined ? current.release_year : (body.releaseYear === null || body.releaseYear === "" ? null : Number(body.releaseYear));
    if (releaseYear !== null && (!Number.isSafeInteger(releaseYear) || releaseYear < 1900 || releaseYear > new Date().getFullYear() + 1)) {
      return res.status(400).json({ success: false, message: "Release year is invalid." });
    }
    const ageRating = textField("ageRating", "age_rating", 20);
    const durationLabel = textField("durationLabel", "duration_label", 30);
    const tags = body.tags === undefined ? (typeof current.tags === "string" ? JSON.parse(current.tags) : current.tags || []) : parseTags(body.tags);
    if (!Array.isArray(tags) || tags.length > 20 || tags.some((tag) => typeof tag !== "string" || tag.length > 60)) {
      return res.status(400).json({ success: false, message: "Tags must be at most 20 text values." });
    }

    const slug = makeSlug(title);
    await db.query(`
      UPDATE videos SET title = ?, slug = ?, description = ?, category_id = ?, thumbnail_url = ?,
        duration_seconds = ?, duration_label = ?, release_year = ?, age_rating = ?, tags = ?,
        content_type = ?, language = ?, landscape_thumbnail_url = ?, portrait_thumbnail_url = ?,
        youtube_reviewed = 0, youtube_reviewed_by = NULL, youtube_reviewed_at = NULL
      WHERE id = ? AND playback_source = 'youtube' AND status = 'draft' AND is_active = 0
    `, [title, slug, description, categoryId, thumbnailUrl, durationSeconds, durationLabel,
      releaseYear, ageRating, JSON.stringify(tags), parsed.values.contentType, parsed.values.language,
      landscapeThumbnailUrl, portraitThumbnailUrl, id]);

    return res.json({ success: true, message: "YouTube draft metadata updated.", videoId: id, youtubeReviewed: false, status: "draft", isActive: false });
  } catch (error) {
    if (error instanceof Error && /must be text|must be an HTTPS URL|invalid length|invalid duration|durationLabel/.test(error.message)) {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error("UPDATE YOUTUBE DRAFT METADATA ERROR:", error);
    return res.status(500).json({ success: false, message: "Unable to update YouTube draft metadata." });
  }
}

async function deleteVideo(
  req,
  res
) {
  try {
    const id =
      Number(req.params.id);

    const [result] =
      await db.query(
        `
          DELETE FROM videos
          WHERE id = ?
        `,
        [id]
      );

    if (
      result.affectedRows === 0
    ) {
      return res.status(404).json({
        success: false,
        message:
          "Video not found.",
      });
    }

    return res.json({
      success: true,
      message:
        "Video deleted successfully.",
    });
  } catch (error) {
    console.error(
      "DELETE VIDEO ERROR:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to delete video.",
    });
  }
}

module.exports = {
  getVideos,
  getVideoById,
  getAdminVideos,
  createVideo,
  updateVideo,
  updateYouTubeDraftMetadata,
  deleteVideo,
  parseYouTubeId,
  approveYouTubeVideo,
  revokeYouTubeApproval,
};
