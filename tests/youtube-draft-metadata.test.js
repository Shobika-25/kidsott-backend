const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const controller = fs.readFileSync(path.join(__dirname, '..', 'src', 'controllers', 'video.controller.js'), 'utf8');
const routes = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'video.routes.js'), 'utf8');

test('YouTube draft metadata endpoint is admin protected and does not accept source or publication fields', () => {
  assert.match(routes, /"\/admin\/:id\/youtube-metadata"[\s\S]*?authenticate,[\s\S]*?requireAdmin,[\s\S]*?updateYouTubeDraftMetadata/);
  assert.match(controller, /const allowed = new Set\(\[[\s\S]*?"thumbnailUrl"[\s\S]*?"portraitThumbnailUrl"/);
  assert.match(controller, /Object\.keys\(body\)\.some\(\(key\) => !allowed\.has\(key\)\)/);
  assert.match(controller, /WHERE id = \? AND playback_source = 'youtube' AND status = 'draft' AND is_active = 0/);
  const metadataHandler = controller.slice(controller.indexOf('async function updateYouTubeDraftMetadata'), controller.indexOf('async function deleteVideo'));
  assert.doesNotMatch(metadataHandler, /SET[\s\S]{0,180}youtube_video_id\s*=|SET[\s\S]{0,180}status\s*=\s*'published'|SET[\s\S]{0,180}is_active\s*=\s*1/);
});

test('YouTube artwork URLs require HTTPS while title/description are plain text', () => {
  const section = controller.slice(controller.indexOf('async function updateYouTubeDraftMetadata'), controller.indexOf('async function deleteVideo'));
  assert.match(section, /const title = textField\("title"/);
  assert.match(section, /const description = textField\("description"/);
  assert.match(section, /thumbnailUrl = httpsUrlField/);
  assert.match(section, /landscapeThumbnailUrl = httpsUrlField/);
  assert.match(section, /portraitThumbnailUrl = httpsUrlField/);
});
