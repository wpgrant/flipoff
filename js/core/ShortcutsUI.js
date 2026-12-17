function el(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/**
 * Bottom-left controls:
 *   K    — keyboard shortcut list for the active mode
 *   Mode — mode picker
 *
 * Shortcut rows are buttons, so they can be clicked/tapped as well as read.
 */
export class ShortcutsUI {
  constructor() {
    this.mode = null;
    this.modes = [];
    this.getGlobalShortcuts = () => [];
    this.onModeSelect = null;

    this._build();

    document.addEventListener('click', (e) => {
      if (this._contains(e.target)) return;
      this.closeAll();
    });
  }

  setGlobalShortcuts(shortcuts) {
    this.getGlobalShortcuts = typeof shortcuts === 'function'
      ? shortcuts
      : () => shortcuts;
    this._renderShortcuts();
  }

  update(mode, modes) {
    this.mode = mode;
    this.modes = modes;
    this._updateModeButton();
    this._renderShortcuts();
    this._renderModes();
  }

  toggleShortcuts() {
    const isOpen = this.shortcutsPanel.classList.contains('visible');
    this.closeAll();
    if (!isOpen) {
      this._renderShortcuts();
      this.shortcutsPanel.classList.add('visible');
    }
  }

  refreshShortcuts() {
    this._renderShortcuts();
  }

  isShortcutsOpen() {
    return this.shortcutsPanel.classList.contains('visible');
  }

  toggleModes() {
    const isOpen = this.modesPanel.classList.contains('visible');
    this.closeAll();
    if (!isOpen) this.modesPanel.classList.add('visible');
  }

  closeAll() {
    this.shortcutsPanel.classList.remove('visible');
    this.modesPanel.classList.remove('visible');
  }

  _contains(target) {
    return this.cluster.contains(target) ||
      this.shortcutsPanel.contains(target) ||
      this.modesPanel.contains(target);
  }

  _build() {
    this.cluster = el('div', 'hint-cluster');

    this.keyboardBtn = el('button', 'hint-btn keyboard-hint');
    this.keyboardBtn.type = 'button';
    this.keyboardBtn.textContent = 'K';
    this.keyboardBtn.title = 'Keyboard shortcuts (K)';
    this.keyboardBtn.setAttribute('aria-label', 'Keyboard shortcuts');
    this.keyboardBtn.addEventListener('click', () => this.toggleShortcuts());

    this.modeBtn = el('button', 'hint-btn mode-hint');
    this.modeBtn.type = 'button';
    this.modeBtn.textContent = 'M';
    this.modeBtn.title = 'Change mode';
    this.modeBtn.setAttribute('aria-label', 'Change mode');
    this.modeBtn.addEventListener('click', () => this.toggleModes());

    this.cluster.append(this.keyboardBtn, this.modeBtn);

    this.shortcutsPanel = el('div', 'hint-panel shortcuts-panel');
    this.modesPanel = el('div', 'hint-panel mode-panel');

    document.body.append(this.cluster, this.shortcutsPanel, this.modesPanel);
  }

  _updateModeButton() {
    if (!this.mode) return;
    this.modeBtn.title = `Change mode (current: ${this.mode.label})`;
    this.modeBtn.setAttribute('aria-label', `Change mode, current mode ${this.mode.label}`);
  }

  _renderShortcuts() {
    this.shortcutsPanel.replaceChildren();

    const title = el('div', 'panel-title');
    title.textContent = this.mode ? `Shortcuts \u2014 ${this.mode.label}` : 'Shortcuts';
    this.shortcutsPanel.appendChild(title);

    const modeShortcuts = this.mode ? this.mode.shortcuts : [];
    if (modeShortcuts.length) {
      const group = el('div', 'shortcut-group');
      const section = el('div', 'panel-section-title');
      section.textContent = this.mode.label;
      group.appendChild(section);
      modeShortcuts.forEach((shortcut) => group.appendChild(this._shortcutRow(shortcut)));
      this.shortcutsPanel.appendChild(group);
    }

    const globalShortcuts = this.getGlobalShortcuts();
    if (globalShortcuts.length) {
      const group = el('div', 'shortcut-group');
      const section = el('div', 'panel-section-title');
      section.textContent = 'Global';
      group.appendChild(section);
      globalShortcuts.forEach((shortcut) => group.appendChild(this._shortcutRow(shortcut)));
      this.shortcutsPanel.appendChild(group);
    }

    const swipeSymbols = [
      ['ArrowLeft', '\u2190'],
      ['ArrowRight', '\u2192'],
      ['ArrowUp', '\u2191'],
      ['ArrowDown', '\u2193']
    ]
      .filter(([key]) =>
        modeShortcuts.some((shortcut) => shortcut.keys.includes(key)))
      .map(([, symbol]) => symbol);

    if (swipeSymbols.length) {
      const footer = el('div', 'panel-footer');
      footer.textContent = `Swipe ${swipeSymbols.join(' ')} to use these actions`;
      this.shortcutsPanel.appendChild(footer);
    }
  }

  _shortcutRow(shortcut) {
    const row = el('button', 'shortcut-row');
    row.type = 'button';
    if (shortcut.description) row.title = shortcut.description;

    const labelEl = el('span', 'shortcut-label');
    labelEl.textContent = shortcut.label;

    const meta = el('span', 'shortcut-meta');
    const hasState = Object.prototype.hasOwnProperty.call(shortcut, 'active');
    if (hasState) {
      const isActive = typeof shortcut.active === 'function'
        ? shortcut.active()
        : Boolean(shortcut.active);
      row.classList.toggle('active', isActive);

      const stateEl = el('span', 'shortcut-state');
      stateEl.textContent = isActive ? 'ON' : 'OFF';
      meta.appendChild(stateEl);
    }

    const keyEl = el('kbd', 'shortcut-key');
    keyEl.textContent = shortcut.hint;
    meta.appendChild(keyEl);
    row.append(labelEl, meta);

    if (typeof shortcut.action === 'function') {
      row.addEventListener('click', () => {
        shortcut.action();
        this.closeAll();
      });
    }

    return row;
  }

  _renderModes() {
    this.modesPanel.replaceChildren();

    const title = el('div', 'panel-title');
    title.textContent = 'Display Mode';
    this.modesPanel.appendChild(title);

    this.modes.forEach((mode) => {
      const isActive = this.mode && mode.id === this.mode.id;
      const button = el('button', `mode-option${isActive ? ' active' : ''}`);
      button.type = 'button';
      if (isActive) button.setAttribute('aria-current', 'true');

      const name = el('span', 'mode-option-name');
      name.textContent = mode.label;
      button.appendChild(name);

      if (mode.description) {
        const desc = el('span', 'mode-option-desc');
        desc.textContent = mode.description;
        button.appendChild(desc);
      }

      button.addEventListener('click', () => {
        if (this.onModeSelect) this.onModeSelect(mode.id);
        this.closeAll();
      });

      this.modesPanel.appendChild(button);
    });

    const footer = el('div', 'panel-footer');
    footer.textContent = 'Press K for keyboard shortcuts';
    this.modesPanel.appendChild(footer);
  }
}
