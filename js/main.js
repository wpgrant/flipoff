import { SoundEngine } from './core/SoundEngine.js?v=20261227c';
import { ModeManager } from './core/ModeManager.js?v=20261227c';
import { KeyboardController } from './core/KeyboardController.js?v=20261227c';
import { SwipeController } from './core/SwipeController.js?v=20261227c';
import { ShortcutsUI } from './core/ShortcutsUI.js?v=20261227c';
import { SettingsUI } from './core/SettingsUI.js?v=20261227c';
import {
  applySettings,
  getDefaults,
  getSettings,
  hasSavedSettings
} from './core/settings.js?v=20261227c';
import { installViewportHeightFallback } from './core/viewport.js?v=20261227c';
import { MODES } from './modes/index.js?v=20261227c';

installViewportHeightFallback();

const loader = window.flipoffLoader || {
  show() {},
  hide() {},
  fail() {}
};

document.addEventListener('DOMContentLoaded', () => {
  const boardContainer = document.getElementById('board-container');
  if (!boardContainer) return;

  let modeManager = null;
  let loadRevealTimer = null;
  let loadTickTimer = null;
  let loadStartedAt = 0;
  let loadingDefinition = null;

  const clearLoadTimers = () => {
    if (loadRevealTimer) {
      clearTimeout(loadRevealTimer);
      loadRevealTimer = null;
    }
    if (loadTickTimer) {
      clearInterval(loadTickTimer);
      loadTickTimer = null;
    }
  };

  const showModeLoader = (definition) => {
    const label = definition.label || definition.id;
    loadStartedAt = Date.now();
    loader.show(`Loading ${label}…`, 'Preparing mode files');
    loadTickTimer = setInterval(() => {
      if (loadingDefinition !== definition) return;
      const seconds = Math.floor((Date.now() - loadStartedAt) / 1000);
      const detail = seconds >= 3
        ? `Still working… ${seconds}s. Larger modes can take a while on older devices.`
        : 'Preparing mode files';
      loader.show(`Loading ${label}…`, detail);
    }, 1000);
  };

  const loadingHooks = {
    onLoadStart(definition) {
      clearLoadTimers();
      loadingDefinition = definition;
      if (modeManager && modeManager.active) {
        // Switching modes is usually instant after the first time; only show
        // the overlay if the new mode takes noticeable time to arrive.
        loadRevealTimer = setTimeout(() => {
          loadRevealTimer = null;
          if (loadingDefinition === definition) showModeLoader(definition);
        }, 180);
      } else {
        showModeLoader(definition);
      }
    },
    onLoadEnd() {
      clearLoadTimers();
      loadingDefinition = null;
      loader.hide();
    },
    onLoadError(definition, error) {
      clearLoadTimers();
      loadingDefinition = null;
      const label = definition.label || definition.id;
      const message = error && error.message ? error.message : 'The mode failed to start.';
      const hasActiveMode = Boolean(modeManager && modeManager.active);
      loader.fail(
        `Couldn’t load ${label}`,
        `${message} ${hasActiveMode
          ? 'Reload to try again, or close this message and choose another mode.'
          : 'Reload to try again.'}`,
        {
          onRetry: () => window.location.reload(),
          onDismiss: hasActiveMode ? () => loader.hide() : null
        }
      );
    }
  };

  const soundEngine = new SoundEngine();
  const shortcutsUI = new ShortcutsUI();

  modeManager = new ModeManager({
    container: boardContainer,
    soundEngine,
    onChange: (mode) => shortcutsUI.update(mode, modeManager.list()),
    ...loadingHooks
  });

  MODES.forEach((definition) => modeManager.register(definition));

  const runModeSettings = async (settings, { force = false, targetMode = null } = {}) => {
    modeManager.configureCycle(settings);
    const modes = settings.modes;
    if (!modes.length) return false;

    let target = targetMode && modeManager.has(targetMode) ? targetMode : modes[0];
    if (!targetMode && !force && modeManager.activeId && modes.includes(modeManager.activeId)) {
      target = modeManager.activeId;
    }

    const started = await modeManager.start(target, { force });
    if (started && modes.length > 1 && modes.includes(target)) {
      modeManager.startRotation();
    }
    return started;
  };

  const settingsUI = new SettingsUI({
    onApply: async (settings) => {
      const saved = applySettings(settings);
      settingsUI.close();
      const activeMode = modeManager.activeId;
      const targetMode = activeMode && saved.modes.includes(activeMode) ? activeMode : null;
      await runModeSettings(saved, { force: true, targetMode });
    }
  });

  const keyboard = new KeyboardController({
    modeManager,
    soundEngine,
    shortcutsUI,
    settingsUI
  });

  // Swipe left/right/up behaves like the corresponding arrow key.
  const swipeKeys = {
    left: 'ArrowLeft',
    right: 'ArrowRight',
    up: 'ArrowUp',
    down: 'ArrowDown'
  };
  new SwipeController({
    onSwipe: (direction) => {
      const key = swipeKeys[direction];
      if (key) keyboard.press(key);
    }
  });

  shortcutsUI.setGlobalShortcuts(() => keyboard.globalShortcuts);
  shortcutsUI.onOpenSettings = () => {
    shortcutsUI.closeAll();
    settingsUI.open({
      settings: getSettings(),
      defaults: getDefaults(),
      dismissible: Boolean(modeManager.activeId) || hasSavedSettings()
    });
  };

  // Initialize audio on first user interaction (browser autoplay policy)
  let audioInitialized = false;
  const initAudio = async () => {
    if (audioInitialized) return;
    audioInitialized = true;
    await soundEngine.init();
    soundEngine.resume();
    document.removeEventListener('click', initAudio);
    document.removeEventListener('keydown', initAudio);
  };
  document.addEventListener('click', initAudio);
  document.addEventListener('keydown', initAudio);

  // Keep a body class in sync so CSS can react to native fullscreen.
  document.addEventListener('fullscreenchange', () => {
    document.body.classList.toggle('fullscreen-active', Boolean(document.fullscreenElement));
  });

  // A `?mode=` query parameter is handy for deep links and previews.
  const requestedMode = new URLSearchParams(window.location.search).get('mode');
  const deepLinkMode = requestedMode && modeManager.has(requestedMode)
    ? requestedMode
    : null;

  if (!hasSavedSettings() && !deepLinkMode) {
    loader.hide();
    settingsUI.open({
      settings: getSettings(),
      defaults: getDefaults(),
      dismissible: false
    });
    return;
  }

  const settings = getSettings();
  if (!settings.modes.length) {
    loader.fail('No modes found', 'No display modes are registered.', {
      onRetry: () => window.location.reload()
    });
    return;
  }

  runModeSettings(settings, { targetMode: deepLinkMode });
});
