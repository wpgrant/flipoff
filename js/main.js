import { SoundEngine } from './core/SoundEngine.js';
import { ModeManager } from './core/ModeManager.js';
import { KeyboardController } from './core/KeyboardController.js';
import { SwipeController } from './core/SwipeController.js';
import { ShortcutsUI } from './core/ShortcutsUI.js';
import { MODES } from './modes/index.js';

document.addEventListener('DOMContentLoaded', () => {
  const boardContainer = document.getElementById('board-container');
  if (!boardContainer) return;

  const soundEngine = new SoundEngine();
  const shortcutsUI = new ShortcutsUI();

  const modeManager = new ModeManager({
    container: boardContainer,
    soundEngine,
    onChange: (mode) => shortcutsUI.update(mode, modeManager.list())
  });

  MODES.forEach((ModeClass) => modeManager.register(ModeClass));

  const keyboard = new KeyboardController({
    modeManager,
    soundEngine,
    shortcutsUI
  });

  // Swipe right/left behave like Arrow Right/Arrow Left.
  new SwipeController({
    onSwipe: (direction) =>
      keyboard.press(direction === 'right' ? 'ArrowRight' : 'ArrowLeft')
  });

  shortcutsUI.setGlobalShortcuts(keyboard.globalShortcuts);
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

  modeManager.start(modeManager.restore());
});
