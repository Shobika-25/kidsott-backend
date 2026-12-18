const test = require('node:test');
const assert = require('node:assert/strict');
const dbPath = require.resolve('../src/config/db');
let queries = [];
let assigned = false;
let video = { id: 613, status: 'published', isActive: 1, categoryActive: 1,
  playbackSource: 'youtube', youtubeVideoId: '0KiLtZ7umv0', youtubeReviewed: 1 };
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  async query(sql, args) {
    queries.push({ sql, args });
    if (sql.includes('FROM videos v')) return [[video]];
    if (sql.startsWith('SELECT id, status FROM reels')) return [assigned ? [{ id: 4, status: 'published' }] : []];
    if (sql.startsWith('SHOW COLUMNS')) return [[{ Field: 'requested_content_placement' }]];
    if (sql.startsWith('INSERT INTO reels')) return [{ insertId: 9 }];
    throw new Error('Unexpected query: ' + sql);
  },
} };
const { createCatalogDraftReel } = require('../src/controllers/reels.controller');
async function create(body = {}) {
  queries = [];
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  await createCatalogDraftReel({ body: { videoId: '613', confirmYouTubeShort: true, ...body } }, response);
  return response;
}
test('Short draft defaults to pending Reels Only without changing catalog visibility', async () => {
  const previous = { ...process.env };
  Object.assign(process.env, { ENABLE_CONTENT_PLACEMENT: 'true', YOUTUBE_CATALOG_SCHEMA_ENABLED: 'true', ENABLE_YOUTUBE_SHORTS_REELS: 'true', ENABLE_YOUTUBE_SHORTS_REELS_ADMIN: 'true' });
  try {
    let result = await create();
    assert.equal(result.statusCode, 201);
    assert.deepEqual(queries.find(q => q.sql.startsWith('INSERT')).args, ['613', 'reels']);
    assert.ok(!queries.some(q => q.sql.startsWith('UPDATE videos')));
    result = await create({ contentPlacement: 'both' });
    assert.equal(result.statusCode, 201);
    assert.deepEqual(queries.find(q => q.sql.startsWith('INSERT')).args, ['613', 'both']);
    result = await create({ contentPlacement: 'regular' });
    assert.equal(result.body.code, 'REGULAR_ONLY_NO_ASSIGNMENT');
    assert.ok(!queries.some(q => q.sql.startsWith('INSERT')));
    assigned = true;
    result = await create();
    assert.equal(result.body.code, 'REEL_ALREADY_ASSIGNED');
    assert.equal(result.body.reelId, '4');
    assert.ok(!queries.some(q => q.sql.startsWith('INSERT')));
    assigned = false;
    video = { ...video, youtubeReviewed: 0 };
    result = await create();
    assert.equal(result.body.code, 'YOUTUBE_REVIEW_REQUIRED');
  } finally { process.env = previous; }
});