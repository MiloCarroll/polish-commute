import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModule } from '../js/content.js';

test('pronunciation cards: one per exercise, listening before dictation within a topic', () => {
  const mod = buildModule({ module: 'pronunciation', title: 'P', topics: [{ id: 'pr-01', title: 'T', items: [
    { id: 'pr-01-001', pl: 'kot', en: 'cat', cards: ['listen', 'dict'] },
    { id: 'pr-01-002', pl: 'dom', en: 'house', cards: ['dict', 'listen'] },
    { id: 'pr-01-003', pl: 'mama', en: 'mum', cards: ['stress'] },
  ] }] });
  assert.deepEqual(mod.defs.map((d) => d.id), [
    'pr-01-001-listen', 'pr-01-002-listen', 'pr-01-003-stress', 'pr-01-001-dict', 'pr-01-002-dict',
  ]);
  assert.equal(mod.items.get('pr-01-002').pl, 'dom');
});

test('vocabulary cards: in batches of 5 words, typed cards before self-graded ones, unlocked once recognition is seen', async () => {
  const { isUnlocked, applyReview, Rating } = await import('../js/scheduler.js');
  const ex = [{ pl: 'Mam kota.', en: 'I have a cat.' }];
  const items = [
    { id: 'v-0001', pl: 'kot', en: 'cat', cards: ['rec', 'prod', 'gap', 'listen'], examples: ex },
    { id: 'v-0002', pl: 'dom', en: 'house', cards: ['rec', 'prod'] },
    { id: 'v-0003', pl: 'tak', en: 'yes' },
    { id: 'v-0004', pl: 'nie', en: 'no' },
    { id: 'v-0005', pl: 'pies', en: 'dog' },
    { id: 'v-0006', pl: 'mama', en: 'mum' },
  ];
  const mod = buildModule({ module: 'vocabulary', title: 'V', topics: [{ id: 'v-x', title: 'X', items }] });
  assert.deepEqual(mod.defs.map((d) => d.id), [
    'v-0001-rec', 'v-0002-rec', 'v-0003-rec', 'v-0004-rec', 'v-0005-rec',
    'v-0001-dict', 'v-0002-dict', 'v-0003-dict', 'v-0004-dict', 'v-0005-dict',
    'v-0001-gap', 'v-0001-prod', 'v-0002-prod', 'v-0001-sdict', 'v-0001-listen', 'v-0001-say',
    'v-0006-rec', 'v-0006-dict',
  ]);
  const records = new Map();
  const prod = mod.defs.find((d) => d.id === 'v-0001-prod');
  assert.equal(isUnlocked(prod, records), false);
  const rec = mod.defs[0];
  records.set(rec.id, applyReview(rec, undefined, Rating.Again, new Date()).record);
  assert.equal(isUnlocked(prod, records), true);
});

test('vocabulary: sentence dictation also for lines the partner says', () => {
  const mod = buildModule({ module: 'vocabulary', title: 'V', topics: [{ id: 'v-x', title: 'X', items: [
    { id: 'v-0002', pl: 'pies', en: 'dog', cards: ['rec', 'listen'], examples: [{ speaker: 'partner', v: {} }] },
  ] }] });
  assert.ok(mod.defs.some((d) => d.id === 'v-0002-sdict' && d.requires === 'v-0002-rec'));
});

test('grammar: one card per drill, the drill id is the card id, order kept', () => {
  const mod = buildModule({ module: 'grammar', title: 'G', topics: [{ id: 'g-01', title: 'T', items: [
    { id: 'g-01-001', type: 'choose' }, { id: 'g-01-002', type: 'choose' }, { id: 'g-01-003', type: 'type' },
  ] }] });
  assert.deepEqual(mod.defs.map((d) => [d.id, d.kind]), [['g-01-001', 'choose'], ['g-01-002', 'choose'], ['g-01-003', 'type']]);
});

test('dialogues: a listening card per line, plus a "your turn" card for the learner\'s lines', () => {
  const mod = buildModule({ module: 'dialogues', title: 'C', topics: [{ id: 'd-01', title: 'T', cast: {}, items: [
    { id: 'd-01-001', who: 'partner', to: 'learner' }, { id: 'd-01-002', who: 'learner', to: 'partner' },
  ] }] });
  assert.deepEqual(mod.defs.map((d) => d.id), ['d-01-001-listen', 'd-01-002-listen', 'd-01-002-say']);
  assert.equal(mod.defs[2].requires, 'd-01-002-listen');
});

test('vocabulary: items with a listening card also get a whole-sentence "say" card', () => {
  const mod = buildModule({ module: 'vocabulary', title: 'V', topics: [{ id: 'v-x', title: 'X', items: [
    { id: 'v-0001', pl: 'kot', en: 'cat', cards: ['rec', 'listen'], examples: [{ pl: 'Mam kota.', en: 'I have a cat.' }] },
    { id: 'v-0002', pl: 'pies', en: 'dog', cards: ['rec', 'listen'], examples: [{ speaker: 'partner', v: {} }] },
  ] }] });
  assert.ok(mod.defs.some((d) => d.id === 'v-0001-say' && d.requires === 'v-0001-rec'));
  assert.ok(!mod.defs.some((d) => d.id === 'v-0002-say'), "no say card for the partner's lines");
});

test('contrast cards need all their words seen and come after the last word\'s batch', async () => {
  const { readFileSync } = await import('node:fs');
  const { buildModule: build } = await import('../js/content.js');
  const mod = build(JSON.parse(readFileSync(new URL('../content/vocabulary.json', import.meta.url), 'utf8')));
  const c = mod.defs.find((d) => d.id === 'vc-02');
  assert.equal(c.kind, 'contrast');
  assert.deepEqual(c.requires, ['v-0106-rec', 'v-0006-rec', 'v-0104-rec', 'v-0117-rec', 'v-0107-rec']);
  const ids = mod.defs.map((d) => d.id);
  assert.ok(ids.indexOf('vc-02') > ids.indexOf('v-0117-say') || ids.indexOf('vc-02') > ids.indexOf('v-0117-prod'));
  for (const t of mod.topics) for (const k of t.contrasts ?? []) for (const s of k.scenarios) {
    const pls = k.options.map((o) => o.pl);
    for (const w of k.words) assert.ok(mod.items.has(w), `${k.id}: unknown word ${w}`);
    assert.ok(pls.includes(s.answer), `${k.id}: ${s.answer}`);
    for (const a of s.also ?? []) assert.ok(pls.includes(a), `${k.id}: ${a}`);
  }
});

test('silent mode holds back only the cards that need sound', async () => {
  const { needsSound } = await import('../js/content.js');
  const k = (module, kind) => needsSound({ module, kind });
  assert.deepEqual(['dict', 'sdict', 'listen', 'rec', 'prod', 'gap', 'say', 'contrast'].map((x) => k('vocabulary', x)),
    [true, true, true, false, false, false, false, false]);
  assert.deepEqual(['listen', 'dict', 'stress'].map((x) => k('pronunciation', x)), [true, true, false]);
  assert.deepEqual(['listen', 'say'].map((x) => k('dialogues', x)), [true, false]);
  assert.equal(k('grammar', 'type'), false);
});

test('vocabulary order: most common first, same-topic words spaced out, situations kept together', async () => {
  const { vocabularyOrder, VOCAB_SPACING } = await import('../js/content.js');
  const items = (p, n, rank0, step = 1) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, rank: rank0 + i * step }));
  const topics = [
    { id: 'family', items: items('f', 6, 10) },               // very common, but a similar-meaning set
    ...'abcdeghijk'.split('').map((p, k) => ({ id: p, items: items(p, 6, 100 + k * 10) })),
    { id: 'table', keepTogether: true, items: items('t', 4, 50) },
  ];
  const order = vocabularyOrder(topics).map((it) => it.id);
  assert.equal(order[0], 'f0', 'the most common word first');
  const fam = order.map((id, i) => (id.startsWith('f') ? i : -1)).filter((i) => i >= 0);
  for (let i = 1; i < fam.length; i++) assert.ok(fam[i] - fam[i - 1] >= VOCAB_SPACING, `family words ${fam[i - 1]} and ${fam[i]} too close`);
  const tab = order.map((id, i) => (id.startsWith('t') ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(tab, [tab[0], tab[0] + 1, tab[0] + 2, tab[0] + 3], 'a situation topic stays together');
  assert.equal(new Set(order).size, order.length);
});

test('words started on an earlier day get their next card before new words start', async () => {
  const { pickNext, applyReview, Rating } = await import('../js/scheduler.js');
  const defs = [
    { id: 'a-rec', module: 'vocabulary', kind: 'rec' },
    { id: 'b-rec', module: 'vocabulary', kind: 'rec' },
    { id: 'z-rec', module: 'vocabulary', kind: 'rec' },
    { id: 'z-dict', module: 'vocabulary', kind: 'dict', requires: 'z-rec' },
  ];
  const yesterday = new Date(2026, 10, 16, 10), today = new Date(2026, 10, 17, 10);
  const records = new Map([['z-rec', { ...applyReview(defs[2], undefined, Rating.Good, yesterday).record, due: today.getTime() + 864e5 }]]);
  assert.equal(pickNext(defs, records, 5, today).def.id, 'z-dict');
  // Started today: the usual order (a new word first, the follow-up later in its batch).
  const fresh = new Map([['z-rec', { ...applyReview(defs[2], undefined, Rating.Good, today).record, due: today.getTime() + 864e5 }]]);
  assert.equal(pickNext(defs, fresh, 5, today).def.id, 'a-rec');
});

test('verbs with forms get a forms card after recognition; others do not', () => {
  const mod = buildModule({ module: 'vocabulary', title: 'V', topics: [{ id: 'v-01', title: 'T', items: [
    { id: 'v-0101', pl: 'mówić', en: 'to speak', forms: { ja: 'mówię', ty: 'mówisz', on: 'mówi', my: 'mówimy', wy: 'mówicie', oni: 'mówią' } },
    { id: 'v-0102', pl: 'dom', en: 'house' },
  ] }] });
  const forms = mod.defs.filter((d) => d.kind === 'forms');
  assert.deepEqual(forms.map((d) => d.id), ['v-0101-forms']);
  assert.deepEqual([forms[0].requires].flat(), ['v-0101-rec']);
});

test('real content: new drills exist and the verb note is there', async () => {
  const { readFileSync } = await import('node:fs');
  const g = JSON.parse(readFileSync(new URL('../content/grammar.json', import.meta.url)));
  const ids = g.topics.map((t) => t.id);
  assert.ok(ids.indexOf('g-12') === ids.indexOf('g-04') + 1 && ids.includes('g-13'));
  assert.ok(g.topics.find((t) => t.id === 'g-03').drillNote);
  const p = JSON.parse(readFileSync(new URL('../content/pronunciation.json', import.meta.url)));
  assert.ok(p.topics.find((t) => t.id === 'pr-13').items.every((i) => i.cards.join() === 'dict'));
});

test('cards for the same word are kept apart when something else can be shown', async () => {
  const { pickNext, applyReview, Rating } = await import('../js/scheduler.js');
  const { spreadOut } = await import('../js/practice.js');
  const now = new Date(2026, 11, 5, 10);
  const defs = [
    { id: 'a-rec', item: 'a', module: 'vocabulary', kind: 'rec' },
    { id: 'a-prod', item: 'a', module: 'vocabulary', kind: 'prod', requires: 'a-rec' },
    { id: 'b-rec', item: 'b', module: 'vocabulary', kind: 'rec' },
  ];
  const records = new Map([['a-rec', applyReview(defs[0], undefined, Rating.Good, now).record]]);
  // Without avoidance a-prod would come next; with 'a' just shown, another word comes first.
  assert.equal(pickNext(defs, records, 5, now).def.id, 'a-prod');
  assert.equal(pickNext(defs, records, 5, now, new Set(), new Set(['a'])).def.id, 'b-rec');
  // Nothing else to show: the caller falls back to the sibling.
  assert.equal(pickNext(defs.slice(0, 2), records, 5, now, new Set(), new Set(['a'])).def, null);

  const round = spreadOut(['a', 'a', 'b', 'c', 'd', 'e', 'f'].map((item, i) => ({ id: `${item}${i}`, item })));
  const pos = round.map((d) => d.item);
  assert.ok(pos.lastIndexOf('a') - pos.indexOf('a') > 4, pos.join());
});

test('a topic marked first comes right after own phrases, in its own order; family lines get no "say" card', async () => {
  const { vocabularyOrder } = await import('../js/content.js');
  const mk = (id, rank, extra = {}) => ({ id, pl: id, en: id, rank, cards: ['rec'], examples: [], ...extra });
  const common = { id: 'v-a', title: 'A', items: [mk('a1', 1), mk('a2', 2)] };
  const trip = { id: 'v-trip', title: 'Trip', first: true, items: [mk('t1', 900), mk('t2', 800), mk('t3', 700)] };
  const own = { id: 'v-mine', title: 'Mine', items: [mk('u1', 5, { own: true })] };
  assert.deepEqual(vocabularyOrder([common, trip, own]).map((i) => i.id), ['u1', 't1', 't2', 't3', 'a1', 'a2']);

  const mod = buildModule({ module: 'vocabulary', title: 'V', topics: [{ id: 'v-trip', title: 'T', first: true, items: [
    mk('v-1', 1, { cards: ['rec', 'listen'], examples: [{ speaker: 'family', pl: 'Jak się spało?', en: 'How did you sleep?' }] }),
    mk('v-2', 2, { cards: ['rec', 'listen'], examples: [{ speaker: 'learner', pl: 'Spałem dobrze.', en: 'I slept well.' }] }),
  ] }] });
  const kinds = (id) => mod.defs.filter((d) => d.item === id).map((d) => d.kind).sort();
  assert.ok(!kinds('v-1').includes('say'));
  assert.ok(kinds('v-2').includes('say'));
});

test('a topic marked later: its reviews follow other due cards and its started words get no head start', async () => {
  const { pickNext, State } = await import('../js/scheduler.js');
  const now = new Date(2026, 11, 26, 10);
  const t = now.getTime(), H = 3600000;
  const mk = (id, extra = {}) => ({ id, item: id, module: 'vocabulary', kind: 'rec', ...extra });
  const rev = (due, state = State.Review) => ({ due, state, first_review: 0 });
  const old = mk('late', { later: true }), a = mk('a'), b = mk('b');
  const records = new Map([['late', rev(t - 50 * H)], ['a', rev(t - H)], ['b', rev(t + H)]]);
  assert.equal(pickNext([old, a, b], records, 5, now).def.id, 'a');
  assert.equal(pickNext([old, b], records, 5, now).def.id, 'b', 'also after reviews due later today');
  assert.equal(pickNext([old], records, 5, now).def.id, 'late', 'still shown once the rest are done');
  // Got wrong today: it comes back on time like any other card. Left half-learned on an earlier day: it waits.
  const missed = (at) => new Map([...records, ['late', { ...rev(t - 2 * H, State.Relearning), last_review: at }]]);
  assert.equal(pickNext([old, a], missed(t - 3 * H), 5, now).def.id, 'late');
  assert.equal(pickNext([old, a], missed(t - 72 * H), 5, now).def.id, 'a');
  // New cards: no follow-up preference for a later topic.
  const done = new Map([['late', rev(t + 99 * H)]]);
  const next = mk('late-prod', { later: true, requires: 'late' });
  assert.equal(pickNext([old, mk('new'), next], done, 5, now).def.id, 'new');

  const mod = buildModule({ module: 'vocabulary', title: 'V', topics: [{ id: 'v-x', title: 'X', later: true, items: [{ id: 'x1', pl: 'x', en: 'x', rank: 1 }] }] });
  assert.ok(mod.defs.every((d) => d.later));
});
