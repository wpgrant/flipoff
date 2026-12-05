/**
 * Runtime configuration injected before the app starts.
 *
 * Docker generates `runtime/config.js` from environment variables at container
 * startup. Local development uses the checked-in defaults in that file.
 */
const DEFAULTS = {
  // null means "not configured", so the saved in-app choice is used.
  startMode: null,
  wordOfTheDay: {
    wordle: null
  }
};

function normalizeMode(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return id || null;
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

let cached = null;

/** Read window.FLIPOFF_CONFIG once and merge it over the defaults. */
export function getRuntimeConfig() {
  if (cached) return cached;

  const raw = (typeof window !== 'undefined' && window.FLIPOFF_CONFIG) || {};
  const wordOfTheDay = raw.wordOfTheDay || {};
  const wordle = wordOfTheDay.wordle;

  cached = {
    ...DEFAULTS,
    ...raw,
    startMode: normalizeMode(raw.startMode),
    wordOfTheDay: {
      ...DEFAULTS.wordOfTheDay,
      ...wordOfTheDay,
      wordle: wordle === undefined || wordle === null
        ? null
        : toBoolean(wordle)
    }
  };

  return cached;
}
