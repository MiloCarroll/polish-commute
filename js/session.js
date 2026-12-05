// "Today's session": one button that runs all due reviews (every module), then new cards
// shared out across the modules. Pure, unit-tested.
import { pickNext } from './scheduler.js';
import { dayStart } from './day.js';
import { State } from './scheduler.js';

export const MODULE_ORDER = ['pronunciation', 'vocabulary', 'grammar', 'dialogues'];

/**
 * Share of the day's new cards each module gets, relative to the others. Vocabulary is
 * shared out by words rather than cards: each word brings about four cards (recognition,
 * dictation, English → Polish, and gap, sentence or listening cards), so it gets four
 * times the cards, i.e. one new word for each new card in another module. Conversations: half.
 */
export const MODULE_WEIGHT = { pronunciation: 1, vocabulary: 4, grammar: 1, dialogues: 0.5 };

/** New cards introduced today per module (first-ever review today). */
export function newTodayByModule(todayLogs, now = new Date()) {
  const start = dayStart(now).getTime();
  const out = Object.fromEntries(MODULE_ORDER.map((m) => [m, 0]));
  const seen = new Set();
  for (const l of todayLogs) {
    if (l.state !== State.New || l.review < start || seen.has(l.cardId)) continue;
    seen.add(l.cardId);
    if (l.module in out) out[l.module]++;
  }
  return out;
}

/**
 * Next card for today's session.
 *   defsByModule: { pronunciation: [...], vocabulary: [...], grammar: [...] } in suggested order
 * 1. Any due card from any module (same priority rules as pickNext).
 * 2. Otherwise a new card from the module that has introduced the fewest new cards today
 *    relative to its weight (vocabulary about one word per card elsewhere, conversations half)
 *    (ties in the order pronunciation, vocabulary, grammar), so the day's allowance is
 *    spread across all three and no module is neglected.
 * Returns the same shape as pickNext.
 */
export function pickToday(defsByModule, records, newLeft, todayLogs, now = new Date(), skip = new Set(), avoid = new Set()) {
  const all = MODULE_ORDER.flatMap((m) => defsByModule[m] ?? []);
  const due = pickNext(all, records, 0, now, skip, avoid);
  // pickNext may offer a learning card a little early when nothing is strictly due;
  // in today's session new cards come first, and such cards only fill the gaps.
  const early = due.def && records.get(due.def.id).due > now.getTime() && records.get(due.def.id).state !== State.Review;
  if (due.def && !early) return due;
  if (newLeft > 0) {
    const counts = newTodayByModule(todayLogs, now);
    const load = (m) => counts[m] / (MODULE_WEIGHT[m] ?? 1);
    const order = MODULE_ORDER.slice().sort((a, b) => load(a) - load(b) || MODULE_ORDER.indexOf(a) - MODULE_ORDER.indexOf(b));
    for (const m of order) {
      const p = pickNext(defsByModule[m] ?? [], records, newLeft, now, skip, avoid);
      if (p.def && p.isNew) return p;
    }
  }
  return due; // nothing new: may carry waitUntil for a learning card
}

