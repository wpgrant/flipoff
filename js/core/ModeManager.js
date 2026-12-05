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
    if (id === this.activeId) return;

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
