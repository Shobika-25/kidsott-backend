const test = require('node:test');
const assert = require('node:assert/strict');
const { snapshot, mergeMetadata, nextSnapshot } = require('../src/services/youtube-metadata-merge.service');

test('source-owned metadata refreshes while custom artwork and title survive', () => {
  const old = { title: 'தமிழ் 🌈', description: 'Old', thumbnailUrl: 'https://i.ytimg.com/old.jpg', durationSeconds: 60, releaseYear: 2026 };
  const current = { ...snapshot(old), title: 'Admin title', portrait_thumbnail_url: 'https://example.org/custom.jpg', status: 'draft' };
  const next = { ...old, title: 'New source title', description: 'புதிய பாடல்', thumbnailUrl: 'https://i.ytimg.com/new.jpg' };
  const updates = mergeMetadata(current, JSON.stringify(snapshot(old)), next);
  assert.equal(updates.description, 'புதிய பாடல்');
  assert.equal(updates.landscape_thumbnail_url, next.thumbnailUrl);
  assert.equal(Object.hasOwn(updates, 'title'), false);
  assert.equal(Object.hasOwn(updates, 'portrait_thumbnail_url'), false);
  assert.equal(Object.hasOwn(updates, 'status'), false);
});

test('legacy records without a trusted snapshot are never automatically overwritten', () => {
  for (const value of [null, 'bad JSON', '[]']) {
    assert.deepEqual(mergeMetadata({ title: 'Keep' }, value, { title: 'Replace' }), {});
  }
});

test('manual ownership survives source value convergence across refreshes', () => {
  const original = { title: 'Original' };
  const current = { ...snapshot(original), title: 'Admin title' };
  const baseline = nextSnapshot(current, snapshot(original), { title: 'Admin title' });
  assert.equal(baseline.title, 'Original');
  assert.deepEqual(mergeMetadata(current, baseline, { title: 'Later source title' }), {});
  assert.equal(nextSnapshot(current, null, original), null);
});