/**
 * Older browsers (notably pre-108 Android Chrome/WebView) do not understand
 * the dynamic viewport unit used by --app-height. Give them a pixel value
 * based on the real visible viewport so every mode still fills the screen.
 */
export function installViewportHeightFallback() {
  const supportsDvh = typeof CSS !== 'undefined'
    && typeof CSS.supports === 'function'
    && CSS.supports('height', '100dvh');
  if (supportsDvh) return;

  const root = document.documentElement;

  const apply = () => {
    const height = window.innerHeight
      || (window.visualViewport && window.visualViewport.height)
      || root.clientHeight;
    if (height > 0) root.style.setProperty('--app-height', `${Math.round(height)}px`);
  };

  apply();
  window.addEventListener('resize', apply, { passive: true });
  window.addEventListener('orientationchange', () => {
    window.setTimeout(apply, 150);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) apply();
  });
}
