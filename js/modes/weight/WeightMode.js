import { Mode } from '../Mode.js?v=20261226a';
import { showToast } from '../../core/toast.js?v=20261226a';
import { getRuntimeConfig } from '../../core/runtime.js?v=20261226a';
import {
  addDays,
  buildSeries,
  dayKey,
  daysBetween,
  loadWeightSeries,
  startOfDay
} from './weightData.js?v=20261226a';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'flipoff.weight.style';
const NUMBERS_KEY = 'flipoff.weight.numbers';
const DEFAULT_STYLE = 'line';
const GRID_MONTHS = 6;

const STYLES = [
  { id: 'line', label: 'Line' },
  { id: 'grid', label: 'Weekly' },
  { id: 'months', label: 'Monthly' }
];

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    node.setAttribute(key, String(value));
  }
  if (text != null) node.textContent = text;
  return node;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function formatWeight(value) {
  return value == null || !Number.isFinite(value) ? '—' : value.toFixed(1);
}

function formatShortDate(date) {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatLongDate(date) {
  const options = { weekday: 'short', month: 'short', day: 'numeric' };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
  return date.toLocaleDateString(undefined, options);
}

function niceTicks(min, max, count = 5) {
  const span = Math.max(0.1, max - min);
  const rough = span / count;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const normalized = rough / magnitude;
  const step = (
    normalized >= 7 ? 10 :
    normalized >= 3 ? 5 :
    normalized >= 1.5 ? 2 :
    1
  ) * magnitude;

  const ticks = [];
  const first = Math.ceil(min / step) * step;
  for (let value = first; value <= max + step * 0.001; value += step) {
    ticks.push(Number(value.toFixed(6)));
  }
  return ticks;
}

const HEAT_STOPS = [
  [0, [56, 189, 248]],
  [0.35, [45, 212, 191]],
  [0.6, [250, 204, 21]],
  [0.82, [251, 146, 60]],
  [1, [239, 68, 68]]
];

function heatRgb(t) {
  const value = clamp(t, 0, 1);
  for (let i = 1; i < HEAT_STOPS.length; i++) {
    const [endAt, endColor] = HEAT_STOPS[i];
    if (value <= endAt) {
      const [startAt, startColor] = HEAT_STOPS[i - 1];
      const mix = (value - startAt) / Math.max(0.0001, endAt - startAt);
      return startColor.map((channel, index) =>
        Math.round(channel + (endColor[index] - channel) * mix)
      );
    }
  }
  return HEAT_STOPS[HEAT_STOPS.length - 1][1];
}

function heatColor(t) {
  const [r, g, b] = heatRgb(t);
  return `rgb(${r}, ${g}, ${b})`;
}

function heatTextColor(t) {
  const [r, g, b] = heatRgb(t);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.6 ? '#101114' : '#fbf7ec';
}

function monthStarts(startDay, endDay) {
  const months = [];
  let cursor = new Date(startDay.getFullYear(), startDay.getMonth(), 1);
  while (cursor <= endDay) {
    months.push(new Date(cursor));
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }
  return months;
}

/* -------------------------------------------------------------------------- */
/* Mode                                                                       */
/* -------------------------------------------------------------------------- */

export class WeightMode extends Mode {
  static id = 'weight';
  static label = 'Weight';
  static description = 'Current weight trend from Home Assistant';

  constructor(context) {
    super(context);

    this.config = getRuntimeConfig().weight || {};
    this.styleKey = this._initialStyle();
    this.showNumbers = this._loadNumbersPreference();
    this.series = null;
    this.gridSeries = null;
    this.selectedKey = null;
    this._error = null;
    this._stopped = false;
    this._refreshId = 0;
    this._refreshTimer = null;
    this._dayTimer = null;
    this._resizeObserver = null;
    this._resizeFrame = null;
    this._cursor = null;
    this._geom = null;
    this._today = dayKey(new Date());

    this._build();
  }

  get shortcuts() {
    return [
      {
        keys: ['ArrowLeft'],
        label: 'Previous day',
        hint: '\u2190',
        action: () => this._shiftSelection(-1)
      },
      {
        keys: ['ArrowRight'],
        label: 'Next day',
        hint: '\u2192',
        action: () => this._shiftSelection(1)
      },
      {
        keys: ['l', 'L'],
        label: 'Line',
        description: '365-day shaded line',
        hint: 'L',
        action: () => this._setStyle('line')
      },
      {
        keys: ['g', 'G'],
        label: 'Weekly',
        description: '6-month grid, months across',
        hint: 'G',
        action: () => this._setStyle('grid')
      },
      {
        keys: ['v', 'V'],
        label: 'Monthly',
        description: '6-month rows, months down',
        hint: 'V',
        action: () => this._setStyle('months')
      },
      {
        keys: ['s', 'S'],
        label: 'Cycle view',
        hint: 'S',
        action: () => this._cycleStyle(1)
      },
      {
        keys: ['n', 'N'],
        label: 'Weight numbers',
        description: 'Show or hide weight values',
        hint: 'N',
        active: this.showNumbers,
        action: () => this._toggleNumbers()
      },
      {
        keys: ['r', 'R'],
        label: 'Refresh data',
        hint: 'R',
        action: () => this._refresh()
      },
      {
        keys: ['t', 'T'],
        label: 'Jump to today',
        hint: 'T',
        action: () => this._selectKey(dayKey(new Date()))
      }
    ];
  }

  start() {
    this._stopped = false;
    this._today = dayKey(new Date());

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this._scheduleRender());
      this._resizeObserver.observe(this.chartEl);
    }

    const minutes = Math.max(1, this.config.refreshMinutes || 60);
    this._refreshTimer = setInterval(
      () => this._refresh({ silent: true }),
      minutes * 60 * 1000
    );
    this._dayTimer = setInterval(() => {
      const today = dayKey(new Date());
      if (today !== this._today) {
        this._today = today;
        this._refresh();
      }
    }, 60 * 1000);

    this._refresh();
  }

  stop() {
    this._stopped = true;
    this._refreshId += 1;

    if (this._refreshTimer) {
      clearInterval(this._refreshTimer);
      this._refreshTimer = null;
    }
    if (this._dayTimer) {
      clearInterval(this._dayTimer);
      this._dayTimer = null;
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (this._resizeFrame) {
      cancelAnimationFrame(this._resizeFrame);
      this._resizeFrame = null;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Build                                                                  */
  /* ---------------------------------------------------------------------- */

  _build() {
    this.el = el('section', 'weight');
    this.el.setAttribute('aria-label', 'Current weight trend');
    this.el.innerHTML = `
      <header class="weight-head">
        <div class="weight-headline">
          <div class="weight-kicker">
            <span class="weight-kicker-text">Current Weight</span>
            <span class="weight-source" hidden></span>
          </div>
          <div class="weight-now">
            <span class="weight-value">—</span>
            <span class="weight-unit"></span>
            <span class="weight-change" hidden></span>
          </div>
        </div>
        <dl class="weight-stats">
          <div class="weight-stat">
            <dt>Low</dt>
            <dd data-stat="min">—</dd>
          </div>
          <div class="weight-stat">
            <dt>Average</dt>
            <dd data-stat="avg">—</dd>
          </div>
          <div class="weight-stat">
            <dt>High</dt>
            <dd data-stat="max">—</dd>
          </div>
        </dl>
      </header>
      <div class="weight-inspect" aria-live="polite">
        <span class="weight-inspect-label">Selected</span>
        <span class="weight-inspect-date">—</span>
        <span class="weight-inspect-value">—</span>
        <span class="weight-inspect-delta"></span>
        <span class="weight-inspect-max" hidden></span>
      </div>
      <div class="weight-chart"></div>
      <footer class="weight-foot">
        <span class="weight-style"></span>
        <span class="weight-legend" hidden>
          <span class="weight-legend-label">Lighter</span>
          <span class="weight-legend-ramp"></span>
          <span class="weight-legend-label">Heavier</span>
        </span>
        <span class="weight-hint">L line · G weekly · V monthly · S cycle · N numbers · ← → inspect</span>
      </footer>
    `;

    this.kickerEl = this.el.querySelector('.weight-kicker-text');
    this.sourceEl = this.el.querySelector('.weight-source');
    this.valueEl = this.el.querySelector('.weight-value');
    this.unitEl = this.el.querySelector('.weight-unit');
    this.changeEl = this.el.querySelector('.weight-change');
    this.statsEl = this.el.querySelector('.weight-stats');
    this.statEls = {
      min: this.el.querySelector('[data-stat="min"]'),
      avg: this.el.querySelector('[data-stat="avg"]'),
      max: this.el.querySelector('[data-stat="max"]')
    };
    this.inspectDateEl = this.el.querySelector('.weight-inspect-date');
    this.inspectValueEl = this.el.querySelector('.weight-inspect-value');
    this.inspectDeltaEl = this.el.querySelector('.weight-inspect-delta');
    this.inspectMaxEl = this.el.querySelector('.weight-inspect-max');
    this.chartEl = this.el.querySelector('.weight-chart');
    this.styleEl = this.el.querySelector('.weight-style');
    this.legendEl = this.el.querySelector('.weight-legend');

    this.container.appendChild(this.el);
  }

  _initialStyle() {
    const params = new URLSearchParams(window.location.search);
    const candidates = [
      params.get('weightStyle') || params.get('style'),
      this.config.style,
      this._savedStyle()
    ];

    for (const candidate of candidates) {
      if (typeof candidate !== 'string') continue;
      const id = candidate.trim().toLowerCase();
      if (STYLES.some((style) => style.id === id)) return id;
    }
    return DEFAULT_STYLE;
  }

  _savedStyle() {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      return null;
    }
  }

  _loadNumbersPreference() {
    try {
      const stored = localStorage.getItem(NUMBERS_KEY);
      if (stored === 'off') return false;
      if (stored === 'on') return true;
    } catch (error) {
      // Storage can be unavailable in private browsing; show numbers.
    }
    return true;
  }

  _saveNumbersPreference() {
    try {
      localStorage.setItem(NUMBERS_KEY, this.showNumbers ? 'on' : 'off');
    } catch (error) {
      // Storage can be unavailable; the toggle still works for this session.
    }
  }

  _toggleNumbers() {
    this.showNumbers = !this.showNumbers;
    this._saveNumbersPreference();
    this._render();
    showToast(this.showNumbers ? 'Weight numbers on' : 'Weight numbers off');
  }

  _currentStyle() {
    return STYLES.find((style) => style.id === this.styleKey) || STYLES[0];
  }

  /* ---------------------------------------------------------------------- */
  /* Data                                                                   */
  /* ---------------------------------------------------------------------- */

  async _refresh({ silent = false } = {}) {
    const requestId = ++this._refreshId;

    if (!this.series) {
      this._error = null;
      this._render();
    }

    try {
      const series = await loadWeightSeries(this.config);
      if (this._stopped || requestId !== this._refreshId) return;

      this.series = series;
      this.gridSeries = this._buildGridSeries(series);
      this._error = null;
      this._ensureSelectionForView();
      this._render();
    } catch (error) {
      if (this._stopped || requestId !== this._refreshId) return;

      this._error = error;
      if (!this.series) this._render();
      if (!silent || !this.series) showToast(`Weight: ${error.message}`);
    }
  }

  /** The calendar grid is a zoomed-in six-month slice of the year. */
  _buildGridSeries(series) {
    if (!series) return null;

    const end = new Date(series.endDay);
    end.setHours(23, 59, 59, 999);
    const start = new Date(end.getFullYear(), end.getMonth() - (GRID_MONTHS - 1), 1);
    const days = daysBetween(start, startOfDay(end)) + 1;
    const readings = series.readings.filter(
      (reading) => reading.t >= start && reading.t <= end
    );

    return buildSeries({
      readings,
      days,
      end,
      unit: series.unit,
      source: series.source,
      transport: series.transport,
      entityId: series.entityId
    });
  }

  _activeSeries() {
    if (!this.series) return null;
    if (this.styleKey === 'line') return this.series;
    return this.gridSeries || this.series;
  }

  _ensureSelectionForView() {
    const series = this._activeSeries();
    if (!series) return;

    const valid = this.selectedKey &&
      series.daily.some((day) => day.key === this.selectedKey);
    if (valid) return;

    const fallback = series.latest
      ? dayKey(series.latest.t)
      : (series.daily[series.daily.length - 1] || {}).key;
    this.selectedKey = fallback || null;
  }

  _scheduleRender() {
    if (this._resizeFrame || this._stopped) return;
    this._resizeFrame = requestAnimationFrame(() => {
      this._resizeFrame = null;
      if (!this._stopped) this._render();
    });
  }

  _viewDescription(series) {
    return this.styleKey === 'line'
      ? `the last ${series.days} days`
      : `the last ${GRID_MONTHS} months`;
  }

  /* ---------------------------------------------------------------------- */
  /* Rendering                                                              */
  /* ---------------------------------------------------------------------- */

  _render() {
    this._ensureSelectionForView();
    this._updateHeader();
    this._updateInspect();

    if (!this.series) {
      this._renderState();
      return;
    }

    const series = this._activeSeries();
    if (!series || !series.readings.length) {
      this._renderState('empty');
      return;
    }

    if (this.styleKey === 'line') {
      this._renderLine();
    } else if (this.styleKey === 'grid') {
      this._renderGrid();
    } else {
      this._renderMonthRows();
    }

    this._updateHeader();
    this._updateInspect();
    this._updateSelectionVisuals();
  }

  _renderState(kind = null) {
    this._cursor = null;
    this._geom = null;
    this.chartEl.replaceChildren();

    const state = el('div', 'weight-state');
    const title = el('div', 'weight-state-title');
    const detail = el('div', 'weight-state-detail');

    if (kind === 'empty') {
      title.textContent = 'No weight data yet';
      detail.textContent = 'Nothing recorded in this range.';
    } else if (this._error) {
      title.textContent = 'Weight data unavailable';
      detail.textContent = this._error.message;
      const hint = el('div', 'weight-state-hint');
      hint.textContent = 'Press R to retry · check .env and the /ha proxy';
      state.append(title, detail, hint);
      this.chartEl.appendChild(state);
      return;
    } else {
      title.textContent = 'Loading weight history';
      detail.textContent = this.config.demo ? 'Preparing demo data' : 'Connecting to Home Assistant';
    }

    state.append(title, detail);
    this.chartEl.appendChild(state);
  }

  _updateHeader() {
    const series = this._activeSeries();
    const style = this._currentStyle();

    this.styleEl.textContent = style.label;
    this.legendEl.hidden = style.id === 'line';
    this.statsEl.hidden = !this.showNumbers;
    this.kickerEl.textContent = this.showNumbers ? 'Current Weight' : 'From Max';
    this.valueEl.classList.remove('is-down', 'is-up');

    if (!series) {
      this.valueEl.textContent = '—';
      this.unitEl.textContent = '';
      this.unitEl.hidden = true;
      this.changeEl.hidden = true;
      this.sourceEl.hidden = true;
      this.statEls.min.textContent = '—';
      this.statEls.avg.textContent = '—';
      this.statEls.max.textContent = '—';
      return;
    }

    if (this.showNumbers) {
      if (series.latest && series.latest.value != null) {
        this.valueEl.textContent = formatWeight(series.latest.value);
        this.unitEl.textContent = series.unit || '';
        this.unitEl.hidden = false;
      } else {
        this.valueEl.textContent = '—';
        this.unitEl.textContent = '';
        this.unitEl.hidden = true;
      }

      if (series.delta == null) {
        this.changeEl.hidden = true;
      } else {
        const flat = Math.abs(series.delta) < 0.05;
        const down = series.delta < 0;
        this.changeEl.hidden = false;
        this.changeEl.textContent = `${flat ? '±' : down ? '\u2193' : '\u2191'} ${Math.abs(series.delta).toFixed(1)} ${series.unit}`;
        this.changeEl.classList.toggle('is-down', down && !flat);
        this.changeEl.classList.toggle('is-up', !down && !flat);
        this.changeEl.title = `Change over ${this._viewDescription(series)}`;
      }
    } else {
      this.changeEl.hidden = true;

      if (series.latest && series.latest.value != null && series.max != null) {
        const fromMax = series.latest.value - series.max;
        const flat = Math.abs(fromMax) < 0.05;
        const down = fromMax < -0.05;
        this.valueEl.textContent =
          `${flat ? '±' : down ? '\u2193' : '\u2191'} ${formatWeight(Math.abs(fromMax))}`;
        this.valueEl.classList.toggle('is-down', down);
        this.valueEl.classList.toggle('is-up', !down && !flat);
        this.unitEl.textContent = series.unit || '';
        this.unitEl.hidden = false;
      } else {
        this.valueEl.textContent = '—';
        this.unitEl.textContent = '';
        this.unitEl.hidden = true;
      }
    }

    this.statEls.min.textContent = formatWeight(series.min);
    this.statEls.avg.textContent = formatWeight(series.avg);
    this.statEls.max.textContent = formatWeight(series.max);

    if (series.source === 'demo') {
      this.sourceEl.hidden = false;
      this.sourceEl.textContent = 'Demo data';
      this.sourceEl.title = 'Set HA_URL/HA_TOKEN in .env and weight.entityId in runtime/config.js';
    } else {
      this.sourceEl.hidden = true;
    }

    this.chartEl.setAttribute(
      'aria-label',
      this.showNumbers
        ? `Weight from ${formatShortDate(series.startDay)} to ${formatShortDate(series.endDay)}. ` +
          `Low ${formatWeight(series.min)}, average ${formatWeight(series.avg)}, ` +
          `high ${formatWeight(series.max)} ${series.unit}.`
        : `Weight from ${formatShortDate(series.startDay)} to ${formatShortDate(series.endDay)}. ` +
          'Values hidden.'
    );
  }

  _updateInspect() {
    const series = this._activeSeries();
    this.inspectMaxEl.hidden = true;
    this.inspectMaxEl.textContent = '';
    this.inspectMaxEl.className = 'weight-inspect-max';

    if (!series || !series.daily.length) {
      this.inspectDateEl.textContent = '—';
      this.inspectValueEl.textContent = '—';
      this.inspectDeltaEl.textContent = '';
      this.inspectDeltaEl.className = 'weight-inspect-delta';
      return;
    }

    let index = series.daily.findIndex((day) => day.key === this.selectedKey);
    if (index === -1) index = series.daily.length - 1;
    const day = series.daily[index];
    this.selectedKey = day.key;

    this.inspectDateEl.textContent = formatLongDate(day.date);

    if (day.value == null) {
      this.inspectValueEl.textContent = 'No reading';
      this.inspectDeltaEl.textContent = '';
      this.inspectDeltaEl.className = 'weight-inspect-delta';
      return;
    }

    this.inspectValueEl.textContent = this.showNumbers
      ? `${formatWeight(day.value)} ${series.unit}`
      : '';

    const unit = series.unit ? ` ${series.unit}` : '';

    let previous = null;
    for (let i = index - 1; i >= 0; i--) {
      if (series.daily[i].value != null) {
        previous = series.daily[i];
        break;
      }
    }

    if (!previous) {
      this.inspectDeltaEl.textContent = '';
      this.inspectDeltaEl.className = 'weight-inspect-delta';
    } else {
      const delta = day.value - previous.value;
      const flat = Math.abs(delta) < 0.05;
      this.inspectDeltaEl.textContent =
        `${flat ? '±' : delta < 0 ? '\u2212' : '+'}${Math.abs(delta).toFixed(1)}${unit} ` +
        `vs ${formatShortDate(previous.date)}`;
      this.inspectDeltaEl.className = 'weight-inspect-delta';
      this.inspectDeltaEl.classList.toggle('is-down', delta < -0.05);
      this.inspectDeltaEl.classList.toggle('is-up', delta > 0.05);
    }

    if (!this.showNumbers && series.max != null) {
      const fromMax = day.value - series.max;
      const flat = Math.abs(fromMax) < 0.05;
      const down = fromMax < -0.05;
      this.inspectMaxEl.textContent =
        `${flat ? '±' : down ? '\u2193' : '\u2191'} ${formatWeight(Math.abs(fromMax))}${unit} from max`;
      this.inspectMaxEl.className = 'weight-inspect-max';
      this.inspectMaxEl.classList.toggle('is-down', down);
      this.inspectMaxEl.classList.toggle('is-up', !down && !flat);
      this.inspectMaxEl.hidden = false;
    }
  }

  _updateSelectionVisuals() {
    if (this._cursor) this._positionCursor();
    this.chartEl.querySelectorAll('[data-key]').forEach((node) => {
      node.classList.toggle('is-selected', node.dataset.key === this.selectedKey);
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Line                                                                   */
  /* ---------------------------------------------------------------------- */

  _renderLine() {
    const series = this.series;
    const box = this.chartEl.getBoundingClientRect();
    const width = Math.max(320, Math.round(box.width || 1000));
    const height = Math.max(200, Math.round(box.height || 500));
    const pad = { top: 26, right: 66, bottom: 34, left: 58 };
    const innerW = Math.max(10, width - pad.left - pad.right);
    const innerH = Math.max(10, height - pad.top - pad.bottom);
    const span = Math.max(0.1, series.max - series.min);
    const yMin = series.min - span * 0.12;
    const yMax = series.max + span * 0.12;
    const t0 = series.startDay.getTime();
    const t1 = addDays(series.endDay, 1).getTime();

    const xForTime = (time) => pad.left + ((time - t0) / (t1 - t0)) * innerW;
    const yForValue = (value) =>
      pad.top + (1 - (value - yMin) / (yMax - yMin)) * innerH;
    const bottom = pad.top + innerH;

    this._geom = { type: 'line', width, height, pad, innerW, innerH, xForTime, yForValue, bottom };

    const root = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      width: '100%',
      height: '100%',
      role: 'img'
    });
    root.setAttribute('aria-hidden', 'true');

    const defs = svgEl('defs');
    const gradient = svgEl('linearGradient', {
      id: 'weight-area-grad',
      x1: '0',
      y1: '0',
      x2: '0',
      y2: '1'
    });
    gradient.append(
      svgEl('stop', { offset: '0%', 'stop-color': '#f5c76b', 'stop-opacity': '0.3' }),
      svgEl('stop', { offset: '100%', 'stop-color': '#f5c76b', 'stop-opacity': '0' })
    );
    defs.appendChild(gradient);
    root.appendChild(defs);

    const ticks = niceTicks(series.min, series.max, 5);
    for (const tick of ticks) {
      if (tick < yMin || tick > yMax) continue;
      const y = yForValue(tick);
      root.appendChild(svgEl('line', {
        class: 'weight-grid-line',
        x1: pad.left,
        x2: width - pad.right,
        y1: y,
        y2: y
      }));
      if (this.showNumbers) {
        root.appendChild(svgEl('text', {
          class: 'weight-axis-label',
          x: pad.left - 10,
          y: y + 4,
          'text-anchor': 'end'
        }, tick.toFixed(0)));
      }
    }

    const monthWidth = width < 700 ? 52 : 34;
    for (const month of monthStarts(series.startDay, series.endDay)) {
      const labelDate = month < series.startDay ? series.startDay : month;
      const x = xForTime(labelDate.getTime()) + 3;
      if (x > width - pad.right - monthWidth) continue;
      root.appendChild(svgEl('line', {
        class: 'weight-axis-tick',
        x1: xForTime(labelDate.getTime()),
        x2: xForTime(labelDate.getTime()),
        y1: bottom,
        y2: bottom + 5
      }));
      root.appendChild(svgEl('text', {
        class: 'weight-axis-label',
        x,
        y: bottom + 20,
        'text-anchor': 'start'
      }, month.toLocaleDateString(undefined, { month: 'short' }).toUpperCase()));
    }

    const points = series.readings.map((reading) => ({
      x: xForTime(reading.t.getTime()),
      y: yForValue(reading.value),
      value: reading.value
    }));

    if (!points.length) {
      this.chartEl.replaceChildren(root);
      return;
    }

    const linePath = points
      .map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
      .join(' ');
    const areaPath =
      `${linePath} L${points[points.length - 1].x.toFixed(2)},${bottom.toFixed(2)} ` +
      `L${points[0].x.toFixed(2)},${bottom.toFixed(2)} Z`;

    root.appendChild(svgEl('path', { class: 'weight-area', d: areaPath }));

    const guide = (value, label, className = '') => {
      const y = yForValue(value);
      root.appendChild(svgEl('line', {
        class: `weight-guide ${className}`,
        x1: pad.left,
        x2: width - pad.right,
        y1: y,
        y2: y
      }));
      root.appendChild(svgEl('text', {
        class: 'weight-guide-label',
        x: width - pad.right + 8,
        y: y + 4,
        'text-anchor': 'start'
      }, label));
    };

    if (this.showNumbers) {
      guide(series.max, `HIGH ${formatWeight(series.max)}`);
      guide(series.min, `LOW ${formatWeight(series.min)}`);
      guide(series.avg, `AVG ${formatWeight(series.avg)}`, 'is-avg');
    }

    root.appendChild(svgEl('path', { class: 'weight-line', d: linePath }));

    points.forEach((point, index) => {
      if (index % 7 === 0 || index === points.length - 1) {
        root.appendChild(svgEl('circle', {
          class: 'weight-dot',
          cx: point.x,
          cy: point.y,
          r: 2.6
        }));
      }
    });

    const last = points[points.length - 1];
    root.appendChild(svgEl('circle', {
      class: 'weight-latest-ring',
      cx: last.x,
      cy: last.y,
      r: 9
    }));
    root.appendChild(svgEl('circle', {
      class: 'weight-latest-dot',
      cx: last.x,
      cy: last.y,
      r: 4
    }));

    const cursorGroup = svgEl('g', { class: 'weight-cursor' });
    const cursorLine = svgEl('line', {
      class: 'weight-cursor-line',
      x1: pad.left,
      x2: pad.left,
      y1: pad.top,
      y2: bottom
    });
    const cursorDot = svgEl('circle', {
      class: 'weight-cursor-dot',
      cx: pad.left,
      cy: pad.top,
      r: 4.5
    });
    const tip = svgEl('g', { class: 'weight-tooltip' });
    const tipRect = svgEl('rect', {
      class: 'weight-tooltip-rect',
      x: 0,
      y: 0,
      width: 120,
      height: 24,
      rx: 5
    });
    const tipText = svgEl('text', {
      class: 'weight-tooltip-text',
      x: 9,
      y: 16
    });
    tip.append(tipRect, tipText);
    cursorGroup.append(cursorLine, cursorDot, tip);

    root.appendChild(cursorGroup);
    this._cursor = { g: cursorGroup, line: cursorLine, dot: cursorDot, tip, rect: tipRect, text: tipText };

    root.addEventListener('pointermove', (event) => {
      const rect = root.getBoundingClientRect();
      if (!rect.width) return;
      const x = (event.clientX - rect.left) * (width / rect.width);
      if (x < pad.left || x > width - pad.right) return;
      const time = t0 + ((x - pad.left) / innerW) * (t1 - t0);
      const key = dayKey(new Date(time));
      if (this.series && this.series.daily.some((day) => day.key === key)) {
        this._selectKey(key);
      }
    });

    this.chartEl.replaceChildren(root);
  }

  _positionCursor() {
    const cursor = this._cursor;
    const geom = this._geom;
    if (!cursor || !geom || geom.type !== 'line' || !this.series) return;

    const day = this.series.daily.find((entry) => entry.key === this.selectedKey);
    if (!day || day.t == null) {
      cursor.g.style.display = 'none';
      return;
    }

    cursor.g.style.display = '';
    const x = geom.xForTime(day.t.getTime());
    const y = geom.yForValue(day.value);

    cursor.line.setAttribute('x1', x);
    cursor.line.setAttribute('x2', x);
    cursor.line.setAttribute('y1', geom.pad.top);
    cursor.line.setAttribute('y2', geom.bottom);

    cursor.dot.setAttribute('cx', x);
    cursor.dot.setAttribute('cy', y);

    const label = this.showNumbers
      ? `${formatShortDate(day.date)} · ${formatWeight(day.value)} ${this.series.unit}`
      : formatShortDate(day.date);
    cursor.text.textContent = label;
    const tipWidth = Math.max(104, label.length * 6.4 + 20);
    cursor.rect.setAttribute('width', tipWidth);

    let tipX = x - tipWidth / 2;
    tipX = clamp(tipX, geom.pad.left, geom.width - geom.pad.right - tipWidth);
    let tipY = y - 40;
    if (tipY < 4) tipY = y + 22;
    cursor.tip.setAttribute('transform', `translate(${tipX.toFixed(2)}, ${tipY.toFixed(2)})`);
  }

  /* ---------------------------------------------------------------------- */
  /* Weekly calendar grid (months across)                                   */
  /* ---------------------------------------------------------------------- */

  _renderGrid() {
    const series = this.gridSeries;
    if (!series) return;

    const box = this.chartEl.getBoundingClientRect();
    const rectWidth = Math.max(320, Math.round(box.width || 1000));
    const rectHeight = Math.max(200, Math.round(box.height || 500));
    const startDay = series.startDay;
    const endDay = series.endDay;

    const gridStart = addDays(startDay, -((startDay.getDay() + 6) % 7));
    const gridEnd = addDays(endDay, 6 - ((endDay.getDay() + 6) % 7));
    const totalDays = daysBetween(gridStart, gridEnd) + 1;
    const weeks = Math.max(1, Math.ceil(totalDays / 7));

    const gap = 4;
    const availableWidth = Math.max(160, rectWidth - 62);
    const availableHeight = Math.max(120, rectHeight - 30);
    const cellW = Math.max(18, (availableWidth - gap * (weeks - 1)) / weeks);
    const cellH = Math.max(18, Math.min(
      (availableHeight - gap * 6) / 7,
      cellW * 1.55
    ));
    const gridWidth = cellW * weeks + gap * (weeks - 1);
    const gridHeight = cellH * 7 + gap * 6;

    const wrap = el('div', 'weight-gridview');
    wrap.style.setProperty('--cell-w', `${cellW}px`);
    wrap.style.setProperty('--cell-h', `${cellH}px`);
    wrap.style.setProperty('--grid-gap', `${gap}px`);

    const monthsRow = el('div', 'weight-gridview-months');
    monthsRow.style.gridTemplateColumns = `repeat(${weeks}, ${cellW}px)`;
    monthsRow.style.gap = `${gap}px`;
    monthsRow.style.width = `${gridWidth}px`;

    monthStarts(startDay, endDay).forEach((month, index) => {
      const weekIndex = Math.floor(daysBetween(gridStart, month) / 7);
      if (weekIndex < 0 || weekIndex >= weeks) return;

      const label = el('span', 'weight-gridview-month');
      label.textContent = month.toLocaleDateString(undefined, { month: 'short' }).toUpperCase();
      if (index === 0 || month.getMonth() === 0) {
        label.appendChild(el('small', '', `'${String(month.getFullYear()).slice(-2)}`));
      }
      label.style.gridColumn = String(weekIndex + 1);
      if (weekIndex >= weeks - 2) label.classList.add('is-end');
      monthsRow.appendChild(label);
    });

    const dayMap = new Map(series.daily.map((day) => [day.key, day]));
    const body = el('div', 'weight-gridview-body');

    const weekdays = el('div', 'weight-gridview-weekdays');
    weekdays.style.gridTemplateRows = `repeat(7, ${cellH}px)`;
    weekdays.style.gap = `${gap}px`;
    weekdays.style.height = `${gridHeight}px`;
    for (const name of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
      weekdays.appendChild(el('span', '', name));
    }

    const grid = el('div', 'weight-gridview-grid');
    grid.style.gridTemplateColumns = `repeat(${weeks}, ${cellW}px)`;
    grid.style.gridTemplateRows = `repeat(7, ${cellH}px)`;
    grid.style.gap = `${gap}px`;

    for (let i = 0; i < totalDays; i++) {
      const date = addDays(gridStart, i);
      const node = el('div', 'weight-grid-cell');

      if (date < startDay || date > endDay) {
        node.classList.add('is-outside');
      } else {
        const day = dayMap.get(dayKey(date));
        if (!day) {
          node.classList.add('is-empty');
        } else {
          node.dataset.key = day.key;
          if (day.value == null) {
            node.classList.add('is-empty');
            node.title = `${formatLongDate(date)} · no reading`;
          } else {
            const normalized = (day.value - series.min) /
              Math.max(0.1, series.max - series.min);
            node.style.background = heatColor(normalized);
            node.style.color = heatTextColor(normalized);
            if (this.showNumbers) {
              node.textContent = formatWeight(day.value);
              node.title = `${formatLongDate(date)} · ${formatWeight(day.value)} ${series.unit}`;
            } else {
              node.title = formatLongDate(date);
            }
          }
        }
      }
      grid.appendChild(node);
    }

    grid.addEventListener('pointerover', (event) => {
      const cell = event.target.closest('.weight-grid-cell[data-key]');
      if (cell) this._selectKey(cell.dataset.key);
    });

    grid.addEventListener('click', (event) => {
      const cell = event.target.closest('.weight-grid-cell[data-key]');
      if (cell) this._selectKey(cell.dataset.key);
    });

    body.append(weekdays, grid);
    wrap.append(monthsRow, body);
    this.chartEl.replaceChildren(wrap);
    this._cursor = null;
    this._geom = { type: 'cells' };
  }

  /* ---------------------------------------------------------------------- */
  /* Monthly calendar grid (months top to bottom)                           */
  /* ---------------------------------------------------------------------- */

  _renderMonthRows() {
    const series = this.gridSeries;
    if (!series) return;

    const startDay = series.startDay;
    const endDay = series.endDay;
    const months = monthStarts(startDay, endDay);
    const dayMap = new Map(series.daily.map((day) => [day.key, day]));

    const wrap = el('div', 'weight-monthrows');

    const header = el('div', 'weight-monthrows-header');
    header.appendChild(el('span', 'weight-monthrows-corner', ''));
    for (let dayNumber = 1; dayNumber <= 31; dayNumber++) {
      header.appendChild(el('span', '', String(dayNumber)));
    }

    const grid = el('div', 'weight-monthrows-grid');
    months.forEach((month, monthIndex) => {
      const label = el('div', 'weight-monthrows-label');
      label.appendChild(el('span', '', month.toLocaleDateString(undefined, { month: 'short' }).toUpperCase()));
      if (monthIndex === 0 || month.getMonth() === 0) {
        label.appendChild(el('small', '', `'${String(month.getFullYear()).slice(-2)}`));
      }
      grid.appendChild(label);

      const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
      for (let dayNumber = 1; dayNumber <= 31; dayNumber++) {
        const cell = el('div', 'weight-monthrows-cell');

        if (dayNumber > daysInMonth) {
          cell.classList.add('is-outside');
          grid.appendChild(cell);
          continue;
        }

        const date = new Date(month.getFullYear(), month.getMonth(), dayNumber);
        if (date < startDay || date > endDay) {
          cell.classList.add('is-outside');
          grid.appendChild(cell);
          continue;
        }

        const day = dayMap.get(dayKey(date));
        if (!day) {
          cell.classList.add('is-empty');
          grid.appendChild(cell);
          continue;
        }

        cell.dataset.key = day.key;
        if (day.value == null) {
          cell.classList.add('is-empty');
          cell.title = `${formatLongDate(date)} · no reading`;
        } else {
          const normalized = (day.value - series.min) /
            Math.max(0.1, series.max - series.min);
          cell.style.background = heatColor(normalized);
          cell.style.color = heatTextColor(normalized);
          if (this.showNumbers) {
            cell.textContent = formatWeight(day.value);
            cell.title = `${formatLongDate(date)} · ${formatWeight(day.value)} ${series.unit}`;
          } else {
            cell.title = formatLongDate(date);
          }
        }
        grid.appendChild(cell);
      }
    });

    grid.addEventListener('pointerover', (event) => {
      const cell = event.target.closest('.weight-monthrows-cell[data-key]');
      if (cell) this._selectKey(cell.dataset.key);
    });

    grid.addEventListener('click', (event) => {
      const cell = event.target.closest('.weight-monthrows-cell[data-key]');
      if (cell) this._selectKey(cell.dataset.key);
    });

    wrap.append(header, grid);
    this.chartEl.replaceChildren(wrap);
    this._cursor = null;
    this._geom = { type: 'cells' };
  }

  /* ---------------------------------------------------------------------- */
  /* Interaction                                                            */
  /* ---------------------------------------------------------------------- */

  _selectKey(key) {
    const series = this._activeSeries();
    if (!key || !series) return;
    if (!series.daily.some((day) => day.key === key)) return;
    if (key === this.selectedKey) return;

    this.selectedKey = key;
    this._updateInspect();
    this._updateSelectionVisuals();
  }

  _shiftSelection(amount) {
    const series = this._activeSeries();
    if (!series) return;

    const current = series.daily.find((day) => day.key === this.selectedKey) ||
      series.daily[series.daily.length - 1];
    if (!current) return;

    const next = addDays(current.date, amount);
    if (next < series.startDay || next > series.endDay) return;
    this._selectKey(dayKey(next));
  }

  _setStyle(id) {
    if (!STYLES.some((style) => style.id === id)) return;
    if (id === this.styleKey) return;

    this.styleKey = id;
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch (error) {
      // Storage can be unavailable in private browsing; the style still works.
    }

    this._ensureSelectionForView();
    this._render();
    showToast(this._currentStyle().label);
  }

  _cycleStyle(direction = 1) {
    const current = STYLES.findIndex((style) => style.id === this.styleKey);
    const index = ((current + direction) % STYLES.length + STYLES.length) % STYLES.length;
    this._setStyle(STYLES[index].id);
  }
}
