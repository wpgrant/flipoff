/**
 * Turns touch swipes into direction callbacks: 'left', 'right', 'up', 'down'.
 * Horizontal and vertical gestures are both supported; diagonal gestures that
 * are not clearly one or the other are ignored.
 */
export class SwipeController {
  constructor({ onSwipe, target = document, threshold = 50, dominance = 1.5 } = {}) {
    this.onSwipe = onSwipe;
    this.target = target;
    this.threshold = threshold;
    this.dominance = dominance;
    this._startX = null;
    this._startY = null;

    this._handleStart = this._handleStart.bind(this);
    this._handleEnd = this._handleEnd.bind(this);
    this._handleCancel = this._handleCancel.bind(this);

    target.addEventListener('touchstart', this._handleStart, { passive: true });
    target.addEventListener('touchend', this._handleEnd, { passive: true });
    target.addEventListener('touchcancel', this._handleCancel, { passive: true });
  }

  _handleStart(event) {
    this._startX = null;
    this._startY = null;

    if (event.touches.length !== 1) return;

    // Leave taps and swipes on controls (and open panels) alone.
    if (event.target?.closest?.('button, a, input, textarea, select, .hint-panel')) {
      return;
    }

    const touch = event.touches[0];
    this._startX = touch.clientX;
    this._startY = touch.clientY;
  }

  _handleEnd(event) {
    if (this._startX === null) return;

    const startX = this._startX;
    const startY = this._startY;
    this._startX = null;
    this._startY = null;

    const touch = event.changedTouches[0];
    if (!touch) return;

    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (Math.max(absX, absY) < this.threshold) return;

    let direction = null;
    if (absX >= absY * this.dominance) {
      direction = dx > 0 ? 'right' : 'left';
    } else if (absY >= absX * this.dominance) {
      direction = dy < 0 ? 'up' : 'down';
    }

    if (direction && this.onSwipe) {
      this.onSwipe(direction);
    }
  }

  _handleCancel() {
    this._startX = null;
    this._startY = null;
  }

  destroy() {
    this.target.removeEventListener('touchstart', this._handleStart);
    this.target.removeEventListener('touchend', this._handleEnd);
    this.target.removeEventListener('touchcancel', this._handleCancel);
  }
}
