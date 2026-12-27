import { SoundEngine } from './core/SoundEngine.js?v=20261226a';
import { ModeManager } from './core/ModeManager.js?v=20261226a';
import { KeyboardController } from './core/KeyboardController.js?v=20261226a';
import { SwipeController } from './core/SwipeController.js?v=20261226a';
import { ShortcutsUI } from './core/ShortcutsUI.js?v=20261226a';
import { installViewportHeightFallback } from './core/viewport.js?v=20261226a';
import { MODES } from './modes/index.js?v=20261226a';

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

  const keyboard = new KeyboardController({
    modeManager,
    soundEngine,
    shortcutsUI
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
  shortcutsUI.onModeSelect = (id) => modeManager.start(id);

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
  const startMode = requestedMode && modeManager.has(requestedMode)
    ? requestedMode
    : modeManager.restore();

  if (!startMode) {
    loader.fail('No modes found', 'No display modes are registered.', {
      onRetry: () => window.location.reload()
    });
    return;
  }

  modeManager.start(startMode).then((started) => {
    if (started) modeManager.startConfiguredRotation();
  });
});
