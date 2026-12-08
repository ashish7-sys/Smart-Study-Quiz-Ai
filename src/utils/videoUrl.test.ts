import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeVideoCacheKey,
  extractVideoUrlFromText,
  extractYouTubeVideoId,
  isValidVideoHttpUrl,
  normalizeCanonicalVideoUrl,
  resolveManualVideoInputChange,
} from './videoUrl';

test('manual paste handles glued old + new URLs cleanly', () => {
  const gluedEnd = 'https://youtu.be/dQw4w9WgXcQhttps://youtu.be/abc123DEF45?si=test';
  assert.equal(extractYouTubeVideoId(gluedEnd), 'abc123DEF45');
  assert.equal(
    resolveManualVideoInputChange(gluedEnd, 'https://youtu.be/dQw4w9WgXcQ'),
    'https://youtu.be/abc123DEF45?si=test'
  );

  const gluedStart = 'https://youtu.be/abc123DEF45?si=testhttps://youtu.be/dQw4w9WgXcQ';
  assert.equal(
    resolveManualVideoInputChange(gluedStart, 'https://youtu.be/dQw4w9WgXcQ'),
    'https://youtu.be/abc123DEF45?si=test'
  );
});

test('mobile YouTube Share text with stripped newlines extracts video cleanly', () => {
  const shareText = 'Class 12 Physics One Shot 🔥https://youtu.be/xyz987ABC12?feature=shared';
  assert.equal(extractYouTubeVideoId(shareText), 'xyz987ABC12');
  assert.equal(
    resolveManualVideoInputChange(shareText, ''),
    'https://youtu.be/xyz987ABC12?feature=shared'
  );
});

test('supports protocol-less, shorts, live, attribution_link, and canonicalization', () => {
  assert.equal(extractYouTubeVideoId('youtu.be/abc123DEF45'), 'abc123DEF45');
  assert.equal(isValidVideoHttpUrl('m.youtube.com/watch?v=abc123DEF45'), true);
  assert.equal(
    extractYouTubeVideoId(
      'https://www.youtube.com/attribution_link?u=%2Fwatch%3Fv%3Dabc123DEF45%26feature%3Dshare'
    ),
    'abc123DEF45'
  );
  assert.equal(extractYouTubeVideoId('https://youtube.com/shorts/abc123DEF45'), 'abc123DEF45');
  assert.equal(extractYouTubeVideoId('https://youtube.com/live/abc123DEF45?si=1'), 'abc123DEF45');
  assert.equal(
    normalizeCanonicalVideoUrl('https://youtu.be/abc123DEF45?si=xyz'),
    'https://www.youtube.com/watch?v=abc123DEF45'
  );
  assert.equal(computeVideoCacheKey('https://youtu.be/abc123DEF45?si=xyz'), 'yt_abc123DEF45');
  assert.equal(extractVideoUrlFromText('   '), '');
});
