/**
 * Weight history data for the Weight mode.
 *
 * Sources, in order of preference:
 *   1. Home Assistant long-term statistics via the `recorder.get_statistics`
 *      service call over REST. This returns a full year after the recorder's
 *      raw state history (~10 days) has been purged.
 *   2. Home Assistant REST history, which is useful for recent data.
 *   3. Generated demo data when no proxy is configured.
 *
 * All Home Assistant requests go through the same-origin `/ha/` reverse proxy
 * (configured in nginx). The browser never sees the access token; nginx adds
 * the Authorization header from the HA_TOKEN environment variable.
 *
 * A statistics sensor exists when the source sensor has a state_class such as
 * `measurement` (most smart scales do). Statistics only store daily summaries
 * for measurement sensors, so recent days are enriched with raw history to use
 * the last measurement; older days use the statistics summary.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

export function startOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function addDays(date, amount) {
  const d = new Date(date);
  d.setDate(d.getDate() + amount);
  return d;
}

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Whole days between two local calendar dates (DST-safe). */
export function daysBetween(from, to) {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / DAY_MS);
}

/* -------------------------------------------------------------------------- */
/* Demo data                                                                  */
/* -------------------------------------------------------------------------- */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A deterministic, realistic-looking year of weigh-ins. */
export function generateDemoSeries({ days = 365, end = new Date(), unit = 'lb' } = {}) {
  const random = mulberry32(0x51ee7);
  const endDay = startOfDay(end);
  const startDay = addDays(endDay, -(days - 1));
  const readings = [];

  let value = 216.4;
  for (let i = 0; i < days; i++) {
    const date = addDays(startDay, i);
    const progress = days > 1 ? i / (days - 1) : 1;
    const target = 216.4 - 27.5 * (1 - Math.exp(-3.0 * progress));
    value += (target - value) * 0.11;
    value += (random() - 0.5) * 0.55;

    // A little water-weight wobble, plus occasional spikes.
    let weight = value + Math.sin((i / 7) * Math.PI * 2) * 0.4;
    if (random() < 0.025) weight += 1.0 + random() * 2.2;

    // Skip some days, with one longer gap, so the chart has real texture.
    const skipped = random() < 0.16 || (i > 150 && i < 175);
    if (i === 0 || i === days - 1 || !skipped) {
      const t = new Date(date);
      t.setHours(7, 15 + Math.floor(random() * 45), 0, 0);
      // Keep today's demo reading in the past even when previewed early.
      if (t > end) t.setTime(end.getTime() - 60 * 1000);
      readings.push({ t, value: Math.round(weight * 10) / 10 });
    }
  }

  return buildSeries({
    readings,
    days,
    end,
    unit,
    source: 'demo',
    transport: 'demo'
  });
}

/* -------------------------------------------------------------------------- */
/* Series model                                                               */
/* -------------------------------------------------------------------------- */

export function buildSeries({
  readings,
  days = 365,
  end = new Date(),
  unit = 'lb',
  source = 'demo',
  transport = source,
  entityId = ''
}) {
  const endDay = startOfDay(end);
  const startDay = addDays(endDay, -(days - 1));
  const startTime = startDay.getTime();
  const endTime = end.getTime();

  const filtered = readings
    .filter((r) => r && Number.isFinite(r.value))
    .filter((r) => r.t instanceof Date && !Number.isNaN(r.t.getTime()))
    .filter((r) => r.t.getTime() >= startTime && r.t.getTime() <= endTime)
    .sort((a, b) => a.t - b.t);

  // Keep the last reading of each calendar day.
  const byDay = new Map();
  for (const reading of filtered) {
    const key = dayKey(reading.t);
    const existing = byDay.get(key);
    if (!existing || reading.t >= existing.t) byDay.set(key, reading);
  }

  const daily = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(startDay, i);
    const key = dayKey(date);
    const reading = byDay.get(key);
    daily.push({
      date,
      key,
      value: reading ? reading.value : null,
      t: reading ? reading.t : null
    });
  }

  const values = filtered.map((r) => r.value);
  const hasData = values.length > 0;
  const min = hasData ? Math.min(...values) : null;
  const max = hasData ? Math.max(...values) : null;
  const avg = hasData
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
  const latest = hasData ? filtered[filtered.length - 1] : null;
  const earliest = hasData ? filtered[0] : null;
  const delta = hasData ? latest.value - earliest.value : null;

  const deltaForDays = (count) => {
    if (!hasData) return null;
    const cutoff = addDays(endDay, -count).getTime() + DAY_MS - 1;
    let value = null;
    for (const reading of filtered) {
      if (reading.t.getTime() <= cutoff) value = reading.value;
      else break;
    }
    return value == null ? null : latest.value - value;
  };

  return {
    source,
    transport,
    entityId,
    unit,
    days,
    startDay,
    endDay,
    readings: filtered,
    daily,
    min,
    max,
    avg,
    latest,
    earliest,
    delta,
    delta7: deltaForDays(7),
    delta30: deltaForDays(30)
  };
}

/* -------------------------------------------------------------------------- */
/* Home Assistant                                                             */
/* -------------------------------------------------------------------------- */

function getBase(config) {
  return String(config.proxyUrl || '').replace(/\/+$/, '');
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCurrentState(config, base) {
  const fallback = { unit: config.unit || 'lb', value: null, t: null };
  try {
    const response = await fetchWithTimeout(
      `${base}/api/states/${encodeURIComponent(config.entityId)}`,
      { cache: 'no-store' },
      8000
    );
    if (!response.ok) return fallback;
    const state = await response.json();
    const unit = state && state.attributes && state.attributes.unit_of_measurement;
    const value = Number.parseFloat(state && state.state);
    const changed = new Date(state.last_updated || state.last_changed);
    return {
      unit: typeof unit === 'string' && unit.trim() ? unit.trim() : fallback.unit,
      value: Number.isFinite(value) ? value : null,
      t: Number.isNaN(changed.getTime()) ? null : changed
    };
  } catch (error) {
    return fallback;
  }
}

/** REST history. Only covers the recorder's retention window (~10 days). */
export async function fetchHistorySeries(config) {
  const base = getBase(config);
  const days = config.days || 365;
  const end = new Date();
  const start = addDays(startOfDay(end), -(days - 1));
  const query = [
    `filter_entity_id=${encodeURIComponent(config.entityId)}`,
    `end_time=${encodeURIComponent(end.toISOString())}`,
    'minimal_response',
    'significant_changes_only',
    'no_attributes'
  ].join('&');
  const url = `${base}/api/history/period/${encodeURIComponent(start.toISOString())}?${query}`;

  let response;
  try {
    response = await fetchWithTimeout(url, { cache: 'no-store' });
  } catch (error) {
    throw new Error('Could not reach Home Assistant through /ha');
  }

  if (response.status === 401) throw new Error('Home Assistant rejected the token');
  if (!response.ok) throw new Error(`Home Assistant returned ${response.status}`);

  const data = await response.json();
  const states = Array.isArray(data)
    ? (Array.isArray(data[0]) ? data[0] : data)
    : [];

  const readings = [];
  for (const state of states) {
    const value = Number.parseFloat(state.state);
    if (!Number.isFinite(value)) continue;
    const t = new Date(state.last_changed || state.last_updated);
    if (!Number.isNaN(t.getTime())) readings.push({ t, value });
  }

  if (!readings.length) {
    throw new Error(
      `No recorded history for ${config.entityId}. The recorder purge window is usually 10 days.`
    );
  }

  const { unit } = await fetchCurrentState(config, base);
  return buildSeries({
    readings,
    days,
    end,
    unit,
    source: 'homeassistant',
    transport: 'history',
    entityId: config.entityId
  });
}

function toDate(value) {
  if (value == null) return null;
  const parsed = new Date(
    typeof value === 'string' && /^\d+(\.\d+)?$/.test(value)
      ? Number(value)
      : value
  );
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function extractStatisticsRows(result, entityId) {
  if (!result) return [];
  if (Array.isArray(result)) return result;

  const source = result.statistics && typeof result.statistics === 'object'
    ? result.statistics
    : result;

  if (Array.isArray(source[entityId])) return source[entityId];
  for (const value of Object.values(source)) {
    if (Array.isArray(value)) return value;
  }
  return [];
}

function rowsToReadings(rows) {
  const readings = [];
  for (const row of rows) {
    // `state` is the last state at the end of the period, which is what the
    // display should use. Fall back to the daily mean when it is unavailable.
    const state = row.state == null || row.state === ''
      ? null
      : Number(row.state);
    const mean = row.mean == null || row.mean === ''
      ? null
      : Number(row.mean);
    const value = Number.isFinite(state)
      ? state
      : (Number.isFinite(mean) ? mean : null);
    if (value == null) continue;
    const t = toDate(row.start);
    if (t) readings.push({ t, value });
  }
  return readings;
}

/**
 * Long-term statistics via the `recorder.get_statistics` REST service call.
 * This works with a token-free reverse proxy and returns a full year. The
 * `state` type is the last state of each day; `mean` is only a fallback.
 */
export async function fetchStatisticsService(config) {
  const base = getBase(config);
  const days = config.days || 365;
  const end = new Date();
  const start = addDays(startOfDay(end), -(days - 1));
  const headers = { 'Content-Type': 'application/json' };

  let response;
  try {
    response = await fetchWithTimeout(
      `${base}/api/services/recorder/get_statistics?return_response`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          statistic_ids: [config.entityId],
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          period: 'day',
          types: ['state', 'mean']
        }),
        cache: 'no-store'
      },
      20000
    );
  } catch (error) {
    throw new Error('Could not reach Home Assistant through /ha');
  }

  if (response.status === 401) throw new Error('Home Assistant rejected the token');
  if (response.status === 404) {
    throw new Error('The recorder.get_statistics action is unavailable; update Home Assistant');
  }
  if (!response.ok) throw new Error(`Home Assistant returned ${response.status}`);

  const payload = await response.json();
  const result = payload && payload.service_response
    ? payload.service_response
    : payload;
  const rows = extractStatisticsRows(result, config.entityId);
  const readings = rowsToReadings(rows);

  if (!readings.length) {
    throw new Error(
      `No long-term statistics for ${config.entityId}. Give the sensor a state_class such as measurement.`
    );
  }

  const current = await fetchCurrentState(config, base);
  if (current.value != null && current.t && dayKey(current.t) === dayKey(end)) {
    // The statistics row for today is based on the last stored sample; the
    // live state is the most recent measurement, so it wins for today.
    readings.push({ t: end, value: current.value });
  }

  return buildSeries({
    readings,
    days,
    end,
    unit: current.unit,
    source: 'homeassistant',
    transport: 'statistics',
    entityId: config.entityId
  });
}

/**
 * Combine long-term statistics with recent raw history. Statistics only store
 * daily summaries for measurement sensors, so the last measurement per day is
 * unavailable there. Raw history is used for the recorder retention window to
 * keep recent days accurate; older days fall back to the statistics summary.
 */
async function mergeRecentHistory(stats, config) {
  try {
    const recent = await fetchHistorySeries({
      ...config,
      days: Math.min(config.days || 365, 14)
    });

    // Drop statistics rows for days that have raw history so the line chart
    // does not mix a midnight mean with the actual recent measurements.
    const recentKeys = new Set(recent.readings.map((reading) => dayKey(reading.t)));
    const recentLatest = new Map();
    for (const reading of recent.readings) {
      const key = dayKey(reading.t);
      const existing = recentLatest.get(key);
      if (!existing || reading.t > existing.t) recentLatest.set(key, reading);
    }

    const readings = stats.readings.filter(
      (reading) => !recentKeys.has(dayKey(reading.t))
    );
    readings.push(...recent.readings);

    // Keep the live state reading from the statistics pass when it is newer
    // than the last raw history reading for the same day.
    if (stats.latest) {
      const latestRecent = recentLatest.get(dayKey(stats.latest.t));
      if (latestRecent && stats.latest.t > latestRecent.t) {
        readings.push(stats.latest);
      }
    }

    return buildSeries({
      readings,
      days: stats.days,
      end: new Date(),
      unit: stats.unit,
      source: stats.source,
      transport: stats.transport,
      entityId: stats.entityId
    });
  } catch (error) {
    return stats;
  }
}

/* -------------------------------------------------------------------------- */
/* Entry point                                                                */
/* -------------------------------------------------------------------------- */

export async function loadWeightSeries(config = {}) {
  const days = config.days || 365;
  const unit = config.unit || 'lb';

  if (config.demo || !getBase(config)) {
    return generateDemoSeries({ days, unit });
  }

  if (!config.entityId) {
    throw new Error('Set weight.entityId to your weight sensor');
  }

  const source = config.source || 'auto';
  if (source === 'history') return fetchHistorySeries(config);
  if (source === 'statistics') {
    const stats = await fetchStatisticsService(config);
    return await mergeRecentHistory(stats, config);
  }

  // Auto: prefer long-term statistics, enrich recent days with raw history,
  // then fall back to raw history if statistics are unavailable.
  let statsError = null;
  try {
    const stats = await fetchStatisticsService(config);
    return await mergeRecentHistory(stats, config);
  } catch (error) {
    statsError = error;
  }

  try {
    return await fetchHistorySeries(config);
  } catch (historyError) {
    throw statsError || historyError;
  }
}
