(function (root) {
  'use strict';

  const Core = root.ScreenLimitCore;
  const api = typeof browser !== 'undefined' ? browser : chrome;

  const LOCAL_DEVICE_KEY = 'local_device';
  const LOCAL_USAGE_KEY = 'local_usage';

  function generateId(prefix) {
    const rand = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    return prefix ? `${prefix}_${rand}` : rand;
  }

  function guessDeviceName() {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    let os = 'Firefox';
    if (/Macintosh|Mac OS X/i.test(ua)) os = 'Mac';
    else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/Linux/i.test(ua)) os = 'Linux';
    return `${os} Firefox`;
  }

  async function getDeviceIdentity() {
    const res = await api.storage.local.get(LOCAL_DEVICE_KEY);
    if (res && res[LOCAL_DEVICE_KEY] && res[LOCAL_DEVICE_KEY].deviceId) {
      return res[LOCAL_DEVICE_KEY];
    }
    const identity = {
      deviceId: generateId(''),
      deviceName: guessDeviceName(),
    };
    await api.storage.local.set({ [LOCAL_DEVICE_KEY]: identity });
    return identity;
  }

  async function setDeviceName(newName) {
    const identity = await getDeviceIdentity();
    const cleaned = String(newName || '').trim().slice(0, 32) || guessDeviceName();
    const updated = { deviceId: identity.deviceId, deviceName: cleaned };
    await api.storage.local.set({ [LOCAL_DEVICE_KEY]: updated });

    const localUsage = await getLocalUsage();
    const syncKey = Core.usageKeyForDevice(identity.deviceId);
    await api.storage.sync.set({
      [syncKey]: {
        date: localUsage.date,
        deviceName: cleaned,
        seconds: localUsage.seconds,
        updatedAt: Date.now(),
      },
    });
    return updated;
  }

  async function getLocalUsage(resetHour) {
    const today = Core.getDateKey(new Date(), resetHour);
    const res = await api.storage.local.get(LOCAL_USAGE_KEY);
    const existing = res && res[LOCAL_USAGE_KEY];
    if (existing && existing.date === today && existing.seconds && typeof existing.seconds === 'object') {
      return existing;
    }
    const fresh = { date: today, seconds: {}, updatedAt: Date.now() };
    await api.storage.local.set({ [LOCAL_USAGE_KEY]: fresh });
    return fresh;
  }

  async function saveLocalUsage(localUsage) {
    await api.storage.local.set({ [LOCAL_USAGE_KEY]: localUsage });
  }

  async function getSyncAll() {
    try {
      return (await api.storage.sync.get(null)) || {};
    } catch (err) {
      console.warn('[ScreenLimit] storage.sync.get failed:', err);
      return {};
    }
  }

  /**
   * Seed default sites & Social Media group once on fresh install.
   */
  async function ensureSeeded(syncData) {
    if (syncData.seeded === true) return syncData;
    const hasExistingSites = syncData.sites && Object.keys(syncData.sites).length > 0;
    const hasExistingGroups = syncData.groups && Object.keys(syncData.groups).length > 0;

    if (hasExistingSites || hasExistingGroups) {
      await api.storage.sync.set({ seeded: true });
      return Object.assign({}, syncData, { seeded: true });
    }

    const defaults = {
      seeded: true,
      settings: Core.mergeSettings(syncData.settings),
      sites: Core.createDefaultSites(),
      groups: Core.createDefaultGroups(),
    };
    await api.storage.sync.set(defaults);
    return Object.assign({}, syncData, defaults);
  }

  async function getFullState() {
    const [identity, rawSync] = await Promise.all([
      getDeviceIdentity(),
      getSyncAll(),
    ]);

    const syncData = await ensureSeeded(rawSync);
    let settings = Core.mergeSettings(syncData.settings);

    // One-time v2 migration: default to top-right placement & 4:00 AM reset
    if (!syncData.settings || (Number(syncData.settings.settingsVersion) || 1) < 2) {
      settings = Core.mergeSettings(
        Object.assign({}, syncData.settings, {
          widgetPosition: 'top-right',
          resetHour: Core.DEFAULT_SETTINGS.resetHour,
          settingsVersion: 2,
        })
      );
      api.storage.sync.set({ settings }).catch(() => {});
    }

    const today = Core.getDateKey(new Date(), settings.resetHour);
    const localUsage = await getLocalUsage(settings.resetHour);
    const sites = syncData.sites && typeof syncData.sites === 'object' ? syncData.sites : {};
    const groups = syncData.groups && typeof syncData.groups === 'object' ? syncData.groups : {};

    const agg = Core.aggregateUsage(syncData, today, {
      deviceId: identity.deviceId,
      deviceName: identity.deviceName,
      date: localUsage.date,
      seconds: localUsage.seconds,
      updatedAt: localUsage.updatedAt,
    });

    if (agg.staleKeys.length > 0) {
      api.storage.sync.remove(agg.staleKeys).catch(() => {});
    }

    return {
      dateKey: today,
      identity,
      settings,
      sites,
      groups,
      usageTotals: agg.totals,
      usageByDevice: agg.byDevice,
      localUsage,
    };
  }

  async function updateSettings(partial) {
    const syncData = await api.storage.sync.get('settings');
    const next = Core.mergeSettings(Object.assign({}, syncData.settings, partial));
    await api.storage.sync.set({ settings: next });
    return next;
  }

  async function upsertSite(rawDomain, limitMinutes, enabled = true) {
    const domain = Core.normalizeDomain(rawDomain);
    if (!domain) {
      throw new Error('Please enter a valid website domain (e.g. youtube.com).');
    }
    const mins = Math.max(1, Math.min(1440, Math.round(Number(limitMinutes) || 0)));
    const syncData = await api.storage.sync.get('sites');
    const sites = Object.assign({}, syncData.sites || {});
    const existing = sites[domain];
    sites[domain] = {
      limitSeconds: mins * 60,
      enabled: enabled !== false,
      addedAt: existing && existing.addedAt ? existing.addedAt : Date.now(),
    };
    await api.storage.sync.set({ sites, seeded: true });
    return { domain, rule: sites[domain], sites };
  }

  async function removeSite(domain) {
    const syncData = await api.storage.sync.get('sites');
    const sites = Object.assign({}, syncData.sites || {});
    delete sites[domain];
    await api.storage.sync.set({ sites });
    return sites;
  }

  async function toggleSite(domain, enabled) {
    const syncData = await api.storage.sync.get('sites');
    const sites = Object.assign({}, syncData.sites || {});
    if (!sites[domain]) return sites;
    sites[domain] = Object.assign({}, sites[domain], { enabled: Boolean(enabled) });
    await api.storage.sync.set({ sites });
    return sites;
  }

  function parseDomainList(input) {
    const rawList = Array.isArray(input)
      ? input
      : String(input || '').split(/[\s,;]+/);
    const seen = new Set();
    const cleaned = [];
    for (const item of rawList) {
      const dom = Core.normalizeDomain(item);
      if (dom && !seen.has(dom)) {
        seen.add(dom);
        cleaned.push(dom);
      }
    }
    return cleaned;
  }

  async function upsertGroup({ id, name, limitMinutes, domains, enabled = true }) {
    const cleanName = String(name || '').trim().slice(0, 40);
    if (!cleanName) {
      throw new Error('Please enter a group name (e.g. Social Media).');
    }
    const cleanDomains = parseDomainList(domains);
    if (cleanDomains.length === 0) {
      throw new Error('Please add at least one valid website domain to the group.');
    }
    const mins = Math.max(1, Math.min(1440, Math.round(Number(limitMinutes) || 0)));
    const syncData = await api.storage.sync.get('groups');
    const groups = Object.assign({}, syncData.groups || {});
    const groupId = id && groups[id] ? id : (id || generateId('grp'));
    const existing = groups[groupId];

    groups[groupId] = {
      id: groupId,
      name: cleanName,
      limitSeconds: mins * 60,
      domains: cleanDomains,
      enabled: enabled !== false,
      createdAt: existing && existing.createdAt ? existing.createdAt : Date.now(),
    };

    await api.storage.sync.set({ groups, seeded: true });
    return { groupId, group: groups[groupId], groups };
  }

  async function addDomainToGroup(groupId, rawDomain) {
    const domain = Core.normalizeDomain(rawDomain);
    if (!domain) {
      throw new Error('Please enter a valid website domain.');
    }
    const syncData = await api.storage.sync.get('groups');
    const groups = Object.assign({}, syncData.groups || {});
    const group = groups[groupId];
    if (!group) throw new Error('Group not found.');

    const nextDomains = Array.from(new Set([...(group.domains || []), domain]));
    groups[groupId] = Object.assign({}, group, { domains: nextDomains });
    await api.storage.sync.set({ groups });
    return groups[groupId];
  }

  async function removeDomainFromGroup(groupId, domain) {
    const syncData = await api.storage.sync.get('groups');
    const groups = Object.assign({}, syncData.groups || {});
    const group = groups[groupId];
    if (!group) return null;

    groups[groupId] = Object.assign({}, group, {
      domains: (group.domains || []).filter((d) => d !== domain),
    });
    await api.storage.sync.set({ groups });
    return groups[groupId];
  }

  async function setGroupLimit(groupId, limitMinutes) {
    const mins = Math.max(1, Math.min(1440, Math.round(Number(limitMinutes) || 0)));
    const syncData = await api.storage.sync.get('groups');
    const groups = Object.assign({}, syncData.groups || {});
    const group = groups[groupId];
    if (!group) throw new Error('Group not found.');
    groups[groupId] = Object.assign({}, group, { limitSeconds: mins * 60 });
    await api.storage.sync.set({ groups });
    return groups[groupId];
  }

  async function removeGroup(groupId) {
    const syncData = await api.storage.sync.get('groups');
    const groups = Object.assign({}, syncData.groups || {});
    delete groups[groupId];
    await api.storage.sync.set({ groups });
    return groups;
  }

  async function toggleGroup(groupId, enabled) {
    const syncData = await api.storage.sync.get('groups');
    const groups = Object.assign({}, syncData.groups || {});
    if (!groups[groupId]) return groups;
    groups[groupId] = Object.assign({}, groups[groupId], { enabled: Boolean(enabled) });
    await api.storage.sync.set({ groups });
    return groups;
  }

  async function flushLocalUsageToSync(identity, localUsage) {
    const id = identity || (await getDeviceIdentity());
    const usage = localUsage || (await getLocalUsage());
    const key = Core.usageKeyForDevice(id.deviceId);
    const payload = {
      date: usage.date,
      deviceName: id.deviceName,
      seconds: usage.seconds,
      updatedAt: Date.now(),
    };
    await api.storage.sync.set({ [key]: payload });
    return payload;
  }

  async function resetTodayUsageForDomains(domains) {
    const targetDomains = Array.isArray(domains) ? domains : [domains];
    const [identity, syncData] = await Promise.all([
      getDeviceIdentity(),
      getSyncAll(),
    ]);
    const settings = Core.mergeSettings(syncData.settings);
    const today = Core.getDateKey(new Date(), settings.resetHour);
    const localUsage = await getLocalUsage(settings.resetHour);

    let localChanged = false;
    for (const domain of targetDomains) {
      if (localUsage.seconds && Object.prototype.hasOwnProperty.call(localUsage.seconds, domain)) {
        delete localUsage.seconds[domain];
        localChanged = true;
      }
    }
    if (localChanged) {
      localUsage.updatedAt = Date.now();
      await saveLocalUsage(localUsage);
    }

    const updates = {};
    for (const [key, val] of Object.entries(syncData)) {
      if (!key.startsWith(Core.USAGE_KEY_PREFIX)) continue;
      if (!val || val.date !== today || !val.seconds) continue;
      let changed = false;
      const nextSeconds = Object.assign({}, val.seconds);
      for (const domain of targetDomains) {
        if (Object.prototype.hasOwnProperty.call(nextSeconds, domain)) {
          delete nextSeconds[domain];
          changed = true;
        }
      }
      if (changed) {
        updates[key] = Object.assign({}, val, {
          seconds: nextSeconds,
          updatedAt: Date.now(),
        });
      }
    }

    const ownKey = Core.usageKeyForDevice(identity.deviceId);
    if (!updates[ownKey]) {
      updates[ownKey] = {
        date: localUsage.date,
        deviceName: identity.deviceName,
        seconds: localUsage.seconds,
        updatedAt: Date.now(),
      };
    }

    await api.storage.sync.set(updates);
  }

  root.ScreenLimitStorage = {
    getDeviceIdentity,
    setDeviceName,
    getLocalUsage,
    saveLocalUsage,
    getFullState,
    updateSettings,
    upsertSite,
    removeSite,
    toggleSite,
    parseDomainList,
    upsertGroup,
    addDomainToGroup,
    removeDomainFromGroup,
    setGroupLimit,
    removeGroup,
    toggleGroup,
    flushLocalUsageToSync,
    resetTodayUsageForSite: (domain) => resetTodayUsageForDomains([domain]),
    resetTodayUsageForDomains,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
