// FlipOff runtime configuration. Edit this file per deployment.
//
// This file is served to the browser. Never put an access token here.
// Home Assistant credentials live in the HA_TOKEN environment variable, and
// nginx injects them into the /ha/ proxy (see compose.yaml and nginx/).
window.FLIPOFF_CONFIG = {
  // Fallback default mode ('flipboard', 'wordoftheday', 'weight' or
  // 'realtime') when modeCycle.modes is empty.
  startMode: 'flipboard',
  // Defaults shown in the settings menu. In-app changes are saved separately.
  modeCycle: {
    // Modes selected by default, in rotation order.
    modes: ['flipboard', 'wordoftheday', 'weight'],
    // Seconds between each switch when more than one mode is selected.
    intervalSeconds: 30
  },
  wordOfTheDay: {
    // Default for the Wordle words setting: true for 5-letter words only.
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
    // Startup style: 'line' (Line), 'grid' (Weekly) or 'months' (Monthly).
    // Remove to use Line.
    style: null,
    // Show absolute weight values at startup.
    showNumbers: true,
    // true to force demo data even when Home Assistant is configured.
    demo: false
  },
  realTime: {
    // IANA time zone for the clock, e.g. 'Europe/Amsterdam'.
    // Leave empty to use the display's local time.
    timeZone: ''
  }
};
