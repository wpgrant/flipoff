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

const ASSET_VERSION = '20261226a';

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
export const MODES = [
  {
    id: 'flipboard',
    label: 'Flipboard',
    description: 'Classic quotes rotating on a split-flap board',
    load: () => loadMode({
      module: () => import('./flipboard/FlipboardMode.js?v=20261226a'),
      exportName: 'FlipboardMode'
    })
  },
  {
    id: 'wordoftheday',
    label: 'Word of the Day',
    description: 'A dictionary-style word for today',
    load: () => loadMode({
      css: 'wordoftheday.css',
      module: () => import('./wordoftheday/WordOfTheDayMode.js?v=20261226a'),
      exportName: 'WordOfTheDayMode'
    })
  },
  {
    id: 'weight',
    label: 'Weight',
    description: 'Current weight trend from Home Assistant',
    load: () => loadMode({
      css: 'weight.css',
      module: () => import('./weight/WeightMode.js?v=20261226a'),
      exportName: 'WeightMode'
    })
  },
  {
    id: 'realtime',
    label: 'Real Time',
    description: 'A painter behind frosted glass keeps the clock',
    load: () => loadMode({
      css: 'realtime.css',
      module: () => import('./realtime/RealTimeMode.js?v=20261226a'),
      exportName: 'RealTimeMode'
    })
  }
];
