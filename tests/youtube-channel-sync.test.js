const test = require('node:test');
const assert = require('node:assert/strict');
// Stub the pool before loading the service: these tests must never contact MySQL.
const dbPath = require.resolve('../src/config/db');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  query: async () => { throw new Error('Unexpected database access'); },
} };
const service = require('../src/services/youtube-channel-sync.service');

test('JSON tags handle mysql JSON arrays and malformed legacy values', () => {
  assert.deepEqual(service.parseTags(['Tamil']), ['Tamil']);
  assert.deepEqual(service.parseTags('["Tamil"]'), ['Tamil']);
  assert.deepEqual(service.parseTags('broken'), []);
});

test('scheduler configuration validates interval and missing credentials', () => {
  const saved = { ...process.env };
  const keys = ['YOUTUBE_SYNC_ENABLED', 'YOUTUBE_API_KEY', 'YOUTUBE_SYNC_INTERVAL_MINUTES'];
  try {
    process.env.YOUTUBE_SYNC_ENABLED = 'true';
    process.env.YOUTUBE_SYNC_INTERVAL_MINUTES = '5';
    delete process.env.YOUTUBE_API_KEY;
    assert.throws(() => service.configuration(), /API_KEY/);
    process.env.YOUTUBE_API_KEY = 'synthetic';
    process.env.YOUTUBE_SYNC_INTERVAL_MINUTES = '0';
    assert.throws(() => service.configuration(), /between 5 and 1440/);
    process.env.YOUTUBE_SYNC_INTERVAL_MINUTES = '5';
    assert.equal(service.configuration().intervalMinutes, 5);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});

test('channel inputs accept IDs, handles and official HTTPS URLs only', () => {
  assert.deepEqual(service.parseChannelInput('@JollyVaaSee'), { handle: 'JollyVaaSee' });
  assert.deepEqual(service.parseChannelInput('https://www.youtube.com/@JollyVaaSee'), { handle: 'JollyVaaSee' });
  assert.deepEqual(service.parseChannelInput('UC483kZ3q7169wPuUXaAsk-A'), { id: 'UC483kZ3q7169wPuUXaAsk-A' });
  for (const input of ['https://youtube.com.evil.test/@hello', 'http://youtube.com/@hello', 'https://user@youtube.com/@hello', 'https://youtube.com:444/@hello']) {
    assert.equal(service.parseChannelInput(input), null);
  }
});

test('ISO durations preserve exact seconds and reject missing/zero durations', () => {
  for (const [input, expected] of [['PT45S', 45], ['PT3M30S', 210], ['PT5M', 300], ['PT1H15M', 4500]]) {
    assert.equal(service.parseDuration(input), expected);
  }
  for (const input of ['', 'PT', 'PT0S', 'garbage']) assert.equal(service.parseDuration(input), null);
});

test('metadata preserves Tamil and emojis, selects artwork and publication year', () => {
  const metadata = service.normalizeVideoMetadata({ id: '0KiLtZ7umv0', snippet: {
    title: 'தமிழ் பாடல் 🌈', description: 'வணக்கம் குழந்தைகளே!', publishedAt: '2026-12-10T10:30:00Z',
    thumbnails: { high: { url: 'https://i.ytimg.com/high.jpg' }, maxres: { url: 'https://i.ytimg.com/max.jpg' } },
  }, contentDetails: { duration: 'PT3M30S' } });
  assert.equal(metadata.title, 'தமிழ் பாடல் 🌈');
  assert.equal(metadata.description, 'வணக்கம் குழந்தைகளே!');
  assert.equal(metadata.releaseYear, 2026);
  assert.equal(metadata.durationSeconds, 210);
  assert.equal(metadata.thumbnailUrl, 'https://i.ytimg.com/max.jpg');
  assert.equal(service.bestThumbnail({ default: { url: 'fallback' } }), 'fallback');
  assert.equal(service.normalizeVideoMetadata({ id: 'invalid' }), null);
  assert.equal(service.normalizeVideoMetadata({ id: '0KiLtZ7umv0', snippet: {
    title: 'x'.repeat(201), publishedAt: '2026-12-10T10:30:00Z',
    thumbnails: { high: { url: 'https://i.ytimg.com/high.jpg' } },
  }, contentDetails: { duration: 'PT1M' } }), null);
});

test('mocked import persists Unicode and both artwork fields in an inactive draft transaction', async () => {
  const saved = { ...process.env };
  const originalFetch = global.fetch;
  const pool = require('../src/config/db');
  const calls = [];
  let commits = 0;
  let released = false;
  pool.getConnection = async () => ({
    query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes('GET_LOCK')) return [[{ acquired: 1 }]];
      if (sql.startsWith('SELECT *')) return [[{
        channel_id: 'UC483kZ3q7169wPuUXaAsk-A', uploads_playlist_id: 'uploads',
        default_category_id: 1, default_tags: ['Tamil'], default_language: 'Tamil',
        default_content_type: 'Episode', default_age_rating: 'All Ages',
      }]];
      if (sql.startsWith('SELECT')) return [[]];
      return [{ insertId: 42, affectedRows: 1 }];
    },
    beginTransaction: async () => {},
    commit: async () => { commits += 1; },
    rollback: async () => { assert.fail('Valid import should not roll back'); },
    release: () => { released = true; },
  });
  process.env.YOUTUBE_SYNC_ENABLED = 'true';
  process.env.YOUTUBE_CATALOG_SCHEMA_ENABLED = 'true';
  process.env.YOUTUBE_API_KEY = 'synthetic';
  global.fetch = async url => ({ ok: true, json: async () => ({ items:
    url.pathname.endsWith('/playlistItems') ? [{ contentDetails: { videoId: '0KiLtZ7umv0' } }] : [{
      id: '0KiLtZ7umv0', snippet: {
        channelId: 'UC483kZ3q7169wPuUXaAsk-A', title: 'தமிழ் பாடல் 🌈',
        description: 'வணக்கம்!', publishedAt: '2026-12-10T10:30:00Z',
        thumbnails: { high: { url: 'https://i.ytimg.com/high.jpg' } },
      }, contentDetails: { duration: 'PT3M30S' }, status: { privacyStatus: 'public', embeddable: true },
    }],
  }) });
  try {
    const result = await service.syncChannel(1);
    assert.equal(result.imported, 1);
    assert.equal(commits, 2); // Availability check and catalog insert each commit.
    const insert = calls.find(call => call.sql.startsWith('INSERT INTO videos'));
    assert.equal(insert.values[0], 'தமிழ் பாடல் 🌈');
    assert.equal(insert.values[5], 210);
    assert.equal(insert.values[6], 2026);
    assert.deepEqual(insert.values.slice(-3), ['https://i.ytimg.com/high.jpg', 'https://i.ytimg.com/high.jpg', '0KiLtZ7umv0']);
    assert.match(insert.sql, /'draft'/);
    assert.equal(released, true);
  } finally {
    global.fetch = originalFetch;
    delete pool.getConnection;
    for (const key of ['YOUTUBE_SYNC_ENABLED', 'YOUTUBE_CATALOG_SCHEMA_ENABLED', 'YOUTUBE_API_KEY']) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});

test('draft refresh preserves manual artwork, clears review, and never publishes', async () => {
  const keys = ['YOUTUBE_SYNC_ENABLED', 'YOUTUBE_CATALOG_SCHEMA_ENABLED', 'YOUTUBE_API_KEY'];
  const saved = keys.map(key => process.env[key]);
  const originalFetch = global.fetch;
  const pool = require('../src/config/db');
  const { snapshot } = require('../src/services/youtube-metadata-merge.service');
  const previous = snapshot({ title: 'Original', description: 'Old', durationSeconds: 60,
    releaseYear: 2026, thumbnailUrl: 'https://i.ytimg.com/old.jpg' });
  const calls = [];
  pool.getConnection = async () => ({
    query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes('GET_LOCK')) return [[{ acquired: 1 }]];
      if (sql.startsWith('SELECT * FROM youtube_channel_configs')) return [[{
        channel_id: 'channel', uploads_playlist_id: 'uploads', default_tags: [],
      }]];
      if (sql.startsWith('SELECT video_id')) return [[{ video_id: 42, source_snapshot: previous }]];
      if (sql.startsWith('SELECT * FROM videos')) return [[{
        ...previous, id: 42, portrait_thumbnail_url: 'https://example.org/custom.jpg',
      }]];
      return [{ affectedRows: 1 }];
    },
    beginTransaction: async () => {}, commit: async () => {},
    rollback: async () => assert.fail('Refresh should not roll back'), release: () => {},
  });
  process.env.YOUTUBE_SYNC_ENABLED = 'true';
  process.env.YOUTUBE_CATALOG_SCHEMA_ENABLED = 'true';
  process.env.YOUTUBE_API_KEY = 'synthetic';
  global.fetch = async url => ({ ok: true, json: async () => ({ items:
    url.pathname.endsWith('/playlistItems') ? [{ contentDetails: { videoId: '0KiLtZ7umv0' } }] : [{
      id: '0KiLtZ7umv0', snippet: { channelId: 'channel', title: 'Updated தமிழ்',
        description: 'New', publishedAt: '2026-12-10T10:30:00Z',
        thumbnails: { high: { url: 'https://i.ytimg.com/new.jpg' } } },
      contentDetails: { duration: 'PT2M' }, status: { privacyStatus: 'public', embeddable: true },
    }],
  }) });
  try {
    const result = await service.syncChannel(1);
    assert.equal(result.updated, 1);
    assert.equal(result.imported, 0);
    const update = calls.find(call => call.sql.startsWith('UPDATE videos'));
    assert.ok(update.values.includes('Updated தமிழ்'));
    assert.doesNotMatch(update.sql, /portrait_thumbnail_url=|status=|is_active=/);
    assert.match(update.sql, /youtube_reviewed=0/);
    assert.match(update.sql, /youtube_reviewed_by=NULL/);
    assert.ok(calls.some(call => call.sql.includes("status='draft' AND is_active=0 FOR UPDATE")));
    assert.ok(!calls.some(call => call.sql.startsWith('INSERT INTO videos')));
  } finally {
    global.fetch = originalFetch;
    delete pool.getConnection;
    keys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key]; else process.env[key] = saved[index];
    });
  }
});

test('handle resolution uses forHandle and does not expose API keys', async () => {
  const before = { enabled: process.env.YOUTUBE_SYNC_ENABLED, key: process.env.YOUTUBE_API_KEY, fetch: global.fetch };
  process.env.YOUTUBE_SYNC_ENABLED = 'true';
  process.env.YOUTUBE_API_KEY = 'synthetic-test-key';
  global.fetch = async url => {
    assert.equal(url.searchParams.get('forHandle'), 'JollyVaaSee');
    assert.equal(url.searchParams.has('handle'), false);
    return { ok: true, json: async () => ({ items: [{ id: 'UC483kZ3q7169wPuUXaAsk-A', snippet: { title: 'Test' }, contentDetails: { relatedPlaylists: { uploads: 'UU-test' } } }] }) };
  };
  try {
    const result = await service.resolveChannel('@JollyVaaSee');
    assert.equal(result.uploadsPlaylistId, 'UU-test');
    assert.ok(!JSON.stringify(result).includes('synthetic-test-key'));
  } finally {
    global.fetch = before.fetch;
    if (before.enabled === undefined) delete process.env.YOUTUBE_SYNC_ENABLED; else process.env.YOUTUBE_SYNC_ENABLED = before.enabled;
    if (before.key === undefined) delete process.env.YOUTUBE_API_KEY; else process.env.YOUTUBE_API_KEY = before.key;
  }
});

test('latest-ten scan ignores stale cursors, discards next page and releases lock', async () => {
  const saved = { ...process.env };
  const originalFetch = global.fetch;
  const pool = require('../src/config/db');
  const queries = [];
  let released = false;
  pool.getConnection = async () => ({
    query: async (sql, values) => {
      queries.push({ sql, values });
      if (sql.includes('GET_LOCK')) return [[{ acquired: 1 }]];
      if (sql.startsWith('SELECT *')) return [[{ uploads_playlist_id: 'uploads', next_page_token: 'resume' }]];
      return [{ affectedRows: 1 }];
    },
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => { released = true; },
  });
  process.env.YOUTUBE_SYNC_ENABLED = 'true';
  process.env.YOUTUBE_CATALOG_SCHEMA_ENABLED = 'true';
  process.env.YOUTUBE_API_KEY = 'synthetic';
  global.fetch = async url => {
    assert.equal(url.searchParams.has('pageToken'), false);
    if (url.pathname.endsWith('/playlistItems')) {
      assert.equal(url.searchParams.get('maxResults'), '10');
      return { ok: true, json: async () => ({
        items: Array.from({ length: 15 }, (_, index) => ({ contentDetails: { videoId: `testvideo${String(index).padStart(2, '0')}` } })),
        nextPageToken: 'next',
      }) };
    }
    const requested = url.searchParams.get('id').split(',');
    assert.equal(requested.length, 10);
    assert.equal(requested.includes('testvideo10'), false);
    return { ok: true, json: async () => ({ items: [] }) };
  };
  try {
    const result = await service.syncChannel(1);
    assert.equal(result.imported, 0);
    assert.equal(result.discovered, 10);
    assert.equal(result.nextPageToken, null);
    assert.ok(queries.some(call => call.sql.includes('next_page_token=?') && call.values[0] === null));
    assert.ok(queries.some(call => call.sql.includes('RELEASE_LOCK')));
    assert.equal(released, true);
  } finally {
    global.fetch = originalFetch;
    delete pool.getConnection;
    for (const key of ['YOUTUBE_SYNC_ENABLED', 'YOUTUBE_CATALOG_SCHEMA_ENABLED', 'YOUTUBE_API_KEY']) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});