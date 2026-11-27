import { Mode } from '../Mode.js';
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

export class WordOfTheDayMode extends Mode {
  static id = 'wordoftheday';
  static label = 'Word of the Day';
  static description = 'A dictionary-style word and definition for today';

  constructor(context) {
    super(context);
    this._day = dayNumber();
    this.index = this._day % WORDS.length;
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
        keys: ['t', 'T'],
        label: "Today's word",
        hint: 'T',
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

  showToday() {
    this.index = this._day % WORDS.length;
    this._render();
  }

  _render() {
    const entry = WORDS[this.index];
    const now = new Date();
    const month = MONTHS[now.getMonth()];
    const day = now.getDate();
    const year = now.getFullYear();

    this.monthEl.textContent = month;
    this.dayEl.textContent = String(day);
    this.yearEl.textContent = String(year);
    this.calendarEl.setAttribute('aria-label', `${month} ${day}, ${year}`);

    this.wordEl.textContent = entry.word;
    this.posEl.textContent = entry.partOfSpeech;
    this.definitionEl.textContent = entry.definition;
  }
}
