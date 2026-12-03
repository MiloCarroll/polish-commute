import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalise, stripAccents, soundKey, editDistance, grade, diffExpected, gradeSentence } from '../js/grading.js';
import { Rating } from '../js/scheduler.js';

test('normalise: trim, case, spaces, final punctuation', () => {
  assert.equal(normalise('  Dzień   Dobry!  '), 'dzień dobry');
  assert.equal(normalise('Tak.'), 'tak');
  assert.equal(normalise('Co słychać?'), 'co słychać');
  assert.equal(normalise('ŻÓŁW'), 'żółw');
  // Decomposed input (e.g. from some keyboards) compares equal to precomposed.
  assert.equal(normalise('żółw'), 'żółw');
});

test('stripAccents and soundKey', () => {
  assert.equal(stripAccents('zażółć gęślą jaźń'), 'zazolc gesla jazn');
  assert.equal(soundKey('morze'), soundKey('może'));
  assert.equal(soundKey('góra'), 'gura');
  assert.equal(soundKey('chleb'), 'hleb');
});

test('editDistance counts a swap as one edit', () => {
  assert.equal(editDistance('kot', 'kot'), 0);
  assert.equal(editDistance('szafa', 'szfa'), 1);
  assert.equal(editDistance('szafa', 'szaaf'), 1);
  assert.equal(editDistance('dom', 'kot'), 2);
});

test('exact match is correct → Good', () => {
  const g = grade(' Szafa ', ['szafa']);
  assert.equal(g.result, 'correct');
  assert.equal(g.rating, Rating.Good);
});

test('accepted alternatives', () => {
  assert.equal(grade('morze', ['może', 'morze']).result, 'correct');
});

test('missing accents → nearly, Hard', () => {
  const g = grade('zolw', ['żółw']);
  assert.equal(g.result, 'accents');
  assert.equal(g.rating, Rating.Hard);
});

test('same-sounding spelling → homophone, Hard (dictation only)', () => {
  assert.equal(grade('gura', ['góra'], { homophones: true }).result, 'homophone');
  assert.equal(grade('rzaba', ['żaba'], { homophones: true }).result, 'homophone');
  assert.equal(grade('rzaba', ['żaba']).result, 'wrong');
});

test('one letter off is wrong (no second try): "I was right" covers real typos', () => {
  const g = grade('szfa', ['szafa']);
  assert.equal(g.result, 'wrong');
  assert.equal(g.rating, Rating.Again);
  assert.equal('retry' in g, false);
});

test('punctuation never counts in a typed answer', () => {
  assert.equal(grade('przepraszam nie rozumiem', ['przepraszam, nie rozumiem']).result, 'correct');
  assert.equal(grade('Przepraszam, nie rozumiem.', ['przepraszam, nie rozumiem']).result, 'correct');
  assert.equal(grade('jak się masz', ['jak się masz?']).result, 'correct');
});

test('no typo allowance on short words', () => {
  assert.equal(grade('kit', ['kot']).result, 'wrong');
  assert.equal(grade('dmo', ['domu']).result, 'wrong'); // 4 letters: not > 4
});

test('empty answer is wrong', () => {
  assert.equal(grade('', ['tak']).result, 'wrong');
});

test('diffExpected marks the differing letters', () => {
  const flat = (segs) => segs.map((s) => (s.type === 'diff' ? `[${s.text}]` : s.text)).join('');
  assert.equal(flat(diffExpected('zolw', 'żółw')), '[żół]w');
  assert.equal(flat(diffExpected('szfa', 'szafa')), 'sz[a]fa');
  assert.equal(flat(diffExpected('kot', 'kot')), 'kot');
});

test('sentence dictation: word by word, punctuation and capitals ignored', () => {
  const S = 'Nie wiem, gdzie jest dworzec.';
  assert.equal(gradeSentence('nie wiem gdzie jest dworzec', S).result, 'correct');
  assert.equal(gradeSentence('nie wiem gdzie jest dworzec', S).rating, Rating.Good);
  const slip = gradeSentence('nie wiem gdzie jest dwozec', S);
  assert.equal(slip.result, 'oneoff', 'one letter off is a mistake, not a slip');
  assert.equal(slip.words[4].status, 'typo');
  assert.equal(gradeSentence('Ide do sklepu.', 'Idę do sklepu.').result, 'nearly');
});

test('sentence dictation: run-together and split words are word-break mistakes', () => {
  const joined = gradeSentence('niewiem gdzie jest dworzec', 'Nie wiem, gdzie jest dworzec.');
  assert.equal(joined.result, 'oneoff');
  assert.deepEqual(joined.boundaries.map((b) => [b.kind, b.typed, b.expected]), [['join', 'niewiem', 'nie wiem']]);
  const split = gradeSentence('w szystko w porządku', 'Wszystko w porządku.');
  assert.equal(split.boundaries[0].kind, 'split');
  assert.equal(split.rating, Rating.Again, 'one mistake in a short sentence fails it');
});

test('sentence dictation: missing, wrong and extra words', () => {
  const g = gradeSentence('ja mam kot teraz', 'Ja mam kota.');
  assert.deepEqual(g.words.map((w) => w.status), ['ok', 'ok', 'wrong']);
  assert.deepEqual(g.extras, ['teraz']);
  assert.equal(g.result, 'wrong');
  assert.equal(gradeSentence('mam', 'Ja mam kota.').words.filter((w) => w.status === 'missing').length, 2);
});

test('conversation lines split for build-up at a sentence end, a comma, or the middle', async () => {
  const { splitForBuildUp } = await import('../js/grading.js');
  assert.deepEqual(splitForBuildUp('Dziękuję, jestem najedzony. Wszystko było pyszne.'), ['Dziękuję, jestem najedzony.', 'Wszystko było pyszne.']);
  assert.deepEqual(splitForBuildUp('Tak, poproszę jeszcze trochę.'), ['Tak,', 'poproszę jeszcze trochę.']);
  assert.deepEqual(splitForBuildUp('Mają państwo bardzo ładny dom.'), ['Mają państwo bardzo', 'ładny dom.']);
  assert.equal(splitForBuildUp('Sama pani je zrobiła?').length, 2);
  assert.equal(splitForBuildUp('Dziękuję, nawzajem.'), null);
});

test('gap cards: typing the whole sentence still counts the gap word', async () => {
  const { extractGap } = await import('../js/grading.js');
  assert.equal(extractGap('jadę do pracy', '', ' do pracy.'), 'jadę');
  assert.equal(extractGap('Nie widzę klucza.', 'Nie ', ' klucza.'), 'widzę');
  assert.equal(extractGap('widzę', 'Nie ', ' klucza.'), 'widzę');
  assert.equal(extractGap('do pracy', '', ' do pracy.'), 'do pracy', 'nothing left: leave the answer as typed');
  assert.equal(grade(extractGap('jadę do pracy', '', ' do pracy.'), ['Jadę']).result, 'correct');
});

test('stubborn cards: times wrong, and a start of first letters', async () => {
  const { timesWrong, cueFor, STUBBORN } = await import('../js/grading.js');
  assert.equal(timesWrong(null), 0);
  assert.equal(timesWrong({ reps: 6, successes: 2 }), 4);
  assert.equal(timesWrong({ reps: 3 }), 3);
  assert.equal(STUBBORN, 4);
  assert.equal(cueFor('nic nie szkodzi.'), 'n _ _   n _ _   s _ _ _ _ _ _');
  assert.equal(cueFor('Widzę'), 'W _ _ _ _');
});
