(function () {
  'use strict';

  const Core = window.ScreenLimitCore;
  const Storage = window.ScreenLimitStorage;
  const api = typeof browser !== 'undefined' ? browser : chrome;

  let state = null;
  let toastTimer = null;

  const els = {
    masterEnabled: document.getElementById('master-enabled'),
    masterStatusLabel: document.getElementById('master-status-label'),
    toast: document.getElementById('toast'),
    styleBtns: document.querySelectorAll('#style-options .style-card'),
    posField: document.getElementById('position-field'),
    posBtns: document.querySelectorAll('#pos-options .pos-btn'),
    opacityRange: document.getElementById('opacity-range'),
    opacityVal: document.getElementById('opacity-val'),
    blurRange: document.getElementById('blur-range'),
    blurVal: document.getElementById('blur-val'),
    showExactTime: document.getElementById('show-exact-time'),
    previewSlot: document.getElementById('preview-widget-slot'),
    groupForm: document.getElementById('group-form'),
    newGroupName: document.getElementById('new-group-name'),
    newGroupDomains: document.getElementById('new-group-domains'),
    newGroupLimit: document.getElementById('new-group-limit'),
    groupsList: document.getElementById('options-groups-list'),
    siteForm: document.getElementById('site-form'),
    newSiteDomain: document.getElementById('new-site-domain'),
    newSiteLimit: document.getElementById('new-site-limit'),
    sitesList: document.getElementById('options-sites-list'),
    deviceNameForm: document.getElementById('device-name-form'),
    deviceNameInput: document.getElementById('device-name-input'),
    devicesList: document.getElementById('devices-list'),
    syncNowBtn: document.getElementById('sync-now-btn'),
  };

  function showToast(msg, isError = false) {
    els.toast.textContent = msg;
    els.toast.classList.toggle('error', isError);
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2600);
  }

  async function loadState() {
    state = await api.runtime.sendMessage({ type: 'GET_FULL_STATE' });
    render();
  }

  function renderPreview() {
    const s = state.settings;
    els.previewSlot.textContent = '';

    if (s.widgetStyle === 'hidden') {
      const note = document.createElement('div');
      note.className = 'pv-hidden-note';
      note.textContent = 'On-page timer hidden — time still shows on toolbar icon & locks at 0';
      els.previewSlot.appendChild(note);
      return;
    }

    if (s.widgetStyle === 'bar') {
      const wrap = document.createElement('div');
      wrap.className = 'pv-bar-wrap';
      wrap.style.opacity = String(s.widgetOpacity);

      const track = document.createElement('div');
      track.className = 'pv-bar-track';
      const fill = document.createElement('div');
      fill.className = 'pv-bar-fill';
      track.appendChild(fill);
      wrap.appendChild(track);

      if (s.showExactTime) {
        const chip = document.createElement('div');
        chip.className = 'pv-bar-chip';
        chip.textContent = '31:20';
        wrap.appendChild(chip);
      }
      els.previewSlot.appendChild(wrap);
      return;
    }

    if (s.widgetStyle === 'pill') {
      const pill = document.createElement('div');
      pill.className = `pv-pill pv-pos-${s.widgetPosition}`;
      pill.style.opacity = String(s.widgetOpacity);
      pill.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24" style="transform:rotate(-90deg)">
          <circle cx="12" cy="12" r="9" fill="none" stroke="rgba(148,163,184,0.25)" stroke-width="3"></circle>
          <circle cx="12" cy="12" r="9" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"
                  stroke-dasharray="56.5" stroke-dashoffset="18"></circle>
        </svg>
        <span>${s.showExactTime ? '31:20' : ''}</span>
        <span style="color:#94a3b8;font-weight:500;font-size:11px;">youtube.com</span>
      `;
      els.previewSlot.appendChild(pill);
      return;
    }

    // Wheel
    const wheel = document.createElement('div');
    wheel.className = `pv-wheel pv-pos-${s.widgetPosition}`;
    wheel.style.opacity = String(s.widgetOpacity);
    wheel.innerHTML = `
      <svg viewBox="0 0 60 60">
        <circle cx="30" cy="30" r="24" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="4.5"></circle>
        <circle cx="30" cy="30" r="24" fill="none" stroke="#38bdf8" stroke-width="4.5" stroke-linecap="round"
                stroke-dasharray="150.8" stroke-dashoffset="46"></circle>
      </svg>
      <span class="pv-wheel-txt">${s.showExactTime ? '31m' : ''}</span>
    `;
    els.previewSlot.appendChild(wheel);
  }

  function renderAppearance() {
    const s = state.settings;
    els.styleBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.style === s.widgetStyle);
    });
    els.posBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pos === s.widgetPosition);
    });
    els.posField.classList.toggle('hidden', s.widgetStyle === 'bar' || s.widgetStyle === 'hidden');

    const opPct = Math.round((Number(s.widgetOpacity) || 0.92) * 100);
    els.opacityRange.value = String(opPct);
    els.opacityVal.textContent = `${opPct}%`;

    const blurPx = Number(s.blurStrength) || 18;
    els.blurRange.value = String(blurPx);
    els.blurVal.textContent = `${blurPx}px`;

    els.showExactTime.checked = s.showExactTime !== false;
    renderPreview();
  }

  function renderGroups() {
    const groups = Object.values(state.groups || {}).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    els.groupsList.textContent = '';

    if (groups.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No groups configured yet.';
      els.groupsList.appendChild(p);
      return;
    }

    for (const group of groups) {
      const used = Core.computeGroupUsage(group, state.usageTotals);
      const card = document.createElement('div');
      card.className = `row-card${group.enabled === false ? ' disabled' : ''}`;

      const top = document.createElement('div');
      top.className = 'row-top';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'row-title';
      title.textContent = group.name;
      const meta = document.createElement('div');
      meta.className = 'row-meta';
      meta.textContent = `${Core.formatDuration(used, 'short')} used today · Daily limit: ${Core.formatDuration(group.limitSeconds, 'short')}`;
      info.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'row-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-secondary btn-sm';
      editBtn.textContent = 'Edit Limit';
      editBtn.addEventListener('click', async () => {
        const next = window.prompt(`Daily limit in minutes for "${group.name}":`, String(Math.round(group.limitSeconds / 60)));
        if (next === null) return;
        const mins = Number(next);
        if (!Number.isFinite(mins) || mins < 1) return;
        await Storage.upsertGroup({
          id: group.id,
          name: group.name,
          limitMinutes: mins,
          domains: group.domains,
          enabled: group.enabled,
        });
        showToast(`Updated ${group.name} limit to ${mins}m`);
        await loadState();
      });

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn-secondary btn-sm';
      resetBtn.textContent = 'Reset Today';
      resetBtn.addEventListener('click', async () => {
        await api.runtime.sendMessage({ type: 'RESET_GROUP_USAGE', groupId: group.id });
        showToast(`Reset today's usage for ${group.name}`);
        await loadState();
      });

      const sw = document.createElement('label');
      sw.className = 'switch small';
      const swIn = document.createElement('input');
      swIn.type = 'checkbox';
      swIn.checked = group.enabled !== false;
      swIn.addEventListener('change', async () => {
        await Storage.toggleGroup(group.id, swIn.checked);
        await loadState();
      });
      const swSl = document.createElement('span');
      swSl.className = 'slider';
      sw.append(swIn, swSl);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger btn-sm';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        await Storage.removeGroup(group.id);
        showToast(`Deleted group ${group.name}`);
        await loadState();
      });

      actions.append(editBtn, resetBtn, sw, delBtn);
      top.append(info, actions);

      const chips = document.createElement('div');
      chips.className = 'chips';
      for (const dom of group.domains || []) {
        const chip = document.createElement('span');
        chip.className = 'chip';
        const domSecs = state.usageTotals[dom] || 0;
        chip.textContent = domSecs > 0 ? `${dom} (${Core.formatDuration(domSecs, 'short')})` : dom;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.textContent = '×';
        rm.title = `Remove ${dom}`;
        rm.addEventListener('click', async () => {
          await Storage.removeDomainFromGroup(group.id, dom);
          await loadState();
        });
        chip.appendChild(rm);
        chips.appendChild(chip);
      }

      const addForm = document.createElement('form');
      addForm.className = 'group-add-domain';
      const addIn = document.createElement('input');
      addIn.type = 'text';
      addIn.placeholder = 'Add domain (e.g. threads.net)';
      const addBtn = document.createElement('button');
      addBtn.type = 'submit';
      addBtn.className = 'btn btn-secondary btn-sm';
      addBtn.textContent = '+ Add';
      addForm.append(addIn, addBtn);
      addForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await Storage.addDomainToGroup(group.id, addIn.value);
          addIn.value = '';
          showToast(`Added site to ${group.name}`);
          await loadState();
        } catch (err) {
          showToast(err.message, true);
        }
      });

      card.append(top, chips, addForm);
      els.groupsList.appendChild(card);
    }
  }

  function renderSites() {
    const entries = Object.entries(state.sites || {}).sort((a, b) => (a[1].addedAt || 0) - (b[1].addedAt || 0));
    els.sitesList.textContent = '';

    if (entries.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No individual sites configured yet.';
      els.sitesList.appendChild(p);
      return;
    }

    for (const [domain, rule] of entries) {
      const used = state.usageTotals[domain] || 0;
      const card = document.createElement('div');
      card.className = `row-card${rule.enabled === false ? ' disabled' : ''}`;

      const top = document.createElement('div');
      top.className = 'row-top';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'row-title';
      title.textContent = domain;
      const meta = document.createElement('div');
      meta.className = 'row-meta';
      meta.textContent = `${Core.formatDuration(used, 'short')} used today · Daily limit: ${Core.formatDuration(rule.limitSeconds, 'short')}`;
      info.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'row-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-secondary btn-sm';
      editBtn.textContent = 'Edit Limit';
      editBtn.addEventListener('click', async () => {
        const next = window.prompt(`Daily limit in minutes for ${domain}:`, String(Math.round(rule.limitSeconds / 60)));
        if (next === null) return;
        const mins = Number(next);
        if (!Number.isFinite(mins) || mins < 1) return;
        await Storage.upsertSite(domain, mins, rule.enabled);
        showToast(`Updated ${domain} limit to ${mins}m`);
        await loadState();
      });

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn-secondary btn-sm';
      resetBtn.textContent = 'Reset Today';
      resetBtn.addEventListener('click', async () => {
        await api.runtime.sendMessage({ type: 'RESET_SITE_USAGE', domain });
        showToast(`Reset today's usage for ${domain}`);
        await loadState();
      });

      const sw = document.createElement('label');
      sw.className = 'switch small';
      const swIn = document.createElement('input');
      swIn.type = 'checkbox';
      swIn.checked = rule.enabled !== false;
      swIn.addEventListener('change', async () => {
        await Storage.toggleSite(domain, swIn.checked);
        await loadState();
      });
      const swSl = document.createElement('span');
      swSl.className = 'slider';
      sw.append(swIn, swSl);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger btn-sm';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        await Storage.removeSite(domain);
        showToast(`Removed ${domain}`);
        await loadState();
      });

      actions.append(editBtn, resetBtn, sw, delBtn);
      top.append(info, actions);
      card.appendChild(top);
      els.sitesList.appendChild(card);
    }
  }

  function renderDevices() {
    els.deviceNameInput.value = (state.identity && state.identity.deviceName) || '';
    els.devicesList.textContent = '';

    const devices = state.usageByDevice || [];
    if (devices.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No synced usage recorded yet today.';
      els.devicesList.appendChild(p);
      return;
    }

    for (const dev of devices) {
      const row = document.createElement('div');
      row.className = 'device-row';

      const left = document.createElement('div');
      const nameSpan = document.createElement('strong');
      nameSpan.textContent = dev.deviceName;
      left.appendChild(nameSpan);
      if (state.identity && dev.deviceId === state.identity.deviceId) {
        const badge = document.createElement('span');
        badge.className = 'device-badge';
        badge.textContent = 'This device';
        left.appendChild(badge);
      }

      const right = document.createElement('div');
      right.className = 'row-meta';
      right.textContent = `${Core.formatDuration(dev.totalSeconds, 'short')} tracked today`;

      row.append(left, right);
      els.devicesList.appendChild(row);
    }
  }

  function render() {
    if (!state) return;
    els.masterEnabled.checked = Boolean(state.settings.enabled);
    els.masterStatusLabel.textContent = state.settings.enabled ? 'Active' : 'Paused';
    renderAppearance();
    renderGroups();
    renderSites();
    renderDevices();
  }

  // Event listeners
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

  els.posBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      await Storage.updateSettings({ widgetPosition: btn.dataset.pos });
      await loadState();
    });
  });

  els.opacityRange.addEventListener('input', () => {
    els.opacityVal.textContent = `${els.opacityRange.value}%`;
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
    try {
      await Storage.upsertGroup({
        name: els.newGroupName.value,
        domains: els.newGroupDomains.value,
        limitMinutes: els.newGroupLimit.value,
        enabled: true,
      });
      els.newGroupName.value = '';
      els.newGroupDomains.value = '';
      showToast('Group created');
      await loadState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.siteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await Storage.upsertSite(els.newSiteDomain.value, els.newSiteLimit.value, true);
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
    showToast('Device name saved');
    await loadState();
  });

  els.syncNowBtn.addEventListener('click', async () => {
    els.syncNowBtn.textContent = 'Syncing…';
    state = await api.runtime.sendMessage({ type: 'SYNC_NOW' });
    els.syncNowBtn.textContent = 'Sync Now';
    render();
    showToast('Synced with Firefox Account storage');
  });

  loadState().catch((err) => showToast(err.message, true));
})();
