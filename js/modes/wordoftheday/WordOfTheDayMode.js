import { Mode } from '../Mode.js?v=20261226a';
import { showToast } from '../../core/toast.js?v=20261226a';
import { getRuntimeConfig } from '../../core/runtime.js?v=20261226a';

// Word source:
//   ./words.js       — generated list with definitions (default)
//   ./words-light.js — curated 30-word list with definitions
// To use the curated list, change the import below.
import { WORDS } from './words.js?v=20261226a';

const DAY_MS = 24 * 60 * 60 * 1000;
const WORDLE_STORAGE_KEY = 'flipoff.wordoftheday.wordle';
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

    this.words = WORDS;
    this.fiveLetterWords = WORDS.filter(
      (entry) => normalizeEntry(entry).word.length === 5
    );
    this.wordleOnly = this._loadWordlePreference()
      && this.fiveLetterWords.length > 0;

    this._day = dayNumber();
    const activeLength = this._activeWords().length;
    this.index = activeLength ? pickIndex(this._day, activeLength) : 0;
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
        <div class="wotd-kicker"><span class="wotd-kicker-word">Word</span> of the Day</div>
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
    this.kickerWordEl = this.el.querySelector('.wotd-kicker-word');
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
      },
      {
        keys: ['w', 'W'],
        label: 'Wordle words',
        description: 'Only show 5-letter words',
        hint: 'W',
        active: this.wordleOnly,
        action: () => this.toggleWordle()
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
    const words = this._activeWords();
    if (!words.length) return;
    this.index = (this.index + 1) % words.length;
    this._render();
  }

  prev() {
    const words = this._activeWords();
    if (!words.length) return;
    this.index = (this.index - 1 + words.length) % words.length;
    this._render();
  }

  random() {
    const words = this._activeWords();
    if (!words.length) return;
    if (words.length === 1) {
      this.index = 0;
      this._render();
      return;
    }

    // Pick a different index without ever landing on the current one.
    const offset = 1 + Math.floor(Math.random() * (words.length - 1));
    this.index = (this.index + offset) % words.length;
    this._render();
  }

  showToday() {
    const words = this._activeWords();
    if (!words.length) return;
    this.index = pickIndex(this._day, words.length);
    this._render();
  }

  toggleWordle() {
    if (!this.wordleOnly && !this.fiveLetterWords.length) {
      showToast('No 5-letter words available');
      return;
    }

    this.wordleOnly = !this.wordleOnly;
    this._saveWordlePreference();
    this.showToday();
    showToast(this.wordleOnly ? 'Wordle words on' : 'Wordle words off');
  }

  _activeWords() {
    return this.wordleOnly ? this.fiveLetterWords : this.words;
  }

  _loadWordlePreference() {
    // An explicit startup setting wins; otherwise use the saved toggle.
    const configured = getRuntimeConfig().wordOfTheDay.wordle;
    if (configured !== null) return configured;

    try {
      const stored = localStorage.getItem(WORDLE_STORAGE_KEY);
      if (stored === 'on') return true;
      if (stored === 'off') return false;
    } catch (e) {
      // Storage can be unavailable in private browsing.
    }

    return false;
  }

  _saveWordlePreference() {
    try {
      localStorage.setItem(WORDLE_STORAGE_KEY, this.wordleOnly ? 'on' : 'off');
    } catch (e) {
      // Storage can be unavailable in private browsing; the toggle still works.
    }
  }

  _render() {
    const words = this._activeWords();
    if (!words.length) return;
    const entry = normalizeEntry(words[this.index]);

    this.kickerWordEl.textContent = this.wordleOnly ? 'Wordle' : 'Word';
    this.kickerWordEl.classList.toggle('is-wordle', this.wordleOnly);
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
