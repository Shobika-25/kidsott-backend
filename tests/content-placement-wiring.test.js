const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('regular discovery applies SQL placement before pagination', () => {
  for (const name of ['home', 'home-public', 'library']) {
    const text = source(`src/controllers/${name}.controller.js`);
    for (const match of text.matchAll(/v\.status = 'published'/g)) {
      assert.match(text.slice(match.index, match.index + 110), /regularVideoPredicate/);
    }
  }
  const videos = source('src/controllers/video.controller.js');
  assert.match(videos, /const conditions = \[\s*placement\.regularVideoPredicate/);
  assert.match(videos, /WHERE \$\{where\}/);
});
test('draft preference is applied transactionally on publication only', () => {
  const text = source('src/controllers/reels.controller.js');
  assert.match(text, /placement\.enabled\(\) && reel\.sourceType === "catalog" && active === 1/);
  const start = text.indexOf('SELECT requested_content_placement FROM reels');
  assert.ok(start > 0);
  assert.ok(text.indexOf('UPDATE videos SET content_placement', start) < text.indexOf('await conn.commit()', start));
});
test('YouTube synchronization cannot overwrite editorial placement or create Reels', () => {
  const text = source('src/services/youtube-channel-sync.service.js');
  assert.doesNotMatch(text, /content_placement\s*=/);
  assert.doesNotMatch(text, /INSERT\s+INTO\s+reels/i);
  const { mergeMetadata, snapshot } = require('../src/services/youtube-metadata-merge.service');
  for (const mode of ['regular', 'reels', 'both']) {
    const updates = mergeMetadata({ ...snapshot({ title: 'Old' }), content_placement: mode }, snapshot({ title: 'Old' }), { title: 'New' });
    assert.equal(Object.hasOwn(updates, 'content_placement'), false);
  }
});