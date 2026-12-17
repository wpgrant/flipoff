/**
 * Runtime configuration loaded from runtime/config.js.
 *
 * Edit runtime/config.js per deployment. It sets window.FLIPOFF_CONFIG before
 * the app starts; values left out fall back to saved in-app choices.
 */
const DEFAULTS = {
  // null means "not configured", so the saved in-app choice is used.
  startMode: null,
  modeCycle: {
    modes: [],
    intervalSeconds: 30,
    enabled: false
  },
  wordOfTheDay: {
    wordle: null
  },
  weight: {
    proxyUrl: '',
    entityId: '',
    source: 'auto',
    days: 365,
    refreshMinutes: 60,
    unit: 'lb',
    style: null,
    demo: false
  },
  weather: {
    proxyUrl: '',
    insideEntityIds: [],
    outsideEntityId: '',
    weatherEntityId: '',
    refreshMinutes: 15,
    unit: '°F',
    demo: false
  }
};

const WEIGHT_SOURCES = ['auto', 'statistics', 'history'];
const WEIGHT_STYLES = ['line', 'grid', 'months'];

function normalizeMode(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return id || null;
}

function normalizeModes(value) {
  if (!Array.isArray(value)) return [];
  const modes = [];
  for (const item of value) {
    const id = normalizeMode(item);
    if (id && !modes.includes(id)) modes.push(id);
  }
  return modes;
}

function toBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(text)) return true;
    if (['0', 'false', 'no', 'off'].includes(text)) return false;
  }
  return null;
}

function toString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function toInteger(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number.parseFloat(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function normalizeEntityIds(value) {
  if (!Array.isArray(value)) return [];
  const ids = [];
  for (const item of value) {
    const id = toString(item);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function toChoice(value, choices, fallback) {
  if (typeof value !== 'string') return fallback;
  const choice = value.trim().toLowerCase();
  return choices.includes(choice) ? choice : fallback;
}

let cached = null;

/** Read window.FLIPOFF_CONFIG once and merge it over the defaults. */
export function getRuntimeConfig() {
  if (cached) return cached;

  const raw = (typeof window !== 'undefined' && window.FLIPOFF_CONFIG) || {};
  const wordOfTheDay = raw.wordOfTheDay || {};
  const wordle = wordOfTheDay.wordle;
  const rawCycle = raw.modeCycle && typeof raw.modeCycle === 'object'
    ? raw.modeCycle
    : {};
  const rawWeight = raw.weight && typeof raw.weight === 'object' ? raw.weight : {};
  const rawWeather = raw.weather && typeof raw.weather === 'object' ? raw.weather : {};
  // Never accept credentials from the browser-served config file. Home
  // Assistant access goes through the `/ha/` proxy, which injects the token.
  const weight = { ...rawWeight };
  delete weight.url;
  delete weight.token;
  const weather = { ...rawWeather };
  delete weather.url;
  delete weather.token;

  cached = {
    ...DEFAULTS,
    ...raw,
    startMode: normalizeMode(raw.startMode),
    modeCycle: {
      ...DEFAULTS.modeCycle,
      ...rawCycle,
      modes: normalizeModes(rawCycle.modes),
      intervalSeconds: toInteger(
        rawCycle.intervalSeconds,
        DEFAULTS.modeCycle.intervalSeconds,
        5,
        86400
      ),
      enabled: rawCycle.enabled === undefined
        ? DEFAULTS.modeCycle.enabled
        : Boolean(toBoolean(rawCycle.enabled))
    },
    wordOfTheDay: {
      ...DEFAULTS.wordOfTheDay,
      ...wordOfTheDay,
      wordle: wordle === undefined || wordle === null
        ? null
        : toBoolean(wordle)
    },
    weight: {
      ...DEFAULTS.weight,
      ...weight,
      entityId: toString(weight.entityId),
      proxyUrl: toString(weight.proxyUrl),
      source: toChoice(weight.source, WEIGHT_SOURCES, DEFAULTS.weight.source),
      days: toInteger(weight.days, DEFAULTS.weight.days, 30, 1825),
      refreshMinutes: toInteger(
        weight.refreshMinutes,
        DEFAULTS.weight.refreshMinutes,
        1,
        1440
      ),
      unit: toString(weight.unit) || DEFAULTS.weight.unit,
      style: weight.style == null
        ? null
        : toChoice(weight.style, WEIGHT_STYLES, null),
      demo: weight.demo === undefined
        ? false
        : Boolean(toBoolean(weight.demo))
    },
    weather: {
      ...DEFAULTS.weather,
      ...weather,
      proxyUrl: toString(weather.proxyUrl),
      insideEntityIds: normalizeEntityIds(weather.insideEntityIds),
      outsideEntityId: toString(weather.outsideEntityId),
      weatherEntityId: toString(weather.weatherEntityId),
      refreshMinutes: toInteger(
        weather.refreshMinutes,
        DEFAULTS.weather.refreshMinutes,
        1,
        1440
      ),
      unit: toString(weather.unit) || DEFAULTS.weather.unit,
      demo: weather.demo === undefined
        ? false
        : Boolean(toBoolean(weather.demo))
    }
  };

  return cached;
}
