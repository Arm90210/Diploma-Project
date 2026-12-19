import { test } from 'node:test';
import assert from 'node:assert/strict';
import { count, fileSize, noun } from '../src/lib/text.ts';

test('counted nouns use the singular only for exactly one', () => {
  assert.equal(count(0, 'track'), '0 tracks');
  assert.equal(count(1, 'track'), '1 track');
  assert.equal(count(2, 'counted listen'), '2 counted listens');
  assert.equal(count(1, 'person', 'people'), '1 person');
  assert.equal(count(3, 'person', 'people'), '3 people');
  assert.equal(noun(1, 'liked track'), 'liked track');
  assert.equal(noun(5, 'playlist'), 'playlists');
});

test('file sizes use KB below a megabyte', () => {
  assert.equal(fileSize(12_393), '12 KB');
  assert.equal(fileSize(200), '1 KB');
  assert.equal(fileSize(4.3 * 1024 * 1024), '4.3 MB');
});
