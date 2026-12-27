import { Mode } from '../Mode.js?v=20261226a';
import { getRuntimeConfig } from '../../core/runtime.js?v=20261226a';
import { ClockScene } from './ClockScene.js?v=20261226a';
import {
  MINUTE_MS,
  formatClockLabel,
  getClockTime,
  minuteKey,
  msUntilNextMinute,
  normalizeTimeZone
} from './clockTime.js?v=20261226a';

export class RealTimeMode extends Mode {
  static id = 'realtime';
  static label = 'Real Time';
  static description = 'A painter behind frosted glass keeps the clock';

  constructor(context) {
    super(context);

    const config = getRuntimeConfig().realTime || {};
    this.timeZone = normalizeTimeZone(config.timeZone);
    this._stopped = true;
    this._lastMinuteKey = null;
    this._boundaryTimer = null;
    this._watchdogTimer = null;
    this._resizeObserver = null;
    this._reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    this._onVisibilityChange = () => {
      if (this._stopped || document.hidden) return;
      this._syncSettled(new Date());
      this._scheduleBoundary();
    };

    this.el = document.createElement('section');
    this.el.className = 'rt';
    this.el.setAttribute('role', 'img');
    this.el.setAttribute('aria-label', 'Real Time clock');

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'rt-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.el.appendChild(this.canvas);
    this.container.appendChild(this.el);

    this.scene = new ClockScene(this.canvas);
  }

  start() {
    this._stopped = false;
    document.addEventListener('visibilitychange', this._onVisibilityChange);

    this._resizeObserver = new ResizeObserver(() => this.scene.resize());
    this._resizeObserver.observe(this.el);
    this.scene.resize();

    this._syncSettled(new Date());
    this._scheduleBoundary();

    // Background tabs and sleeping displays can delay a single timeout, so a
    // low-frequency watchdog catches any minute that was missed altogether.
    this._watchdogTimer = setInterval(() => {
      if (this._stopped || document.hidden) return;
      const time = getClockTime(new Date(), this.timeZone);
      if (minuteKey(time) !== this._lastMinuteKey) this._onBoundary();
    }, 15000);
  }

  stop() {
    this._stopped = true;
    document.removeEventListener('visibilitychange', this._onVisibilityChange);

    if (this._boundaryTimer) {
      clearTimeout(this._boundaryTimer);
      this._boundaryTimer = null;
    }
    if (this._watchdogTimer) {
      clearInterval(this._watchdogTimer);
      this._watchdogTimer = null;
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (this.scene) this.scene.destroy();
  }

  _syncSettled(date) {
    const time = getClockTime(date, this.timeZone);
    this._lastMinuteKey = minuteKey(time);
    this._updateLabel(time);
    this.scene.showMoment(time, { schedule: !this._reducedMotion.matches });
  }

  _updateLabel(time) {
    this.el.setAttribute('aria-label', `Real Time clock showing ${formatClockLabel(time)}`);
  }

  _scheduleBoundary() {
    if (this._boundaryTimer) {
      clearTimeout(this._boundaryTimer);
      this._boundaryTimer = null;
    }
    if (this._stopped) return;

    this._boundaryTimer = setTimeout(() => this._onBoundary(), msUntilNextMinute() + 35);
  }

  _onBoundary() {
    if (this._stopped) return;

    const now = new Date();
    const time = getClockTime(now, this.timeZone);
    const key = minuteKey(time);
    if (key === this._lastMinuteKey) {
      this._scheduleBoundary();
      return;
    }

    const lateBy = MINUTE_MS - msUntilNextMinute(now.getTime());
    this._lastMinuteKey = key;
    this._updateLabel(time);

    if (this._reducedMotion.matches) {
      this.scene.showMoment(time, { schedule: false });
    } else if (lateBy > 1800) {
      this.scene.showMoment(time);
    } else {
      this.scene.playMinute(time, lateBy);
    }

    this._scheduleBoundary();
  }
}
