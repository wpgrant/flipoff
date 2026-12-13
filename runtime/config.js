// FlipOff runtime configuration. Edit this file per deployment.
//
// This file is served to the browser. Never put an access token here.
// Home Assistant credentials live in the HA_TOKEN environment variable, and
// nginx injects them into the /ha/ proxy (see compose.yaml and nginx/).
window.FLIPOFF_CONFIG = {
  // 'flipboard', 'wordoftheday' or 'weight'. Remove to restore the last mode.
  startMode: 'flipboard',
  wordOfTheDay: {
    // true for 5-letter Wordle words, false to force them off.
    // Remove to use the saved in-app toggle.
    wordle: false
  },
  weight: {
    // The nginx reverse proxy that injects the Home Assistant token.
    // Remove to fall back to demo data.
    proxyUrl: '/ha',
    // Weight sensor, e.g. 'sensor.scale_weight'. The sensor needs a
    // state_class such as `measurement` so Home Assistant stores long-term
    // statistics (raw history is purged after ~10 days by default).
    entityId: '',
    // 'auto' (statistics, then recent history), 'statistics' or 'history'.
    source: 'auto',
    // Number of days to show (30-1825).
    days: 365,
    // How often to re-fetch, in minutes.
    refreshMinutes: 60,
    // Fallback display unit when Home Assistant does not report one.
    unit: 'lb',
    // Startup style: 'line', 'grid' (months across) or 'months' (months down).
    // Remove to restore the last style chosen with L/G/V/S.
    style: null,
    // true to force demo data even when Home Assistant is configured.
    demo: false
  }
};
