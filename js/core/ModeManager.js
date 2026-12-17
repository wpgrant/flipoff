import { getRuntimeConfig } from './runtime.js';

const STORAGE_KEY = 'flipoff.mode';

/**
 * Owns the registered modes and the currently active one.
 * Switching modes stops the old mode, clears the board area, and starts the
 * new mode in a fresh container.
 */
export class ModeManager {
  constructor({ container, soundEngine, onChange }) {
    this.container = container;
    this.soundEngine = soundEngine;
    this.onChange = onChange;
    this.modes = new Map();
    this.active = null;
    this.activeId = null;
    this.cycle = getRuntimeConfig().modeCycle;
    this._cycleTimer = null;
    this._rotating = false;
  }

  register(ModeClass) {
    this.modes.set(ModeClass.id, ModeClass);
  }

  list() {
    return [...this.modes.values()].map((ModeClass) => ({
      id: ModeClass.id,
      label: ModeClass.label,
      description: ModeClass.description
    }));
  }

  has(id) {
    return this.modes.has(id);
  }

  start(id) {
    if (id === this.activeId) {
      if (this._rotating) this._scheduleCycle();
      return;
    }

    const ModeClass = this.modes.get(id);
    if (!ModeClass) return;

    if (this.active) {
      this.active.stop();
      this.active = null;
    }

    this.container.replaceChildren();
    this.activeId = id;
    this.active = new ModeClass({
      container: this.container,
      soundEngine: this.soundEngine
    });
    this.active.start();

    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch (e) {
      // Storage can be unavailable in private browsing; mode still works.
    }

    if (this.onChange) this.onChange(this.active);
    if (this._rotating) this._scheduleCycle();
  }

  /** Registered modes from the runtime cycle configuration, in order. */
  cycleModes() {
    const configured = Array.isArray(this.cycle.modes) ? this.cycle.modes : [];
    return configured.filter((id) => this.has(id));
  }

  isRotating() {
    return this._rotating;
  }

  startRotation() {
    if (this._rotating) return true;

    const modes = this.cycleModes();
    if (modes.length < 2) return false;

    this._rotating = true;
    if (!modes.includes(this.activeId)) {
      this.start(modes[0]);
    } else {
      this._scheduleCycle();
    }
    return true;
  }

  stopRotation() {
    this._rotating = false;
    if (this._cycleTimer) {
      clearTimeout(this._cycleTimer);
      this._cycleTimer = null;
    }
  }

  toggleRotation() {
    if (this._rotating) {
      this.stopRotation();
      return { enabled: false, unavailable: false };
    }

    const enabled = this.startRotation();
    return { enabled, unavailable: !enabled };
  }

  startConfiguredRotation() {
    if (this.cycle.enabled) this.startRotation();
  }

  _scheduleCycle() {
    if (this._cycleTimer) {
      clearTimeout(this._cycleTimer);
      this._cycleTimer = null;
    }
    if (!this._rotating) return;

    const seconds = this.cycle.intervalSeconds || 30;
    this._cycleTimer = setTimeout(() => {
      this._cycleTimer = null;
      this._advanceCycle();
    }, seconds * 1000);
  }

  _advanceCycle() {
    if (!this._rotating) return;

    const modes = this.cycleModes();
    if (modes.length < 2) {
      this.stopRotation();
      return;
    }

    const index = modes.indexOf(this.activeId);
    const next = modes[(index + 1) % modes.length];
    this.start(next);
    this._scheduleCycle();
  }

  /** Runtime config wins, then the saved mode, then the first registered mode. */
  restore() {
    const configured = getRuntimeConfig().startMode;
    if (configured) {
      const match = this.list().find(
        (mode) => mode.id.replace(/[^a-z0-9]/gi, '').toLowerCase() === configured
      );
      if (match) return match.id;
      console.warn(`Unknown start mode "${configured}"; using saved mode.`);
    }

    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      // Ignore unavailable storage.
    }

    if (saved && this.has(saved)) return saved;
    return this.modes.keys().next().value;
  }
}
