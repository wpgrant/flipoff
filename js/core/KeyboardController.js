import { showToast } from './toast.js?v=20261227c';

export class KeyboardController {
  constructor({ modeManager, soundEngine, shortcutsUI, settingsUI }) {
    this.modeManager = modeManager;
    this.soundEngine = soundEngine;
    this.shortcutsUI = shortcutsUI;
    this.settingsUI = settingsUI || null;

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
        keys: ['c', 'C'],
        label: 'Cycle modes',
        description: 'Automatically switch between configured modes',
        hint: 'C',
        active: this.modeManager.isRotating(),
        action: () => this._toggleModeCycle()
      },
      {
        keys: ['k', 'K'],
        label: 'Keyboard shortcuts',
        hint: 'K',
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

  /** Run the first shortcut matching a KeyboardEvent.key value. */
  press(key) {
    if (this.settingsUI && this.settingsUI.isOpen()) return false;

    const modeShortcuts = this.modeManager.active ? this.modeManager.active.shortcuts : [];
    const shortcuts = [...modeShortcuts, ...this.globalShortcuts];

    const match = shortcuts.find((shortcut) =>
      shortcut.keys.some((binding) =>
        binding === key || binding.toLowerCase() === key.toLowerCase()
      )
    );

    if (!match) return false;
    match.action();
    if (this.shortcutsUI.isShortcutsOpen()) {
      this.shortcutsUI.refreshShortcuts();
    }
    return true;
  }

  _handleKey(e) {
    const target = e.target;
    if (this.settingsUI && this.settingsUI.isOpen()) {
      // The settings page handles its own Escape and keeps text fields usable.
      if (target && (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      )) return;
      return;
    }

    if (target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable
    )) return;

    // Leave browser and OS shortcuts alone.
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // Let focused buttons handle Enter/Space themselves (otherwise a click on
    // a shortcut row would also fire the matching global/mode shortcut).
    if (target && target.tagName === 'BUTTON' &&
        (e.key === 'Enter' || e.key === ' ')) return;

    if (this.press(e.key)) {
      e.preventDefault();
    }
  }

  _toggleMute() {
    const muted = this.soundEngine.toggleMute();
    showToast(muted ? 'Sound off' : 'Sound on');
  }

  _toggleModeCycle() {
    const result = this.modeManager.toggleRotation();
    if (result.unavailable) {
      showToast('Configure at least two modes to cycle');
      return;
    }
    showToast(result.enabled ? 'Mode cycling on' : 'Mode cycling off');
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
