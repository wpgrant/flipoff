import { getRuntimeConfig } from './runtime.js?v=20261227a';
import { getSettings } from './settings.js?v=20261227a';

const STORAGE_KEY = 'flipoff.mode';

/**
 * Owns the registered modes and the currently active one.
 * Switching modes stops the old mode, clears the board area, and starts the
 * new mode in a fresh container. Mode modules are loaded on demand, and the
 * previous mode keeps running until the new one is ready.
 */
export class ModeManager {
  constructor({
    container,
    soundEngine,
    onChange,
    onLoadStart,
    onLoadEnd,
    onLoadError
  }) {
    this.container = container;
    this.soundEngine = soundEngine;
    this.onChange = onChange;
    this.onLoadStart = onLoadStart || null;
    this.onLoadEnd = onLoadEnd || null;
    this.onLoadError = onLoadError || null;
    this.modes = new Map();
    this.active = null;
    this.activeId = null;
    this._startToken = 0;
    this._loadingId = null;
    this._cycleTimer = null;
    this._rotating = false;
    this.cycle = { modes: [], intervalSeconds: 30 };
    this._applyCycleSettings(getSettings());
  }

  _applyCycleSettings(settings) {
    const modes = Array.isArray(settings && settings.modes) ? settings.modes : [];
    const intervalSeconds = settings && Number.isFinite(settings.intervalSeconds)
      ? settings.intervalSeconds
      : 30;
    this.cycle = {
      modes: [...modes],
      intervalSeconds
    };
  }

  /** Replace the active rotation configuration and stop any running cycle. */
  configureCycle(settings) {
    this.stopRotation();
    this._applyCycleSettings(settings);
  }

  register(definition) {
    if (!definition || !definition.id) return;
    if (typeof definition === 'function') {
      // Also accept a ready Mode class directly (useful for tests).
      this.modes.set(definition.id, {
        id: definition.id,
        label: definition.label || definition.id,
        description: definition.description || '',
        ModeClass: definition,
        load: async () => definition
      });
      return;
    }
    this.modes.set(definition.id, { ...definition });
  }

  list() {
    return [...this.modes.values()].map((mode) => ({
      id: mode.id,
      label: mode.label,
      description: mode.description
    }));
  }

  has(id) {
    return this.modes.has(id);
  }

  async start(id, { force = false } = {}) {
    const definition = this.modes.get(id);
    if (!definition) return false;
    if (id === this.activeId && !force) {
      if (this._rotating) this._scheduleCycle();
      return true;
    }

    const token = ++this._startToken;
    this._loadingId = id;
    if (this.onLoadStart) this.onLoadStart(definition);

    let ModeClass;
    try {
      if (!definition.ModeClass) {
        definition.ModeClass = await definition.load();
      }
      ModeClass = definition.ModeClass;
      if (typeof ModeClass !== 'function') {
        throw new Error('Mode did not load correctly');
      }
    } catch (error) {
      if (token === this._startToken) {
        this._loadingId = null;
        if (this.onLoadError) this.onLoadError(definition, error);
        else console.error(error);
        if (this._rotating) this._scheduleCycle();
      }
      return false;
    }

    // A newer mode request superseded this one while it was loading.
    if (token !== this._startToken) return false;
    this._loadingId = null;

    // The new module is ready. Swap modes now; the previous mode stayed alive
    // while the module was downloading.
    if (this.active) {
      this.active.stop();
      this.active = null;
    }
    this.activeId = null;
    this.container.replaceChildren();

    let nextMode;
    try {
      // Construct after clearing: mode constructors append their view directly
      // into the shared board container.
      nextMode = new ModeClass({
        container: this.container,
        soundEngine: this.soundEngine
      });
    } catch (error) {
      if (this.onLoadError) this.onLoadError(definition, error);
      else console.error(error);
      if (this._rotating) this._scheduleCycle();
      return false;
    }

    this.active = nextMode;

    try {
      this.active.start();
    } catch (error) {
      try { this.active.stop(); } catch (e) { /* ignore cleanup errors */ }
      this.active = null;
      this.container.replaceChildren();
      if (this.onLoadError) this.onLoadError(definition, error);
      else console.error(error);
      if (this._rotating) this._scheduleCycle();
      return false;
    }

    this.activeId = id;

    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch (e) {
      // Storage can be unavailable in private browsing; mode still works.
    }

    if (this.onLoadEnd) this.onLoadEnd(definition);
    if (this.onChange) this.onChange(this.active);
    if (this._rotating) this._scheduleCycle();
    return true;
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
    if (this.cycleModes().length >= 2) return this.startRotation();
    return false;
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

  async _advanceCycle() {
    if (!this._rotating) return;

    const modes = this.cycleModes();
    if (modes.length < 2) {
      this.stopRotation();
      return;
    }

    const index = modes.indexOf(this.activeId);
    const next = modes[(index + 1) % modes.length];
    const started = await this.start(next);
    if (!started && this._rotating && !this._cycleTimer) {
      this._scheduleCycle();
    }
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
