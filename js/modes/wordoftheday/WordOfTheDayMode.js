import { Mode } from '../Mode.js';
import { WORDS } from './words.js';
import { wrapLines } from '../../core/wrap.js';
import { GRID_COLS } from '../../core/config.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Stable day number based on the local calendar date. */
function dayNumber(date = new Date()) {
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS
  );
}

export class WordOfTheDayMode extends Mode {
  static id = 'wordoftheday';
  static label = 'Word of the Day';
  static description = 'A new word and definition each day';

  constructor(context) {
    super(context);
    this._day = dayNumber();
    this.index = this._day % WORDS.length;
    this._dayCheck = null;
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
    const definition = wrapLines(entry.definition, GRID_COLS, 3);

    const lines = [
      '',
      entry.word,
      `- ${entry.partOfSpeech} -`,
      ...definition
    ];

    while (lines.length < 6) lines.push('');

    this.board.displayMessage(lines);
  }
}
