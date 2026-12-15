const db = require('../config/db');
const { snapshot, mergeMetadata, nextSnapshot } = require('./youtube-metadata-merge.service');
const { automaticPublication, repairMissing } = require('./youtube-sync-policy.service');

const API = 'https://www.googleapis.com/youtube/v3';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function enabled() {
  return process.env.YOUTUBE_SYNC_ENABLED === 'true' && Boolean(process.env.YOUTUBE_API_KEY);
}

function configuration() {
  const intervalMinutes = Number(process.env.YOUTUBE_SYNC_INTERVAL_MINUTES || 5);
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < 5 || intervalMinutes > 1440) {
    throw new Error('YOUTUBE_SYNC_INTERVAL_MINUTES must be an integer between 5 and 1440.');
  }
  if (process.env.YOUTUBE_SYNC_ENABLED === 'true' && !String(process.env.YOUTUBE_API_KEY || '').trim()) {
    throw new Error('YOUTUBE_API_KEY is required when YouTube sync is enabled.');
  }
  return { intervalMinutes };
}

function parseTags(value) {
  if (Array.isArray(value)) return value;
  try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed : []; }
  catch { return []; }
}

function parseDuration(value) {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(value || ''));
  if (!match) return null;
  const seconds = Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

function bestThumbnail(thumbnails) {
  return thumbnails?.maxres?.url || thumbnails?.standard?.url || thumbnails?.high?.url || thumbnails?.medium?.url || thumbnails?.default?.url || null;
}

function normalizeVideoMetadata(video, defaults = {}) {
  const id = video?.id;
  const snippet = video?.snippet || {};
  const durationSeconds = parseDuration(video?.contentDetails?.duration);
  const publishedAt = new Date(snippet.publishedAt || '');
  const thumbnailUrl = bestThumbnail(snippet.thumbnails);
  if (!VIDEO_ID.test(String(id || '')) || typeof snippet.title !== 'string' || !snippet.title.trim() ||
    snippet.title.trim().length > 200 || String(snippet.description || '').length > 20000 ||
    !durationSeconds || !Number.isFinite(publishedAt.getTime()) || publishedAt.getUTCFullYear() < 1900 || !thumbnailUrl) return null;
  return {
    youtubeVideoId: id,
    title: snippet.title.trim(),
    description: String(snippet.description || ''),
    durationSeconds,
    releaseYear: publishedAt.getUTCFullYear(),
    thumbnailUrl,
    publishedAt: publishedAt.toISOString(),
    tags: Array.isArray(defaults.tags) ? defaults.tags.filter(x => typeof x === 'string').slice(0, 20).map(x => x.slice(0, 50)) : [],
    language: String(defaults.language || 'Tamil').slice(0, 50),
    contentType: ['Movie', 'Episode', 'Short'].includes(defaults.contentType) ? defaults.contentType : 'Episode',
    ageRating: String(defaults.ageRating || 'All Ages').slice(0, 30),
  };
}

function parseChannelInput(value) {
  const input = String(value || '').trim();
  if (/^UC[A-Za-z0-9_-]{22}$/.test(input)) return { id: input };
  const handle = input.match(/^@([A-Za-z0-9._-]{3,30})$/);
  if (handle) return { handle: handle[1] };
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname.toLowerCase())) return null;
    const match = url.pathname.match(/^\/@([A-Za-z0-9._-]{3,30})\/?$/);
    if (match) return { handle: match[1] };
    const channel = url.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{22})\/?$/);
    return channel ? { id: channel[1] } : null;
  } catch { return null; }
}

async function youtube(path, params) {
  const url = new URL(`${API}/${path}`);
  for (const [key, value] of Object.entries(params)) if (value != null) url.searchParams.set(key, String(value));
  url.searchParams.set('key', process.env.YOUTUBE_API_KEY);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response;
    try { response = await fetch(url, { signal: AbortSignal.timeout(12000) }); }
    catch {
      if (attempt < 2) { await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt)); continue; }
      throw Object.assign(new Error('YouTube metadata request timed out or could not connect.'), { statusCode: 502 });
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      await response.text().catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
      continue;
    }
    if (!response.ok) {
      const error = new Error(`YouTube metadata request failed (${response.status}). Check API access and quota.`);
      error.statusCode = 502;
      throw error;
    }
    const body = await response.json().catch(() => null);
    if (!body || !Array.isArray(body.items)) {
      throw Object.assign(new Error('YouTube returned an invalid metadata response; scan progress was not advanced.'), { statusCode: 502 });
    }
    return body;
  }
}

async function resolveChannel(input) {
  if (!enabled()) throw new Error('YouTube channel sync is disabled or API key is not configured.');
  const parsed = parseChannelInput(input);
  if (!parsed) throw new Error('Enter a valid YouTube channel ID, @handle, or HTTPS channel URL.');
  const result = await youtube('channels', { part: 'snippet,contentDetails', ...(parsed.id ? { id: parsed.id } : { forHandle: parsed.handle }) });
  const item = result.items?.[0];
  if (!item?.id || !item.contentDetails?.relatedPlaylists?.uploads) throw new Error('YouTube channel was not found or has no uploads playlist.');
  return {
    channelId: item.id,
    channelName: String(item.snippet?.title || '').slice(0, 200),
    channelHandle: item.snippet?.customUrl ? String(item.snippet.customUrl).replace(/^@/, '').slice(0, 100) : null,
    channelThumbnailUrl: item.snippet?.thumbnails?.default?.url || null,
    uploadsPlaylistId: item.contentDetails.relatedPlaylists.uploads,
  };
}

async function addChannel({ input, categoryId, language = 'Tamil', contentType = 'Episode', ageRating = 'All Ages', tags = [] }) {
  const channel = await resolveChannel(input);
  const category = Number(categoryId);
  if (!Number.isSafeInteger(category) || category < 1) throw new Error('Select a valid default category.');
  const [categories] = await db.query('SELECT id FROM categories WHERE id = ? AND is_active = 1 LIMIT 1', [category]);
  if (!categories.length) throw new Error('Default category must be active.');
  const safeTags = Array.isArray(tags) ? tags.filter(x => typeof x === 'string').slice(0, 20).map(x => x.slice(0, 50)) : [];
  const [result] = await db.query(`INSERT INTO youtube_channel_configs
    (channel_id, channel_name, channel_handle, channel_thumbnail_url, uploads_playlist_id, default_category_id, default_language, default_content_type, default_age_rating, default_tags, enabled)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    ON DUPLICATE KEY UPDATE channel_name=VALUES(channel_name), channel_handle=VALUES(channel_handle), channel_thumbnail_url=VALUES(channel_thumbnail_url), uploads_playlist_id=VALUES(uploads_playlist_id), default_category_id=VALUES(default_category_id), default_language=VALUES(default_language), default_content_type=VALUES(default_content_type), default_age_rating=VALUES(default_age_rating), default_tags=VALUES(default_tags)`,
  [channel.channelId, channel.channelName, channel.channelHandle, channel.channelThumbnailUrl, channel.uploadsPlaylistId, category, String(language).slice(0, 50), ['Movie','Episode','Short'].includes(contentType) ? contentType : 'Episode', String(ageRating).slice(0, 30), JSON.stringify(safeTags)]);
  return { ...channel, id: result.insertId || null, enabled: false };
}

async function listChannels() {
  if (!enabled()) throw new Error('YouTube channel sync is disabled or API key is not configured.');
  const [rows] = await db.query(`SELECT c.id, c.channel_id AS channelId, c.channel_name AS channelName,
    c.channel_handle AS channelHandle, c.channel_thumbnail_url AS channelThumbnailUrl,
    c.uploads_playlist_id AS uploadsPlaylistId, c.default_category_id AS defaultCategoryId,
    c.default_language AS defaultLanguage, c.default_content_type AS defaultContentType,
    c.default_age_rating AS defaultAgeRating, c.enabled, c.publishing_mode AS publishingMode, c.last_attempt_at AS lastAttemptAt,
    c.last_success_at AS lastSuccessAt, c.last_error AS lastError,
    COUNT(s.youtube_video_id) AS importedVideos,
    SUM(CASE WHEN v.status='published' AND v.is_active=1 THEN 1 ELSE 0 END) AS publishedVideos,
    SUM(CASE WHEN v.status='draft' THEN 1 ELSE 0 END) AS pendingVideos,
    SUM(CASE WHEN s.availability_status='unavailable' THEN 1 ELSE 0 END) AS unavailableVideos
    FROM youtube_channel_configs c LEFT JOIN youtube_channel_video_sync s ON s.channel_config_id=c.id
    LEFT JOIN videos v ON v.id=s.video_id GROUP BY c.id ORDER BY c.created_at DESC`);
  return rows;
}

async function syncChannel(id, options = {}) {
  if (!enabled()) throw new Error('YouTube channel sync is disabled or API key is not configured.');
  if (process.env.YOUTUBE_CATALOG_SCHEMA_ENABLED !== 'true') throw new Error('YouTube catalog schema is not enabled.');
  id = Number(id);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid channel ID.');
  const connection = await db.getConnection();
  const lockName = 'kidsott-youtube-channel-sync';
  let locked = false;
  try {
  const [[lock]] = await connection.query('SELECT GET_LOCK(?, 0) AS acquired', [lockName]);
  locked = Number(lock.acquired) === 1;
  if (!locked) throw new Error('Another channel synchronization is running. Retry later.');
   return await syncChannelOnConnection(connection, id, options);
  } finally {
    if (locked) await connection.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
    connection.release();
  }
}

async function syncChannelOnConnection(db, id, options = {}) {
  const [channels] = await db.query('SELECT * FROM youtube_channel_configs WHERE id=? AND enabled=1 LIMIT 1', [id]);
  if (!channels.length) throw new Error('Channel is missing or automatic sync is disabled. Enable the channel before syncing.');
  const channel = channels[0];
  await db.query('UPDATE youtube_channel_configs SET last_attempt_at=CURRENT_TIMESTAMP, last_error=NULL WHERE id=?', [id]);
  try {
    // Always inspect only the latest ten playlist positions, never older pages.
    const items = await youtube('playlistItems', { part: 'snippet,contentDetails', playlistId: channel.uploads_playlist_id, maxResults: 10 });
    const ids = [...new Set(items.items.slice(0, 10).map(x => x.contentDetails?.videoId).filter(x => VIDEO_ID.test(String(x || ''))))];
    const [categories] = await db.query('SELECT id FROM categories WHERE id=? AND is_active=1 LIMIT 1', [channel.default_category_id]);
    const mayPublish = automaticPublication(channel) && categories.length > 0;
    let imported = 0; let skipped = 0; let updated = 0;
    for (let offset = 0; offset < ids.length; offset += 50) {
      const records = await youtube('videos', { part: 'snippet,contentDetails,status', id: ids.slice(offset, offset + 50).join(',') });
      // A missing ID is confirmed in a second successful API request. Failed
      // requests never change availability, and older playlist pages are not read.
      const missing = ids.filter(value => !records.items.some(video => video.id === value));
      if (missing.length) {
        const confirmation = await youtube('videos', { part: 'snippet,contentDetails,status', id: missing.join(',') });
        for (const value of missing) {
          if (confirmation.items.some(video => video.id === value)) continue;
          await setAvailability(db, value, false);
        }
      }
      for (const video of records.items || []) {
        if (!ids.includes(video.id)) continue;
        const idValue = video.id;
        const metadata = normalizeVideoMetadata(video, {
          tags: parseTags(channel.default_tags),
          language: channel.default_language,
          contentType: channel.default_content_type,
          ageRating: channel.default_age_rating,
        });
        const durationSeconds = metadata?.durationSeconds;
        const published = new Date(video.snippet?.publishedAt || '');
        const thumbnail = metadata?.thumbnailUrl;
        if (video.snippet?.channelId === channel.channel_id && video.status?.privacyStatus && (video.status.privacyStatus !== 'public' || video.status.embeddable === false)) {
          await setAvailability(db, idValue, false);
          skipped += 1;
          continue;
        }
        if (!VIDEO_ID.test(idValue || '') || video.snippet?.channelId !== channel.channel_id ||
          video.status?.privacyStatus !== 'public' || video.status?.embeddable !== true || !metadata ||
          (video.snippet?.liveBroadcastContent && video.snippet.liveBroadcastContent !== 'none') || !durationSeconds ||
          !Number.isFinite(published.getTime())) { skipped += 1; continue; }
        await setAvailability(db, idValue, true);
        const existing = await db.query('SELECT video_id, source_snapshot FROM youtube_channel_video_sync WHERE youtube_video_id=? LIMIT 1', [idValue]);
        if (existing[0].length) {
          // Published entries require editorial re-review rather than silently
          // replacing previously approved content. Refresh inactive drafts only.
          await db.beginTransaction();
          try {
            const [current] = await db.query("SELECT * FROM videos WHERE id=? AND status='draft' AND is_active=0 FOR UPDATE", [existing[0][0].video_id]);
            if (current.length) {
              const updates = options.repair === true && !existing[0][0].source_snapshot
                ? repairMissing(current[0], metadata)
                : mergeMetadata(current[0], existing[0][0].source_snapshot, metadata);
              const columns = Object.keys(updates);
              if (columns.length) {
                await db.query(`UPDATE videos SET ${columns.map(column => `${column}=?`).join(', ')}, youtube_reviewed=0, youtube_reviewed_by=NULL, youtube_reviewed_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?`, [...Object.values(updates), current[0].id]);
                updated += 1;
              }
              await db.query('UPDATE youtube_channel_video_sync SET source_snapshot=?, last_synced_at=CURRENT_TIMESTAMP WHERE youtube_video_id=?', [JSON.stringify(nextSnapshot(current[0], existing[0][0].source_snapshot, metadata)), idValue]);
            }
            await db.commit();
          } catch (error) { await db.rollback(); throw error; }
          skipped += 1;
          continue;
        }
        const title = metadata.title;
        if (title.length < 2) { skipped += 1; continue; }
        const slug = `yt-${Buffer.from(idValue).toString('hex')}`;
        const tags = metadata.tags;
        await db.beginTransaction();
        try {
        const [manual] = await db.query("SELECT id FROM videos WHERE playback_source='youtube' AND BINARY youtube_video_id=BINARY ? LIMIT 1 FOR UPDATE", [idValue]);
        if (manual.length) {
          await db.query(`INSERT INTO youtube_channel_video_sync (youtube_video_id, channel_config_id, video_id, last_synced_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)`, [idValue, id, manual[0].id]);
          // Explicit repair can fill missing legacy draft fields, never replace
          // valid manually supplied values or change publication intent.
          if (options.repair === true) {
            const [legacy] = await db.query("SELECT * FROM videos WHERE id=? AND status='draft' AND is_active=0 FOR UPDATE", [manual[0].id]);
            if (legacy.length) {
              const updates = repairMissing(legacy[0], metadata);
              const columns = Object.keys(updates);
              if (columns.length) {
                await db.query(`UPDATE videos SET ${columns.map(column => `${column}=?`).join(', ')}, youtube_reviewed=0, youtube_reviewed_by=NULL, youtube_reviewed_at=NULL WHERE id=?`, [...Object.values(updates), manual[0].id]);
                updated += 1;
              }
            }
          }
          await db.commit();
          skipped += 1;
          continue;
        }
        const [created] = await db.query(`INSERT INTO videos
          (title, slug, description, category_id, thumbnail_url, video_url, duration_seconds, duration_label,
           release_year, age_rating, tags, status, is_featured, sort_order, content_type, language,
           is_active, landscape_thumbnail_url, portrait_thumbnail_url, playback_source, youtube_video_id, youtube_reviewed, created_by)
          VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, 'draft', 0, 0, ?, ?, 0, ?, ?, 'youtube', ?, 0, NULL)`,
        [title, slug, metadata.description, channel.default_category_id,
          thumbnail, durationSeconds, metadata.releaseYear, metadata.ageRating, JSON.stringify(tags),
          metadata.contentType, metadata.language, thumbnail, thumbnail, idValue]);
        await db.query(`INSERT INTO youtube_channel_video_sync (youtube_video_id, channel_config_id, video_id, youtube_published_at, last_synced_at, availability_status, source_snapshot)
          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, 'available', ?)`, [idValue, id, created.insertId, published.toISOString().slice(0, 19).replace('T', ' '), JSON.stringify(snapshot(metadata))]);
        // Only newly inserted records can be auto-published. Existing drafts,
        // manually linked entries and intentionally unpublished content never are.
        if (mayPublish) {
          await db.query(`UPDATE videos SET status='published', is_active=1, youtube_reviewed=1,
            youtube_reviewed_by=?, youtube_reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='draft'`,
          [channel.publishing_approved_by, created.insertId]);
        }
        await db.commit();
        } catch (error) { await db.rollback(); throw error; }
        imported += 1;
      }
    }
    // Recheck existing imports independently of discovery. This never imports
    // older uploads; oldest checks first ensure bounded eventual reconciliation.
    const [tracked] = await db.query(`SELECT youtube_video_id FROM youtube_channel_video_sync
      WHERE channel_config_id=? ORDER BY COALESCE(last_synced_at,created_at) ASC LIMIT 50`, [id]);
    const trackedIds = Array.isArray(tracked) ? tracked.map(row => row.youtube_video_id)
      .filter(value => VIDEO_ID.test(String(value || '')) && !ids.includes(value)) : [];
    if (trackedIds.length) {
      const response = await youtube('videos', { part: 'snippet,contentDetails,status', id: trackedIds.join(',') });
      const absent = trackedIds.filter(value => !response.items.some(video => video.id === value));
      const confirmation = absent.length ? await youtube('videos', { part: 'status', id: absent.join(',') }) : { items: [] };
      for (const value of trackedIds) {
        const video = response.items.find(item => item.id === value) || confirmation.items.find(item => item.id === value);
        if (!video) await setAvailability(db, value, false);
        else if (video.status?.privacyStatus === 'public' && video.status?.embeddable === true) await setAvailability(db, value, true);
        else if (video.status?.privacyStatus && (video.status.privacyStatus !== 'public' || video.status.embeddable === false)) await setAvailability(db, value, false);
      }
    }
    await db.query('UPDATE youtube_channel_configs SET last_success_at=CURRENT_TIMESTAMP, last_error=NULL, next_page_token=? WHERE id=?', [null, id]);
    return { discovered: ids.length, imported, updated, skipped, nextPageToken: null };
  } catch (error) {
    await db.query('UPDATE youtube_channel_configs SET last_error=? WHERE id=?', [String(error.message || 'Sync failed').slice(0, 500), id]);
    throw error;
  }
}

async function setAvailability(connection, youtubeId, available) {
  await connection.beginTransaction();
  try {
    const [rows] = await connection.query(`SELECT s.video_id, s.disabled_by_sync, v.status, v.is_active
      FROM youtube_channel_video_sync s JOIN videos v ON v.id=s.video_id
      WHERE s.youtube_video_id=? FOR UPDATE`, [youtubeId]);
    if (rows.length) {
      const row = rows[0];
      if (!available && Number(row.is_active) === 1) {
        await connection.query('UPDATE videos SET is_active=0 WHERE id=?', [row.video_id]);
        await connection.query('UPDATE youtube_channel_video_sync SET disabled_by_sync=1 WHERE youtube_video_id=?', [youtubeId]);
      } else if (available && Number(row.disabled_by_sync) === 1 && row.status === 'published') {
        await connection.query('UPDATE videos SET is_active=1 WHERE id=? AND youtube_reviewed=1', [row.video_id]);
      }
      await connection.query(`UPDATE youtube_channel_video_sync SET availability_status=?,
        disabled_by_sync=IF(?=1,0,disabled_by_sync), last_synced_at=CURRENT_TIMESTAMP WHERE youtube_video_id=?`,
      [available ? 'available' : 'unavailable', available ? 1 : 0, youtubeId]);
    }
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; }
}

async function setPublishingMode(id, mode, adminId, confirmed) {
  if (!['review', 'automatic'].includes(mode) || !Number.isSafeInteger(Number(id)) || Number(id) < 1 ||
    !Number.isSafeInteger(Number(adminId)) || Number(adminId) < 1 || (mode === 'automatic' && confirmed !== true)) {
    throw Object.assign(new Error('Valid channel, administrator and explicit editorial confirmation are required.'), { statusCode: 400 });
  }
  const [result] = await db.query(`UPDATE youtube_channel_configs SET publishing_mode=?,
    publishing_approved_by=?, publishing_approved_at=IF(?='automatic',CURRENT_TIMESTAMP,NULL) WHERE id=?`,
  [mode, mode === 'automatic' ? adminId : null, mode, id]);
  if (!result.affectedRows) throw Object.assign(new Error('Channel not found.'), { statusCode: 404 });
}

async function runDueChannels() {
  if (!enabled()) return { processed: 0 };
  const config = configuration();
  const [channels] = await db.query(`SELECT id FROM youtube_channel_configs WHERE enabled=1
    AND (last_attempt_at IS NULL OR last_attempt_at < DATE_SUB(NOW(), INTERVAL ? MINUTE))
    ORDER BY COALESCE(last_attempt_at,created_at) ASC LIMIT 10`, [config.intervalMinutes]);
  let processed = 0;
  for (const channel of channels) {
    try { await syncChannel(channel.id); processed += 1; }
    catch { /* Per-channel status records the failure without exposing provider URLs. */ }
  }
  return { processed };
}

async function setChannelEnabled(id, value) {
  id = Number(id);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid channel ID.');
  const [result] = await db.query('UPDATE youtube_channel_configs SET enabled=? WHERE id=?', [value ? 1 : 0, id]);
  if (!result.affectedRows) throw new Error('Channel configuration not found.');
}

// Latest ten uploads per channel/tick; advisory locking prevents overlap.
function startScheduler() {
  let config;
  try { config = configuration(); }
  catch (error) { console.error('[youtube-sync]', error.message); return () => {}; }
  if (!enabled() || process.env.YOUTUBE_SYNC_SCHEDULER_ENABLED !== 'true') return () => {};
  let running = false;
  let stopped = false;
  async function tick() {
    if (running || stopped || !enabled()) return;
    running = true;
    try {
      const [channels] = await db.query(`SELECT id FROM youtube_channel_configs
        WHERE enabled=1 AND (last_attempt_at IS NULL OR last_attempt_at < DATE_SUB(NOW(), INTERVAL ? MINUTE))
        ORDER BY COALESCE(last_attempt_at, created_at) ASC LIMIT 10`, [config.intervalMinutes]);
      for (const channel of channels) {
        if (stopped) break;
        try { await syncChannel(channel.id); }
        catch { console.warn('[youtube-sync] Channel batch failed; review channel status in Admin.'); }
      }
    } catch { console.warn('[youtube-sync] Scheduler unavailable; check schema and configuration.'); }
    finally { running = false; }
  }
  const timer = setInterval(() => { void tick(); }, 60000);
  timer.unref();
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}

module.exports = { enabled, configuration, parseTags, startScheduler, parseChannelInput, parseDuration, bestThumbnail, normalizeVideoMetadata, resolveChannel, addChannel, listChannels, syncChannel, setChannelEnabled, setPublishingMode, runDueChannels, setAvailability };