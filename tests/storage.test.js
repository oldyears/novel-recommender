import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const seedBooks = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/seed_books.json'), 'utf8'));
const seedProfile = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/seed_profile.json'), 'utf8'));

// Install minimal browser globals to test GitHub Pages static fallback mode.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k)
};

globalThis.fetch = async (url) => {
  if (url === './api/state') {
    return { ok: false, status: 404, headers: { get: () => 'text/html' } };
  }
  if (url === './data/seed_books.json') {
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => structuredClone(seedBooks) };
  }
  if (url === './data/seed_profile.json') {
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => structuredClone(seedProfile) };
  }
  throw new Error(`Unexpected fetch: ${url}`);
};

const {
  getBackendMode,
  loadInitialState,
  saveBook,
  rateBook,
  deleteBook,
  saveProfile,
  saveSettings,
  extractJsonArray
} = await import('../ui/storage.js');

test('static GitHub Pages fallback initializes from seed JSON and persists to localStorage', async () => {
  const initial = await loadInitialState();
  assert.equal(getBackendMode(), 'static');
  assert.equal(initial.books.length, seedBooks.length);
  assert.equal(initial.settings.hasApiKey, false);

  const rated = await rateBook('minglong', 'liked', '测试评分');
  assert.equal(rated.book.userRating, 'liked');

  const added = await saveBook({ title: '静态模式测试新书', author: '测试作者', genres: ['仙侠'] });
  assert.ok(added.books.some((b) => b.title === '静态模式测试新书'));

  const deleted = await deleteBook(added.saved.id);
  assert.ok(!deleted.books.some((b) => b.title === '静态模式测试新书'));

  const prof = await saveProfile({ notes: '更新偏好' });
  assert.equal(prof.profile.notes, '更新偏好');

  const sett = await saveSettings({ apiKey: 'sk-browser-secret123' });
  assert.equal(sett.settings.hasApiKey, true);
  assert.equal(sett.settings.maskedApiKey, 'sk-b...t123');
});

test('extractJsonArray parses fenced JSON cleanly', () => {
  const arr = extractJsonArray('```json\n[{"title":"测试书"}]\n```');
  assert.equal(arr.length, 1);
  assert.equal(arr[0].title, '测试书');
});
