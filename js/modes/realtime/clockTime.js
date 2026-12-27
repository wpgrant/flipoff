export const MINUTE_MS = 60 * 1000;

const formatterCache = new Map();

function getFormatter(timeZone) {
  if (!timeZone) return null;
  if (!formatterCache.has(timeZone)) {
    formatterCache.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }));
  }
  return formatterCache.get(timeZone);
}

/**
 * Returns an empty string for "use the browser's local time", or a validated
 * IANA time zone name. Invalid names fall back to local time with a warning.
 */
export function normalizeTimeZone(value) {
  if (typeof value !== 'string') return '';
  const zone = value.trim();
  if (!zone) return '';
  try {
    getFormatter(zone);
    return zone;
  } catch (e) {
    console.warn(`Unknown time zone "${zone}"; using local time.`);
    return '';
  }
}

/** Current wall-clock time, either local or in a configured IANA time zone. */
export function getClockTime(date = new Date(), timeZone = '') {
  if (!timeZone) {
    return {
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds() + date.getMilliseconds() / 1000,
      dayKey: date.getFullYear() * 372 + (date.getMonth() + 1) * 31 + date.getDate()
    };
  }

  const parts = {};
  for (const part of getFormatter(timeZone).formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }

  return {
    hour: parts.hour % 24,
    minute: parts.minute,
    second: parts.second + date.getMilliseconds() / 1000,
    dayKey: parts.year * 372 + parts.month * 31 + parts.day
  };
}

export function msUntilNextMinute(now = Date.now()) {
  const remainder = ((now % MINUTE_MS) + MINUTE_MS) % MINUTE_MS;
  return MINUTE_MS - remainder;
}

export function minuteKey(time) {
  return `${time.hour}:${time.minute}`;
}

export function formatClockLabel(time) {
  const hour = time.hour % 12 || 12;
  const minute = String(time.minute).padStart(2, '0');
  const suffix = time.hour < 12 ? 'AM' : 'PM';
  return `${hour}:${minute} ${suffix}`;
}
