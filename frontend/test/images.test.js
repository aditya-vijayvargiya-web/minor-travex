// Unsplash detection must check the real host, not whether the text appears somewhere in the URL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isUnsplash, isWikimedia, sized } from '../src/lib/format.js';

test('CITY_SCENES covers all ten featured cities as fallback scenes', () => {
  const src = fs.readFileSync(new URL('../src/scenes/cities.jsx', import.meta.url), 'utf8');
  for (const slug of ['delhi', 'jaipur', 'varanasi', 'mumbai', 'bengaluru', 'kolkata', 'kochi', 'guwahati', 'srinagar', 'lucknow']) {
    assert.match(src, new RegExp(`\\b${slug}\\s*:`), `CITY_SCENES must include ${slug}`);
  }
});

test('isUnsplash: only the real images.unsplash.com host counts', () => {
  assert.equal(isUnsplash('https://images.unsplash.com/photo-1?w=1600&q=72'), true);
  assert.equal(isUnsplash('https://evil.example/images.unsplash.com/x.jpg'), false);
  assert.equal(isUnsplash('https://images.unsplash.com.evil.example/x.jpg'), false);
  assert.equal(isUnsplash('/uploads/abc.jpg'), false);
  assert.equal(isUnsplash(''), false);
  assert.equal(sized('https://images.unsplash.com/photo-1?w=1600&q=72', 400), 'https://images.unsplash.com/photo-1?w=400&q=72');
  assert.equal(sized('https://evil.example/images.unsplash.com/x.jpg?w=1600', 400), 'https://evil.example/images.unsplash.com/x.jpg?w=1600');
});

test('isWikimedia and sized: snaps to supported Wikimedia buckets and preserves query params without upscaling', () => {
  const wm = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/69/Udaipur_City_Palace.jpg/960px-Udaipur_City_Palace.jpg?utm_source=commons.wikimedia.org';
  assert.equal(isWikimedia(wm), true);
  assert.equal(isWikimedia('https://evil.example/thumb/6/69/Udaipur.jpg/960px-Udaipur.jpg'), false);
  assert.equal(
    sized(wm, 480),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/69/Udaipur_City_Palace.jpg/500px-Udaipur_City_Palace.jpg?utm_source=commons.wikimedia.org',
  );
  assert.equal(
    sized(wm, 330),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/69/Udaipur_City_Palace.jpg/330px-Udaipur_City_Palace.jpg?utm_source=commons.wikimedia.org',
  );
  // Must not upscale past existing 960px thumbnail width
  assert.equal(sized(wm, 1280), wm);
});
