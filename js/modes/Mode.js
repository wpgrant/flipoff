/**
 * Base class for display modes.
 *
 * A mode owns the content shown on the board and any shortcuts that only make
 * sense while that mode is active. Global shortcuts (fullscreen, mute, help)
 * live in KeyboardController instead.
 *
 * To add a mode:
 *   1. Create a class that extends Mode.
 *   2. Give it a static id, label and description.
 *   3. Implement start()/stop() and expose mode-specific shortcuts via the
 *      `shortcuts` getter.
 *   4. Register it in js/modes/index.js.
 */
export class Mode {
  static id = 'mode';
  static label = 'Mode';
  static description = '';

  constructor({ board, soundEngine }) {
    this.board = board;
    this.soundEngine = soundEngine;
    this.id = this.constructor.id;
    this.label = this.constructor.label;
    this.description = this.constructor.description;
  }

  /**
   * Shortcuts are { keys, label, hint, action } objects.
   * `keys` are KeyboardEvent.key values, `hint` is what the help panel shows.
   */
  get shortcuts() {
    return [];
  }

  start() {}

  stop() {}
}
