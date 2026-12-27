import { Mode } from '../Mode.js?v=20261226a';
import { Board } from '../../core/Board.js?v=20261226a';
import { QUOTES } from './quotes.js?v=20261226a';

const MESSAGE_INTERVAL = 5 * 60 * 1000;

export class FlipboardMode extends Mode {
  static id = 'flipboard';
  static label = 'Flipboard';
  static description = 'Classic quotes rotating on a split-flap board';

  constructor(context) {
    super(context);
    this.board = new Board(this.container, this.soundEngine);
    this.messages = QUOTES;
    this.currentIndex = -1;
    this._timer = null;
  }

  get shortcuts() {
    return [
      {
        keys: ['Enter', ' ', 'ArrowRight'],
        label: 'Next message',
        hint: 'Enter / \u2192',
        action: () => this.next()
      },
      {
        keys: ['ArrowLeft'],
        label: 'Previous message',
        hint: '\u2190',
        action: () => this.prev()
      }
    ];
  }

  start() {
    this.next();
  }

  stop() {
    this._clearTimer();
    if (this.board) this.board.reset();
  }

  next() {
    this.currentIndex = (this.currentIndex + 1) % this.messages.length;
    this._show();
  }

  prev() {
    this.currentIndex = (this.currentIndex - 1 + this.messages.length) % this.messages.length;
    this._show();
  }

  _show() {
    this.board.displayMessage(this.messages[this.currentIndex]);
    this._scheduleNext();
  }

  _scheduleNext() {
    this._clearTimer();
    this._timer = setInterval(() => {
      if (!this.board.isTransitioning) {
        this.next();
      }
    }, MESSAGE_INTERVAL);
  }

  _clearTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }
}
