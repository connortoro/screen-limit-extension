(function (root) {
  'use strict';

  const USAGE_KEY_PREFIX = 'usage_';

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    widgetStyle: 'wheel', // 'wheel' | 'hud' | 'pill' | 'bar' | 'hidden'
    widgetPosition: 'top-right', // 'top-right' | 'bottom-right' | 'top-left' | 'bottom-left'
    widgetSize: 'medium', // 'compact' | 'medium' | 'large'
    widgetOpacity: 0.94,
    showExactTime: true,
    blurStrength: 18,
    resetHour: 4, // 0-23 local hour (4 = 4:00 AM)
    settingsVersion: 2,
  });

  function createDefaultSites() {
    const now = Date.now();
    return {
      'youtube.com': {
        limitSeconds: 45 * 60,
        enabled: true,
        addedAt: now,
      },
    };
  }

  function createDefaultGroups() {
    const now = Date.now();
    return {
      'grp_social': {
        id: 'grp_social',
        name: 'Social Media',
        limitSeconds: 60 * 60,
        domains: ['instagram.com', 'x.com', 'twitter.com', 'reddit.com', 'tiktok.com'],
        enabled: true,
        createdAt: now,
      },
    };
  }

  function mergeSettings(raw) {
    return Object.assign({}, DEFAULT_SETTINGS, raw && typeof raw === 'object' ? raw : {});
  }

  /**
   * Normalize a user-entered domain or URL into a canonical lowercase hostname
   * without a leading "www.". Returns null for non-web or invalid inputs.
   */
  function normalizeDomain(input) {
    if (typeof input !== 'string') return null;
    let trimmed = input.trim().toLowerCase();
    if (!trimmed) return null;

    if (/^(about|chrome|moz-extension|file|data|javascript|view-source):/i.test(trimmed)) {
      return null;
    }

    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
      trimmed = 'https://' + trimmed;
    }

    let hostname;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      hostname = parsed.hostname.toLowerCase();
    } catch {
      return null;
    }

    hostname = hostname.replace(/\.+$/, '').replace(/^www\./, '');

    if (!hostname || !hostname.includes('.')) return null;
    if (!/^[a-z0-9.-]+$/.test(hostname)) return null;
    if (hostname.startsWith('.') || hostname.startsWith('-') || hostname.includes('..')) {
      return null;
    }

    return hostname;
  }

  /**
   * Returns true if `host` equals `ruleDomain` or is a subdomain of `ruleDomain`.
   */
  function domainMatches(host, ruleDomain) {
    if (!host || !ruleDomain) return false;
    return host === ruleDomain || host.endsWith('.' + ruleDomain);
  }

  /**
   * Find the most specific matching individual site rule for a hostname or URL.
   */
  function matchSiteRule(urlOrHost, sites) {
    if (!sites || typeof sites !== 'object') return null;
    const host = normalizeDomain(urlOrHost);
    if (!host) return null;

    const parts = host.split('.');
    for (let i = 0; i < parts.length - 1; i++) {
      const candidate = parts.slice(i).join('.');
      if (Object.prototype.hasOwnProperty.call(sites, candidate)) {
        return { domain: candidate, rule: sites[candidate] };
      }
    }
    return null;
  }

  /**
   * Match a URL/host against both individual sites AND site groups.
   * Returns { domain, siteRule, matchingGroups } or null if nothing matches.
   */
  function matchSiteOrGroup(urlOrHost, sites, groups) {
    const host = normalizeDomain(urlOrHost);
    if (!host) return null;

    const siteMatch = matchSiteRule(host, sites);
    const matchingGroups = [];
    let bestGroupDomain = null;

    if (groups && typeof groups === 'object') {
      for (const group of Object.values(groups)) {
        if (!group || !Array.isArray(group.domains)) continue;
        // Find most specific matching domain inside this group
        let matchedInGroup = null;
        for (const rawDom of group.domains) {
          const dom = normalizeDomain(rawDom);
          if (dom && domainMatches(host, dom)) {
            if (!matchedInGroup || dom.length > matchedInGroup.length) {
              matchedInGroup = dom;
            }
          }
        }
        if (matchedInGroup) {
          matchingGroups.push({ group, matchedDomain: matchedInGroup });
          if (!bestGroupDomain || matchedInGroup.length > bestGroupDomain.length) {
            bestGroupDomain = matchedInGroup;
          }
        }
      }
    }

    if (!siteMatch && matchingGroups.length === 0) {
      return null;
    }

    const trackedDomain = siteMatch ? siteMatch.domain : bestGroupDomain;
    return {
      domain: trackedDomain,
      siteRule: siteMatch ? siteMatch.rule : null,
      matchingGroups,
    };
  }

  function normalizeResetHour(resetHour) {
    const n = Math.floor(Number(resetHour));
    if (!Number.isFinite(n)) return DEFAULT_SETTINGS.resetHour;
    return ((n % 24) + 24) % 24;
  }

  /**
   * Logical day key YYYY-MM-DD shifted by resetHour (default 4:00 AM).
   * Times between 00:00 and 03:59 count toward the previous calendar day.
   */
  function getDateKey(date, resetHour = DEFAULT_SETTINGS.resetHour) {
    const d = date instanceof Date ? new Date(date.getTime()) : new Date();
    const hr = normalizeResetHour(resetHour);
    d.setHours(d.getHours() - hr);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function getSecondsUntilReset(now, resetHour = DEFAULT_SETTINGS.resetHour) {
    const d = now instanceof Date ? now : new Date();
    const hr = normalizeResetHour(resetHour);
    const nextReset = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hr, 0, 0, 0);
    if (d.getTime() >= nextReset.getTime()) {
      nextReset.setDate(nextReset.getDate() + 1);
    }
    return Math.max(0, Math.ceil((nextReset.getTime() - d.getTime()) / 1000));
  }

  function formatResetHour(resetHour = DEFAULT_SETTINGS.resetHour) {
    const hr = normalizeResetHour(resetHour);
    if (hr === 0) return '12:00 AM';
    if (hr < 12) return `${hr}:00 AM`;
    if (hr === 12) return '12:00 PM';
    return `${hr - 12}:00 PM`;
  }

  function usageKeyForDevice(deviceId) {
    return USAGE_KEY_PREFIX + deviceId;
  }

  function aggregateUsage(syncData, dateKey, localOverlay) {
    const totals = {};
    const byDeviceMap = new Map();
    const staleKeys = [];

    if (syncData && typeof syncData === 'object') {
      for (const [key, value] of Object.entries(syncData)) {
        if (!key.startsWith(USAGE_KEY_PREFIX)) continue;
        if (!value || typeof value !== 'object') {
          staleKeys.push(key);
          continue;
        }
        if (value.date !== dateKey) {
          staleKeys.push(key);
          continue;
        }
        const deviceId = key.slice(USAGE_KEY_PREFIX.length);
        const secondsMap = {};
        if (value.seconds && typeof value.seconds === 'object') {
          for (const [domain, secs] of Object.entries(value.seconds)) {
            const n = Number(secs);
            if (Number.isFinite(n) && n > 0) {
              secondsMap[domain] = Math.floor(n);
            }
          }
        }
        byDeviceMap.set(deviceId, {
          deviceId,
          deviceName: typeof value.deviceName === 'string' && value.deviceName.trim()
            ? value.deviceName.trim()
            : 'Firefox Device',
          updatedAt: Number(value.updatedAt) || 0,
          seconds: secondsMap,
        });
      }
    }

    if (localOverlay && localOverlay.deviceId && localOverlay.date === dateKey) {
      const existing = byDeviceMap.get(localOverlay.deviceId);
      const mergedSeconds = Object.assign({}, existing ? existing.seconds : {});
      if (localOverlay.seconds && typeof localOverlay.seconds === 'object') {
        for (const [domain, secs] of Object.entries(localOverlay.seconds)) {
          const n = Math.floor(Number(secs) || 0);
          if (n > 0) {
            mergedSeconds[domain] = Math.max(mergedSeconds[domain] || 0, n);
          }
        }
      }
      byDeviceMap.set(localOverlay.deviceId, {
        deviceId: localOverlay.deviceId,
        deviceName: localOverlay.deviceName || (existing && existing.deviceName) || 'This Device',
        updatedAt: Math.max(Number(localOverlay.updatedAt) || 0, existing ? existing.updatedAt : 0),
        seconds: mergedSeconds,
      });
    }

    const byDevice = [];
    for (const entry of byDeviceMap.values()) {
      let deviceTotal = 0;
      for (const [domain, secs] of Object.entries(entry.seconds)) {
        totals[domain] = (totals[domain] || 0) + secs;
        deviceTotal += secs;
      }
      byDevice.push({
        deviceId: entry.deviceId,
        deviceName: entry.deviceName,
        updatedAt: entry.updatedAt,
        seconds: entry.seconds,
        totalSeconds: deviceTotal,
      });
    }

    byDevice.sort((a, b) => b.updatedAt - a.updatedAt);

    return { totals, byDevice, staleKeys };
  }

  function computeGroupUsage(group, usageTotals) {
    if (!group || !Array.isArray(group.domains) || !usageTotals) return 0;
    const seen = new Set();
    let total = 0;
    for (const rawDom of group.domains) {
      const dom = normalizeDomain(rawDom);
      if (!dom || seen.has(dom)) continue;
      seen.add(dom);
      total += Math.floor(Number(usageTotals[dom]) || 0);
    }
    return total;
  }

  function computeSiteStatus(domain, rule, usedSeconds, settings, groupMeta) {
    const mergedSettings = mergeSettings(settings);
    const limitSeconds = Math.max(60, Math.floor(Number(rule && rule.limitSeconds) || 0));
    const used = Math.max(0, Math.floor(Number(usedSeconds) || 0));
    const remainingSeconds = Math.max(0, limitSeconds - used);
    const ratioUsed = Math.min(1, used / limitSeconds);
    const ratioRemaining = Math.max(0, 1 - ratioUsed);
    const isActive = Boolean(mergedSettings.enabled && rule && rule.enabled !== false);
    const isLocked = isActive && used >= limitSeconds;

    let urgency = 'normal';
    if (isLocked) {
      urgency = 'locked';
    } else if (remainingSeconds <= 60 || ratioRemaining <= 0.1) {
      urgency = 'critical';
    } else if (remainingSeconds <= 300 || ratioRemaining <= 0.25) {
      urgency = 'warning';
    }

    const isGroup = Boolean(groupMeta && groupMeta.id);

    return {
      domain,
      label: isGroup ? groupMeta.name : domain,
      isGroup,
      groupId: isGroup ? groupMeta.id : null,
      groupName: isGroup ? groupMeta.name : null,
      limitSeconds,
      usedSeconds: used,
      remainingSeconds,
      ratioUsed,
      ratioRemaining,
      isActive,
      isLocked,
      urgency,
    };
  }

  /**
   * Evaluate all active limits (individual site + matching groups) for a URL and
   * return the strictest active constraint (smallest remaining time).
   */
  function computeEffectiveStatus(urlOrHost, sites, groups, usageTotals, settings) {
    const match = matchSiteOrGroup(urlOrHost, sites, groups);
    if (!match) return null;

    const candidates = [];

    if (match.siteRule) {
      const siteUsed = (usageTotals && usageTotals[match.domain]) || 0;
      candidates.push(computeSiteStatus(match.domain, match.siteRule, siteUsed, settings, null));
    }

    for (const { group } of match.matchingGroups) {
      const groupUsed = computeGroupUsage(group, usageTotals);
      candidates.push(
        computeSiteStatus(match.domain, group, groupUsed, settings, {
          id: group.id,
          name: group.name,
        })
      );
    }

    if (candidates.length === 0) return null;

    // Prefer active rules; among active rules, pick the one with least remaining time
    const activeCandidates = candidates.filter((c) => c.isActive);
    const pool = activeCandidates.length > 0 ? activeCandidates : candidates;

    pool.sort((a, b) => {
      if (a.isLocked !== b.isLocked) return a.isLocked ? -1 : 1;
      return a.remainingSeconds - b.remainingSeconds;
    });

    const binding = pool[0];
    const relatedDomains = new Set([match.domain]);
    for (const { group } of match.matchingGroups) {
      if (Array.isArray(group.domains)) {
        for (const d of group.domains) {
          const norm = normalizeDomain(d);
          if (norm) relatedDomains.add(norm);
        }
      }
    }

    return {
      domain: match.domain,
      status: binding,
      allConstraints: candidates,
      relatedDomains: Array.from(relatedDomains),
    };
  }

  function formatDuration(totalSeconds, style = 'short') {
    const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(secs / 3600);
    const mins = Math.floor((secs % 3600) / 60);
    const remSecs = secs % 60;

    if (style === 'clock') {
      if (hours > 0) {
        return `${hours}:${String(mins).padStart(2, '0')}:${String(remSecs).padStart(2, '0')}`;
      }
      return `${mins}:${String(remSecs).padStart(2, '0')}`;
    }

    if (style === 'compact') {
      if (secs === 0) return '0s';
      if (hours >= 1) {
        return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
      }
      if (mins >= 10) {
        return `${mins}m`;
      }
      if (mins >= 1) {
        return `${mins}:${String(remSecs).padStart(2, '0')}`;
      }
      return `${remSecs}s`;
    }

    if (style === 'badge') {
      if (secs === 0) return '0';
      if (hours >= 1) return `${hours}h`;
      if (mins >= 1) return `${mins}m`;
      return `${remSecs}s`;
    }

    if (hours > 0) {
      return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    }
    if (mins > 0) {
      return remSecs > 0 && mins < 5 ? `${mins}m ${remSecs}s` : `${mins}m`;
    }
    return `${remSecs}s`;
  }

  const Core = {
    USAGE_KEY_PREFIX,
    DEFAULT_SETTINGS,
    createDefaultSites,
    createDefaultGroups,
    mergeSettings,
    normalizeDomain,
    domainMatches,
    matchSiteRule,
    matchSiteOrGroup,
    normalizeResetHour,
    getDateKey,
    getSecondsUntilReset,
    getSecondsUntilMidnight: getSecondsUntilReset,
    formatResetHour,
    usageKeyForDevice,
    aggregateUsage,
    computeGroupUsage,
    computeSiteStatus,
    computeEffectiveStatus,
    formatDuration,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Core;
  }
  root.ScreenLimitCore = Core;
})(typeof globalThis !== 'undefined' ? globalThis : this);
