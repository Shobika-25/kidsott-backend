const test = require('node:test');
const assert = require('node:assert/strict');
const dbPath = require.resolve('../src/config/db');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
const { setAvailability } = require('../src/services/youtube-channel-sync.service');

test('confirmed unavailability hides content and recovery respects publication intent', async () => {
  for (const [available, status, active, disabled, shouldActivate] of [
    [false, 'published', 1, 0, false],
    [true, 'published', 0, 1, true],
    [true, 'draft', 0, 1, false],
    [true, 'published', 0, 0, false],
  ]) {
    const queries = [];
    let committed = false;
    const connection = {
      beginTransaction: async () => {},
      query: async (sql, values) => {
        queries.push({ sql, values });
        return sql.startsWith('SELECT') ? [[{ video_id: 42, status, is_active: active, disabled_by_sync: disabled }]] : [{ affectedRows: 1 }];
      },
      commit: async () => { committed = true; },
      rollback: async () => assert.fail('Unexpected rollback'),
    };
    await setAvailability(connection, '0KiLtZ7umv0', available);
    assert.equal(queries.some(item => item.sql.startsWith('UPDATE videos SET is_active=1')), shouldActivate);
    if (!available) assert.ok(queries.some(item => item.sql.startsWith('UPDATE videos SET is_active=0')));
    assert.ok(!queries.some(item => /DELETE FROM|SET status=/.test(item.sql)));
    assert.equal(committed, true);
  }
});