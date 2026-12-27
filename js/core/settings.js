import { getRuntimeConfig } from './runtime.js?v=20261227a';
import { MODES } from '../modes/index.js?v=20261227a';

const STORAGE_KEY = 'flipoff.settings.v1';
const MODE_IDS = new Set(MODES.map((mode) => mode.id));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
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

function clampNumber(value, fallback, field) {
  const number = typeof value === 'number' ? value : Number.parseFloat(value);
  if (!Number.isFinite(number)) return fallback;

  let result = field && field.integer === false ? number : Math.round(number);
  if (field && Number.isFinite(field.min)) result = Math.max(field.min, result);
  if (field && Number.isFinite(field.max)) result = Math.min(field.max, result);
  return result;
}

function coerceField(field, value, fallback) {
  if (field.type === 'boolean') {
    const boolean = toBoolean(value);
    return boolean === null ? fallback : boolean;
  }

  if (field.type === 'number') {
    return clampNumber(value, fallback, field);
  }

  if (field.type === 'select') {
    const options = (field.options || []).map((option) =>
      typeof option === 'string' ? option : option.value
    );
    const choice = typeof value === 'string' ? value.trim() : value;
    return options.includes(choice) ? choice : fallback;
  }

  const text = value == null ? '' : String(value).trim();
  if (field.maxLength && text.length > field.maxLength) {
    return text.slice(0, field.maxLength);
  }
  return text;
}

function fallbackForField(field) {
  if (field.type === 'boolean') return false;
  if (field.type === 'number') {
    if (Number.isFinite(field.min)) return field.min;
    return 0;
  }
  if (field.type === 'select') {
    const first = (field.options || [])[0];
    if (first == null) return '';
    return typeof first === 'string' ? first : first.value;
  }
  return '';
}

function defaultForField(field, config) {
  const raw = typeof field.default === 'function'
    ? field.default(config)
    : field.default;
  return coerceField(field, raw, fallbackForField(field));
}

function schemaFor(modeId) {
  const mode = MODES.find((entry) => entry.id === modeId);
  return mode && Array.isArray(mode.settings) ? mode.settings : [];
}

function defaultModes(config) {
  const configured = Array.isArray(config.modeCycle && config.modeCycle.modes)
    ? config.modeCycle.modes
    : [];
  const modes = configured.filter((id, index) =>
    MODE_IDS.has(id) && configured.indexOf(id) === index
  );
  if (modes.length) return modes;

  const startMode = config.startMode;
  if (startMode && MODE_IDS.has(startMode)) return [startMode];
  return MODES.length ? [MODES[0].id] : [];
}

function defaultModeSettings(config) {
  const settings = {};
  for (const mode of MODES) {
    const values = {};
    for (const field of schemaFor(mode.id)) {
      values[field.key] = defaultForField(field, config);
    }
    settings[mode.id] = values;
  }
  return settings;
}

/** Settings shown by the Defaults button, derived from runtime/config.js. */
export function getDefaults() {
  const config = getRuntimeConfig();
  return {
    modes: defaultModes(config),
    intervalSeconds: config.modeCycle.intervalSeconds,
    modeSettings: defaultModeSettings(config)
  };
}

/** Validate and fill any missing values from the config-backed defaults. */
export function normalizeSettings(input) {
  const defaults = getDefaults();
  const source = input && typeof input === 'object' ? input : {};

  const requestedModes = Array.isArray(source.modes) ? source.modes : [];
  let modes = requestedModes.filter((id, index) =>
    MODE_IDS.has(id) && requestedModes.indexOf(id) === index
  );
  if (!modes.length) modes = [...defaults.modes];

  const intervalSeconds = clampNumber(
    source.intervalSeconds,
    defaults.intervalSeconds,
    { min: 5, max: 86400 }
  );

  const sourceModeSettings = source.modeSettings && typeof source.modeSettings === 'object'
    ? source.modeSettings
    : {};
  const modeSettings = {};
  for (const mode of MODES) {
    const raw = sourceModeSettings[mode.id] && typeof sourceModeSettings[mode.id] === 'object'
      ? sourceModeSettings[mode.id]
      : {};
    const fallback = defaults.modeSettings[mode.id] || {};
    const values = {};
    for (const field of schemaFor(mode.id)) {
      values[field.key] = Object.prototype.hasOwnProperty.call(raw, field.key)
        ? coerceField(field, raw[field.key], fallback[field.key])
        : fallback[field.key];
    }
    modeSettings[mode.id] = values;
  }

  return { modes, intervalSeconds, modeSettings };
}

function readStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return normalizeSettings(parsed);
  } catch (error) {
    // Storage can be unavailable, or hold an older/corrupt value.
    return null;
  }
}

let current = null;
let saved = false;

function ensureLoaded() {
  if (current) return;
  const stored = readStored();
  if (stored) {
    current = stored;
    saved = true;
    return;
  }
  current = getDefaults();
  saved = false;
}

/** True after the user has applied settings at least once on this browser. */
export function hasSavedSettings() {
  ensureLoaded();
  return saved;
}

/** Effective settings: saved in-app settings, otherwise config defaults. */
export function getSettings() {
  ensureLoaded();
  return clone(current);
}

/** Save and return the normalized settings. */
export function applySettings(input) {
  const normalized = normalizeSettings(input);
  current = normalized;
  saved = true;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch (error) {
    // Storage can be unavailable in private browsing; settings still apply.
  }
  return clone(normalized);
}

/** Effective settings for a single mode. */
export function getModeSettings(modeId) {
  ensureLoaded();
  const values = current.modeSettings && current.modeSettings[modeId];
  return values ? clone(values) : {};
}

/**
 * Update one mode setting in place (used by realtime shortcuts such as W, N
 * and L/G/V/S) and persist it so the settings menu reflects the change.
 */
export function updateModeSetting(modeId, key, value) {
  ensureLoaded();
  const next = clone(current);
  if (!next.modeSettings) next.modeSettings = {};
  if (!next.modeSettings[modeId]) next.modeSettings[modeId] = {};
  next.modeSettings[modeId][key] = value;

  current = normalizeSettings(next);
  saved = true;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch (error) {
    // The in-memory setting still works for this session.
  }
  return getModeSettings(modeId);
}

/** Clear persisted settings (mostly useful for tests and diagnostics). */
export function clearSavedSettings() {
  current = null;
  saved = false;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    // Ignore unavailable storage.
  }
}
