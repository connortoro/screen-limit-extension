(function () {
  'use strict';

  const Core = window.ScreenLimitCore;
  const Storage = window.ScreenLimitStorage;
  const api = typeof browser !== 'undefined' ? browser : chrome;

  let state = null;
  let currentTabDomain = null;
  let activeTabName = 'groups';

  const els = {
    masterToggle: document.getElementById('master-toggle'),
    statusSubtitle: document.getElementById('status-subtitle'),
    permBanner: document.getElementById('perm-banner'),
    grantPermBtn: document.getElementById('grant-perm-btn'),
    quickBanner: document.getElementById('quick-banner'),
    quickDomain: document.getElementById('quick-domain'),
    quickGroupSelect: document.getElementById('quick-group-select'),
    errorBanner: document.getElementById('error-banner'),
    tabs: document.querySelectorAll('.tab'),
    panelGroups: document.getElementById('panel-groups'),
    panelSites: document.getElementById('panel-sites'),
    groupsCount: document.getElementById('groups-count'),
    sitesCount: document.getElementById('sites-count'),
    groupsList: document.getElementById('groups-list'),
    sitesList: document.getElementById('sites-list'),
    addGroupForm: document.getElementById('add-group-form'),
    groupNameInput: document.getElementById('group-name-input'),
    groupLimitInput: document.getElementById('group-limit-input'),
    groupDomainsInput: document.getElementById('group-domains-input'),
    addSiteForm: document.getElementById('add-site-form'),
    siteDomainInput: document.getElementById('site-domain-input'),
    siteLimitInput: document.getElementById('site-limit-input'),
    syncBtn: document.getElementById('sync-btn'),
    syncLabel: document.getElementById('sync-label'),
    openOptionsBtn: document.getElementById('open-options-btn'),
  };

  const EDIT_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
  const DELETE_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>`;

  function showError(msg) {
    if (!msg) {
      els.errorBanner.classList.add('hidden');
      els.errorBanner.textContent = '';
      return;
    }
    els.errorBanner.textContent = msg;
    els.errorBanner.classList.remove('hidden');
  }

  function setTab(name) {
    activeTabName = name;
    els.tabs.forEach((btn) => {
      const isSelected = btn.dataset.tab === name;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-selected', String(isSelected));
    });
    els.panelGroups.classList.toggle('hidden', name !== 'groups');
    els.panelSites.classList.toggle('hidden', name !== 'sites');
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
    state = await api.runtime.sendMessage({ type: 'GET_FULL_STATE' });
    await checkHostPermissions();
    try {
      const tabs = await api.tabs.query({ active: true, currentWindow: true });
      const active = tabs && tabs[0];
      currentTabDomain = active && active.url ? Core.normalizeDomain(active.url) : null;
    } catch {
      currentTabDomain = null;
    }
    render();
  }

  function renderQuickBanner() {
    if (!currentTabDomain || !state) {
      els.quickBanner.classList.add('hidden');
      return;
    }
    const alreadyTracked = Core.matchSiteOrGroup(currentTabDomain, state.sites, state.groups);
    if (alreadyTracked) {
      els.quickBanner.classList.add('hidden');
      return;
    }

    els.quickDomain.textContent = currentTabDomain;
    els.quickGroupSelect.textContent = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '+ Group…';
    els.quickGroupSelect.appendChild(placeholder);

    const groups = Object.values(state.groups || {});
    for (const g of groups) {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = g.name;
      els.quickGroupSelect.appendChild(opt);
    }
    els.quickGroupSelect.classList.toggle('hidden', groups.length === 0);
    els.quickBanner.classList.remove('hidden');
  }

  function renderGroups() {
    const groups = Object.values(state.groups || {}).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    els.groupsCount.textContent = String(groups.length);
    els.groupsList.textContent = '';

    if (groups.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No groups yet. Create a group (like Social Media) to share one daily limit across multiple sites.';
      els.groupsList.appendChild(empty);
      return;
    }

    for (const group of groups) {
      const used = Core.computeGroupUsage(group, state.usageTotals);
      const status = Core.computeSiteStatus(group.name, group, used, state.settings, {
        id: group.id,
        name: group.name,
      });

      const card = document.createElement('div');
      card.className = `item-card${group.enabled === false ? ' disabled' : ''}`;

      const top = document.createElement('div');
      top.className = 'item-top';

      const name = document.createElement('div');
      name.className = 'item-name';
      name.textContent = group.name;

      const controls = document.createElement('div');
      controls.className = 'item-controls';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'icon-btn';
      editBtn.title = 'Edit daily limit';
      editBtn.innerHTML = EDIT_ICON;
      editBtn.addEventListener('click', async () => {
        const currentMins = Math.round(group.limitSeconds / 60);
        const next = window.prompt(`Daily limit in minutes for "${group.name}":`, String(currentMins));
        if (next === null) return;
        const parsed = Number(next);
        if (!Number.isFinite(parsed) || parsed < 1) return;
        await Storage.upsertGroup({
          id: group.id,
          name: group.name,
          limitMinutes: parsed,
          domains: group.domains,
          enabled: group.enabled,
        });
        await loadState();
      });

      const toggleLabel = document.createElement('label');
      toggleLabel.className = 'switch small';
      toggleLabel.title = 'Enable or pause this group';
      const toggleInput = document.createElement('input');
      toggleInput.type = 'checkbox';
      toggleInput.checked = group.enabled !== false;
      toggleInput.addEventListener('change', async () => {
        await Storage.toggleGroup(group.id, toggleInput.checked);
        await loadState();
      });
      const toggleSlider = document.createElement('span');
      toggleSlider.className = 'slider';
      toggleLabel.append(toggleInput, toggleSlider);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn danger';
      delBtn.title = 'Delete group';
      delBtn.innerHTML = DELETE_ICON;
      delBtn.addEventListener('click', async () => {
        await Storage.removeGroup(group.id);
        await loadState();
      });

      controls.append(editBtn, toggleLabel, delBtn);
      top.append(name, controls);

      const progRow = document.createElement('div');
      progRow.className = 'progress-row';
      const bar = document.createElement('div');
      bar.className = 'progress-bar';
      const fill = document.createElement('div');
      fill.className = `progress-fill ${status.urgency}`;
      fill.style.width = `${(status.ratioUsed * 100).toFixed(1)}%`;
      bar.appendChild(fill);

      const progText = document.createElement('span');
      progText.className = `progress-text${status.isLocked ? ' locked' : ''}`;
      progText.textContent = status.isLocked
        ? `Locked · ${Core.formatDuration(status.limitSeconds, 'short')}`
        : `${Core.formatDuration(status.usedSeconds, 'short')} / ${Core.formatDuration(status.limitSeconds, 'short')}`;
      progRow.append(bar, progText);

      const chips = document.createElement('div');
      chips.className = 'domain-chips';
      for (const dom of group.domains || []) {
        const chip = document.createElement('span');
        chip.className = 'domain-chip';
        chip.textContent = dom;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.textContent = '×';
        rm.title = `Remove ${dom} from ${group.name}`;
        rm.addEventListener('click', async () => {
          await Storage.removeDomainFromGroup(group.id, dom);
          await loadState();
        });
        chip.appendChild(rm);
        chips.appendChild(chip);
      }

      const addInline = document.createElement('form');
      addInline.className = 'add-domain-inline';
      const domInput = document.createElement('input');
      domInput.type = 'text';
      domInput.placeholder = `Add site to ${group.name}…`;
      const domBtn = document.createElement('button');
      domBtn.type = 'submit';
      domBtn.className = 'chip-btn';
      domBtn.textContent = '+ Site';
      addInline.append(domInput, domBtn);
      addInline.addEventListener('submit', async (e) => {
        e.preventDefault();
        showError('');
        try {
          await Storage.addDomainToGroup(group.id, domInput.value);
          domInput.value = '';
          await loadState();
        } catch (err) {
          showError(err.message);
        }
      });

      card.append(top, progRow, chips, addInline);
      els.groupsList.appendChild(card);
    }
  }

  function renderSites() {
    const entries = Object.entries(state.sites || {}).sort((a, b) => (a[1].addedAt || 0) - (b[1].addedAt || 0));
    els.sitesCount.textContent = String(entries.length);
    els.sitesList.textContent = '';

    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No individual sites yet. Add a domain above to set its own daily limit.';
      els.sitesList.appendChild(empty);
      return;
    }

    for (const [domain, rule] of entries) {
      const used = state.usageTotals[domain] || 0;
      const status = Core.computeSiteStatus(domain, rule, used, state.settings, null);

      const card = document.createElement('div');
      card.className = `item-card${rule.enabled === false ? ' disabled' : ''}`;

      const top = document.createElement('div');
      top.className = 'item-top';

      const name = document.createElement('div');
      name.className = 'item-name';
      name.textContent = domain;

      const controls = document.createElement('div');
      controls.className = 'item-controls';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'icon-btn';
      editBtn.title = 'Edit daily limit';
      editBtn.innerHTML = EDIT_ICON;
      editBtn.addEventListener('click', async () => {
        const currentMins = Math.round(rule.limitSeconds / 60);
        const next = window.prompt(`Daily limit in minutes for ${domain}:`, String(currentMins));
        if (next === null) return;
        const parsed = Number(next);
        if (!Number.isFinite(parsed) || parsed < 1) return;
        await Storage.upsertSite(domain, parsed, rule.enabled);
        await loadState();
      });

      const toggleLabel = document.createElement('label');
      toggleLabel.className = 'switch small';
      toggleLabel.title = 'Enable or pause limit for this site';
      const toggleInput = document.createElement('input');
      toggleInput.type = 'checkbox';
      toggleInput.checked = rule.enabled !== false;
      toggleInput.addEventListener('change', async () => {
        await Storage.toggleSite(domain, toggleInput.checked);
        await loadState();
      });
      const toggleSlider = document.createElement('span');
      toggleSlider.className = 'slider';
      toggleLabel.append(toggleInput, toggleSlider);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn danger';
      delBtn.title = 'Remove site';
      delBtn.innerHTML = DELETE_ICON;
      delBtn.addEventListener('click', async () => {
        await Storage.removeSite(domain);
        await loadState();
      });

      controls.append(editBtn, toggleLabel, delBtn);
      top.append(name, controls);

      const progRow = document.createElement('div');
      progRow.className = 'progress-row';
      const bar = document.createElement('div');
      bar.className = 'progress-bar';
      const fill = document.createElement('div');
      fill.className = `progress-fill ${status.urgency}`;
      fill.style.width = `${(status.ratioUsed * 100).toFixed(1)}%`;
      bar.appendChild(fill);

      const progText = document.createElement('span');
      progText.className = `progress-text${status.isLocked ? ' locked' : ''}`;
      progText.textContent = status.isLocked
        ? `Locked · ${Core.formatDuration(status.limitSeconds, 'short')}`
        : `${Core.formatDuration(status.usedSeconds, 'short')} / ${Core.formatDuration(status.limitSeconds, 'short')}`;
      progRow.append(bar, progText);

      card.append(top, progRow);
      els.sitesList.appendChild(card);
    }
  }

  function render() {
    if (!state) return;
    els.masterToggle.checked = Boolean(state.settings.enabled);
    const resetLabel = Core.formatResetHour(state.settings.resetHour);
    els.statusSubtitle.textContent = state.settings.enabled
      ? `Resets ${resetLabel} · ${Core.formatDuration(state.secondsUntilReset, 'short')}`
      : 'Paused · Timers and locks off';

    const deviceCount = Math.max(1, (state.usageByDevice || []).length);
    els.syncLabel.textContent = `Sync · ${deviceCount} ${deviceCount === 1 ? 'device' : 'devices'}`;

    renderQuickBanner();
    renderGroups();
    renderSites();
  }

  // Event listeners
  els.grantPermBtn.addEventListener('click', async () => {
    try {
      const granted = await api.permissions.request({ origins: ['http://*/*', 'https://*/*'] });
      if (granted) {
        await api.runtime.sendMessage({ type: 'INJECT_OPEN_TABS' });
        els.permBanner.classList.add('hidden');
      }
    } catch (err) {
      showError(err.message);
    }
  });

  els.masterToggle.addEventListener('change', async () => {
    await Storage.updateSettings({ enabled: els.masterToggle.checked });
    await loadState();
  });

  els.tabs.forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });

  document.querySelectorAll('#quick-actions .chip-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!currentTabDomain) return;
      showError('');
      try {
        await Storage.upsertSite(currentTabDomain, Number(btn.dataset.mins), true);
        setTab('sites');
        await loadState();
      } catch (err) {
        showError(err.message);
      }
    });
  });

  els.quickGroupSelect.addEventListener('change', async () => {
    const groupId = els.quickGroupSelect.value;
    if (!groupId || !currentTabDomain) return;
    showError('');
    try {
      await Storage.addDomainToGroup(groupId, currentTabDomain);
      setTab('groups');
      await loadState();
    } catch (err) {
      showError(err.message);
    }
  });

  els.addSiteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    try {
      await Storage.upsertSite(els.siteDomainInput.value, els.siteLimitInput.value, true);
      els.siteDomainInput.value = '';
      await loadState();
    } catch (err) {
      showError(err.message);
    }
  });

  els.addGroupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    try {
      await Storage.upsertGroup({
        name: els.groupNameInput.value,
        limitMinutes: els.groupLimitInput.value,
        domains: els.groupDomainsInput.value,
        enabled: true,
      });
      els.groupNameInput.value = '';
      els.groupDomainsInput.value = '';
      await loadState();
    } catch (err) {
      showError(err.message);
    }
  });

  els.syncBtn.addEventListener('click', async () => {
    els.syncLabel.textContent = 'Syncing…';
    state = await api.runtime.sendMessage({ type: 'SYNC_NOW' });
    render();
  });

  els.openOptionsBtn.addEventListener('click', () => {
    api.runtime.openOptionsPage();
    window.close();
  });

  loadState().catch((err) => showError(err.message));
})();
