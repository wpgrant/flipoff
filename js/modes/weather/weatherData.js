/**
 * Weather data for the Weather mode.
 *
 * Current temperatures come from Home Assistant sensors, and the weekly
 * outlook comes from a Home Assistant weather entity's daily forecast. All
 * requests go through the same-origin `/ha` proxy, which injects the token.
 */

const FORECAST_DAYS = 7;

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

function toNumber(value) {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : null;
}

function toDate(value) {
  if (value == null) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfDay(date = new Date()) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function addDays(date, amount) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

function stateResult(entityId, data) {
  const attributes = data.attributes || {};
  return {
    id: entityId,
    name: attributes.friendly_name || entityId,
    value: toNumber(data.state),
    unit: attributes.unit_of_measurement || '',
    attributes
  };
}

async function fetchState(base, entityId) {
  let response;
  try {
    response = await fetchWithTimeout(
      `${base}/api/states/${encodeURIComponent(entityId)}`,
      { cache: 'no-store' }
    );
  } catch (error) {
    throw new Error('Could not reach Home Assistant through /ha');
  }
  if (response.status === 401) {
    throw new Error('Home Assistant rejected the token');
  }
  if (!response.ok) {
    throw new Error(`Home Assistant returned ${response.status} for ${entityId}`);
  }
  return stateResult(entityId, await response.json());
}

async function postForecast(base, service, entityId) {
  return fetchWithTimeout(
    `${base}/api/services/weather/${service}?return_response`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entity_id: entityId, type: 'daily' }),
      cache: 'no-store'
    },
    20000
  );
}

function extractForecast(payload, entityId) {
  const source = payload && payload.service_response
    ? payload.service_response
    : payload;
  if (!source) return [];

  let rows = null;
  if (Array.isArray(source)) {
    rows = source;
  } else if (Array.isArray(source.forecast)) {
    rows = source.forecast;
  } else if (source[entityId]) {
    const value = source[entityId];
    rows = Array.isArray(value)
      ? value
      : (value && Array.isArray(value.forecast) ? value.forecast : null);
  }

  if (!rows) {
    for (const value of Object.values(source)) {
      if (Array.isArray(value)) {
        rows = value;
        break;
      }
      if (value && Array.isArray(value.forecast)) {
        rows = value.forecast;
        break;
      }
    }
  }

  if (!Array.isArray(rows)) return [];

  return rows.slice(0, FORECAST_DAYS)
    .map((row) => {
      const date = toDate(row.datetime || row.date);
      const high = toNumber(
        row.temperature ?? row.native_temperature ?? row.high_temperature
      );
      const low = toNumber(
        row.templow ?? row.native_templow ?? row.low_temperature
      );
      const condition = String(row.condition || '').replace(/_/g, ' ').trim();
      return { date, high, low, condition };
    })
    .filter((row) => row.date);
}

async function fetchForecast(base, entityId) {
  let response;
  try {
    response = await postForecast(base, 'get_forecasts', entityId);
  } catch (error) {
    throw new Error('Could not reach Home Assistant through /ha');
  }

  if (response.status === 404 || response.status === 400) {
    try {
      response = await postForecast(base, 'get_forecast', entityId);
    } catch (error) {
      throw new Error('Could not reach Home Assistant through /ha');
    }
  }

  if (response.status === 401) {
    throw new Error('Home Assistant rejected the token');
  }
  if (!response.ok) {
    throw new Error(`Home Assistant returned ${response.status}`);
  }

  return extractForecast(await response.json(), entityId);
}

function demoWeather(config) {
  const unit = config.unit || '°F';
  const inside = [
    { id: 'demo.living-room', name: 'Living Room', value: 72.4, unit },
    { id: 'demo.bedroom', name: 'Bedroom', value: 69.8, unit },
    { id: 'demo.office', name: 'Office', value: 71.1, unit }
  ];
  const outside = { id: 'demo.outside', name: 'Outside', value: 48.2, unit };
  const rows = [
    ['sunny', 53, 39],
    ['partly cloudy', 51, 40],
    ['rainy', 48, 38],
    ['cloudy', 50, 37],
    ['sunny', 55, 41],
    ['windy', 52, 40],
    ['rainy', 49, 38]
  ];
  const start = startOfDay(new Date());
  const forecast = rows.map(([condition, high, low], index) => ({
    date: addDays(start, index),
    high,
    low,
    condition
  }));

  return {
    source: 'demo',
    unit,
    inside,
    insideAverage: inside.reduce((sum, item) => sum + item.value, 0) / inside.length,
    insideUnit: unit,
    outside,
    forecast,
    updatedAt: new Date()
  };
}

/** Fetch current temperatures and the daily forecast. */
export async function loadWeather(config = {}) {
  const base = getBase(config);
  const insideIds = Array.isArray(config.insideEntityIds)
    ? config.insideEntityIds
    : [];
  const outsideId = config.outsideEntityId || '';
  const weatherId = config.weatherEntityId || '';

  if (config.demo) {
    return demoWeather(config);
  }
  if (!base) {
    throw new Error('Set weather.proxyUrl to the /ha proxy');
  }
  if (!insideIds.length && !outsideId && !weatherId) {
    throw new Error(
      'Set weather.insideEntityIds, weather.outsideEntityId or weather.weatherEntityId'
    );
  }

  const insideResults = await Promise.allSettled(
    insideIds.map((entityId) => fetchState(base, entityId))
  );
  let lastError = null;
  const inside = insideResults
    .filter((result) => {
      if (result.status === 'rejected') {
        lastError = result.reason;
        return false;
      }
      return result.value.value != null;
    })
    .map((result) => result.value);

  let outside = null;
  if (outsideId) {
    try {
      const state = await fetchState(base, outsideId);
      if (state.value != null) outside = state;
    } catch (error) {
      lastError = error;
      // Fall back to the weather entity's current temperature when possible.
    }
  }

  let weatherState = null;
  if (weatherId) {
    try {
      weatherState = await fetchState(base, weatherId);
    } catch (error) {
      lastError = error;
      // The forecast attempt below will surface the useful error if needed.
    }
  }

  if (!outside && weatherState) {
    const attributes = weatherState.attributes || {};
    const value = toNumber(attributes.temperature);
    if (value != null) {
      outside = {
        id: weatherId,
        name: weatherState.name || 'Outside',
        value,
        unit: attributes.temperature_unit || ''
      };
    }
  }

  let forecast = [];
  if (weatherId) {
    try {
      forecast = await fetchForecast(base, weatherId);
    } catch (error) {
      lastError = error;
      forecast = [];
    }
  }

  if (!inside.length && !outside && !forecast.length) {
    if (lastError && (insideIds.length || outsideId || weatherId)) {
      throw lastError;
    }
    throw new Error(
      'Set weather.insideEntityIds, weather.outsideEntityId or weather.weatherEntityId'
    );
  }

  const unit = (outside && outside.unit) ||
    (weatherState && weatherState.attributes &&
      weatherState.attributes.temperature_unit) ||
    config.unit ||
    '';
  const insideUnit = inside.length ? (inside[0].unit || unit) : unit;
  const insideAverage = inside.length
    ? inside.reduce((sum, item) => sum + item.value, 0) / inside.length
    : null;

  return {
    source: 'homeassistant',
    unit,
    inside,
    insideAverage,
    insideUnit,
    outside,
    forecast,
    updatedAt: new Date()
  };
}
