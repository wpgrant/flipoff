import { MODES } from '../modes/index.js?v=20261227c';
import { normalizeSettings } from './settings.js?v=20261227c';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Full-screen setup/settings page.
 *
 * Step through: enabled modes, cycle interval, then the settings tab of each
 * enabled mode. Everything comes from lightweight metadata in modes/index.js,
 * so opening a settings tab never downloads a mode's JS or CSS.
 */
export class SettingsUI {
  constructor({ onApply, onDismiss } = {}) {
    this.onApply = onApply || null;
    this.onDismiss = onDismiss || null;
    this.defaults = null;
    this.draft = null;
    this.activeTab = null;
    this.dismissible = true;
    this._hintTimer = null;

    this._build();

    document.addEventListener('keydown', (e) => {
      if (!this.isOpen()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.dismiss();
      }
    }, true);
  }

  open({ settings, defaults, dismissible = true }) {
    this.defaults = clone(defaults);
    this.draft = clone(settings);
    if (!Array.isArray(this.draft.modes) || !this.draft.modes.length) {
      this.draft.modes = [...this.defaults.modes];
    }
    if (!this.draft.modeSettings) this.draft.modeSettings = {};
    this.activeTab = this.draft.modes.includes(this.activeTab)
      ? this.activeTab
      : this.draft.modes[0];
    this.dismissible = Boolean(dismissible);

    this.closeBtn.hidden = !this.dismissible;
    this.cancelBtn.hidden = !this.dismissible;

    this.overlay.hidden = false;
    document.body.classList.add('settings-open');
    this._renderAll();

    const focusTarget = this.modeList.querySelector('button') || this.applyBtn;
    if (focusTarget) focusTarget.focus({ preventScroll: true });
  }

  close() {
    if (this._hintTimer) {
      clearTimeout(this._hintTimer);
      this._hintTimer = null;
    }
    this.overlay.hidden = true;
    document.body.classList.remove('settings-open');
  }

  dismiss() {
    if (!this.isOpen() || !this.dismissible) return;
    this.close();
    if (this.onDismiss) this.onDismiss();
  }

  isOpen() {
    return !this.overlay.hidden;
  }

  _build() {
    this.overlay = el('div', 'settings-overlay');
    this.overlay.hidden = true;
    this.overlay.id = 'settings-overlay';

    const card = el('div', 'settings-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'settings-title');

    const head = el('header', 'settings-head');
    const heading = el('div', 'settings-heading');
    heading.append(
      el('div', 'settings-mark', 'FlipOff.'),
      el('h1', 'settings-title', 'Display settings')
    );
    heading.lastChild.id = 'settings-title';

    this.closeBtn = el('button', 'settings-close', '\u00d7');
    this.closeBtn.type = 'button';
    this.closeBtn.setAttribute('aria-label', 'Close settings');
    this.closeBtn.addEventListener('click', () => this.dismiss());
    head.append(heading, this.closeBtn);

    const body = el('div', 'settings-body');

    // 1. Modes
    const modesSection = el('section', 'settings-section');
    const modesHead = el('div', 'settings-section-head');
    modesHead.append(
      el('h2', 'settings-section-title', 'Modes'),
      el('p', 'settings-section-copy', 'Turn modes on or off. Two or more enabled modes cycle automatically.')
    );
    this.modeList = el('div', 'settings-mode-list');
    this.modeHint = el('div', 'settings-mode-hint');
    this.modeHint.setAttribute('aria-live', 'polite');
    modesSection.append(modesHead, this.modeList, this.modeHint);

    // 2. Interval
    const intervalSection = el('section', 'settings-section');
    const intervalField = el('label', 'settings-field settings-field-inline');
    intervalField.setAttribute('for', 'settings-interval');
    const intervalCopy = el('span', 'settings-field-copy');
    intervalCopy.append(
      el('span', 'settings-field-label', 'Cycle interval'),
      el('span', 'settings-field-desc', 'Seconds between each mode switch')
    );
    this.intervalInput = el('input', 'settings-input settings-interval-input');
    this.intervalInput.id = 'settings-interval';
    this.intervalInput.type = 'number';
    this.intervalInput.min = '5';
    this.intervalInput.max = '86400';
    this.intervalInput.step = '1';
    this.intervalInput.inputMode = 'numeric';
    this.intervalInput.addEventListener('input', () => {
      this.draft.intervalSeconds = this.intervalInput.value;
      this._updateCycleHint();
    });
    const intervalSuffix = el('span', 'settings-interval-suffix', 'seconds');
    const intervalControl = el('span', 'settings-interval-control');
    intervalControl.append(this.intervalInput, intervalSuffix);
    intervalField.append(intervalCopy, intervalControl);
    intervalSection.appendChild(intervalField);

    // 3. Tabs
    const tabsSection = el('section', 'settings-section');
    const tabsHead = el('div', 'settings-section-head');
    tabsHead.append(
      el('h2', 'settings-section-title', 'Mode settings'),
      el('p', 'settings-section-copy', 'Open a tab to configure each enabled mode.')
    );
    this.tabs = el('div', 'settings-tabs');
    this.tabs.setAttribute('role', 'tablist');
    this.tabs.setAttribute('aria-label', 'Enabled modes');
    this.panel = el('div', 'settings-tab-panel');
    this.panel.setAttribute('role', 'tabpanel');
    tabsSection.append(tabsHead, this.tabs, this.panel);

    body.append(modesSection, intervalSection, tabsSection);

    const foot = el('footer', 'settings-foot');
    this.defaultsBtn = el('button', 'settings-btn settings-defaults', 'Defaults');
    this.defaultsBtn.type = 'button';
    this.defaultsBtn.title = 'Reset these options to runtime/config.js';
    this.defaultsBtn.addEventListener('click', () => this._resetDefaults());

    const footRight = el('div', 'settings-foot-right');
    this.cancelBtn = el('button', 'settings-btn settings-cancel', 'Cancel');
    this.cancelBtn.type = 'button';
    this.cancelBtn.addEventListener('click', () => this.dismiss());
    this.applyBtn = el('button', 'settings-btn settings-apply', 'Apply');
    this.applyBtn.type = 'button';
    this.applyBtn.addEventListener('click', () => this._submit());
    footRight.append(this.cancelBtn, this.applyBtn);
    foot.append(this.defaultsBtn, footRight);

    card.append(head, body, foot);
    this.overlay.appendChild(card);
    document.body.appendChild(this.overlay);
  }

  _renderAll() {
    this._renderModes();
    this._renderInterval();
    this._renderTabs();
    this._renderPanel();
  }

  _renderModes() {
    this.modeList.replaceChildren();
    MODES.forEach((mode) => {
      const on = this.draft.modes.includes(mode.id);
      const button = el('button', `settings-mode-option${on ? ' is-on' : ''}`);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(on));

      const top = el('span', 'settings-mode-top');
      top.append(
        el('span', 'settings-mode-name', mode.label),
        el('span', 'settings-mode-state', on ? 'ON' : 'OFF')
      );
      button.appendChild(top);
      if (mode.description) {
        button.appendChild(el('span', 'settings-mode-desc', mode.description));
      }

      button.addEventListener('click', () => this._toggleMode(mode.id));
      this.modeList.appendChild(button);
    });
  }

  _renderInterval() {
    this.intervalInput.value = String(this.draft.intervalSeconds);
    this.intervalInput.disabled = this.draft.modes.length < 2;
    this._updateCycleHint();
  }

  _updateCycleHint() {
    const count = this.draft.modes.length;
    if (count === 1) {
      this.modeHint.classList.remove('is-warning');
      this.modeHint.textContent = 'One mode selected. It will stay on screen.';
      return;
    }
    const seconds = Number.parseInt(this.draft.intervalSeconds, 10);
    const interval = Number.isFinite(seconds) ? `${seconds} seconds` : 'the set interval';
    this.modeHint.classList.remove('is-warning');
    this.modeHint.textContent = `${count} modes selected. Cycling every ${interval}.`;
  }

  _flashHint(message) {
    if (this._hintTimer) clearTimeout(this._hintTimer);
    this.modeHint.classList.add('is-warning');
    this.modeHint.textContent = message;
    this._hintTimer = setTimeout(() => {
      this._hintTimer = null;
      this._updateCycleHint();
    }, 2200);
  }

  _toggleMode(id) {
    const index = this.draft.modes.indexOf(id);
    if (index !== -1) {
      if (this.draft.modes.length === 1) {
        this._flashHint('Keep at least one mode on.');
        return;
      }
      this.draft.modes.splice(index, 1);
    } else {
      this.draft.modes.push(id);
    }

    if (!this.draft.modes.includes(this.activeTab)) {
      this.activeTab = this.draft.modes[0];
    }

    this._renderModes();
    this._renderInterval();
    this._renderTabs();
    this._renderPanel();
  }

  _renderTabs() {
    this.tabs.replaceChildren();
    this.draft.modes.forEach((id) => {
      const mode = MODES.find((entry) => entry.id === id);
      if (!mode) return;
      const active = id === this.activeTab;
      const tab = el('button', `settings-tab${active ? ' is-active' : ''}`, mode.label);
      tab.type = 'button';
      tab.id = `settings-tab-${id}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(active));
      tab.setAttribute('aria-controls', 'settings-tab-panel');
      tab.tabIndex = active ? 0 : -1;
      tab.addEventListener('click', () => {
        this.activeTab = id;
        this._renderTabs();
        this._renderPanel();
        const next = this.tabs.querySelector(`#settings-tab-${id}`);
        if (next) next.focus({ preventScroll: true });
      });
      this.tabs.appendChild(tab);
    });
  }

  _renderPanel() {
    this.panel.replaceChildren();
    const mode = MODES.find((entry) => entry.id === this.activeTab);
    if (!mode) {
      this.panel.removeAttribute('aria-labelledby');
      return;
    }

    this.panel.id = 'settings-tab-panel';
    this.panel.setAttribute('aria-labelledby', `settings-tab-${mode.id}`);

    const schema = Array.isArray(mode.settings) ? mode.settings : [];
    if (!schema.length) {
      this.panel.appendChild(
        el('p', 'settings-empty', `${mode.label} has no extra settings.`)
      );
      return;
    }

    if (!this.draft.modeSettings[mode.id]) this.draft.modeSettings[mode.id] = {};

    const fields = el('div', 'settings-fields');
    schema.forEach((field) => {
      fields.appendChild(this._renderField(mode, field));
    });
    this.panel.appendChild(fields);
  }

  _renderField(mode, field) {
    const id = `settings-field-${mode.id}-${field.key}`;
    const value = this.draft.modeSettings[mode.id][field.key];

    if (field.type === 'boolean') {
      const row = el('label', 'settings-field settings-field-toggle');
      row.setAttribute('for', id);
      const copy = el('span', 'settings-field-copy');
      copy.append(
        el('span', 'settings-field-label', field.label),
        el('span', 'settings-field-desc', field.description || '')
      );

      const input = el('input', 'settings-toggle-input');
      input.id = id;
      input.type = 'checkbox';
      input.checked = Boolean(value);
      input.addEventListener('change', () => {
        this.draft.modeSettings[mode.id][field.key] = input.checked;
      });
      const sw = el('span', 'settings-switch');
      sw.setAttribute('aria-hidden', 'true');

      row.append(copy, input, sw);
      return row;
    }

    const row = el('label', 'settings-field');
    row.setAttribute('for', id);
    const copy = el('span', 'settings-field-copy');
    copy.appendChild(el('span', 'settings-field-label', field.label));
    if (field.description) {
      copy.appendChild(el('span', 'settings-field-desc', field.description));
    }

    let input;
    if (field.type === 'select') {
      input = el('select', 'settings-input settings-select');
      (field.options || []).forEach((option) => {
        const optionValue = typeof option === 'string' ? option : option.value;
        const optionLabel = typeof option === 'string' ? option : option.label;
        const node = el('option', '', optionLabel);
        node.value = optionValue;
        input.appendChild(node);
      });
      input.value = value == null ? '' : String(value);
    } else {
      input = el('input', 'settings-input');
      input.type = field.type === 'number' ? 'number' : 'text';
      if (field.type === 'number') {
        if (Number.isFinite(field.min)) input.min = String(field.min);
        if (Number.isFinite(field.max)) input.max = String(field.max);
        input.step = String(field.step || 1);
        input.inputMode = 'numeric';
      }
      if (field.placeholder) input.placeholder = field.placeholder;
      input.value = value == null ? '' : String(value);
    }
    input.id = id;

    const update = () => {
      this.draft.modeSettings[mode.id][field.key] = input.value;
    };
    input.addEventListener('input', update);
    if (field.type === 'select') input.addEventListener('change', update);

    row.append(copy, input);
    return row;
  }

  _resetDefaults() {
    this.draft = clone(this.defaults);
    this.activeTab = this.draft.modes.includes(this.activeTab)
      ? this.activeTab
      : this.draft.modes[0];
    this._renderAll();
  }

  _submit() {
    if (!this.draft.modes.length) {
      this._flashHint('Turn on at least one mode to apply.');
      return;
    }
    const settings = normalizeSettings(this.draft);
    this.draft = clone(settings);
    if (this.onApply) this.onApply(settings);
  }
}
