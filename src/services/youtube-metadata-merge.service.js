// Refresh only source-owned fields. A difference from the previous source
// snapshot is treated as an administrator override, even without editor hooks.
const FIELDS = {
  title: 'title', description: 'description', duration_seconds: 'durationSeconds',
  release_year: 'releaseYear', thumbnail_url: 'thumbnailUrl',
  landscape_thumbnail_url: 'thumbnailUrl', portrait_thumbnail_url: 'thumbnailUrl',
};

function snapshot(metadata) {
  return Object.fromEntries(Object.entries(FIELDS).map(([column, key]) => [column, metadata[key]]));
}

function parseSnapshot(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  try { return JSON.parse(value || 'null'); } catch { return null; }
}

function mergeMetadata(current, previous, metadata) {
  const source = parseSnapshot(previous);
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const next = snapshot(metadata);
  const updates = {};
  for (const column of Object.keys(FIELDS)) {
    if (Object.hasOwn(source, column) && String(current[column] ?? '') === String(source[column] ?? '') &&
        String(current[column] ?? '') !== String(next[column] ?? '')) updates[column] = next[column];
  }
  return updates;
}

function nextSnapshot(current, previous, metadata) {
  const source = parseSnapshot(previous);
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const next = snapshot(metadata);
  for (const column of Object.keys(FIELDS)) {
    // Retain the old baseline for overridden fields, even when a later source
    // value happens to equal the administrator's edit.
    if (!Object.hasOwn(source, column)) delete next[column];
    else if (String(current[column] ?? '') !== String(source[column] ?? '')) next[column] = source[column];
  }
  return next;
}

module.exports = { snapshot, mergeMetadata, nextSnapshot };