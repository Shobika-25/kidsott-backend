const test = require('node:test');
const assert = require('node:assert/strict');
const { automaticPublication, repairMissing, schedulerAuthorized } = require('../src/services/youtube-sync-policy.service');

test('automatic publication requires explicit audited channel approval', () => {
  assert.equal(automaticPublication({ publishing_mode: 'automatic' }), false);
  assert.equal(automaticPublication({ publishing_mode: 'review', publishing_approved_by: 1, publishing_approved_at: '2026-12-15' }), false);
  assert.equal(automaticPublication({ publishing_mode: 'automatic', publishing_approved_by: 1, publishing_approved_at: '2026-12-15' }), true);
});

test('legacy repair fills missing fields without replacing ambiguous titles or artwork', () => {
  const updates = repairMissing({ title: '??? Tamil', thumbnail_url: 'https://example.org/custom.jpg', duration_seconds: 0, release_year: 0 },
    { title: 'தமிழ் 🌈', thumbnailUrl: 'https://i.ytimg.com/source.jpg', durationSeconds: 210, releaseYear: 2026 });
  assert.equal(updates.title, undefined);
  assert.equal(updates.thumbnail_url, undefined);
  assert.equal(updates.duration_seconds, 210);
  assert.equal(updates.release_year, 2026);
  assert.equal(updates.status, undefined);
});

test('scheduler authentication rejects absent, weak and incorrect secrets', () => {
  const secret = 'a'.repeat(40);
  assert.equal(schedulerAuthorized(`Bearer ${secret}`, secret), true);
  assert.equal(schedulerAuthorized(`Bearer ${'b'.repeat(40)}`, secret), false);
  assert.equal(schedulerAuthorized(undefined, secret), false);
  assert.equal(schedulerAuthorized('Bearer short', 'short'), false);
});