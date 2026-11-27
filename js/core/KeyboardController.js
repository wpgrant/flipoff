import { showToast } from './toast.js';

export class KeyboardController {
  constructor({ modeManager, soundEngine, shortcutsUI }) {
    this.modeManager = modeManager;
    this.soundEngine = soundEngine;
    this.shortcutsUI = shortcutsUI;

    document.addEventListener('keydown', (e) => this._handleKey(e));
  }

  /** Shortcuts that work in every mode. */
  get globalShortcuts() {
    return [
      {
        keys: ['f', 'F'],
        label: 'Toggle fullscreen',
        hint: 'F',
        action: () => this._toggleFullscreen()
      },
      {
        keys: ['m', 'M'],
        label: 'Toggle mute',
        hint: 'M',
        action: () => this._toggleMute()
      },
      {
        keys: ['h', 'H', '?'],
        label: 'Keyboard shortcuts',
        hint: 'H',
        action: () => this.shortcutsUI.toggleShortcuts()
      },
      {
        keys: ['Escape'],
        label: 'Exit fullscreen / close',
        hint: 'Esc',
        action: () => this._escape()
      }
    ];
  }

  _handleKey(e) {
    const target = e.target;
    if (target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.isContentEditable
    )) return;

    // Leave browser and OS shortcuts alone.
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const modeShortcuts = this.modeManager.active ? this.modeManager.active.shortcuts : [];
    const shortcuts = [...modeShortcuts, ...this.globalShortcuts];

    const match = shortcuts.find((shortcut) =>
      shortcut.keys.some((key) =>
        key === e.key || key.toLowerCase() === e.key.toLowerCase()
      )
    );

    if (!match) return;

    e.preventDefault();
    match.action();
  }

  _toggleMute() {
    const muted = this.soundEngine.toggleMute();
    showToast(muted ? 'Sound off' : 'Sound on');
  }

  _toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }

  _escape() {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    }
    this.shortcutsUI.closeAll();
  }
}
