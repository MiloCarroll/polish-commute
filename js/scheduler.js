// FSRS integration and queue logic. Pure: no DOM or IndexedDB, so it runs under Node tests.
//
// A "card definition" (def) comes from content: { id, module, topic, kind, requires? }.
// A "card record" is what we store once a card has been studied:
//   { id, module, due, stability, difficulty, elapsed_days, scheduled_days,
//     learning_steps, reps, lapses, state, last_review, successes }
// Dates are stored as epoch milliseconds. Cards with no record are new.

import { fsrs, generatorParameters, createEmptyCard, Rating, State } from '../vendor/ts-fsrs-5.4.2.js';
import { dayStart, nextDayStart } from './day.js';

export { Rating, State };

/** How far ahead (ms) a learning card may be shown early when nothing else is left. */
export const LEARN_AHEAD_MS = 20 * 60 * 1000;

const schedulers = new Map();
export function getScheduler(retention = 0.9) {
  if (!schedulers.has(retention)) {
    schedulers.set(retention, fsrs(generatorParameters({ request_retention: retention, enable_fuzz: true })));
  }
  return schedulers.get(retention);
}

function toFsrsCard(record, now) {
  if (!record) return createEmptyCard(now);
  return {
    due: new Date(record.due),
    stability: record.stability,
    difficulty: record.difficulty,
    elapsed_days: record.elapsed_days,
    scheduled_days: record.scheduled_days,
    learning_steps: record.learning_steps ?? 0,
    reps: record.reps,
    lapses: record.lapses,
    state: record.state,
    last_review: record.last_review == null ? undefined : new Date(record.last_review),
  };
}

/**
 * Apply a rating. Returns the new record and a review-log entry (kept forever so FSRS
 * parameters can be optimised later).
 */
export function applyReview(def, record, rating, now = new Date(), retention = 0.9, durationMs = 0, answer = null) {
  const { card, log } = getScheduler(retention).next(toFsrsCard(record, now), now, rating);
  const newRecord = {
    id: def.id,
    module: def.module,
    due: card.due.getTime(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    last_review: card.last_review ? new Date(card.last_review).getTime() : now.getTime(),
    successes: (record?.successes ?? 0) + (rating === Rating.Again ? 0 : 1),
    // When the card was first answered. Older records don't have it (treated as long ago).
    ...(record ? (record.first_review != null ? { first_review: record.first_review } : {}) : { first_review: now.getTime() }),
  };
  const logEntry = {
    cardId: def.id,
    module: def.module,
    rating: log.rating,
    state: log.state, // state *before* this review; State.New marks a card's first review
    due: new Date(log.due).getTime(),
    stability: log.stability,
    difficulty: log.difficulty,
    elapsed_days: log.elapsed_days,
    last_elapsed_days: log.last_elapsed_days,
    scheduled_days: log.scheduled_days,
    learning_steps: log.learning_steps,
    review: new Date(log.review).getTime(),
    duration: durationMs,
    // What was typed or chosen on marked cards ({ typed, first? }), so mistakes can be analysed later.
    ...(answer ? { answer } : {}),
  };
  return { record: newRecord, log: logEntry };
}

/** Preview intervals for each grade button, as human labels ("1m", "10m", "3d"). */
export function previewIntervals(record, now = new Date(), retention = 0.9) {
  const preview = getScheduler(retention).repeat(toFsrsCard(record, now), now);
  const out = {};
  for (const r of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]) {
    out[r] = formatInterval(preview[r].card.due.getTime() - now.getTime());
  }
  return out;
}

export function formatInterval(ms) {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60) return `${min}m`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(ms / 86400000);
  if (d < 31) return `${d}d`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo}mo`;
  return `${(d / 365).toFixed(1)}y`;
}

// ---- Daily allowance -------------------------------------------------------

/** Number of new cards introduced (first-ever review) in the current study day. */
export function newIntroducedToday(logs, now = new Date()) {
  const start = dayStart(now).getTime();
  const end = nextDayStart(now).getTime();
  const seen = new Set();
  for (const l of logs) {
    if (l.state === State.New && l.review >= start && l.review < end) seen.add(l.cardId);
  }
  return seen.size;
}

export function newRemaining(newPerDay, logs, now = new Date()) {
  return Math.max(0, newPerDay - newIntroducedToday(logs, now));
}

// ---- Availability ----------------------------------------------------------

/**
 * A card is unlocked when it has no prerequisite, or its prerequisites have been seen
 * (answered once, any grade). `requires` is one card id or a list of them. With
 * `requiresEarlierDay`, the prerequisite must first have been answered on an earlier study
 * day (conversation "your turn" cards: hear the line one day, produce it from the next).
 */
export function isUnlocked(def, records, now = new Date()) {
  if (!def.requires) return true;
  const ids = Array.isArray(def.requires) ? def.requires : [def.requires];
  const today = dayStart(now).getTime();
  return ids.every((id) => {
    const rec = records.get(id);
    if (!rec) return false;
    return !def.requiresEarlierDay || rec.first_review == null || rec.first_review < today;
  });
}

/** Studied card that is due at some point today (before the next 04:00). */
export function isDueToday(record, now = new Date()) {
  return !!record && record.due < nextDayStart(now).getTime();
}

/**
 * Counts for a set of card definitions.
 * `records` is a Map id → record.
 */
export function countCards(defs, records, now = new Date()) {
  let due = 0, newAvailable = 0, studied = 0, learned = 0;
  for (const def of defs) {
    const rec = records.get(def.id);
    if (rec) {
      studied++;
      if ((rec.successes ?? 0) > 0) learned++;
      if (isDueToday(rec, now)) due++;
    } else if (isUnlocked(def, records, now)) {
      newAvailable++;
    }
  }
  return { total: defs.length, due, newAvailable, studied, learned };
}

/**
 * Choose the next card for a session.
 *   defs:          card definitions in suggested study order (new cards are taken in this order)
 *   records:       Map id → record
 *   newLeft:       remaining new-card allowance for today
 *   skip:          Set of ids not to show again right now (e.g. the card just answered)
 * Returns { def, isNew } or { def: null, waitUntil } when only learning cards remain in the future.
 */
/** How many cards apart two cards for the same word or line are kept, when anything else can be shown. */
export const SIBLING_GAP = 4;

/** avoid: item ids to leave out (cards for words shown in the last few cards). */
export function pickNext(defs, records, newLeft, now = new Date(), skip = new Set(), avoid = new Set()) {
  const t = now.getTime();
  const endOfDay = nextDayStart(now).getTime();
  // Due cards, best first: due now, then reviews due later today, earliest first. Cards
  // from a topic marked `later` come after both, unless they are being learned today.
  let due = null;
  let dueKey = null;
  let ahead = null;         // learning card due soon
  let firstNew = null;
  let firstFollowUp = null; // the next card of something started on an earlier day
  const today = dayStart(now).getTime();
  const startedBefore = (id) => { const r = records.get(id); return !!r && (r.first_review == null || r.first_review < today); };

  for (const def of defs) {
    if (skip.has(def.id) || avoid.has(def.item)) continue;
    const rec = records.get(def.id);
    if (!rec) {
      if (!firstNew && isUnlocked(def, records, now)) firstNew = def;
      if (!firstFollowUp && !def.later && def.requires && isUnlocked(def, records, now)
        && [].concat(def.requires).every(startedBefore)) firstFollowUp = def;
      continue;
    }
    if (rec.due <= t || (rec.state === State.Review && rec.due < endOfDay)) {
      const inHand = rec.state !== State.Review && rec.last_review >= today; // being learned today
      const key = [def.later && !inHand ? 1 : 0, rec.due <= t ? 0 : 1, rec.due];
      const i = dueKey ? key.findIndex((x, n) => x !== dueKey[n]) : 0;
      if (i >= 0 && (!dueKey || key[i] < dueKey[i])) { due = def; dueKey = key; }
    } else if (rec.state !== State.Review && rec.due < endOfDay) {
      if (!ahead || rec.due < records.get(ahead.id).due) ahead = def;
    }
  }

  if (due) return { def: due, isNew: false };
  // Finish words started on earlier days before starting new ones.
  if (firstNew && newLeft > 0) return { def: firstFollowUp ?? firstNew, isNew: true };
  if (ahead) {
    const at = records.get(ahead.id).due;
    if (at - t <= LEARN_AHEAD_MS) return { def: ahead, isNew: false };
    return { def: null, waitUntil: at };
  }
  return { def: null };
}
