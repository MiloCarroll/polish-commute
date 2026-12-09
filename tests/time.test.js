import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDurations, hoursStudied, secondsPerCard } from '../js/stats.js';

const rev = (cardId, duration, review = 0) => ({ cardId, module: 'vocabulary', duration, review });

test('answers far longer than usual for their card type count as the usual time', () => {
  const reviews = [...Array(12)].map(() => rev('v-1-rec', 10000));
  reviews.push(rev('v-1-rec', 3 * 3600000)); // phone put down for three hours
  reviews.push(rev('v-1-rec', 45000)); // slow but real: under a minute, kept
  const ms = cleanDurations(reviews);
  assert.equal(ms[12], 10000);
  assert.equal(ms[13], 45000);
  // Slower card types get their own usual time: a 2-minute "say" card is not an outlier.
  const says = [...Array(12)].map(() => rev('v-1-say', 30000)).concat(rev('v-1-say', 120000));
  assert.equal(cleanDurations(says).at(-1), 120000);
});

test('hours studied in total and in the last 7 days', () => {
  const now = Date.UTC(2026, 11, 9);
  const reviews = [...Array(360)].map((_, i) => rev('v-1-rec', 10000, i < 180 ? now - 10 * 864e5 : now - 864e5));
  reviews.push(rev('v-1-rec', 5 * 3600000, now - 3600000));
  const h = hoursStudied(reviews, now);
  assert.ok(Math.abs(h.total - (361 * 10) / 3600) < 1e-9);
  assert.ok(Math.abs(h.week - (181 * 10) / 3600) < 1e-9);
  assert.equal(secondsPerCard(reviews), 10);
});
