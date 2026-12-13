/**
 * Weight history data for the Weight mode.
 *
 * Sources, in order of preference:
 *   1. Home Assistant long-term statistics via the `recorder.get_statistics`
 *      service call over REST. This returns a full year after the recorder's
 *      raw state history (~10 days) has been purged, and works through a
 *      token-free reverse proxy.
 *   2. The same long-term statistics over the Home Assistant WebSocket API.
 *      Kept as a fallback for older Home Assistant versions and for direct
 *      URL + token setups.
 *   3. Home Assistant REST history, which is useful for recent data.
 *   4. Generated demo data when no Home Assistant connection is configured.
 *
 * A statistics sensor exists when the source sensor has a state_class such as
 * `measurement` (most smart scales do). Statistics are stored as daily means,
 * which is exactly what these charts want.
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
  return String(config.proxyUrl || config.url || '').replace(/\/+$/, '');
}

function getHeaders(config) {
  if (config.proxyUrl) return {};
  return config.token ? { Authorization: `Bearer ${config.token}` } : {};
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

async function fetchUnit(config, base, headers) {
  const fallback = config.unit || 'lb';
  try {
    const response = await fetchWithTimeout(
      `${base}/api/states/${encodeURIComponent(config.entityId)}`,
      { headers, cache: 'no-store' },
      8000
    );
    if (!response.ok) return fallback;
    const state = await response.json();
    const unit = state && state.attributes && state.attributes.unit_of_measurement;
    return typeof unit === 'string' && unit.trim() ? unit.trim() : fallback;
  } catch (error) {
    return fallback;
  }
}

/** REST history. Only covers the recorder's retention window (~10 days). */
export async function fetchHistorySeries(config) {
  const base = getBase(config);
  const headers = getHeaders(config);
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
    response = await fetchWithTimeout(url, { headers, cache: 'no-store' });
  } catch (error) {
    throw new Error('Could not reach Home Assistant');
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

  const unit = await fetchUnit(config, base, headers);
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
    const value = Number.isFinite(row.mean)
      ? row.mean
      : (Number.isFinite(row.state) ? row.state : null);
    if (value == null) continue;
    const t = toDate(row.start);
    if (t) readings.push({ t, value });
  }
  return readings;
}

/**
 * Long-term statistics via the `recorder.get_statistics` REST service call.
 * This works with a token-free reverse proxy and returns a full year.
 */
export async function fetchStatisticsService(config) {
  const base = getBase(config);
  const days = config.days || 365;
  const end = new Date();
  const start = addDays(startOfDay(end), -(days - 1));
  const headers = { ...getHeaders(config), 'Content-Type': 'application/json' };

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
          types: ['mean']
        }),
        cache: 'no-store'
      },
      20000
    );
  } catch (error) {
    throw new Error('Could not reach Home Assistant');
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

  const unit = await fetchUnit(config, base, getHeaders(config));
  return buildSeries({
    readings,
    days,
    end,
    unit,
    source: 'homeassistant',
    transport: 'statistics',
    entityId: config.entityId
  });
}

function toWebSocketUrl(url) {
  const base = String(url).replace(/\/+$/, '');
  if (/^wss?:\/\//i.test(base)) return `${base}/api/websocket`;
  const parsed = new URL(base, window.location.href);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  parsed.search = '';
  parsed.hash = '';
  return `${parsed.toString().replace(/\/+$/, '')}/api/websocket`;
}

function requestStatistics(wsUrl, token, payload) {
  return new Promise((resolve, reject) => {
    let socket;
    let settled = false;

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (socket) {
        try {
          socket.close();
        } catch (closeError) {
          // Ignore.
        }
      }
      if (error) reject(error);
      else resolve(result);
    };

    const timer = setTimeout(
      () => finish(new Error('Home Assistant statistics request timed out')),
      20000
    );

    try {
      socket = new WebSocket(wsUrl);
    } catch (error) {
      finish(new Error('Could not open a Home Assistant WebSocket'));
      return;
    }

    socket.onmessage = (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch (error) {
        return;
      }

      if (message.type === 'auth_required') {
        socket.send(JSON.stringify({ type: 'auth', access_token: token }));
        return;
      }

      if (message.type === 'auth_invalid') {
        finish(new Error(message.message || 'Home Assistant rejected the token'));
        return;
      }

      if (message.type === 'auth_ok') {
        socket.send(JSON.stringify({
          id: 1,
          ...payload,
          type: 'recorder/statistics_during_period'
        }));
        return;
      }

      if (message.type === 'result' && message.id === 1) {
        if (!message.success) {
          finish(new Error(
            (message.error && message.error.message) || 'Statistics request failed'
          ));
          return;
        }
        finish(null, message.result);
      }
    };

    socket.onerror = () => finish(new Error('Could not reach Home Assistant'));
    socket.onclose = () => {
      if (!settled) finish(new Error('Home Assistant connection closed'));
    };
  });
}

/** Long-term statistics over the WebSocket API. Requires url + token. */
export async function fetchStatisticsWebSocket(config) {
  if (!config.url || !config.token) {
    throw new Error('Long-term statistics need weight.url and weight.token');
  }

  const days = config.days || 365;
  const end = new Date();
  const start = addDays(startOfDay(end), -(days - 1));

  const result = await requestStatistics(
    toWebSocketUrl(config.url),
    config.token,
    {
      start_time: start.toISOString(),
      end_time: end.toISOString(),
      statistic_ids: [config.entityId],
      period: 'day',
      types: ['mean']
    }
  );

  const readings = rowsToReadings(
    extractStatisticsRows(result, config.entityId)
  );

  if (!readings.length) {
    throw new Error(
      `No long-term statistics for ${config.entityId}. Give the sensor a state_class such as measurement.`
    );
  }

  const unit = await fetchUnit(config, getBase(config), getHeaders(config));
  return buildSeries({
    readings,
    days,
    end,
    unit,
    source: 'homeassistant',
    transport: 'statistics',
    entityId: config.entityId
  });
}

/** Statistics: REST service call first, WebSocket for direct setups. */
export async function fetchStatisticsSeries(config) {
  try {
    return await fetchStatisticsService(config);
  } catch (serviceError) {
    if (config.url && config.token && !config.proxyUrl) {
      try {
        return await fetchStatisticsWebSocket(config);
      } catch (socketError) {
        throw new Error(`${serviceError.message} (${socketError.message})`);
      }
    }
    throw serviceError;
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
  if (source === 'statistics') return fetchStatisticsSeries(config);

  // Auto: prefer long-term statistics, then fall back to raw history.
  let statsError = null;
  try {
    return await fetchStatisticsSeries(config);
  } catch (error) {
    statsError = error;
  }

  try {
    return await fetchHistorySeries(config);
  } catch (historyError) {
    throw statsError || historyError;
  }
}
