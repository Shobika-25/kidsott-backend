const test = require('node:test');
const assert = require('node:assert/strict');

const dbPath = require.resolve('../src/config/db');
const calls = [];
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  query: async (sql, args) => {
    calls.push({ sql, args });
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 1 }]];
    return [[{ id: 1, sourceType: 'catalog', isActive: 1, sortOrder: 0,
      ...(sql.includes('AS playbackSource')
        ? { playbackSource: 'youtube', youtubeVideoId: '0KiLtZ7umv0', videoUrl: null }
        : { videoUrl: 'https://media.example/reel.mp4' }),
    }]];
  },
} };
const { getPublishedReels } = require('../src/controllers/reels.controller');
const { catalogPlayable } = require('../src/services/reels-shorts.service');

test('feed requires both opt-ins and uses the same eligibility for pagination and count', async () => {
  const env = process.env;
  try {
    for (const [schema, enabled, requested, mixed] of [
      ['false', 'true', 'hosted,youtube', false],
      ['true', 'false', 'hosted,youtube', false],
      ['true', 'true', undefined, false],
      ['true', 'true', 'hosted,youtube', true],
    ]) {
      process.env = { ...env, YOUTUBE_CATALOG_SCHEMA_ENABLED: schema, ENABLE_YOUTUBE_SHORTS_REELS: enabled };
      calls.length = 0;
      let body;
      await getPublishedReels({ query: { playbackSources: requested, page: '2', limit: '10' } }, {
        json(value) { body = value; return value; },
        status(code) { assert.fail(`Unexpected HTTP status: ${code}`); },
      });
      assert.equal(body.success, true);
      assert.equal(body.data[0].playbackSource, mixed ? 'youtube' : undefined);
      assert.deepEqual(calls[0].args, [10, 10]);
      const clauses = calls.map(({ sql }) => sql.split('WHERE ')[1].split('ORDER BY')[0].trim());
      assert.equal(clauses[0], clauses[1]);
      assert.equal(clauses[0].includes('v.youtube_reviewed = 1'), mixed);
      assert.equal(clauses[0].includes('v.playback_source'), schema === 'true');
    }
  } finally { process.env = env; }
});

test('editorial eligibility rejects malformed, unreviewed and unavailable catalog Shorts', () => {
  const short = { status: 'published', isActive: 1, categoryActive: 1,
    playbackSource: 'youtube', youtubeVideoId: '0KiLtZ7umv0', youtubeReviewed: 1 };
  assert.equal(catalogPlayable(short, true), true);
  assert.equal(catalogPlayable(short, false), false);
  for (const patch of [{ youtubeVideoId: 'bad' }, { youtubeReviewed: 0 },
    { isActive: 0 }, { categoryActive: 0 }, { status: 'draft' }]) {
    assert.equal(catalogPlayable({ ...short, ...patch }, true), false);
  }
  assert.equal(catalogPlayable({ ...short, playbackSource: 'hosted', videoUrl: 'https://media.example/reel.mp4' }, false), true);
});