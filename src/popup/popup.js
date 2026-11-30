(function () {
  'use strict';

  const Core = window.ScreenLimitCore;
  const Storage = window.ScreenLimitStorage;
  const api = typeof browser !== 'undefined' ? browser : chrome;

  let state = null;

  const els = {
    masterToggle: document.getElementById('master-toggle'),
    statusSubtitle: document.getElementById('status-subtitle'),
    permBanner: document.getElementById('perm-banner'),
    grantPermBtn: document.getElementById('grant-perm-btn'),
    limitsList: document.getElementById('limits-list'),
    syncBtn: document.getElementById('sync-btn'),
    syncLabel: document.getElementById('sync-label'),
    openOptionsBtn: document.getElementById('open-options-btn'),
  };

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
    render();
  }

  function createItemRow({ title, subtitle, status, enabled, onToggle }) {
    const item = document.createElement('div');
    item.className = `item${enabled === false ? ' disabled' : ''}`;

    const head = document.createElement('div');
    head.className = 'item-head';

    const name = document.createElement('div');
    name.className = 'item-name';
    name.textContent = title;

    const right = document.createElement('div');
    right.className = 'item-right';

    const time = document.createElement('span');
    time.className = `item-time${status.isLocked ? ' locked' : ''}`;
    time.textContent = status.isLocked
      ? 'Locked'
      : `${Core.formatDuration(status.usedSeconds, 'short')} / ${Core.formatDuration(status.limitSeconds, 'short')}`;

    const sw = document.createElement('label');
    sw.className = 'switch small';
    sw.title = enabled === false ? `Enable ${title}` : `Pause ${title}`;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = enabled !== false;
    input.addEventListener('change', () => onToggle(input.checked));
    const slider = document.createElement('span');
    slider.className = 'slider';
    sw.append(input, slider);

    right.append(time, sw);
    head.append(name, right);

    const bar = document.createElement('div');
    bar.className = 'progress-bar';
    const fill = document.createElement('div');
    fill.className = `progress-fill ${status.urgency}`;
    fill.style.width = `${(status.ratioUsed * 100).toFixed(1)}%`;
    bar.appendChild(fill);

    item.append(head, bar);

    if (subtitle) {
      const sub = document.createElement('div');
      sub.className = 'item-domains';
      sub.textContent = subtitle;
      sub.title = subtitle;
      item.appendChild(sub);
    }

    return item;
  }

  function render() {
    if (!state) return;

    const isEnabled = Boolean(state.settings.enabled);
    els.masterToggle.checked = isEnabled;
    els.limitsList.classList.toggle('paused', !isEnabled);

    const resetLabel = Core.formatResetHour(state.settings.resetHour);
    els.statusSubtitle.textContent = isEnabled
      ? `Resets ${resetLabel} · ${Core.formatDuration(state.secondsUntilReset, 'short')}`
      : 'Paused';

    const deviceCount = Math.max(1, (state.usageByDevice || []).length);
    els.syncLabel.textContent = `Sync · ${deviceCount} ${deviceCount === 1 ? 'device' : 'devices'}`;

    const groups = Object.values(state.groups || {}).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const sites = Object.entries(state.sites || {}).sort((a, b) => (a[1].addedAt || 0) - (b[1].addedAt || 0));

    els.limitsList.textContent = '';

    if (groups.length === 0 && sites.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No limits set. Open Settings to add sites or groups.';
      els.limitsList.appendChild(empty);
      return;
    }

    if (groups.length > 0) {
      const sec = document.createElement('section');
      sec.className = 'section';
      const lbl = document.createElement('div');
      lbl.className = 'section-label';
      lbl.textContent = 'Groups';
      sec.appendChild(lbl);

      for (const group of groups) {
        const used = Core.computeGroupUsage(group, state.usageTotals);
        const status = Core.computeSiteStatus(group.name, group, used, state.settings, {
          id: group.id,
          name: group.name,
        });
        sec.appendChild(
          createItemRow({
            title: group.name,
            subtitle: (group.domains || []).join(' · '),
            status,
            enabled: group.enabled,
            onToggle: async (next) => {
              await Storage.toggleGroup(group.id, next);
              await loadState();
            },
          })
        );
      }
      els.limitsList.appendChild(sec);
    }

    if (sites.length > 0) {
      const sec = document.createElement('section');
      sec.className = 'section';
      const lbl = document.createElement('div');
      lbl.className = 'section-label';
      lbl.textContent = 'Sites';
      sec.appendChild(lbl);

      for (const [domain, rule] of sites) {
        const used = state.usageTotals[domain] || 0;
        const status = Core.computeSiteStatus(domain, rule, used, state.settings, null);
        sec.appendChild(
          createItemRow({
            title: domain,
            subtitle: null,
            status,
            enabled: rule.enabled,
            onToggle: async (next) => {
              await Storage.toggleSite(domain, next);
              await loadState();
            },
          })
        );
      }
      els.limitsList.appendChild(sec);
    }
  }

  els.grantPermBtn.addEventListener('click', async () => {
    try {
      const granted = await api.permissions.request({ origins: ['http://*/*', 'https://*/*'] });
      if (granted) {
        await api.runtime.sendMessage({ type: 'INJECT_OPEN_TABS' });
        els.permBanner.classList.add('hidden');
      }
    } catch {
      // ignore
    }
  });

  els.masterToggle.addEventListener('change', async () => {
    await Storage.updateSettings({ enabled: els.masterToggle.checked });
    await loadState();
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

  loadState().catch(() => {});
})();
