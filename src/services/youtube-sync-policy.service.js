function automaticPublication(channel) {
  return channel.publishing_mode === 'automatic' &&
    Number(channel.publishing_approved_by) > 0 && Boolean(channel.publishing_approved_at);
}

// Legacy repair has no trusted ownership baseline: fill objectively missing
// values only. Ambiguous titles (including question marks) need human review.
function repairMissing(current, metadata) {
  const fields = {
    title: metadata.title, description: metadata.description,
    duration_seconds: metadata.durationSeconds, release_year: metadata.releaseYear,
    thumbnail_url: metadata.thumbnailUrl, landscape_thumbnail_url: metadata.thumbnailUrl,
    portrait_thumbnail_url: metadata.thumbnailUrl, language: metadata.language,
    content_type: metadata.contentType, age_rating: metadata.ageRating,
  };
  return Object.fromEntries(Object.entries(fields).filter(([key, value]) => {
    if (value == null || value === '') return false;
    if (key === 'duration_seconds') return !Number(current[key]) || Number(current[key]) < 0;
    if (key === 'release_year') return !Number(current[key]) || Number(current[key]) < 1900;
    return current[key] == null || String(current[key]).trim() === '';
  }));
}

function schedulerAuthorized(header, secret) {
  if (typeof secret !== 'string' || secret.length < 32 || typeof header !== 'string') return false;
  const { timingSafeEqual } = require('node:crypto');
  const supplied = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

module.exports = { automaticPublication, repairMissing, schedulerAuthorized };