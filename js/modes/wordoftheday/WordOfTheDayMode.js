import { Mode } from '../Mode.js';

// Word source:
//   ./words.js       — generated list with definitions (default)
//   ./words-light.js — curated 30-word list with definitions
// To use the curated list, change the import below.
import { WORDS } from './words.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/** Stable day number based on the local calendar date. */
function dayNumber(date = new Date()) {
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS
  );
}

/**
 * Deterministic, well-distributed index for a day. This avoids walking through
 * a large alphabetical list in order (which would show the same letter for
 * days on end).
 */
function pickIndex(day, length) {
  return Math.abs(Math.imul(day, 2654435761)) % length;
}

/** The light list uses objects; the full list is a plain array of strings. */
function normalizeEntry(entry) {
  return typeof entry === 'string' ? { word: entry } : entry;
}

export class WordOfTheDayMode extends Mode {
  static id = 'wordoftheday';
  static label = 'Word of the Day';
  static description = 'A dictionary-style word for today';

  constructor(context) {
    super(context);
    this._day = dayNumber();
    this.index = pickIndex(this._day, WORDS.length);
    this._dayCheck = null;

    this.el = document.createElement('section');
    this.el.className = 'wotd';
    this.el.setAttribute('aria-label', 'Word of the day');
    this.el.innerHTML = `
      <div class="wotd-calendar">
        <div class="wotd-calendar-month"></div>
        <div class="wotd-calendar-day"></div>
        <div class="wotd-calendar-year"></div>
      </div>
      <div class="wotd-content">
        <div class="wotd-kicker">Word of the Day</div>
        <h1 class="wotd-word"></h1>
        <div class="wotd-pos"></div>
        <div class="wotd-rule"></div>
        <p class="wotd-definition"></p>
      </div>
    `;

    this.calendarEl = this.el.querySelector('.wotd-calendar');
    this.monthEl = this.el.querySelector('.wotd-calendar-month');
    this.dayEl = this.el.querySelector('.wotd-calendar-day');
    this.yearEl = this.el.querySelector('.wotd-calendar-year');
    this.wordEl = this.el.querySelector('.wotd-word');
    this.posEl = this.el.querySelector('.wotd-pos');
    this.ruleEl = this.el.querySelector('.wotd-rule');
    this.definitionEl = this.el.querySelector('.wotd-definition');

    this.container.appendChild(this.el);
  }

  get shortcuts() {
    return [
      {
        keys: ['ArrowRight'],
        label: 'Next word',
        hint: '\u2192',
        action: () => this.next()
      },
      {
        keys: ['ArrowLeft'],
        label: 'Previous word',
        hint: '\u2190',
        action: () => this.prev()
      },
      {
        keys: ['ArrowUp'],
        label: 'Random word',
        hint: '\u2191',
        action: () => this.random()
      },
      {
        keys: ['t', 'T', 'ArrowDown'],
        label: "Today's word",
        hint: 'T / \u2193',
        action: () => this.showToday()
      }
    ];
  }

  start() {
    this._day = dayNumber();
    this.showToday();
    this._dayCheck = setInterval(() => {
      const today = dayNumber();
      if (today !== this._day) {
        this._day = today;
        this.showToday();
      }
    }, 60 * 1000);
  }

  stop() {
    if (this._dayCheck) {
      clearInterval(this._dayCheck);
      this._dayCheck = null;
    }
  }

  next() {
    this.index = (this.index + 1) % WORDS.length;
    this._render();
  }

  prev() {
    this.index = (this.index - 1 + WORDS.length) % WORDS.length;
    this._render();
  }

  random() {
    if (WORDS.length <= 1) {
      this._render();
      return;
    }

    // Pick a different index without ever landing on the current one.
    const offset = 1 + Math.floor(Math.random() * (WORDS.length - 1));
    this.index = (this.index + offset) % WORDS.length;
    this._render();
  }

  showToday() {
    this.index = pickIndex(this._day, WORDS.length);
    this._render();
  }

  _render() {
    const entry = normalizeEntry(WORDS[this.index]);
    const now = new Date();
    const month = MONTHS[now.getMonth()];
    const day = now.getDate();
    const year = now.getFullYear();

    this.monthEl.textContent = month;
    this.dayEl.textContent = String(day);
    this.yearEl.textContent = String(year);
    this.calendarEl.setAttribute('aria-label', `${month} ${day}, ${year}`);

    this.wordEl.textContent = entry.word;

    const hasPartOfSpeech = Boolean(entry.partOfSpeech);
    this.posEl.textContent = entry.partOfSpeech || '';
    this.posEl.hidden = !hasPartOfSpeech;

    const hasDefinition = Boolean(entry.definition);
    this.ruleEl.hidden = !hasDefinition;
    this.definitionEl.textContent = entry.definition || '';
    this.definitionEl.hidden = !hasDefinition;
  }
}
