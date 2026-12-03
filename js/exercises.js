// Exercise renderers. Each takes a context and calls ctx.done(rating, answer?) when the card
// is finished; marked cards pass what was typed or chosen, which is kept in the review log.
//   ctx = { def, item, topic, head, title, back, done(rating) }
// `head` is the small counts line shown above every card.
// Lookup: EXERCISES[`${module}/${kind}`] first, then EXERCISES[kind].
import { Rating, previewIntervals } from './scheduler.js';
import { grade, diffExpected, normalise, MESSAGES, gradeSentence, SENTENCE_MESSAGES, splitForBuildUp, extractGap, timesWrong, STUBBORN, cueFor } from './grading.js';
import { render, esc, speakerIcon, onAction, $ } from './ui.js';
import { attachAccentBar, hideAccentBar } from './accentbar.js';
import { resolveExample, resolveDrill, gapExample, splitGap, resolveLine, roleLabel } from './variants.js';
import { settings } from './settings.js';
import { state } from './app.js';
import * as tts from './tts.js';

const GRADES = [
  [Rating.Again, 'Again', 'again'],
  [Rating.Hard, 'Hard', 'hard'],
  [Rating.Good, 'Good', 'good'],
  [Rating.Easy, 'Easy', 'easy'],
];

const audioRow = (label = 'Play') => `
  <div class="audio-row">
    <button class="icon-btn big" data-action="play" aria-label="${label}">${speakerIcon}</button>
    <button class="text-btn" data-action="slow">Slow</button>
  </div>`;

const noVoiceNote = (text) => (tts.canSpeak(text ?? '') ? '' :
  `<p class="warn small">No Polish voice available, so this card can't play audio.</p>`);

function lessonLink(ctx) {
  return `<a class="small" href="#/topic/${ctx.def.module}/${ctx.topic.id}">Review the lesson: ${esc(ctx.topic.title)}</a>`;
}

/** Four self-grade buttons with interval previews. */
function gradeButtons(ctx) {
  const iv = previewIntervals(state.records.get(ctx.def.id), new Date(), settings().retention);
  return `<div class="grades">${GRADES.map(([r, label, cls]) =>
    `<button class="btn grade ${cls}" data-action="grade" data-rating="${r}">
       <span>${label}</span><span class="small">${iv[r]}</span></button>`).join('')}</div>`;
}

/**
 * After an objectively marked answer: show the outcome and the buttons to move on.
 * correct → [Easy] [Next]; otherwise [I was right] [Next].
 */
function outcomeActions(rating, correct) {
  return `<div class="row2">
    ${correct
      ? `<button class="btn" data-action="finish" data-rating="${Rating.Easy}">Easy</button>`
      : `<button class="btn" data-action="finish" data-rating="${Rating.Good}">I was right</button>`}
    <button class="btn primary" data-action="finish" data-rating="${rating}">Next</button>
  </div>`;
}

function guard(fn) {
  let busy = false;
  return (...args) => { if (busy) return; busy = true; fn(...args); };
}

const genders = () => ({ learnerGender: settings().learnerGender, partnerGender: settings().partnerGender });

/**
 * Gender of whoever says a gender-dependent sentence (for choosing a matching recorded
 * voice): the learner's or the partner's. Null for sentences that don't depend on gender.
 */
function speakerGender(original) {
  if (!original?.v) return null;
  const g = genders();
  return original.speaker === 'partner' ? g.partnerGender : g.learnerGender;
}

/** Play the text on a tap-to-hear button, in the speaker's voice when it carries one. */
const sayEl = (el) => tts.speak(el.dataset.text, { gender: el.dataset.gender || null });

// ---- Vocabulary item details (shown on reveal / after answering) ------------

const GENDER_NAMES = { m: 'masculine', f: 'feminine', n: 'neuter', mpl: 'plural (masculine-personal)', npl: 'plural' };
const PERSONS = [['ja', 'I'], ['ty', 'you'], ['on', 'he/she/it'], ['my', 'we'], ['wy', 'you all'], ['oni', 'they']];

function registerPill(item) {
  if (item.register === 'formal') return '<span class="pill reg">formal</span>';
  if (item.register === 'colloquial') return '<span class="pill reg">colloquial</span>';
  return '';
}

export function metaLine(item) {
  const bits = [];
  if (item.pos === 'noun' && item.gender) bits.push(`${GENDER_NAMES[item.gender] ?? item.gender} noun`);
  else if (item.pos) bits.push(item.pos);
  if (item.pos === 'verb' && item.aspect) {
    const a = item.aspect === 'pf' ? 'perfective' : 'imperfective';
    bits.push(item.aspectPair ? `${a}; pair: <span class="pl" lang="pl">${esc(item.aspectPair)}</span>` : a);
  }
  return `<p class="meta muted small">${bits.join(' · ')} ${registerPill(item)}</p>`;
}

function exampleHtml(ex, highlight, gender = null) {
  let pl = esc(ex.pl);
  if (highlight && ex.gap) {
    const parts = splitGap(ex.pl, ex.gap);
    if (parts) pl = `${esc(parts.before)}<strong>${esc(ex.gap)}</strong>${esc(parts.after)}`;
  }
  return `<div class="example">
    <button class="icon-btn small" data-action="say" data-text="${esc(ex.pl)}" ${gender ? `data-gender="${gender}"` : ''} aria-label="Play example">${speakerIcon}</button>
    <div><p class="pl" lang="pl">${pl}</p><p class="muted">${esc(ex.en)}${ex.speaker === 'partner' ? ' <span class="small">(your partner says)</span>' : ''}</p></div>
  </div>`;
}

function formsTable(item) {
  if (!item.forms) return '';
  return `<details class="forms"><summary>Present tense</summary>
    <table>${PERSONS.map(([p, en]) => `<tr><td class="muted">${p} <span class="small">(${en})</span></td>
      <td class="pl" lang="pl"><button class="say-word" data-action="say" data-text="${esc(item.forms[p])}">${esc(item.forms[p])}</button></td></tr>`).join('')}</table>
  </details>`;
}

/** Full details: word, meaning, meta, note, forms, examples (resolved for gender settings). */
export function itemDetails(item, { showWord = true } = {}) {
  const exs = (item.examples ?? []).map((e) => ({ r: resolveExample(e, genders()), g: speakerGender(e) }));
  return `
    ${showWord ? `<p class="answer-word pl" lang="pl">${esc(item.pl)}
      <button class="icon-btn small inline" data-action="say" data-text="${esc(item.pl)}" aria-label="Play word">${speakerIcon}</button></p>` : ''}
    <p class="answer">${esc(item.en)}</p>
    ${metaLine(item)}
    ${item.note ? `<p class="note">${esc(item.note)}</p>` : ''}
    ${formsTable(item)}
    ${exs.map(({ r, g }) => exampleHtml(r, true, g)).join('')}`;
}

// ---- Stubborn cards ---------------------------------------------------------

const isStubborn = (ctx) => timesWrong(state.records.get(ctx.def.id)) >= STUBBORN;

/** Help shown on a card that keeps going wrong: its tip (if any) and a start. */
function stubbornHelp(ctx, answer) {
  if (!isStubborn(ctx)) return '';
  const tip = ctx.item?.tip;
  if (!tip && !answer) return '';
  return `<div class="stubborn small">
    ${tip ? `<p><strong>A tricky one.</strong> ${esc(tip)}</p>` : ''}
    ${answer ? `<p>${tip ? '' : '<strong>A tricky one.</strong> '}A start: <span class="pl cue" lang="pl">${esc(cueFor(answer))}</span></p>` : ''}
  </div>`;
}

// ---- Shared typed-answer flow ---------------------------------------------

/**
 * Renders a card with a text input and the accent bar, grades with the brief's table,
 * then shows the outcome.
 *   body:      HTML above the input
 *   answers:   accepted answers (first is the main one)
 *   homophones: accept same-sounding spellings as Hard (dictation)
 *   afterHtml(g): extra HTML shown after grading
 *   speak:     text to speak after grading, or a function (g) → text, or one that plays it
 */
function typedCard(ctx, { body, answers, homophones = false, afterHtml = () => '', speak, autoplayText, handlers = {}, gapParts = null, help = true }) {
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        ${body}
        ${help ? stubbornHelp(ctx, answers[0]) : ''}
        <form id="typed-form" class="answer-form" autocomplete="off">
          <input id="typed-input" class="answer-input" type="text" lang="pl" enterkeyhint="go"
            autocorrect="off" autocapitalize="off" spellcheck="false" autocomplete="off"
            aria-label="Your answer">
        </form>
        <div id="feedback" hidden></div>
      </div>`,
    actions: `<button class="btn primary" data-action="check">Check</button>`,
  });
  if (autoplayText && settings().autoplay) tts.autoSpeak(autoplayText);

  const input = $('#typed-input');
  const detach = attachAccentBar(input, () => check());
  $('#typed-form').addEventListener('submit', (e) => { e.preventDefault(); check(); });

  function check() {
    if (input.disabled) return;
    if (!input.value.trim()) { input.focus(); return; }
    // On gap cards, typing the whole sentence still counts the word in the gap.
    const given = gapParts ? extractGap(input.value, gapParts.before, gapParts.after) : input.value;
    const g = grade(given, answers, { homophones });
    const fb = $('#feedback');
    fb.hidden = false;
    detach();
    input.blur();
    hideAccentBar();
    input.disabled = true;
    const correct = g.result === 'correct';
    const shown = correct ? esc(g.expected)
      : diffExpected(input.value, g.expected).map((s) => (s.type === 'diff' ? `<mark>${esc(s.text)}</mark>` : esc(s.text))).join('');
    fb.innerHTML = `
      <p class="verdict ${correct ? 'ok' : g.result === 'wrong' ? 'bad' : 'warn'}">${MESSAGES[g.result]}</p>
      <p class="answer-word pl" lang="pl">${shown}</p>
      ${g.result === 'homophone' ? `<p class="small muted">Both spellings sound the same; this word is written with the letters highlighted.</p>` : ''}
      ${afterHtml(g)}`;
    document.getElementById('actions').innerHTML = outcomeActions(g.rating, correct);
    if (speak) {
      // `speak` is text to say, or a function returning text (or playing it itself).
      const t = typeof speak === 'function' ? speak(g) : speak;
      if (typeof t === 'string') tts.speak(t);
    }
    fb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    onAction({
      ...handlers,
      say: sayEl,
      finish: guard((b) => ctx.done(Number(b.dataset.rating), answerLog(input.value, g.result))),
    });
  }

  onAction({ ...handlers, say: sayEl, check: () => check() });
}

/** What gets stored with the review: the answer, how it was marked, and any first try. */
function answerLog(typed, result, first = null) {
  return { typed, result, ...(first != null ? { first } : {}) };
}

// ---- Vocabulary: recognition (Polish → English, self-graded) --------------

function rec(ctx) {
  const { item } = ctx;
  const ex = resolveExample(item.examples?.[0], genders());
  const exG = speakerGender(item.examples?.[0]);
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        <p class="prompt pl" lang="pl">${esc(item.pl)}</p>
        ${registerPill(item)}
        ${audioRow()}
        <div id="answer" hidden class="details">${itemDetails(item, { showWord: false })}</div>
      </div>`,
    actions: `<button class="btn primary" data-action="reveal">Show answer</button>`,
  });
  if (settings().autoplay) tts.autoSpeak(item.pl);
  onAction({
    play: () => tts.speak(item.pl),
    slow: () => tts.speak(item.pl, { slow: true }),
    say: sayEl,
    reveal: () => {
      $('#answer').hidden = false;
      document.getElementById('actions').innerHTML = gradeButtons(ctx);
      if (settings().autoplay && ex) tts.autoSpeak(ex.pl, { gender: exG });
    },
    grade: guard((el) => ctx.done(Number(el.dataset.rating))),
  });
}

// ---- Vocabulary: production (English → Polish, typed) ----------------------

function prod(ctx) {
  const { item } = ctx;
  typedCard(ctx, {
    body: `
      <p class="question">How do you say…</p>
      <p class="prompt">${esc(item.en)}</p>
      <p class="muted small">${esc(item.pos ?? '')}${item.prodHint ? ` · ${esc(item.prodHint)}` : ''} ${registerPill(item)}</p>`,
    answers: [item.pl, ...(item.alts ?? [])],
    speak: (g) => g.expected,
    afterHtml: () => `<div class="details">${itemDetails(item, { showWord: false })}</div>`,
  });
}

// ---- Vocabulary: sentence gap (typed) -------------------------------------

function gap(ctx) {
  const { item } = ctx;
  const ex = gapExample(item, genders());
  if (!ex) return rec(ctx); // content guarantees a gap; fall back gracefully
  const exG = speakerGender((item.examples ?? []).find((e) => (e.v ? e.v.mf?.gap : e.gap)));
  const parts = splitGap(ex.pl, ex.gap);
  const hint = normalise(ex.gap) !== normalise(item.pl) ? ` <span class="muted">(${esc(item.pl)})</span>` : '';
  typedCard(ctx, {
    body: `
      <p class="question">Fill the gap${hint}</p>
      <p class="sentence pl" lang="pl">${esc(parts.before)}<span class="blank">&nbsp;?&nbsp;</span>${esc(parts.after)}</p>
      <p class="muted">${esc(ex.en)}${ex.speaker === 'partner' ? ' <span class="small">(your partner says)</span>' : ''}</p>`,
    answers: [ex.gap, ...(ex.gapAlts ?? [])],
    gapParts: parts,
    speak: () => tts.speak(ex.pl, { gender: exG }),
    afterHtml: () => `
      <p class="pl" lang="pl">${esc(parts.before)}<strong>${esc(ex.gap)}</strong>${esc(parts.after)}</p>
      <details class="more"><summary>About ${esc(item.pl)}</summary>${itemDetails(item)}</details>`,
  });
}

// ---- Vocabulary: word dictation (hear it, spell it) ------------------------

function vdict(ctx) {
  const { item } = ctx;
  typedCard(ctx, {
    body: `
      <p class="question">Type the word you hear</p>
      ${audioRow()}
      ${noVoiceNote(item.pl)}
      <p class="muted hint">Meaning: ${esc(item.en)}</p>`,
    answers: [item.pl],
    homophones: true,
    autoplayText: item.pl,
    speak: (g) => g.expected,
    afterHtml: () => `<details class="more"><summary>About ${esc(item.pl)}</summary>${itemDetails(item)}</details>`,
    handlers: {
      play: () => tts.speak(item.pl),
      slow: () => tts.speak(item.pl, { slow: true }),
    },
  });
}

// ---- Vocabulary: sentence dictation (hear a sentence, type all of it) -------

const WORD_NOTE = {
  accents: 'accents', homophone: 'same sound, other spelling',
};

function sentenceFeedback(g) {
  const words = g.words.map((w) => {
    const t = esc(w.text);
    if (w.status === 'ok') return t;
    if (WORD_NOTE[w.status]) return `<mark class="slip">${t}</mark>`;
    if (w.status === 'missing') return `<mark class="missing">${t}</mark>`;
    return `<mark>${t}</mark>`;
  }).join(' ');
  const notes = [
    ...g.boundaries.map((b) => (b.kind === 'join'
      ? `<li>Word break: <span class="pl" lang="pl">${esc(b.typed)}</span> is two words, <strong class="pl" lang="pl">${esc(b.expected)}</strong>.</li>`
      : `<li>Word break: <span class="pl" lang="pl">${esc(b.typed)}</span> is one word, <strong class="pl" lang="pl">${esc(b.expected)}</strong>.</li>`)),
    ...(g.words.some((w) => w.status === 'missing') ? ['<li>Underlined words were missing.</li>'] : []),
    ...(g.extras.length ? [`<li>Not in the sentence: <span class="pl" lang="pl">${esc(g.extras.join(', '))}</span></li>`] : []),
    ...(g.slips ? ['<li>Lightly marked words were nearly right (accents, or the same sound spelt differently).</li>'] : []),
  ];
  return { words, notes: notes.length ? `<ul class="small sentence-notes">${notes.join('')}</ul>` : '' };
}

/**
 * A typed whole-sentence answer, marked word by word (gradeSentence).
 *   body: HTML above the box; answer: the Polish expected; voice: how to play it
 *   autoplay: play the answer when the card appears (dictation)
 *   afterHtml: extra HTML after marking; handlers: extra actions (e.g. play/slow)
 */
/**
 * A typed sentence, marked word by word. `next`, when given, makes this an in-between step:
 * one Continue button that calls next() instead of grading the card, and no audio.
 */
function typedSentenceCard(ctx, { body, answer, voice = {}, autoplay = false, afterHtml = '', handlers = {}, next = null }) {
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        ${body}
        <form id="typed-form" class="answer-form" autocomplete="off">
          <textarea id="typed-input" class="answer-input sentence-input" rows="2" lang="pl" enterkeyhint="go"
            autocorrect="off" autocapitalize="off" spellcheck="false" autocomplete="off"
            aria-label="Your answer"></textarea>
        </form>
        <div id="feedback" hidden></div>
      </div>`,
    actions: `<button class="btn primary" data-action="check">Check</button>`,
  });
  if (autoplay && settings().autoplay) tts.autoSpeak(answer, voice);
  const input = $('#typed-input');
  const detach = attachAccentBar(input, () => check());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); check(); } });
  $('#typed-form').addEventListener('submit', (e) => { e.preventDefault(); check(); });

  function check() {
    if (input.disabled) return;
    if (!input.value.trim()) { input.focus(); return; }
    const g = gradeSentence(input.value, answer);
    detach();
    input.blur();
    hideAccentBar();
    input.disabled = true;
    const correct = g.result === 'correct';
    const { words, notes } = sentenceFeedback(g);
    const fb = $('#feedback');
    fb.hidden = false;
    fb.innerHTML = `
      <p class="verdict ${correct ? 'ok' : g.result === 'wrong' ? 'bad' : 'warn'}">${SENTENCE_MESSAGES[g.result]}</p>
      <p class="sentence pl answer-word" lang="pl">${words}
        <button class="icon-btn small inline" data-action="say" data-text="${esc(answer)}" ${voice.gender ? `data-gender="${voice.gender}"` : ''} aria-label="Play">${speakerIcon}</button></p>
      ${notes}
      ${typeof afterHtml === 'function' ? afterHtml(g) : afterHtml}`;
    document.getElementById('actions').innerHTML = next
      ? '<button class="btn primary" data-action="continue">Continue</button>'
      : outcomeActions(g.rating, correct);
    if (!next) tts.speak(answer, voice);
    fb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (next) { onAction({ ...handlers, say: sayEl, continue: guard(() => next()) }); return; }
    onAction({ ...handlers, say: sayEl, finish: guard((b) => ctx.done(Number(b.dataset.rating), answerLog(input.value, g.result))) });
  }

  onAction({ ...handlers, say: sayEl, check: () => check() });
}

function sdict(ctx) {
  const { item } = ctx;
  const raw = item.examples?.[0];
  const ex = resolveExample(raw, genders());
  if (!ex) return vdict(ctx);
  const voice = { gender: speakerGender(raw), variety: true };
  typedSentenceCard(ctx, {
    body: `
      <p class="question">Type the sentence you hear</p>
      ${audioRow()}
      ${noVoiceNote(ex.pl)}
      <p class="muted small">Every word counts, including where each one starts and ends. Punctuation and capitals don't.</p>`,
    answer: ex.pl, voice, autoplay: true,
    afterHtml: `
      <p class="muted">${esc(ex.en)}${ex.speaker === 'partner' ? ' <span class="small">(your partner says)</span>' : ''}</p>
      <details class="more"><summary>About ${esc(item.pl)}</summary>${itemDetails(item)}</details>`,
    handlers: {
      play: () => tts.speak(ex.pl, voice),
      slow: () => tts.speak(ex.pl, { ...voice, slow: true }),
    },
  });
}

// ---- Vocabulary: listening (hear a sentence, then self-grade) --------------

function vlisten(ctx) {
  const { item } = ctx;
  const ex = resolveExample(item.examples?.[0], genders()) ?? { pl: item.pl, en: item.en };
  // A random recorded voice (of the speaker's gender, if the sentence has one) trains the ear.
  const voice = { gender: speakerGender(item.examples?.[0]), variety: true };
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        <p class="question">Listen. What does it mean?</p>
        ${audioRow()}
        ${noVoiceNote(item.pl)}
        <div id="answer" hidden class="details">
          <p class="sentence pl" lang="pl">${esc(ex.pl)}</p>
          <p class="answer">${esc(ex.en)}</p>
          <details class="more"><summary>About ${esc(item.pl)}</summary>${itemDetails(item)}</details>
        </div>
      </div>`,
    actions: `<button class="btn primary" data-action="reveal">Show text</button>`,
  });
  if (settings().autoplay) tts.autoSpeak(ex.pl, voice);
  onAction({
    play: () => tts.speak(ex.pl, voice),
    slow: () => tts.speak(ex.pl, { ...voice, slow: true }),
    say: sayEl,
    reveal: () => {
      $('#answer').hidden = false;
      document.getElementById('actions').innerHTML = gradeButtons(ctx);
    },
    grade: guard((el) => ctx.done(Number(el.dataset.rating))),
  });
}

// ---- Whole sentence: say it in your head, then compare (self-graded) --------

/**
 * Shared by vocabulary "say" cards and dialogue "say" cards.
 *   en: the English to express; pl: the Polish to compare with; gender: speaker's voice
 *   context: optional HTML above the prompt (e.g. the previous dialogue line)
 *   hint: optional small hint line; details: HTML shown after reveal
 */
function sayCard(ctx, { en, pl, gender = null, context = '', hint = '', details = '' }) {
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        ${context}
        <p class="question">How would you say…</p>
        <p class="prompt sentence-prompt">${esc(en)}</p>
        ${hint ? `<p class="muted small">${hint}</p>` : ''}
        <p class="muted small">Say it in your head, then check.</p>
        <div id="answer" hidden class="details">
          <p class="sentence pl" lang="pl">${esc(pl)}
            <button class="icon-btn small inline" data-action="say" data-text="${esc(pl)}" ${gender ? `data-gender="${gender}"` : ''} aria-label="Play">${speakerIcon}</button></p>
          ${details}
        </div>
      </div>`,
    actions: `<button class="btn primary" data-action="reveal">Show Polish</button>`,
  });
  onAction({
    say: sayEl,
    reveal: () => {
      $('#answer').hidden = false;
      document.getElementById('actions').innerHTML = gradeButtons(ctx);
      tts.speak(pl, { gender });
    },
    grade: guard((el) => ctx.done(Number(el.dataset.rating))),
  });
}

function vsay(ctx) {
  const { item } = ctx;
  const ex = resolveExample(item.examples?.[0], genders());
  if (!ex) return rec(ctx);
  sayCard(ctx, {
    en: ex.en, pl: ex.pl, gender: speakerGender(item.examples[0]),
    // No "uses …" hint (it gives the answer away); just say when it's formal.
    hint: registerPill(item),
    details: `<details class="more"><summary>About ${esc(item.pl)}</summary>${itemDetails(item)}</details>`,
  });
}

// ---- Vocabulary: verb forms (type the "I", "you" and "they" forms) ----------

const FORM_ROWS = [['ja', 'I'], ['ty', 'you'], ['oni', 'they']];

function vforms(ctx) {
  const { item } = ctx;
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        <p class="question">Present tense of</p>
        <p class="prompt pl" lang="pl">${esc(item.pl)} <span class="muted small">(${esc(item.en)})</span></p>
        ${stubbornHelp(ctx, '')}
        <form id="forms-form" class="forms-form" autocomplete="off">
          ${FORM_ROWS.map(([p, en], i) => `
            <label class="form-row"><span class="who">${p} <span class="muted small">(${en})</span></span>
              <input class="answer-input" data-i="${i}" type="text" lang="pl" enterkeyhint="${i < 2 ? 'next' : 'go'}"
                autocorrect="off" autocapitalize="off" spellcheck="false" autocomplete="off" aria-label="${en}">
              <span class="form-mark" aria-live="polite"></span></label>`).join('')}
        </form>
        <div id="feedback" hidden></div>
      </div>`,
    actions: `<button class="btn primary" data-action="check">Check</button>`,
  });
  const inputs = [...document.querySelectorAll('#forms-form input')];
  const detach = inputs.map((inp) => attachAccentBar(inp, () => check()));
  inputs.forEach((inp, i) => inp.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (i < inputs.length - 1) inputs[i + 1].focus(); else check();
  }));
  $('#forms-form').addEventListener('submit', (e) => { e.preventDefault(); check(); });

  function check() {
    if (inputs[0].disabled) return;
    const empty = inputs.find((inp) => !inp.value.trim());
    if (empty) { empty.focus(); return; }
    detach.forEach((d) => d());
    inputs.forEach((inp) => { inp.blur(); inp.disabled = true; });
    hideAccentBar();
    const results = FORM_ROWS.map(([p], i) => grade(inputs[i].value, [item.forms[p]]));
    results.forEach((g, i) => {
      const mark = inputs[i].parentElement.querySelector('.form-mark');
      mark.className = `form-mark ${g.result === 'correct' ? 'ok' : g.result === 'wrong' ? 'bad' : 'warn'}`;
      mark.textContent = g.result === 'correct' ? '✓' : g.result === 'wrong' ? '✗' : '~';
      if (g.result !== 'correct') {
        mark.insertAdjacentHTML('afterend', `<span class="form-fix pl" lang="pl">${esc(item.forms[FORM_ROWS[i][0]])}</span>`);
      }
    });
    const wrong = results.filter((g) => g.result === 'wrong').length;
    const slips = results.filter((g) => g.result !== 'correct' && g.result !== 'wrong').length;
    const rating = wrong ? Rating.Again : slips ? Rating.Hard : Rating.Good;
    const correct = !wrong && !slips;
    const fb = $('#feedback');
    fb.hidden = false;
    fb.innerHTML = `
      <p class="verdict ${correct ? 'ok' : wrong ? 'bad' : 'warn'}">${correct ? 'Correct' : wrong ? 'Not quite' : 'Nearly: watch the accents'}</p>
      ${formsTable(item).replace('<details class="forms">', '<details class="forms" open>')}`;
    document.getElementById('actions').innerHTML = outcomeActions(rating, correct);
    tts.speak(FORM_ROWS.map(([p]) => item.forms[p]).join(', '));
    fb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const typed = FORM_ROWS.map(([p], i) => `${p}=${inputs[i].value.trim()}`).join('; ');
    onAction({
      say: sayEl,
      finish: guard((b) => ctx.done(Number(b.dataset.rating), answerLog(typed, wrong ? 'wrong' : slips ? 'accents' : 'correct'))),
    });
  }
  onAction({ say: sayEl, check: () => check() });
  inputs[0].focus();
}

// ---- Vocabulary: contrast (which of these look-alikes fits the situation?) ---

function contrast(ctx) {
  const c = ctx.item;
  const sc = c.scenarios[Math.floor(Math.random() * c.scenarios.length)];
  const options = shuffle(c.options);
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        <p class="question">Which fits? <span class="muted small">${esc(c.title)}</span></p>
        <p class="prompt sentence-prompt">${esc(sc.en)}</p>
        <div id="feedback" hidden></div>
      </div>`,
    actions: `<div class="options">${options.map((o) =>
      `<button class="btn option pl" lang="pl" data-action="choose" data-value="${esc(o.pl)}">${esc(o.pl)}</button>`).join('')}</div>`,
  });
  onAction({
    choose: guard((el) => {
      const chosen = el.dataset.value;
      const best = chosen === sc.answer;
      const ok = best || (sc.also ?? []).includes(chosen);
      const fb = $('#feedback');
      fb.hidden = false;
      fb.innerHTML = `
        <p class="verdict ${best ? 'ok' : ok ? 'warn' : 'bad'}">${best ? 'Correct' : ok ? 'Also fine' : 'Not quite'}</p>
        <p class="answer-word pl" lang="pl">${esc(sc.answer)}
          <button class="icon-btn small inline" data-action="say" data-text="${esc(sc.answer)}" aria-label="Play">${speakerIcon}</button></p>
        ${sc.why ? `<p class="note">${esc(sc.why)}</p>` : ''}
        ${c.summary ? `<p class="small">${esc(c.summary)}</p>` : ''}
        <ul class="contrast-list">${c.options.map((o) => `
          <li class="${o.pl === sc.answer ? 'is-answer' : o.pl === chosen ? 'is-chosen' : ''}">
            <span class="pl" lang="pl">${esc(o.pl)}</span> <span class="small">${esc(o.use)}</span></li>`).join('')}</ul>`;
      document.getElementById('actions').innerHTML = outcomeActions(ok ? Rating.Good : Rating.Again, ok);
      tts.speak(sc.answer);
      onAction({
        say: sayEl,
        finish: guard((b) => ctx.done(Number(b.dataset.rating), answerLog(chosen, best ? 'correct' : ok ? 'also' : 'wrong'))),
      });
      fb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }),
  });
}

// ---- Dialogues -----------------------------------------------------------------

/** The line before this one, shown for context (text, translation and play button). */
function previousLine(ctx) {
  const lines = ctx.topic.items;
  const i = lines.indexOf(ctx.item);
  if (i <= 0) return `<p class="scene muted small">${esc(ctx.topic.lesson?.summary ?? ctx.topic.title)}</p>`;
  const p = resolveLine(lines[i - 1], ctx.topic.cast, genders());
  return `<div class="prev-line">
    <span class="who small">${esc(roleLabel(p.who, ctx.topic.cast))}:</span>
    <span class="pl" lang="pl">${esc(p.pl)}</span>
    <button class="icon-btn small inline" data-action="say" data-text="${esc(p.pl)}" ${p.gender ? `data-gender="${p.gender}"` : ''} aria-label="Play previous line">${speakerIcon}</button>
    <span class="muted small en">${esc(p.en)}</span>
  </div>`;
}

function dlisten(ctx) {
  const line = resolveLine(ctx.item, ctx.topic.cast, genders());
  const voice = { gender: line.gender };
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        ${previousLine(ctx)}
        <p class="question">${esc(roleLabel(line.who, ctx.topic.cast))} ${line.who === 'learner' ? 'say' : 'says'}…</p>
        ${audioRow()}
        ${noVoiceNote(line.pl)}
        <div id="answer" hidden class="details">
          <p class="sentence pl" lang="pl">${esc(line.pl)}</p>
          <p class="answer">${esc(line.en)}</p>
          ${line.note ? `<p class="note">${esc(line.note)}</p>` : ''}
        </div>
      </div>`,
    actions: `<button class="btn primary" data-action="reveal">Show text</button>`,
  });
  if (settings().autoplay) tts.autoSpeak(line.pl, voice);
  onAction({
    play: () => tts.speak(line.pl, voice),
    slow: () => tts.speak(line.pl, { ...voice, slow: true }),
    say: sayEl,
    reveal: () => { $('#answer').hidden = false; document.getElementById('actions').innerHTML = gradeButtons(ctx); },
    grade: guard((el) => ctx.done(Number(el.dataset.rating))),
  });
}

function dsay(ctx) {
  const line = resolveLine(ctx.item, ctx.topic.cast, genders());
  const to = line.to && line.to !== 'all'
    ? `, to ${esc(roleLabel(line.to, ctx.topic.cast).replace(/^(Your|Her|His|Our) /, (w) => w.toLowerCase()))}` : '';
  const voice = { gender: line.gender };
  const intro = (step) => `
      ${previousLine(ctx)}
      <p class="small muted">Your turn${to}.${step ? ` <span class="pill">Build-up ${step} of 3</span>` : ''}</p>
      <p class="prompt sentence-prompt">${esc(line.en)}</p>`;
  const whole = () => typedSentenceCard(ctx, {
    body: `${intro(parts ? 3 : 0)}<p class="small muted">${parts ? 'Now the whole line' : 'Type it in Polish'}:</p>`,
    answer: line.pl,
    voice,
    afterHtml: (g) => `${line.note ? `<p class="note">${esc(line.note)}</p>` : ''}
      ${g.result === 'correct' ? '' : '<p class="small muted">Said it differently but correctly? Tap <em>I was right</em>.</p>'}`,
  });

  // Until a line has been got right once, build it up: first part (with the rest shown),
  // second part (with the first shown), then the whole line, which is the one marked.
  // Also for a line that keeps going wrong, while it's being relearnt (not when it's simply due).
  const record = state.records.get(ctx.def.id);
  const relearning = record && record.state !== 2 && timesWrong(record) >= STUBBORN;
  const parts = (record?.successes ?? 0) > 0 && !relearning ? null : splitForBuildUp(line.pl);
  if (!parts) { whole(); return; }
  const [first, second] = parts;
  const step = (n, answer, shown) => typedSentenceCard(ctx, {
    body: `${intro(n)}
      <p class="small muted">Type the missing part:</p>
      <p class="sentence pl build-up" lang="pl">${n === 1 ? `<span class="blank">…</span> ${esc(shown)}` : `${esc(shown)} <span class="blank">…</span>`}</p>`,
    answer, voice,
    next: n === 1 ? () => step(2, second, first) : whole,
  });
  step(1, first, second);
}

// ---- Pronunciation: listen and choose --------------------------------------

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function listen(ctx) {
  const { item } = ctx;
  const spec = item.listen;
  const answer = spec.answer ?? item.pl;
  const options = shuffle(spec.options);
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        <p class="question">${esc(spec.q ?? 'Which word did you hear?')}</p>
        ${audioRow()}
        ${noVoiceNote(item.pl)}
        <div id="feedback" hidden></div>
      </div>`,
    actions: `<div class="options">${options.map((o) =>
      `<button class="btn option pl" lang="pl" data-action="choose" data-value="${esc(o)}">${esc(o)}</button>`).join('')}</div>`,
  });
  if (settings().autoplay) tts.autoSpeak(item.pl);

  onAction({
    play: () => tts.speak(item.pl),
    slow: () => tts.speak(item.pl, { slow: true }),
    choose: guard((el) => {
      const correct = el.dataset.value === answer;
      const fb = $('#feedback');
      fb.hidden = false;
      fb.innerHTML = `
        <p class="verdict ${correct ? 'ok' : 'bad'}">${correct ? 'Correct' : 'Not quite'}</p>
        <p class="answer-word pl" lang="pl">${esc(item.pl)}</p>
        <p class="muted">${esc(item.en)}</p>
        ${!correct ? `<p class="small">You chose <span class="pl" lang="pl">${esc(el.dataset.value)}</span>. ${lessonLink(ctx)}</p>` : ''}`;
      document.getElementById('actions').innerHTML = outcomeActions(correct ? Rating.Good : Rating.Again, correct);
      if (!correct) tts.speak(item.pl);
      onAction({
        play: () => tts.speak(item.pl),
        slow: () => tts.speak(item.pl, { slow: true }),
        finish: guard((b) => ctx.done(Number(b.dataset.rating), answerLog(el.dataset.value, correct ? 'correct' : 'wrong'))),
      });
    }),
  });
}

// ---- Pronunciation: dictation ---------------------------------------------

function dict(ctx) {
  const { item } = ctx;
  typedCard(ctx, {
    body: `
      <p class="question">Type what you hear</p>
      ${audioRow()}
      ${noVoiceNote(item.pl)}
      <p class="muted hint">Meaning: ${esc(item.en)}</p>`,
    answers: [item.pl, ...(item.alts ?? [])],
    homophones: true,
    autoplayText: item.pl,
    speak: (g) => g.expected,
    afterHtml: (g) => (g.result === 'wrong' ? `<p class="small">${lessonLink(ctx)}</p>` : ''),
    handlers: {
      play: () => tts.speak(item.pl),
      slow: () => tts.speak(item.pl, { slow: true }),
    },
  });
}

// ---- Pronunciation: stress spotting ---------------------------------------

function stress(ctx) {
  const { item } = ctx;
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}
      <div class="card study">
        <p class="question">Tap the stressed syllable</p>
        <p class="muted">${esc(item.en)}</p>
        <div id="feedback" hidden></div>
      </div>`,
    actions: `<div class="syllables">${item.syll.map((s, i) =>
      `<button class="btn syll pl" lang="pl" data-action="pick" data-i="${i}">${esc(s)}</button>`).join('')}</div>`,
  });

  onAction({
    pick: guard((el) => {
      const i = Number(el.dataset.i);
      const correct = i === item.stress;
      const word = item.syll.map((s, k) => (k === item.stress ? `<strong class="stressed">${esc(s.toUpperCase())}</strong>` : esc(s))).join('·');
      const fb = $('#feedback');
      fb.hidden = false;
      fb.innerHTML = `
        <p class="verdict ${correct ? 'ok' : 'bad'}">${correct ? 'Correct' : 'Not quite'}</p>
        <p class="answer-word pl" lang="pl">${word}</p>
        ${item.stressNote ? `<p class="note">${esc(item.stressNote)}</p>` : ''}
        ${audioRow()}
        ${!correct ? `<p class="small">${lessonLink(ctx)}</p>` : ''}`;
      document.getElementById('actions').innerHTML = outcomeActions(correct ? Rating.Good : Rating.Again, correct);
      tts.speak(item.pl);
      onAction({
        play: () => tts.speak(item.pl),
        slow: () => tts.speak(item.pl, { slow: true }),
        finish: guard((b) => ctx.done(Number(b.dataset.rating), answerLog(item.syll[i], correct ? 'correct' : 'wrong'))),
      });
    }),
  });
}

// ---- Grammar drills ---------------------------------------------------------

/** Shared prompt: sentence with a blank, base-form hint and translation. */
function drillPrompt(d, ctx, gender = null) {
  const parts = splitGap(d.pl, d.gap);
  // A topic's rule of thumb, shown on its drills until each is got right twice (or keeps going wrong).
  const rec = state.records.get(ctx.def.id);
  const note = ctx.topic.drillNote && ((rec?.successes ?? 0) < 2 || isStubborn(ctx))
    ? `<p class="rule small">${esc(ctx.topic.drillNote)}</p>` : '';
  return {
    parts,
    html: `${note}
      <p class="question">${esc(d.prompt ?? (d.type === 'choose' ? 'Choose the right form' : 'Fill the gap'))}</p>
      <p class="sentence pl" lang="pl">${esc(parts.before)}<span class="blank">&nbsp;?&nbsp;</span>${esc(parts.after)}${d.hint ? ` <span class="hint-word">(${esc(d.hint)})</span>` : ''}</p>
      <p class="muted">${esc(d.en)}${d.speaker === 'partner' ? ' <span class="small">(your partner says)</span>' : ''}</p>`,
    full: `<p class="sentence pl" lang="pl">${esc(parts.before)}<strong>${esc(d.gap)}</strong>${esc(parts.after)}
      <button class="icon-btn small inline" data-action="say" data-text="${esc(d.pl)}" ${gender ? `data-gender="${gender}"` : ''} aria-label="Play sentence">${speakerIcon}</button></p>`,
    why: (correct) => (correct ? '' : `<p class="reason">${esc(d.reason ?? '')}</p><p class="small">${lessonLink(ctx)}</p>`),
  };
}

function gchoose(ctx) {
  const d = resolveDrill(ctx.item, genders());
  const dG = speakerGender(ctx.item);
  const p = drillPrompt(d, ctx, dG);
  const options = shuffle(d.options);
  render({
    title: ctx.title, back: ctx.back,
    body: `${ctx.head}<div class="card study drill">${p.html}<div id="feedback" hidden></div></div>`,
    actions: `<div class="options">${options.map((o) =>
      `<button class="btn option pl" lang="pl" data-action="choose" data-value="${esc(o)}">${esc(o)}</button>`).join('')}</div>`,
  });
  onAction({
    choose: guard((el) => {
      const correct = el.dataset.value === d.gap;
      const fb = $('#feedback');
      fb.hidden = false;
      fb.innerHTML = `
        <p class="verdict ${correct ? 'ok' : 'bad'}">${correct ? 'Correct' : 'Not quite'}</p>
        ${p.full}
        ${!correct ? `<p class="small">You chose <span class="pl" lang="pl">${esc(el.dataset.value)}</span>.</p>` : ''}
        ${p.why(correct)}`;
      document.getElementById('actions').innerHTML = outcomeActions(correct ? Rating.Good : Rating.Again, correct);
      tts.speak(d.pl, { gender: dG });
      onAction({
        say: sayEl,
        finish: guard((b) => ctx.done(Number(b.dataset.rating), answerLog(el.dataset.value, correct ? 'correct' : 'wrong'))),
      });
    }),
  });
}

function gtype(ctx) {
  const d = resolveDrill(ctx.item, genders());
  const dG = speakerGender(ctx.item);
  const p = drillPrompt(d, ctx, dG);
  typedCard(ctx, {
    body: p.html,
    answers: [d.gap, ...(d.alts ?? [])],
    gapParts: p.parts,
    speak: () => tts.speak(d.pl, { gender: dG }),
    afterHtml: (g) => `${p.full}${p.why(g.result === 'correct')}`,
  });
}

export const EXERCISES = {
  'grammar/choose': gchoose,
  'grammar/type': gtype,
  'vocabulary/rec': rec,
  'vocabulary/prod': prod,
  'vocabulary/gap': gap,
  'vocabulary/listen': vlisten,
  'vocabulary/dict': vdict,
  'vocabulary/sdict': sdict,
  'vocabulary/say': vsay,
  'vocabulary/contrast': contrast,
  'vocabulary/forms': vforms,
  'dialogues/listen': dlisten,
  'dialogues/say': dsay,
  'pronunciation/listen': listen,
  'pronunciation/dict': dict,
  'pronunciation/stress': stress,
};

export function exerciseFor(def) {
  return EXERCISES[`${def.module}/${def.kind}`] ?? EXERCISES[`vocabulary/${def.kind}`];
}
