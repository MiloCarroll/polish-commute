// Typed-answer grading. Pure functions, unit-tested with `node --test`.
//
// Result      Shown to learner                       FSRS rating
// correct     "Correct"                              Good (Easy offered)
// accents     "Nearly: watch the accents"            Hard
// homophone   "Same sound, different spelling"       Hard   (pronunciation dictation only)
// wrong       the correct answer, highlighted        Again
// A one-letter slip counts as wrong: case endings often differ by one letter, and a real
// typo can be put right with "I was right".

import { Rating } from './scheduler.js';

// Punctuation doesn't count anywhere in a typed answer ("przepraszam nie rozumiem" is right).
const PUNCT = /[.,!?;:…"“”„»«()–—]/gu;
const ACCENTS = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };

/** Lower-case, drop punctuation, collapse spaces, unify typographic quotes. */
export function normalise(s) {
  return String(s ?? '')
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .toLocaleLowerCase('pl')
    .replace(PUNCT, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^-+|-+$/g, '')
    .trim();
}

export function stripAccents(s) {
  return s.replace(/[ąćęłńóśźż]/g, (c) => ACCENTS[c]);
}

/** Spellings that sound identical: ó/u, rz/ż, ch/h. */
export function soundKey(s) {
  return s.replace(/ó/g, 'u').replace(/rz/g, 'ż').replace(/ch/g, 'h');
}

/** Edit distance with adjacent transpositions counted as one edit (optimal string alignment). */
export function editDistance(a, b) {
  const A = [...a], B = [...b];
  const d = Array.from({ length: A.length + 1 }, (_, i) => [i, ...Array(B.length).fill(0)]);
  for (let j = 1; j <= B.length; j++) d[0][j] = j;
  for (let i = 1; i <= A.length; i++) {
    for (let j = 1; j <= B.length; j++) {
      const cost = A[i - 1] === B[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && A[i - 1] === B[j - 2] && A[i - 2] === B[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[A.length][B.length];
}

/**
 * Grade a typed answer.
 *   answers: [main answer, ...accepted alternatives]
 *   opts.homophones: treat same-sounding spellings as "homophone" (dictation)
 * Returns { result, expected, rating }.
 */
export function grade(input, answers, { homophones = false } = {}) {
  const given = normalise(input);
  const targets = answers.map((a) => ({ raw: a, n: normalise(a) }));
  const main = targets[0];

  const exact = targets.find((t) => t.n === given);
  if (exact && given) {
    return { result: 'correct', expected: exact.raw, rating: Rating.Good };
  }
  const acc = targets.find((t) => stripAccents(t.n) === stripAccents(given));
  if (acc && given) return { result: 'accents', expected: acc.raw, rating: Rating.Hard };

  if (homophones) {
    const h = targets.find((t) => soundKey(t.n) === soundKey(given));
    if (h && given) return { result: 'homophone', expected: h.raw, rating: Rating.Hard };
  }

  // Show the closest accepted answer.
  const closest = targets.reduce((best, t) =>
    editDistance(t.n, given) < editDistance(best.n, given) ? t : best, main);
  return { result: 'wrong', expected: closest.raw, rating: Rating.Again };
}

/**
 * Character diff for highlighting: segments of the expected answer marked
 * "same" or "diff" relative to what was typed (LCS alignment, case-insensitive).
 */
export function diffExpected(input, expected) {
  const a = [...normalise(input)];
  const b = [...expected];
  const bl = [...expected.toLocaleLowerCase('pl')];
  const m = a.length, n = b.length;
  const L = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      L[i][j] = a[i] === bl[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
  }
  const marks = Array(n).fill(false);
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[i] === bl[j]) { marks[j] = true; i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  const segs = [];
  b.forEach((ch, k) => {
    const type = marks[k] || ch === ' ' || /[.,!?;:…"“”„»«()–—]/u.test(ch) ? 'same' : 'diff';
    const last = segs[segs.length - 1];
    if (last && last.type === type) last.text += ch; else segs.push({ text: ch, type });
  });
  return segs;
}

export const MESSAGES = {
  correct: 'Correct',
  accents: 'Nearly: watch the accents',
  homophone: 'Same sound, different spelling',
  wrong: 'Not quite',
};

// ---- Sentence dictation ----------------------------------------------------
//
// The typed sentence is aligned with the expected one word by word, so a single slip
// doesn't fail the whole sentence, and two words run together ("niewiem") or one word
// split ("w szystko") are pointed out as word-boundary mistakes.
//
// Per expected word: ok | accents | homophone (slips) | typo (one letter off: a mistake) | join | split | wrong | missing
// Sentence result     Shown                                   FSRS rating
// correct             "Correct"                               Good
// nearly              "Nearly: small slips"                   Hard (only slips)
// oneoff              "One word off"                          Hard (one mistake, 4+ words)
// wrong               "Not quite"                             Again

const WORD_PUNCT = /[.,!?;:…"“”„»«()–—]/gu;

/** Split a sentence into words: { raw, n } where n is the normalised form for comparing. */
export function sentenceWords(s) {
  return String(s ?? '').normalize('NFC').replace(/[’‘]/g, "'").split(/\s+/)
    .map((raw) => ({ raw, n: raw.toLocaleLowerCase('pl').replace(WORD_PUNCT, '').replace(/^-+|-+$/g, '') }))
    .filter((w) => w.n);
}

function compareWord(given, expected) {
  if (given === expected) return 'ok';
  if (stripAccents(given) === stripAccents(expected)) return 'accents';
  if (soundKey(given) === soundKey(expected)) return 'homophone';
  if ([...expected].length > 4 && editDistance(given, expected) === 1) return 'typo';
  return 'wrong';
}

// Typos still help line the sentence up, but count as mistakes, not slips.
const SLIPS = new Set(['accents', 'homophone']);
const loose = (s) => soundKey(stripAccents(s));

export function gradeSentence(input, answer) {
  const E = sentenceWords(answer);
  const T = sentenceWords(input);
  const n = E.length, m = T.length;
  // cost[i][j]: aligning E[i..] with T[j..]
  const cost = Array.from({ length: n + 1 }, () => Array(m + 1).fill(Infinity));
  const step = Array.from({ length: n + 1 }, () => Array(m + 1).fill(null));
  cost[n][m] = 0;
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n && j === m) continue;
      const opts = [];
      if (i < n && j < m) {
        const c = compareWord(T[j].n, E[i].n);
        opts.push([c === 'ok' ? 0 : SLIPS.has(c) || c === 'typo' ? 0.5 : 2, 'sub', c, i + 1, j + 1]);
      }
      if (i < n) opts.push([2, 'missing', null, i + 1, j]);
      if (j < m) opts.push([2, 'extra', null, i, j + 1]);
      if (i + 1 < n && j < m && loose(T[j].n) === loose(E[i].n + E[i + 1].n)) opts.push([1, 'join', null, i + 2, j + 1]);
      if (i < n && j + 1 < m && loose(T[j].n + T[j + 1].n) === loose(E[i].n)) opts.push([1, 'split', null, i + 1, j + 2]);
      for (const [c, kind, cls, ni, nj] of opts) {
        const total = c + cost[ni][nj];
        if (total < cost[i][j]) { cost[i][j] = total; step[i][j] = { kind, cls, ni, nj }; }
      }
    }
  }
  const words = E.map((w) => ({ text: w.raw, status: 'missing' }));
  const extras = [];
  const boundaries = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    const s = step[i][j];
    if (s.kind === 'sub') words[i].status = s.cls;
    else if (s.kind === 'extra') extras.push(T[j].raw);
    else if (s.kind === 'join') {
      words[i].status = words[i + 1].status = 'join';
      boundaries.push({ kind: 'join', typed: T[j].raw, expected: `${E[i].n} ${E[i + 1].n}` });
    } else if (s.kind === 'split') {
      words[i].status = 'split';
      boundaries.push({ kind: 'split', typed: `${T[j].raw} ${T[j + 1].raw}`, expected: E[i].n });
    }
    i = s.ni; j = s.nj;
  }
  const slips = words.filter((w) => SLIPS.has(w.status)).length;
  const mistakes = words.filter((w) => w.status === 'wrong' || w.status === 'typo' || w.status === 'missing').length + extras.length + boundaries.length;
  let result, rating;
  if (mistakes === 0 && slips === 0) { result = 'correct'; rating = Rating.Good; }
  else if (mistakes === 0) { result = 'nearly'; rating = Rating.Hard; }
  else if (mistakes === 1 && n >= 4) { result = 'oneoff'; rating = Rating.Hard; }
  else { result = 'wrong'; rating = Rating.Again; }
  return { result, rating, words, extras, boundaries, slips, mistakes };
}

export const SENTENCE_MESSAGES = {
  correct: 'Correct',
  nearly: 'Nearly: small slips',
  oneoff: 'One word off',
  wrong: 'Not quite',
};

/**
 * Split a conversation line in two for the build-up steps (type the first part, then the
 * second, then the whole line). Splits after a sentence end if there is one, otherwise
 * after the comma nearest the middle, otherwise in the middle. Lines under four words
 * aren't split (returns null).
 */
export function splitForBuildUp(text) {
  const words = text.trim().split(/\s+/);
  if (words.length < 4) return null;
  const mid = words.length / 2;
  const nearest = (re) => {
    let best = -1;
    for (let i = 0; i < words.length - 1; i++) {
      if (re.test(words[i]) && (best < 0 || Math.abs(i + 1 - mid) < Math.abs(best + 1 - mid))) best = i;
    }
    return best;
  };
  let at = nearest(/[.!?…]$/);
  if (at < 0) at = nearest(/[,;:]$/);
  const cut = at >= 0 ? at + 1 : Math.ceil(mid);
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
}

/**
 * For gap cards: if the whole sentence (or more than the gap) was typed, keep just the
 * part where the gap is, so "jadę do pracy" for "___ do pracy" counts as "jadę".
 * `before` and `after` are the sentence either side of the gap. Returns the input as it
 * was when it doesn't contain the surrounding words.
 */
export function extractGap(input, before, after) {
  let s = normalise(input);
  const b = normalise(before), a = normalise(after);
  let cut = false;
  if (b && (s === b || s.startsWith(`${b} `))) { s = s.slice(b.length).trim(); cut = true; }
  if (a && (s === a || s.endsWith(` ${a}`))) { s = s.slice(0, s.length - a.length).trim(); cut = true; }
  return cut && s ? s : input;
}

// ---- Stubborn cards ---------------------------------------------------------

/** Times a card has been answered "Again" (every review minus the successful ones). */
export function timesWrong(record) {
  return record ? Math.max(0, (record.reps ?? 0) - (record.successes ?? 0)) : 0;
}
export const STUBBORN = 4;

/** A start for a stubborn answer: the first letter of each word, the rest as blanks. */
export function cueFor(answer) {
  return answer.split(/\s+/).map((w) => {
    const letters = [...w.replace(/[.,!?;:…]/g, '')];
    return letters.length ? `${letters[0]}${' _'.repeat(letters.length - 1)}` : '';
  }).join('   ');
}
