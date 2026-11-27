/**
 * Base class for display modes.
 *
 * A mode owns the content shown in the board area and any shortcuts that only
 * make sense while that mode is active. Global shortcuts (fullscreen, mute,
 * help) live in KeyboardController instead.
 *
 * Each mode renders into the container it is given. The container is cleared
 * before a new mode is constructed, so a mode can build whatever DOM it needs.
 *
 * To add a mode:
 *   1. Create a class that extends Mode.
 *   2. Give it a static id, label and description.
 *   3. Build your view in the constructor or start(), using this.container.
 *   4. Implement start()/stop() and expose mode-specific shortcuts via the
 *      `shortcuts` getter.
 *   5. Register it in js/modes/index.js.
 */
export class Mode {
  static id = 'mode';
  static label = 'Mode';
  static description = '';

  constructor({ container, soundEngine }) {
    this.container = container;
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
