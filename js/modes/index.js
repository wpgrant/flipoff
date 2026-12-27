// Mode metadata is always available to the picker, but each mode's CSS and JS
// are only fetched the first time that mode is actually opened.
const cssPromises = new Map();

function loadCss(href) {
  if (!cssPromises.has(href)) {
    cssPromises.set(href, new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.addEventListener('load', resolve, { once: true });
      link.addEventListener('error', () => {
        reject(new Error(`Could not load stylesheet ${href}`));
      }, { once: true });
      document.head.appendChild(link);
    }));
  }
  return cssPromises.get(href);
}

const ASSET_VERSION = '20261227c';

function modeCss(file) {
  return `${new URL(`../../css/modes/${file}`, import.meta.url).href}?v=${ASSET_VERSION}`;
}

async function loadMode({ css, module, exportName }) {
  if (css) await loadCss(modeCss(css));
  const loaded = await module();
  const ModeClass = loaded && loaded[exportName];
  if (typeof ModeClass !== 'function') {
    throw new Error(`Mode module did not provide ${exportName}`);
  }
  return ModeClass;
}

// Register modes here. Order determines the order shown in the mode picker.
// `settings` is lightweight metadata used by the settings menu without loading
// the mode's JavaScript or CSS. Field defaults receive the runtime config.
export const MODES = [
  {
    id: 'flipboard',
    label: 'Flipboard',
    description: 'Classic quotes rotating on a split-flap board',
    settings: [],
    load: () => loadMode({
      module: () => import('./flipboard/FlipboardMode.js?v=20261227c'),
      exportName: 'FlipboardMode'
    })
  },
  {
    id: 'wordoftheday',
    label: 'Word of the Day',
    description: 'A dictionary-style word for today',
    settings: [
      {
        key: 'wordle',
        label: 'Wordle words',
        description: 'Only show 5-letter words',
        type: 'boolean',
        default: (config) => Boolean(config.wordOfTheDay.wordle)
      }
    ],
    load: () => loadMode({
      css: 'wordoftheday.css',
      module: () => import('./wordoftheday/WordOfTheDayMode.js?v=20261227c'),
      exportName: 'WordOfTheDayMode'
    })
  },
  {
    id: 'weight',
    label: 'Weight',
    description: 'Current weight trend from Home Assistant',
    settings: [
      {
        key: 'entityId',
        label: 'Home Assistant entity',
        description: 'Weight sensor, for example sensor.scale_weight',
        type: 'text',
        placeholder: 'sensor.scale_weight',
        default: (config) => config.weight.entityId
      },
      {
        key: 'proxyUrl',
        label: 'Proxy URL',
        description: 'Same-origin reverse proxy that injects the HA token',
        type: 'text',
        placeholder: '/ha',
        default: (config) => config.weight.proxyUrl
      },
      {
        key: 'source',
        label: 'Data source',
        type: 'select',
        options: [
          { value: 'auto', label: 'Auto (statistics, then history)' },
          { value: 'statistics', label: 'Long-term statistics' },
          { value: 'history', label: 'Recent history' }
        ],
        default: (config) => config.weight.source
      },
      {
        key: 'days',
        label: 'Days of history',
        type: 'number',
        min: 30,
        max: 1825,
        step: 1,
        default: (config) => config.weight.days
      },
      {
        key: 'refreshMinutes',
        label: 'Refresh every (minutes)',
        type: 'number',
        min: 1,
        max: 1440,
        step: 1,
        default: (config) => config.weight.refreshMinutes
      },
      {
        key: 'unit',
        label: 'Fallback unit',
        description: 'Used when Home Assistant does not report one',
        type: 'text',
        placeholder: 'lb',
        default: (config) => config.weight.unit
      },
      {
        key: 'style',
        label: 'Startup view',
        type: 'select',
        options: [
          { value: 'line', label: 'Line (365 days)' },
          { value: 'grid', label: 'Weekly (6-month grid)' },
          { value: 'months', label: 'Monthly (6-month rows)' }
        ],
        default: (config) => config.weight.style || 'line'
      },
      {
        key: 'showNumbers',
        label: 'Show weight numbers',
        description: 'Hide absolute values when off',
        type: 'boolean',
        default: (config) => config.weight.showNumbers
      },
      {
        key: 'demo',
        label: 'Demo data',
        description: 'Force the generated demo series even when HA is configured',
        type: 'boolean',
        default: (config) => config.weight.demo
      }
    ],
    load: () => loadMode({
      css: 'weight.css',
      module: () => import('./weight/WeightMode.js?v=20261227c'),
      exportName: 'WeightMode'
    })
  },
  {
    id: 'realtime',
    label: 'Real Time',
    description: 'A painter behind frosted glass keeps the clock',
    settings: [
      {
        key: 'timeZone',
        label: 'Time zone',
        description: 'IANA time zone such as Europe/Amsterdam, or empty for local time',
        type: 'text',
        placeholder: 'Europe/Amsterdam',
        default: (config) => config.realTime.timeZone
      }
    ],
    load: () => loadMode({
      css: 'realtime.css',
      module: () => import('./realtime/RealTimeMode.js?v=20261227c'),
      exportName: 'RealTimeMode'
    })
  }
];
