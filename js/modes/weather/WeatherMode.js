import { Mode } from '../Mode.js';
import { showToast } from '../../core/toast.js';
import { getRuntimeConfig } from '../../core/runtime.js';
import { loadWeather } from './weatherData.js';

const VIEW_KEY = 'flipoff.weather.view';
const VIEWS = ['daily', 'weekly'];
const DEFAULT_VIEW = 'daily';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function formatTemp(value) {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round(value);
  return Math.abs(value - rounded) < 0.05
    ? String(rounded)
    : value.toFixed(1);
}

function formatCondition(value) {
  let text = String(value || '')
    .replace(/[_-]/g, ' ')
    .replace(/partlycloudy/gi, 'partly cloudy')
    .trim();
  return text
    ? text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
    : '';
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}

function dayLabel(date) {
  if (!date) return '';
  if (sameDay(date, new Date())) return 'Today';
  return date.toLocaleDateString(undefined, { weekday: 'short' });
}

function formatUpdated(date) {
  if (!date) return '';
  return `Updated ${date.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit'
  })}`;
}

export class WeatherMode extends Mode {
  static id = 'weather';
  static label = 'Weather';
  static description = 'Inside and outside temperatures and the forecast';

  constructor(context) {
    super(context);

    this.config = getRuntimeConfig().weather || {};
    this.view = this._initialView();
    this.data = null;
    this._error = null;
    this._stopped = false;
    this._refreshId = 0;
    this._timer = null;

    this._build();
  }

  get shortcuts() {
    return [
      {
        keys: ['v', 'V'],
        label: 'Toggle view',
        description: 'Daily / weekly outlook',
        hint: 'V',
        action: () => this._toggleView()
      },
      {
        keys: ['r', 'R'],
        label: 'Refresh',
        hint: 'R',
        action: () => this._refresh()
      }
    ];
  }

  start() {
    this._stopped = false;
    const minutes = Math.max(1, this.config.refreshMinutes || 15);
    this._timer = setInterval(
      () => this._refresh({ silent: true }),
      minutes * 60 * 1000
    );
    this._refresh();
  }

  stop() {
    this._stopped = true;
    this._refreshId += 1;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  _build() {
    this.el = el('section', 'weather');
    this.el.setAttribute('aria-label', 'Weather');
    this.el.innerHTML = `
      <header class="weather-head">
        <div class="weather-kicker">
          <span class="weather-kicker-text">Weather</span>
          <span class="weather-source" hidden>Demo data</span>
        </div>
        <div class="weather-temps">
          <div class="weather-temp is-inside">
            <span class="weather-temp-label">Inside</span>
            <span class="weather-temp-value">—</span>
            <span class="weather-temp-unit"></span>
          </div>
          <div class="weather-temp is-outside">
            <span class="weather-temp-label">Outside</span>
            <span class="weather-temp-value">—</span>
            <span class="weather-temp-unit"></span>
          </div>
        </div>
      </header>
      <div class="weather-view">
        <div class="weather-state">
          <div class="weather-state-title">Loading weather</div>
          <div class="weather-state-detail">Connecting to Home Assistant</div>
          <div class="weather-state-hint" hidden></div>
        </div>
        <div class="weather-daily" hidden></div>
        <div class="weather-weekly" hidden></div>
      </div>
      <footer class="weather-foot">
        <span class="weather-view-label">Daily</span>
        <span class="weather-updated"></span>
        <span class="weather-hint">V daily/weekly · R refresh</span>
      </footer>
    `;

    this.insideValueEl = this.el.querySelector('.weather-temp.is-inside .weather-temp-value');
    this.insideUnitEl = this.el.querySelector('.weather-temp.is-inside .weather-temp-unit');
    this.outsideValueEl = this.el.querySelector('.weather-temp.is-outside .weather-temp-value');
    this.outsideUnitEl = this.el.querySelector('.weather-temp.is-outside .weather-temp-unit');
    this.sourceEl = this.el.querySelector('.weather-source');
    this.stateEl = this.el.querySelector('.weather-state');
    this.stateTitleEl = this.el.querySelector('.weather-state-title');
    this.stateDetailEl = this.el.querySelector('.weather-state-detail');
    this.stateHintEl = this.el.querySelector('.weather-state-hint');
    this.dailyEl = this.el.querySelector('.weather-daily');
    this.weeklyEl = this.el.querySelector('.weather-weekly');
    this.viewLabelEl = this.el.querySelector('.weather-view-label');
    this.updatedEl = this.el.querySelector('.weather-updated');

    this.container.appendChild(this.el);
  }

  _initialView() {
    const params = new URLSearchParams(window.location.search);
    const candidate = params.get('weatherView') || this._savedView();
    return VIEWS.includes(candidate) ? candidate : DEFAULT_VIEW;
  }

  _savedView() {
    try {
      return localStorage.getItem(VIEW_KEY);
    } catch (error) {
      return null;
    }
  }

  _saveView() {
    try {
      localStorage.setItem(VIEW_KEY, this.view);
    } catch (error) {
      // Storage can be unavailable; the view still works for this session.
    }
  }

  _toggleView() {
    this.view = this.view === 'daily' ? 'weekly' : 'daily';
    this._saveView();
    this._render();
    showToast(this.view === 'daily' ? 'Daily weather' : '7-day outlook');
  }

  async _refresh({ silent = false } = {}) {
    const requestId = ++this._refreshId;

    if (!this.data) {
      this._error = null;
      this._render();
    }

    try {
      const data = await loadWeather(this.config);
      if (this._stopped || requestId !== this._refreshId) return;

      this.data = data;
      this._error = null;
      this._render();
    } catch (error) {
      if (this._stopped || requestId !== this._refreshId) return;

      this._error = error;
      if (!this.data) this._render();
      if (!silent || !this.data) showToast(`Weather: ${error.message}`);
    }
  }

  _render() {
    this._renderHeader();
    this._renderFoot();

    if (!this.data) {
      this._renderState();
      return;
    }

    this.stateEl.hidden = true;
    this.dailyEl.hidden = this.view !== 'daily';
    this.weeklyEl.hidden = this.view !== 'weekly';

    if (this.view === 'daily') {
      this._renderDaily();
    } else {
      this._renderWeekly();
    }
  }

  _renderState() {
    this.stateEl.hidden = false;
    this.dailyEl.hidden = true;
    this.weeklyEl.hidden = true;

    if (this._error) {
      this.stateTitleEl.textContent = 'Weather data unavailable';
      this.stateDetailEl.textContent = this._error.message;
      this.stateHintEl.textContent = 'Press R to retry · check .env and the /ha proxy';
      this.stateHintEl.hidden = false;
    } else {
      this.stateTitleEl.textContent = 'Loading weather';
      const hasEntities = this.config.insideEntityIds?.length ||
        this.config.outsideEntityId ||
        this.config.weatherEntityId;
      this.stateDetailEl.textContent = this.config.demo || !hasEntities
        ? 'Preparing demo data'
        : 'Connecting to Home Assistant';
      this.stateHintEl.hidden = true;
    }
  }

  _renderHeader() {
    const data = this.data;
    if (!data) {
      this.insideValueEl.textContent = '—';
      this.insideUnitEl.textContent = '';
      this.outsideValueEl.textContent = '—';
      this.outsideUnitEl.textContent = '';
      this.sourceEl.hidden = true;
      return;
    }

    this.insideValueEl.textContent = formatTemp(data.insideAverage);
    this.insideUnitEl.textContent =
      data.insideAverage == null ? '' : (data.insideUnit || data.unit || '');
    this.outsideValueEl.textContent = formatTemp(data.outside && data.outside.value);
    this.outsideUnitEl.textContent =
      data.outside ? (data.outside.unit || data.unit || '') : '';

    this.sourceEl.hidden = data.source !== 'demo';
    if (data.source === 'demo') {
      this.sourceEl.textContent = 'Demo data';
      this.sourceEl.title = 'Set weather entities in runtime/config.js';
    }
  }

  _renderFoot() {
    this.viewLabelEl.textContent = this.view === 'daily' ? 'Daily' : '7-Day Outlook';
    this.updatedEl.textContent = this.data
      ? formatUpdated(this.data.updatedAt)
      : '';
  }

  _renderDaily() {
    const data = this.data;
    this.dailyEl.replaceChildren();

    const insidePanel = el('section', 'weather-panel');
    insidePanel.appendChild(el('h2', 'weather-panel-title', 'Inside sensors'));

    if (data.inside.length) {
      const list = el('div', 'weather-sensors');
      data.inside.forEach((sensor) => {
        const item = el('div', 'weather-sensor');
        item.appendChild(el('span', 'weather-sensor-name', sensor.name));
        const value = el('div', 'weather-sensor-value');
        value.appendChild(el('span', 'weather-sensor-temp', formatTemp(sensor.value)));
        value.appendChild(el('span', 'weather-sensor-unit',
          sensor.unit || data.insideUnit || ''));
        item.appendChild(value);
        list.appendChild(item);
      });
      insidePanel.appendChild(list);
    } else {
      insidePanel.appendChild(el('p', 'weather-empty',
        'No inside temperature available.'));
    }

    const today = data.forecast[0] || null;
    const todayPanel = el('section', 'weather-panel weather-today');
    todayPanel.appendChild(el('h2', 'weather-panel-title',
      today ? dayLabel(today.date) : 'Today'));

    if (today) {
      todayPanel.appendChild(el('div', 'weather-condition',
        formatCondition(today.condition) || 'Forecast'));
      const range = el('div', 'weather-range');
      range.appendChild(el('span', 'weather-high', formatTemp(today.high)));
      range.appendChild(el('span', 'weather-range-sep', '/'));
      range.appendChild(el('span', 'weather-low', formatTemp(today.low)));
      range.appendChild(el('span', 'weather-range-unit', data.unit || ''));
      todayPanel.appendChild(range);
    } else {
      todayPanel.appendChild(el('p', 'weather-empty',
        'Daily forecast unavailable. Check weather.weatherEntityId.'));
    }

    this.dailyEl.append(insidePanel, todayPanel);
  }

  _renderWeekly() {
    const data = this.data;
    this.weeklyEl.replaceChildren();

    const head = el('div', 'weather-weekly-head');
    head.appendChild(el('h2', 'weather-panel-title', '7-Day Outlook'));
    this.weeklyEl.appendChild(head);

    if (!data.forecast.length) {
      this.weeklyEl.appendChild(el('p', 'weather-empty',
        'Forecast unavailable. Check weather.weatherEntityId and the /ha proxy.'));
      return;
    }

    const grid = el('div', 'weather-forecast');
    data.forecast.forEach((day) => {
      const card = el('article', 'weather-day');
      card.appendChild(el('span', 'weather-day-name', dayLabel(day.date)));
      card.appendChild(el('span', 'weather-day-condition',
        formatCondition(day.condition) || '—'));
      const range = el('div', 'weather-day-range');
      range.appendChild(el('span', 'weather-day-high', formatTemp(day.high)));
      range.appendChild(el('span', 'weather-day-sep', '/'));
      range.appendChild(el('span', 'weather-day-low', formatTemp(day.low)));
      card.appendChild(range);
      card.appendChild(el('span', 'weather-day-unit', data.unit || ''));
      grid.appendChild(card);
    });

    this.weeklyEl.appendChild(grid);
  }
}
