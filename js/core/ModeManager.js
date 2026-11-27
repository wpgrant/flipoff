const STORAGE_KEY = 'flipoff.mode';

/**
 * Owns the registered modes and the currently active one.
 * Switching modes stops the old mode, clears the board, and starts the new one.
 */
export class ModeManager {
  constructor({ board, soundEngine, onChange }) {
    this.board = board;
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

    this.board.reset();
    this.activeId = id;
    this.active = new ModeClass({
      board: this.board,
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

  /** Return the saved mode if it still exists, otherwise the first registered mode. */
  restore() {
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
