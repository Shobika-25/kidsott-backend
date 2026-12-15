const test = require('node:test');
const assert = require('node:assert/strict');

// Loading real middleware must not open a database connection during this test.
const dbPath = require.resolve('../src/config/db');
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: { query: async () => { throw new Error('Unexpected database access'); } },
};

test('channel routes register the real authentication and admin middleware', () => {
  const authenticate = require('../src/middleware/auth.middleware');
  const requireAdmin = require('../src/middleware/admin.middleware');
  const router = require('../src/routes/youtube-channel-sync.routes');
  assert.equal(typeof authenticate, 'function');
  assert.equal(typeof requireAdmin, 'function');
  const authIndex = router.stack.findIndex(layer => layer.handle === authenticate);
  const adminIndex = router.stack.findIndex(layer => layer.handle === requireAdmin);
  assert.ok(authIndex >= 0);
  assert.equal(adminIndex, authIndex + 1);
  for (const layer of router.stack.filter(layer => layer.route)) {
    if (layer.route.path === '/scheduler') continue;
    assert.ok(router.stack.indexOf(layer) > adminIndex, 'Admin route must follow both middleware');
  }
});