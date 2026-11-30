(function (root) {
  'use strict';

  const Core = root.ScreenLimitCore;
  const Storage = root.ScreenLimitStorage;
  const api = typeof browser !== 'undefined' ? browser : chrome;

  const SYNC_FLUSH_INTERVAL_MS = 30000;
  const LOCAL_SAVE_INTERVAL_MS = 5000;
  const TICK_INTERVAL_MS = 1000;
  const ALARM_NAME = 'screen-limit-housekeeping';

  let state = null;
  let activeTab = null; // { id, url, domain }
  let windowFocused = true;
  let lastTickAt = Date.now();
  let lastLocalSaveAt = 0;
  let lastSyncFlushAt = 0;
  let dirtyLocal = false;
  let dirtySync = false;
  let tickTimer = null;

  const tabPorts = new Map();

  async function ensureState(forceRefresh = false) {
    if (!state || forceRefresh) {
      state = await Storage.getFullState();
    }
    const today = Core.getDateKey(new Date(), state.settings.resetHour);
    if (state.dateKey !== today) {
      state = await Storage.getFullState();
      dirtyLocal = false;
      dirtySync = false;
      broadcastToAllTabs();
    }
    return state;
  }

  function buildStatusForUrl(url) {
    if (!state || !url) {
      return { matched: false, settings: state ? state.settings : Core.DEFAULT_SETTINGS };
    }
    const effective = Core.computeEffectiveStatus(
      url,
      state.sites,
      state.groups,
      state.usageTotals,
      state.settings
    );
    if (!effective) {
      return { matched: false, settings: state.settings };
    }

    const { status, relatedDomains } = effective;
    const domainSet = new Set(status.isGroup ? relatedDomains : [status.domain]);

    const devicesContributing = state.usageByDevice
      .map((d) => {
        let secs = 0;
        for (const dom of domainSet) {
          secs += d.seconds[dom] || 0;
        }
        return {
          deviceId: d.deviceId,
          deviceName: d.deviceName,
          seconds: secs,
          isCurrent: d.deviceId === state.identity.deviceId,
        };
      })
      .filter((d) => d.seconds > 0);

    return {
      matched: true,
      status,
      settings: state.settings,
      devicesContributing,
      secondsUntilReset: Core.getSecondsUntilReset(new Date(), state.settings.resetHour),
    };
  }

  async function updateBadgeForTab(tabId, url) {
    if (typeof tabId !== 'number') return;
    try {
      if (!state) return;
      if (!state.settings.enabled) {
        await api.action.setBadgeText({ tabId, text: 'OFF' });
        await api.action.setBadgeBackgroundColor({ tabId, color: '#262626' });
        return;
      }

      const info = buildStatusForUrl(url);
      if (!info.matched || !info.status.isActive) {
        await api.action.setBadgeText({ tabId, text: '' });
        return;
      }

      const badgeText = info.status.isLocked
        ? '0'
        : Core.formatDuration(info.status.remainingSeconds, 'badge');
      let color = '#171717';
      if (info.status.urgency === 'locked' || info.status.urgency === 'critical') {
        color = '#dc2626';
      } else if (info.status.urgency === 'warning') {
        color = '#d97706';
      }

      await api.action.setBadgeText({ tabId, text: badgeText });
      await api.action.setBadgeBackgroundColor({ tabId, color });
    } catch {
      // Tab may have closed
    }
  }

  function pushStatusToTab(tabId, url) {
    const payload = Object.assign({ type: 'STATUS_UPDATE' }, buildStatusForUrl(url));
    const port = tabPorts.get(tabId);
    if (port) {
      try {
        port.postMessage(payload);
      } catch {
        tabPorts.delete(tabId);
      }
    } else {
      api.tabs.sendMessage(tabId, payload).catch(() => {});
    }
    updateBadgeForTab(tabId, url);
  }

  async function broadcastToAllTabs() {
    if (!state) return;
    try {
      const tabs = await api.tabs.query({});
      for (const tab of tabs) {
        if (tab.id != null && tab.url && /^https?:\/\//i.test(tab.url)) {
          pushStatusToTab(tab.id, tab.url);
        }
      }
    } catch {
      // ignore
    }
  }

  async function flushLocalIfNeeded(force = false) {
    if (!state || (!dirtyLocal && !force)) return;
    dirtyLocal = false;
    lastLocalSaveAt = Date.now();
    try {
      await Storage.saveLocalUsage(state.localUsage);
    } catch (err) {
      console.warn('[ScreenLimit] Failed to save local usage:', err);
    }
  }

  async function flushSyncIfNeeded(force = false) {
    if (!state || (!dirtySync && !force)) return;
    dirtySync = false;
    lastSyncFlushAt = Date.now();
    try {
      await Storage.flushLocalUsageToSync(state.identity, state.localUsage);
    } catch (err) {
      console.warn('[ScreenLimit] Failed to flush sync usage:', err);
    }
  }

  function matchTabDomain(url) {
    if (!state || !url) return null;
    const match = Core.matchSiteOrGroup(url, state.sites, state.groups);
    return match ? match.domain : null;
  }

  async function refreshActiveTab() {
    try {
      const win = await api.windows.getLastFocused();
      windowFocused = Boolean(win && win.focused);
      const tabs = await api.tabs.query({ active: true, lastFocusedWindow: true });
      const tab = tabs && tabs[0];
      if (tab && tab.id != null && tab.url) {
        activeTab = {
          id: tab.id,
          url: tab.url,
          domain: matchTabDomain(tab.url),
        };
        updateBadgeForTab(tab.id, tab.url);
      } else {
        activeTab = null;
      }
    } catch {
      activeTab = null;
    }
  }

  async function onTick() {
    const now = Date.now();
    const rawDeltaSec = Math.round((now - lastTickAt) / 1000);
    lastTickAt = now;

    const deltaSec = Math.max(0, Math.min(rawDeltaSec, 5));
    if (deltaSec === 0) return;

    await ensureState(false);

    if (!windowFocused || !activeTab || !activeTab.domain) {
      return;
    }

    const beforeEffective = Core.computeEffectiveStatus(
      activeTab.url,
      state.sites,
      state.groups,
      state.usageTotals,
      state.settings
    );

    if (!beforeEffective || !beforeEffective.status.isActive) {
      return;
    }

    const domain = beforeEffective.domain;
    const beforeStatus = beforeEffective.status;

    if (beforeStatus.isLocked) {
      // Already locked — avoid re-pushing every second (prevents overlay flicker)
      return;
    }

    const prevLocal = state.localUsage.seconds[domain] || 0;
    const currentTotalForDomain = state.usageTotals[domain] || 0;
    const increment = Math.min(deltaSec, beforeStatus.remainingSeconds);

    if (increment > 0) {
      state.localUsage.seconds[domain] = prevLocal + increment;
      state.localUsage.updatedAt = now;
      state.usageTotals[domain] = currentTotalForDomain + increment;

      let devEntry = state.usageByDevice.find((d) => d.deviceId === state.identity.deviceId);
      if (!devEntry) {
        devEntry = {
          deviceId: state.identity.deviceId,
          deviceName: state.identity.deviceName,
          updatedAt: now,
          seconds: {},
          totalSeconds: 0,
        };
        state.usageByDevice.unshift(devEntry);
      }
      devEntry.seconds[domain] = state.localUsage.seconds[domain];
      devEntry.updatedAt = now;
      devEntry.totalSeconds += increment;

      dirtyLocal = true;
      dirtySync = true;
    }

    const afterEffective = Core.computeEffectiveStatus(
      activeTab.url,
      state.sites,
      state.groups,
      state.usageTotals,
      state.settings
    );
    const afterStatus = afterEffective ? afterEffective.status : beforeStatus;
    const relatedSet = new Set(afterEffective ? afterEffective.relatedDomains : [domain]);

    // Broadcast updated countdown to active tab AND any other open tabs sharing this site/group
    pushStatusToTab(activeTab.id, activeTab.url);
    for (const [tabId, port] of tabPorts.entries()) {
      if (tabId !== activeTab.id && port._domain && relatedSet.has(port._domain)) {
        pushStatusToTab(tabId, port._url);
      }
    }

    if (afterStatus.isLocked && !beforeStatus.isLocked) {
      await flushLocalIfNeeded(true);
      await flushSyncIfNeeded(true);
      return;
    }

    if (now - lastLocalSaveAt >= LOCAL_SAVE_INTERVAL_MS) {
      await flushLocalIfNeeded(false);
    }
    if (now - lastSyncFlushAt >= SYNC_FLUSH_INTERVAL_MS) {
      await flushSyncIfNeeded(false);
    }
  }

  function startTickLoop() {
    if (tickTimer) return;
    lastTickAt = Date.now();
    tickTimer = setInterval(() => {
      onTick().catch((err) => console.warn('[ScreenLimit] Tick error:', err));
    }, TICK_INTERVAL_MS);
  }

  api.tabs.onActivated.addListener(async (activeInfo) => {
    await ensureState(false);
    if (dirtyLocal) await flushLocalIfNeeded(true);
    if (dirtySync) await flushSyncIfNeeded(true);
    try {
      const tab = await api.tabs.get(activeInfo.tabId);
      activeTab = tab && tab.url
        ? { id: tab.id, url: tab.url, domain: matchTabDomain(tab.url) }
        : null;
      if (activeTab) {
        pushStatusToTab(activeTab.id, activeTab.url);
      }
    } catch {
      activeTab = null;
    }
  });

  api.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (!changeInfo.url && changeInfo.status !== 'complete') return;
    await ensureState(false);
    const url = changeInfo.url || (tab && tab.url);
    if (!url) return;

    const domain = matchTabDomain(url);
    if (activeTab && activeTab.id === tabId) {
      const prevDomain = activeTab.domain;
      activeTab = { id: tabId, url, domain };
      if (prevDomain && prevDomain !== activeTab.domain && dirtySync) {
        await flushLocalIfNeeded(true);
        await flushSyncIfNeeded(true);
      }
    }

    const port = tabPorts.get(tabId);
    if (port) {
      port._domain = domain;
      port._url = url;
    }

    if (/^https?:\/\//i.test(url)) {
      pushStatusToTab(tabId, url);
    }
  });

  api.tabs.onRemoved.addListener(async (tabId) => {
    tabPorts.delete(tabId);
    if (activeTab && activeTab.id === tabId) {
      activeTab = null;
      if (dirtyLocal) await flushLocalIfNeeded(true);
      if (dirtySync) await flushSyncIfNeeded(true);
    }
  });

  api.windows.onFocusChanged.addListener(async (windowId) => {
    if (windowId === api.windows.WINDOW_ID_NONE) {
      windowFocused = false;
      if (dirtyLocal) await flushLocalIfNeeded(true);
      if (dirtySync) await flushSyncIfNeeded(true);
      return;
    }
    windowFocused = true;
    await ensureState(false);
    await refreshActiveTab();
  });

  api.storage.onChanged.addListener(async (changes, areaName) => {
    if (areaName !== 'sync') return;
    await ensureState(true);
    await refreshActiveTab();
    await broadcastToAllTabs();
  });

  api.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== ALARM_NAME) return;
    await ensureState(true);
    if (dirtyLocal) await flushLocalIfNeeded(true);
    if (dirtySync) await flushSyncIfNeeded(true);
    await refreshActiveTab();
    await broadcastToAllTabs();
  });

  api.runtime.onConnect.addListener((port) => {
    if (port.name !== 'screen-limit-page') return;
    const tabId = port.sender && port.sender.tab ? port.sender.tab.id : null;
    const url = port.sender && port.sender.tab ? port.sender.tab.url : null;
    if (tabId == null) return;

    ensureState(false).then(() => {
      port._domain = matchTabDomain(url);
      port._url = url;
      tabPorts.set(tabId, port);
      if (url) {
        pushStatusToTab(tabId, url);
      }
    });

    port.onDisconnect.addListener(() => {
      if (tabPorts.get(tabId) === port) {
        tabPorts.delete(tabId);
      }
    });
  });

  async function injectIntoOpenTabs() {
    if (!api.scripting || !api.scripting.executeScript) return;
    try {
      const tabs = await api.tabs.query({});
      for (const tab of tabs) {
        if (tab.id != null && tab.url && /^https?:\/\//i.test(tab.url)) {
          await api.scripting
            .executeScript({
              target: { tabId: tab.id },
              files: ['src/shared/core.js', 'src/content/content.js'],
            })
            .catch(() => {});
          pushStatusToTab(tab.id, tab.url);
        }
      }
    } catch {
      // ignore
    }
  }

  if (api.permissions && api.permissions.onAdded) {
    api.permissions.onAdded.addListener(() => {
      ensureState(false).then(() => injectIntoOpenTabs());
    });
  }

  api.runtime.onMessage.addListener((message, sender) => {
    if (!message || typeof message !== 'object') return;

    switch (message.type) {
      case 'INJECT_OPEN_TABS': {
        return ensureState(false).then(() => injectIntoOpenTabs());
      }

      case 'GET_PAGE_STATUS': {
        const url = (sender && sender.tab && sender.tab.url) || message.url;
        return ensureState(false).then(() => buildStatusForUrl(url));
      }

      case 'GET_FULL_STATE': {
        return ensureState(true).then((s) => ({
          dateKey: s.dateKey,
          identity: s.identity,
          settings: s.settings,
          sites: s.sites,
          groups: s.groups,
          usageTotals: s.usageTotals,
          usageByDevice: s.usageByDevice,
          secondsUntilReset: Core.getSecondsUntilReset(new Date(), s.settings.resetHour),
        }));
      }

      case 'SYNC_NOW': {
        return ensureState(false)
          .then(() => flushLocalIfNeeded(true))
          .then(() => flushSyncIfNeeded(true))
          .then(() => ensureState(true))
          .then((s) => {
            broadcastToAllTabs();
            return {
              dateKey: s.dateKey,
              identity: s.identity,
              settings: s.settings,
              sites: s.sites,
              groups: s.groups,
              usageTotals: s.usageTotals,
              usageByDevice: s.usageByDevice,
              secondsUntilReset: Core.getSecondsUntilReset(new Date(), s.settings.resetHour),
            };
          });
      }

      case 'RESET_SITE_USAGE': {
        return Storage.resetTodayUsageForSite(message.domain)
          .then(() => ensureState(true))
          .then((s) => {
            broadcastToAllTabs();
            return s;
          });
      }

      case 'RESET_GROUP_USAGE': {
        return ensureState(false)
          .then((s) => {
            const grp = s.groups && s.groups[message.groupId];
            if (!grp || !Array.isArray(grp.domains)) return;
            return Storage.resetTodayUsageForDomains(grp.domains);
          })
          .then(() => ensureState(true))
          .then((s) => {
            broadcastToAllTabs();
            return s;
          });
      }

      case 'OPEN_OPTIONS': {
        return api.runtime.openOptionsPage();
      }

      case 'CLOSE_THIS_TAB': {
        if (sender && sender.tab && sender.tab.id != null) {
          return api.tabs.remove(sender.tab.id);
        }
        return Promise.resolve();
      }

      default:
        return undefined;
    }
  });

  async function init() {
    await ensureState(true);
    await refreshActiveTab();
    startTickLoop();
    api.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  }

  init().catch((err) => console.error('[ScreenLimit] Init error:', err));
})(typeof globalThis !== 'undefined' ? globalThis : this);
