(function () {
  'use strict';

  const Core = window.ScreenLimitCore;
  const Storage = window.ScreenLimitStorage;
  const api = typeof browser !== 'undefined' ? browser : chrome;

  const MIN_LIMIT = 1;
  const MAX_LIMIT = 1440;
  const PRESETS = [15, 30, 45, 60, 120];
  const SVG_NS = 'http://www.w3.org/2000/svg';

  let state = null;
  let toastTimer = null;
  const pendingFlushers = new Set();

  const els = {
    masterEnabled: document.getElementById('master-enabled'),
    masterStatusLabel: document.getElementById('master-status-label'),
    toast: document.getElementById('toast'),
    permBanner: document.getElementById('options-perm-banner'),
    grantPermBtn: document.getElementById('options-grant-perm-btn'),
    styleBtns: document.querySelectorAll('#style-options .style-card'),
    sizeField: document.getElementById('size-field'),
    sizeBtns: document.querySelectorAll('#size-options .pos-btn'),
    posField: document.getElementById('position-field'),
    posBtns: document.querySelectorAll('#pos-options .pos-btn'),
    resetHourSelect: document.getElementById('reset-hour-select'),
    opacityRange: document.getElementById('opacity-range'),
    opacityVal: document.getElementById('opacity-val'),
    blurRange: document.getElementById('blur-range'),
    blurVal: document.getElementById('blur-val'),
    showExactTime: document.getElementById('show-exact-time'),
    previewSlot: document.getElementById('preview-widget-slot'),
    groupForm: document.getElementById('group-form'),
    newGroupName: document.getElementById('new-group-name'),
    newGroupDomains: document.getElementById('new-group-domains'),
    newGroupLimitSlot: document.getElementById('new-group-limit-slot'),
    groupsList: document.getElementById('options-groups-list'),
    groupsCount: document.getElementById('groups-count'),
    siteForm: document.getElementById('site-form'),
    newSiteDomain: document.getElementById('new-site-domain'),
    newSiteLimitSlot: document.getElementById('new-site-limit-slot'),
    sitesList: document.getElementById('options-sites-list'),
    sitesCount: document.getElementById('sites-count'),
    deviceNameForm: document.getElementById('device-name-form'),
    deviceNameInput: document.getElementById('device-name-input'),
    devicesList: document.getElementById('devices-list'),
    syncNowBtn: document.getElementById('sync-now-btn'),
  };

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function icon(paths, size = 14) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  const ICONS = {
    minus: ['M5 12h14'],
    plus: ['M12 5v14', 'M5 12h14'],
    check: ['M20 6L9 17l-5-5'],
    x: ['M18 6L6 18', 'M6 6l12 12'],
    reset: ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5'],
    trash: ['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6'],
  };

  function clampMinutes(value) {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return null;
    return Math.max(MIN_LIMIT, Math.min(MAX_LIMIT, n));
  }

  function stepMinutes(value, dir) {
    const v = clampMinutes(value) || MIN_LIMIT;
    let step;
    if (dir > 0) step = v < 30 ? 5 : v < 120 ? 15 : 30;
    else step = v <= 30 ? 5 : v <= 120 ? 15 : 30;
    const next = dir > 0
      ? Math.floor(v / step) * step + step
      : Math.ceil(v / step) * step - step;
    return clampMinutes(next) || MIN_LIMIT;
  }

  function presetLabel(mins) {
    return Core.formatDuration(mins * 60, 'short');
  }

  function showToast(msg, isError = false) {
    els.toast.textContent = msg;
    els.toast.classList.toggle('error', isError);
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2600);
  }

  // ---------------------------------------------------------------------------
  // Stepper: [−] [ 60 min ] [+]  — no native spinners, keyboard friendly
  // ---------------------------------------------------------------------------

  /**
   * @param {object} opts
   * @param {number} opts.value initial minutes
   * @param {(mins:number, meta:{source:string}) => void} opts.onChange
   * @param {string} [opts.label] accessible label
   * @param {string} [opts.id] id for the inner input
   * @param {boolean} [opts.large]
   */
  function createStepper({ value, onChange, label = 'Daily limit in minutes', id, large = false }) {
    let current = clampMinutes(value) || 60;

    const root = el('div', `stepper${large ? ' stepper-lg' : ''}`);

    const dec = el('button', 'stepper-btn');
    dec.type = 'button';
    dec.setAttribute('aria-label', 'Decrease limit');
    dec.appendChild(icon(ICONS.minus, 14));

    const field = el('label', 'stepper-field');
    const input = el('input', 'stepper-input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', label);
    input.setAttribute('maxlength', '4');
    if (id) input.id = id;
    const unit = el('span', 'stepper-unit', 'min');
    field.append(input, unit);

    const inc = el('button', 'stepper-btn');
    inc.type = 'button';
    inc.setAttribute('aria-label', 'Increase limit');
    inc.appendChild(icon(ICONS.plus, 14));

    root.append(dec, field, inc);

    function sync() {
      input.value = String(current);
      dec.disabled = current <= MIN_LIMIT;
      inc.disabled = current >= MAX_LIMIT;
    }

    function set(next, source) {
      const clamped = clampMinutes(next);
      if (clamped == null) {
        sync();
        return;
      }
      const changed = clamped !== current;
      current = clamped;
      sync();
      if (changed && typeof onChange === 'function') onChange(current, { source });
    }

    dec.addEventListener('click', () => set(stepMinutes(current, -1), 'step'));
    inc.addEventListener('click', () => set(stepMinutes(current, 1), 'step'));

    input.addEventListener('input', () => {
      const digits = input.value.replace(/\D+/g, '').slice(0, 4);
      if (digits !== input.value) input.value = digits;
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        set(input.value === '' ? current : input.value, 'commit');
        input.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        sync();
        input.blur();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        set(stepMinutes(input.value || current, 1), 'step');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        set(stepMinutes(input.value || current, -1), 'step');
      }
    });

    input.addEventListener('focus', () => input.select());
    input.addEventListener('blur', () => {
      set(input.value === '' ? current : input.value, 'commit');
    });

    sync();

    return {
      el: root,
      input,
      get value() {
        return current;
      },
      setValue(next, silent = true) {
        const clamped = clampMinutes(next);
        if (clamped == null) return;
        if (silent) {
          current = clamped;
          sync();
        } else {
          set(clamped, 'preset');
        }
      },
    };
  }

  function createPresets(getValue, onPick) {
    const wrap = el('div', 'presets');
    const buttons = PRESETS.map((mins) => {
      const b = el('button', 'preset', presetLabel(mins));
      b.type = 'button';
      b.title = `Set daily limit to ${presetLabel(mins)}`;
      b.addEventListener('click', () => onPick(mins));
      wrap.appendChild(b);
      return { mins, b };
    });
    function refresh() {
      const v = getValue();
      for (const { mins, b } of buttons) b.classList.toggle('active', mins === v);
    }
    refresh();
    return { el: wrap, refresh };
  }

  /** Limit control: stepper + quick presets, kept in sync. */
  function createLimitCluster({ value, onChange, id, large }) {
    let presets = null;
    const stepper = createStepper({
      value,
      id,
      large,
      onChange: (mins, meta) => {
        if (presets) presets.refresh();
        onChange(mins, meta);
      },
    });
    presets = createPresets(
      () => stepper.value,
      (mins) => {
        stepper.setValue(mins, false);
        presets.refresh();
      }
    );
    return { stepper, presets };
  }

  // ---------------------------------------------------------------------------
  // Shared UI bits
  // ---------------------------------------------------------------------------

  function createSwitch(checked, title, onToggle) {
    const sw = el('label', 'switch');
    sw.title = title;
    const input = el('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.setAttribute('aria-label', title);
    input.addEventListener('change', () => onToggle(input.checked));
    sw.append(input, el('span', 'slider'));
    return sw;
  }

  function createGhostButton(text, iconPaths, onClick, extraClass = '') {
    const b = el('button', `ghost-btn ${extraClass}`.trim());
    b.type = 'button';
    if (iconPaths) b.appendChild(icon(iconPaths, 13));
    b.appendChild(el('span', null, text));
    b.addEventListener('click', onClick);
    return b;
  }

  /** Two-step delete: first click arms, second click confirms. No window.confirm. */
  function createDeleteButton(onConfirm) {
    let armed = false;
    let timer = null;
    const b = createGhostButton('Delete', ICONS.trash, async () => {
      if (!armed) {
        armed = true;
        b.classList.add('armed');
        b.querySelector('span').textContent = 'Click to confirm';
        timer = setTimeout(() => {
          armed = false;
          b.classList.remove('armed');
          b.querySelector('span').textContent = 'Delete';
        }, 3000);
        return;
      }
      clearTimeout(timer);
      b.disabled = true;
      await onConfirm();
    }, 'danger');
    return b;
  }

  function createEmpty(text) {
    return el('div', 'empty', text);
  }

  // ---------------------------------------------------------------------------
  // Limit card (used for both groups and individual sites)
  // ---------------------------------------------------------------------------

  /**
   * @param {object} cfg
   * @param {string} cfg.title
   * @param {boolean} cfg.monoTitle
   * @param {string} [cfg.kicker] small label next to title
   * @param {boolean} cfg.enabled
   * @param {number} cfg.limitSeconds
   * @param {number} cfg.usedSeconds
   * @param {(mins:number) => Promise<void>} cfg.saveLimit
   * @param {(on:boolean) => Promise<void>} cfg.onToggle
   * @param {() => Promise<void>} cfg.onReset
   * @param {() => Promise<void>} cfg.onDelete
   * @param {HTMLElement} [cfg.body]
   */
  function createLimitCard(cfg) {
    let limitMinutes = Math.max(1, Math.round(cfg.limitSeconds / 60));
    const used = cfg.usedSeconds;

    const card = el('article', `limit-card${cfg.enabled === false ? ' is-off' : ''}`);

    // ----- Header row: name + usage | daily limit | switch
    const main = el('div', 'lc-main');

    const info = el('div', 'lc-info');
    const titleRow = el('div', 'lc-title-row');
    const title = el('h3', `lc-title${cfg.monoTitle ? ' mono' : ''}`, cfg.title);
    title.title = cfg.title;
    const badge = el('span', 'lc-badge hidden');
    titleRow.append(title, badge);

    const usage = el('div', 'lc-usage');
    const usedEl = el('span', 'lc-used');
    const ofEl = el('span', 'lc-of');
    const leftEl = el('span', 'lc-left');
    usage.append(usedEl, ofEl, leftEl);
    info.append(titleRow, usage);

    const limitCol = el('div', 'lc-limit');
    const limitHead = el('div', 'lc-limit-head');
    const limitLabel = el('span', 'lc-limit-label', 'Daily limit');
    const saved = el('span', 'lc-saved');
    saved.appendChild(icon(ICONS.check, 11));
    saved.appendChild(el('span', null, 'Saved'));
    limitHead.append(limitLabel, saved);

    let saveTimer = null;
    let savedTimer = null;
    let pendingSave = null;

    const flush = () => (pendingSave != null ? persist(pendingSave) : Promise.resolve());

    async function persist(mins) {
      clearTimeout(saveTimer);
      pendingSave = null;
      pendingFlushers.delete(flush);
      try {
        await cfg.saveLimit(mins);
        saved.classList.add('show');
        clearTimeout(savedTimer);
        savedTimer = setTimeout(() => saved.classList.remove('show'), 1400);
      } catch (err) {
        showToast(err.message || 'Could not save limit', true);
      }
    }

    function queueSave(mins, immediate) {
      clearTimeout(saveTimer);
      pendingSave = mins;
      if (immediate) {
        persist(mins);
      } else {
        pendingFlushers.add(flush);
        saveTimer = setTimeout(() => persist(mins), 450);
      }
    }

    const cluster = createLimitCluster({
      value: limitMinutes,
      onChange: (mins, meta) => {
        limitMinutes = mins;
        update();
        queueSave(mins, meta.source !== 'step');
      },
    });
    cluster.stepper.input.addEventListener('blur', () => {
      if (pendingSave != null) queueSave(pendingSave, true);
    });

    limitCol.append(limitHead, cluster.stepper.el);

    const sw = createSwitch(
      cfg.enabled !== false,
      cfg.enabled === false ? `Turn on ${cfg.title}` : `Pause ${cfg.title}`,
      cfg.onToggle
    );
    const swWrap = el('div', 'lc-switch');
    swWrap.appendChild(sw);

    main.append(info, limitCol, swWrap);

    // ----- Progress
    const bar = el('div', 'lc-bar');
    const fill = el('div', 'lc-bar-fill');
    bar.appendChild(fill);

    // ----- Footer: presets | actions
    const foot = el('div', 'lc-foot');
    const presetsWrap = el('div', 'lc-presets');
    presetsWrap.append(el('span', 'lc-presets-label', 'Quick set'), cluster.presets.el);

    const actions = el('div', 'lc-actions');
    actions.append(
      createGhostButton('Reset today', ICONS.reset, cfg.onReset),
      createDeleteButton(cfg.onDelete)
    );
    foot.append(presetsWrap, actions);

    card.append(main, bar);
    if (cfg.body) card.appendChild(cfg.body);
    card.appendChild(foot);

    function update() {
      const status = Core.computeSiteStatus(
        cfg.title,
        { limitSeconds: limitMinutes * 60, enabled: cfg.enabled },
        used,
        state.settings,
        null
      );
      usedEl.textContent = Core.formatDuration(status.usedSeconds, 'short');
      ofEl.textContent = ` of ${Core.formatDuration(status.limitSeconds, 'short')} today`;

      const reached = status.usedSeconds >= status.limitSeconds;
      leftEl.textContent = reached
        ? 'Limit reached'
        : `${Core.formatDuration(status.remainingSeconds, 'short')} left`;
      leftEl.className = `lc-left ${reached ? 'critical' : status.urgency}`;

      fill.style.width = `${(status.ratioUsed * 100).toFixed(1)}%`;
      fill.className = `lc-bar-fill ${reached ? 'critical' : status.urgency}`;

      if (cfg.enabled === false) {
        badge.textContent = 'Paused';
        badge.className = 'lc-badge';
      } else if (reached) {
        badge.textContent = 'Locked';
        badge.className = 'lc-badge danger';
      } else {
        badge.className = 'lc-badge hidden';
      }
      cluster.presets.refresh();
    }

    update();
    return card;
  }

  // ---------------------------------------------------------------------------
  // Data loading
  // ---------------------------------------------------------------------------

  // Populate 24-hour reset dropdown (default 4:00 AM)
  for (let h = 0; h < 24; h++) {
    const opt = document.createElement('option');
    opt.value = String(h);
    opt.textContent = h === 4 ? '4:00 AM (default)' : Core.formatResetHour(h);
    els.resetHourSelect.appendChild(opt);
  }

  async function checkHostPermissions() {
    if (!api.permissions || !api.permissions.contains) return;
    try {
      const granted = await api.permissions.contains({ origins: ['http://*/*', 'https://*/*'] });
      els.permBanner.classList.toggle('hidden', granted);
    } catch {
      els.permBanner.classList.add('hidden');
    }
  }

  async function loadState() {
    // Never drop a debounced limit edit when the lists re-render.
    if (pendingFlushers.size > 0) {
      await Promise.all(Array.from(pendingFlushers, (fn) => fn()));
    }
    state = await api.runtime.sendMessage({ type: 'GET_FULL_STATE' });
    await checkHostPermissions();
    render();
  }

  // ---------------------------------------------------------------------------
  // Live preview
  // ---------------------------------------------------------------------------

  function renderPreview() {
    const s = state.settings;
    const size = s.widgetSize || 'medium';
    els.previewSlot.textContent = '';

    if (s.widgetStyle === 'hidden') {
      const note = el('div', 'pv-hidden-note');
      note.append(
        el('strong', null, 'No on-page timer'),
        el('span', null, 'Time still shows on the toolbar icon, and the page locks at 0.')
      );
      els.previewSlot.appendChild(note);
      return;
    }

    if (s.widgetStyle === 'bar') {
      const wrap = el('div', 'pv-bar-wrap');
      wrap.style.opacity = String(s.widgetOpacity);
      const track = el('div', 'pv-bar-track');
      track.appendChild(el('div', 'pv-bar-fill'));
      wrap.appendChild(track);
      if (s.showExactTime) {
        const chip = el('div', 'pv-bar-chip');
        chip.append(el('span', 'pv-dot'), el('span', null, '31:20'));
        wrap.appendChild(chip);
      }
      els.previewSlot.appendChild(wrap);
      return;
    }

    const makeRingSvg = (className, viewBox, cx, cy, r, sw, trackStroke, dashArray, dashOffset, inlineStyle) => {
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      if (className) svg.setAttribute('class', className);
      svg.setAttribute('viewBox', viewBox);
      if (inlineStyle) svg.setAttribute('style', inlineStyle);

      const bg = document.createElementNS(svgNS, 'circle');
      bg.setAttribute('cx', String(cx));
      bg.setAttribute('cy', String(cy));
      bg.setAttribute('r', String(r));
      bg.setAttribute('fill', 'none');
      bg.setAttribute('stroke', trackStroke);
      bg.setAttribute('stroke-width', String(sw));

      const fg = document.createElementNS(svgNS, 'circle');
      fg.setAttribute('cx', String(cx));
      fg.setAttribute('cy', String(cy));
      fg.setAttribute('r', String(r));
      fg.setAttribute('fill', 'none');
      fg.setAttribute('stroke', '#ededed');
      fg.setAttribute('stroke-width', String(sw));
      fg.setAttribute('stroke-linecap', 'round');
      fg.setAttribute('stroke-dasharray', String(dashArray));
      fg.setAttribute('stroke-dashoffset', String(dashOffset));

      svg.append(bg, fg);
      return svg;
    };

    if (s.widgetStyle === 'hud') {
      const hud = el('div', `pv-hud pv-size-${size} pv-pos-${s.widgetPosition}`);
      hud.style.opacity = String(s.widgetOpacity);
      const svg = makeRingSvg('pv-hud-ring', '0 0 40 40', 20, 20, 16, 2.6, 'rgba(255,255,255,0.1)', '100.5', '30');
      const info = el('div');
      info.append(el('div', 'pv-hud-time', '31:20'), el('div', 'pv-hud-sub', 'Social Media'));
      hud.append(svg, info);
      els.previewSlot.appendChild(hud);
      return;
    }

    if (s.widgetStyle === 'pill') {
      const pill = el('div', `pv-pill pv-size-${size} pv-pos-${s.widgetPosition}`);
      pill.style.opacity = String(s.widgetOpacity);
      const svg = makeRingSvg('pv-pill-ring', '0 0 22 22', 11, 11, 8, 2.2, 'rgba(255,255,255,0.12)', '50.3', '16');
      pill.appendChild(svg);
      if (s.showExactTime) {
        pill.append(el('span', 'pv-pill-time', '31:20'), el('span', 'pv-pill-sep', '·'));
      }
      pill.appendChild(el('span', 'pv-pill-domain', 'youtube.com'));
      els.previewSlot.appendChild(pill);
      return;
    }

    // Wheel
    const sizePx = size === 'large' ? 88 : size === 'compact' ? 58 : 74;
    const wheel = el('div', `pv-wheel pv-size-${size} pv-pos-${s.widgetPosition}`);
    wheel.style.width = `${sizePx}px`;
    wheel.style.height = `${sizePx}px`;
    wheel.style.opacity = String(s.widgetOpacity);
    const svg = makeRingSvg(
      '',
      '0 0 60 60',
      30,
      30,
      25,
      2.8,
      'rgba(255,255,255,0.1)',
      '157.1',
      '48',
      'width:86%;height:86%;transform:rotate(-90deg)'
    );
    const center = el('span', 'pv-wheel-center');
    center.appendChild(el('span', 'pv-wheel-txt', s.showExactTime ? '31m' : ''));
    if (s.showExactTime && size !== 'compact') {
      center.appendChild(el('span', 'pv-wheel-sub', 'left'));
    }
    wheel.append(svg, center);
    els.previewSlot.appendChild(wheel);
  }

  function renderAppearance() {
    const s = state.settings;
    els.styleBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.style === s.widgetStyle);
    });
    els.sizeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.size === (s.widgetSize || 'medium'));
    });
    els.posBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pos === s.widgetPosition);
    });
    const hidePos = s.widgetStyle === 'bar' || s.widgetStyle === 'hidden';
    els.posField.classList.toggle('hidden', hidePos);
    els.sizeField.classList.toggle('hidden', hidePos);
    els.resetHourSelect.value = String(Core.normalizeResetHour(s.resetHour));

    const opPct = Math.round((Number(s.widgetOpacity) || 0.92) * 100);
    els.opacityRange.value = String(opPct);
    els.opacityVal.textContent = `${opPct}%`;

    const blurPx = Number(s.blurStrength) || 18;
    els.blurRange.value = String(blurPx);
    els.blurVal.textContent = `${blurPx}px`;

    els.showExactTime.checked = s.showExactTime !== false;
    renderPreview();
  }

  // ---------------------------------------------------------------------------
  // Groups & sites
  // ---------------------------------------------------------------------------

  function createGroupBody(group) {
    const body = el('div', 'lc-domains');

    for (const dom of group.domains || []) {
      const chip = el('span', 'chip');
      chip.appendChild(el('span', 'chip-name', dom));
      const domSecs = state.usageTotals[dom] || 0;
      if (domSecs > 0) chip.appendChild(el('span', 'chip-time', Core.formatDuration(domSecs, 'short')));
      const rm = el('button', 'chip-x');
      rm.type = 'button';
      rm.title = `Remove ${dom} from ${group.name}`;
      rm.setAttribute('aria-label', rm.title);
      rm.appendChild(icon(ICONS.x, 11));
      rm.addEventListener('click', async () => {
        await Storage.removeDomainFromGroup(group.id, dom);
        await loadState();
      });
      chip.appendChild(rm);
      body.appendChild(chip);
    }

    const addForm = el('form', 'chip-add');
    const addIn = el('input', 'chip-add-input');
    addIn.type = 'text';
    addIn.placeholder = '+ Add website';
    addIn.spellcheck = false;
    addIn.autocomplete = 'off';
    addIn.setAttribute('aria-label', `Add website to ${group.name}`);
    addForm.appendChild(addIn);
    addForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!addIn.value.trim()) return;
      try {
        await Storage.addDomainToGroup(group.id, addIn.value);
        showToast(`Added to ${group.name}`);
        await loadState();
      } catch (err) {
        showToast(err.message, true);
      }
    });
    body.appendChild(addForm);
    return body;
  }

  function renderGroups() {
    const groups = Object.values(state.groups || {}).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    els.groupsList.textContent = '';
    els.groupsCount.textContent = String(groups.length);

    if (groups.length === 0) {
      els.groupsList.appendChild(createEmpty('No groups yet. Create one below.'));
      return;
    }

    for (const group of groups) {
      const card = createLimitCard({
        title: group.name,
        monoTitle: false,
        enabled: group.enabled,
        limitSeconds: group.limitSeconds,
        usedSeconds: Core.computeGroupUsage(group, state.usageTotals),
        body: createGroupBody(group),
        saveLimit: async (mins) => {
          const next = await Storage.setGroupLimit(group.id, mins);
          if (state.groups[group.id]) state.groups[group.id] = next;
        },
        onToggle: async (on) => {
          await Storage.toggleGroup(group.id, on);
          await loadState();
        },
        onReset: async () => {
          await api.runtime.sendMessage({ type: 'RESET_GROUP_USAGE', groupId: group.id });
          showToast(`Reset today’s usage for ${group.name}`);
          await loadState();
        },
        onDelete: async () => {
          await Storage.removeGroup(group.id);
          showToast(`Deleted ${group.name}`);
          await loadState();
        },
      });
      els.groupsList.appendChild(card);
    }
  }

  function renderSites() {
    const entries = Object.entries(state.sites || {}).sort((a, b) => (a[1].addedAt || 0) - (b[1].addedAt || 0));
    els.sitesList.textContent = '';
    els.sitesCount.textContent = String(entries.length);

    if (entries.length === 0) {
      els.sitesList.appendChild(createEmpty('No individual sites yet. Add one below.'));
      return;
    }

    for (const [domain, rule] of entries) {
      const card = createLimitCard({
        title: domain,
        monoTitle: true,
        enabled: rule.enabled,
        limitSeconds: rule.limitSeconds,
        usedSeconds: state.usageTotals[domain] || 0,
        saveLimit: async (mins) => {
          const res = await Storage.upsertSite(domain, mins, rule.enabled);
          state.sites[domain] = res.rule;
        },
        onToggle: async (on) => {
          await Storage.toggleSite(domain, on);
          await loadState();
        },
        onReset: async () => {
          await api.runtime.sendMessage({ type: 'RESET_SITE_USAGE', domain });
          showToast(`Reset today’s usage for ${domain}`);
          await loadState();
        },
        onDelete: async () => {
          await Storage.removeSite(domain);
          showToast(`Removed ${domain}`);
          await loadState();
        },
      });
      els.sitesList.appendChild(card);
    }
  }

  function renderDevices() {
    if (document.activeElement !== els.deviceNameInput) {
      els.deviceNameInput.value = (state.identity && state.identity.deviceName) || '';
    }
    els.devicesList.textContent = '';

    const devices = state.usageByDevice || [];
    if (devices.length === 0) {
      els.devicesList.appendChild(createEmpty('No synced usage recorded yet today.'));
      return;
    }

    for (const dev of devices) {
      const row = el('div', 'device-row');
      const left = el('div', 'device-left');
      left.appendChild(el('span', 'device-name', dev.deviceName));
      if (state.identity && dev.deviceId === state.identity.deviceId) {
        left.appendChild(el('span', 'device-badge', 'This device'));
      }
      const right = el('div', 'device-time');
      right.append(
        el('span', 'device-time-val', Core.formatDuration(dev.totalSeconds, 'short')),
        el('span', 'device-time-lbl', ' today')
      );
      row.append(left, right);
      els.devicesList.appendChild(row);
    }
  }

  function render() {
    if (!state) return;
    els.masterEnabled.checked = Boolean(state.settings.enabled);
    els.masterStatusLabel.textContent = state.settings.enabled ? 'Active' : 'Paused';
    document.body.classList.toggle('is-paused', !state.settings.enabled);
    renderAppearance();
    renderGroups();
    renderSites();
    renderDevices();
  }

  // ---------------------------------------------------------------------------
  // Composers (add new group / site)
  // ---------------------------------------------------------------------------

  const newGroupLimit = createLimitCluster({ value: 60, id: 'new-group-limit', large: true, onChange: () => {} });
  els.newGroupLimitSlot.append(newGroupLimit.stepper.el, newGroupLimit.presets.el);

  const newSiteLimit = createLimitCluster({ value: 45, id: 'new-site-limit', large: true, onChange: () => {} });
  els.newSiteLimitSlot.append(newSiteLimit.stepper.el, newSiteLimit.presets.el);

  function flagInvalid(input) {
    input.classList.add('invalid');
    input.focus();
    const clear = () => {
      input.classList.remove('invalid');
      input.removeEventListener('input', clear);
    };
    input.addEventListener('input', clear);
  }

  // ---------------------------------------------------------------------------
  // Event listeners
  // ---------------------------------------------------------------------------

  els.grantPermBtn.addEventListener('click', async () => {
    try {
      const granted = await api.permissions.request({ origins: ['http://*/*', 'https://*/*'] });
      if (granted) {
        await api.runtime.sendMessage({ type: 'INJECT_OPEN_TABS' });
        els.permBanner.classList.add('hidden');
        showToast('On-page timer enabled on all sites');
      }
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.masterEnabled.addEventListener('change', async () => {
    await Storage.updateSettings({ enabled: els.masterEnabled.checked });
    showToast(els.masterEnabled.checked ? 'Screen Limit enabled' : 'Screen Limit paused');
    await loadState();
  });

  els.styleBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      await Storage.updateSettings({ widgetStyle: btn.dataset.style });
      await loadState();
    });
  });

  els.sizeBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      await Storage.updateSettings({ widgetSize: btn.dataset.size });
      await loadState();
    });
  });

  els.posBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      await Storage.updateSettings({ widgetPosition: btn.dataset.pos });
      await loadState();
    });
  });

  els.resetHourSelect.addEventListener('change', async () => {
    const resetHour = Number(els.resetHourSelect.value);
    await Storage.updateSettings({ resetHour });
    showToast(`Daily limits will reset at ${Core.formatResetHour(resetHour)}`);
    await loadState();
  });

  els.opacityRange.addEventListener('input', () => {
    els.opacityVal.textContent = `${els.opacityRange.value}%`;
    const widget = els.previewSlot.firstElementChild;
    if (widget && !widget.classList.contains('pv-hidden-note')) {
      widget.style.opacity = String(Number(els.opacityRange.value) / 100);
    }
  });
  els.opacityRange.addEventListener('change', async () => {
    await Storage.updateSettings({ widgetOpacity: Number(els.opacityRange.value) / 100 });
    await loadState();
  });

  els.blurRange.addEventListener('input', () => {
    els.blurVal.textContent = `${els.blurRange.value}px`;
  });
  els.blurRange.addEventListener('change', async () => {
    await Storage.updateSettings({ blurStrength: Number(els.blurRange.value) });
    await loadState();
  });

  els.showExactTime.addEventListener('change', async () => {
    await Storage.updateSettings({ showExactTime: els.showExactTime.checked });
    await loadState();
  });

  els.groupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!els.newGroupName.value.trim()) return flagInvalid(els.newGroupName);
    if (Storage.parseDomainList(els.newGroupDomains.value).length === 0) return flagInvalid(els.newGroupDomains);
    try {
      const res = await Storage.upsertGroup({
        name: els.newGroupName.value,
        domains: els.newGroupDomains.value,
        limitMinutes: newGroupLimit.stepper.value,
        enabled: true,
      });
      els.newGroupName.value = '';
      els.newGroupDomains.value = '';
      showToast(`Created ${res.group.name}`);
      await loadState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.siteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!Core.normalizeDomain(els.newSiteDomain.value)) return flagInvalid(els.newSiteDomain);
    try {
      const res = await Storage.upsertSite(els.newSiteDomain.value, newSiteLimit.stepper.value, true);
      els.newSiteDomain.value = '';
      showToast(`Added ${res.domain}`);
      await loadState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.deviceNameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await Storage.setDeviceName(els.deviceNameInput.value);
    els.deviceNameInput.blur();
    showToast('Device name saved');
    await loadState();
  });

  els.syncNowBtn.addEventListener('click', async () => {
    els.syncNowBtn.textContent = 'Syncing…';
    els.syncNowBtn.disabled = true;
    try {
      state = await api.runtime.sendMessage({ type: 'SYNC_NOW' });
      render();
      showToast('Synced with Firefox Account storage');
    } catch (err) {
      showToast(err.message, true);
    } finally {
      els.syncNowBtn.textContent = 'Sync Now';
      els.syncNowBtn.disabled = false;
    }
  });

  loadState().catch((err) => showToast(err.message, true));
})();
