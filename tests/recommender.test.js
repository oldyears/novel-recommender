import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseQueryIntent, recommendBooks, buildAiPrompt } from '../core/recommender.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const seedBooks = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/seed_books.json'), 'utf8'));
const seedProfile = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/seed_profile.json'), 'utf8'));

test('parseQueryIntent extracts positive genres/tags and negated warnings', () => {
  const intent = parseQueryIntent('想看古风江湖庙堂，多女主拉扯，不要发刀死女，不要NTR，最好完结');
  assert.ok(intent.genres.includes('江湖庙堂'));
  assert.ok(intent.tags.includes('情感拉扯'));
  assert.ok(intent.avoidWarnings.includes('死女/发刀'));
  assert.ok(intent.avoidWarnings.includes('NTR/擦边'));
  assert.equal(intent.requireCompleted, true);
});

test('recommendBooks prioritizes similar books and filters blacklisted warnings', () => {
  const output = recommendBooks(seedBooks, {
    query: '类似《女侠且慢》，古风江湖情感拉扯，不要《大奉打更人》',
    positiveIds: ['nvxia-qieman'],
    negativeIds: ['dafeng-dagengren'],
    profile: seedProfile,
    requireCompleted: true,
    avoidWarnings: seedProfile.avoidWarnings
  });

  const titles = output.results.map((r) => r.book.title);
  assert.ok(titles.includes('鸣龙'), 'Should recommend 鸣龙 for 女侠且慢 anchor');
  assert.ok(!titles.includes('祸主'), 'Should filter out 太监断更 book 祸主');
  assert.ok(!titles.includes('道侣废了后，觊觎我的仙子出手了'), 'Should filter out NTR/擦边 book');
  assert.ok(!titles.includes('大奉打更人'), 'Should exclude disliked negative anchor');
  assert.equal(titles[0], '鸣龙', '鸣龙 should rank #1 for 女侠且慢');
});

test('recommendBooks filters by romanceType when specified', () => {
  const output = recommendBooks(seedBooks, {
    romanceTypes: ['单女主'],
    requireCompleted: true,
    avoidWarnings: []
  });

  assert.ok(output.results.length >= 2);
  for (const item of output.results) {
    assert.equal(item.book.romanceType, '单女主');
  }
});

test('buildAiPrompt includes taste profile, anchors, and existing titles exclusion', () => {
  const prompt = buildAiPrompt(seedBooks, {
    query: '穿书反派，初始女主不掉线',
    positiveIds: ['xianzi-listen'],
    negativeIds: ['dafeng-dagengren'],
    profile: seedProfile
  });

  assert.ok(prompt.includes('穿书反派，初始女主不掉线'));
  assert.ok(prompt.includes('仙子，请听我解释'));
  assert.ok(prompt.includes('大奉打更人'));
  assert.ok(prompt.includes('死女/发刀'));
  assert.ok(prompt.includes('JSON 数组'));
});
