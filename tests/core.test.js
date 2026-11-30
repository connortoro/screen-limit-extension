'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../src/shared/core.js');

test('normalizeDomain handles URLs, www prefixes, paths, and invalid inputs', () => {
  assert.equal(Core.normalizeDomain('https://www.YouTube.com/watch?v=abc'), 'youtube.com');
  assert.equal(Core.normalizeDomain('www.reddit.com/r/firefox'), 'reddit.com');
  assert.equal(Core.normalizeDomain('X.COM'), 'x.com');
  assert.equal(Core.normalizeDomain('old.reddit.com'), 'old.reddit.com');
  assert.equal(Core.normalizeDomain('about:debugging'), null);
  assert.equal(Core.normalizeDomain('moz-extension://1234/popup.html'), null);
  assert.equal(Core.normalizeDomain('notadomain'), null);
  assert.equal(Core.normalizeDomain(''), null);
});

test('matchSiteRule matches exact and parent domains with specificity', () => {
  const sites = {
    'reddit.com': { limitSeconds: 1800, enabled: true },
    'old.reddit.com': { limitSeconds: 600, enabled: true },
  };
  assert.equal(Core.matchSiteRule('https://www.reddit.com/r/all', sites).domain, 'reddit.com');
  assert.equal(Core.matchSiteRule('https://old.reddit.com/r/all', sites).domain, 'old.reddit.com');
  assert.equal(Core.matchSiteRule('https://np.reddit.com/r/all', sites).domain, 'reddit.com');
  assert.equal(Core.matchSiteRule('https://example.com', sites), null);
});

test('default sites and Social Media group are seeded properly', () => {
  const sites = Core.createDefaultSites();
  const groups = Core.createDefaultGroups();

  assert.ok(sites['youtube.com']);
  assert.equal(sites['youtube.com'].limitSeconds, 45 * 60);

  const social = groups.grp_social;
  assert.ok(social);
  assert.equal(social.name, 'Social Media');
  assert.equal(social.limitSeconds, 60 * 60);
  assert.ok(social.domains.includes('instagram.com'));
  assert.ok(social.domains.includes('x.com'));
  assert.ok(social.domains.includes('reddit.com'));
});

test('computeEffectiveStatus aggregates group usage and picks strictest active limit', () => {
  const sites = {
    'youtube.com': { limitSeconds: 2700, enabled: true },
    'reddit.com': { limitSeconds: 1200, enabled: true }, // 20m individual
  };
  const groups = {
    grp_social: {
      id: 'grp_social',
      name: 'Social Media',
      limitSeconds: 3600, // 60m shared
      domains: ['instagram.com', 'x.com', 'reddit.com'],
      enabled: true,
    },
  };

  // Case 1: instagram.com only in Social Media group (25m on x + 20m on instagram = 45m used -> 15m left)
  const usage1 = { 'x.com': 1500, 'instagram.com': 1200 };
  const eff1 = Core.computeEffectiveStatus('https://www.instagram.com/reels', sites, groups, usage1, { enabled: true });
  assert.equal(eff1.domain, 'instagram.com');
  assert.equal(eff1.status.isGroup, true);
  assert.equal(eff1.status.groupName, 'Social Media');
  assert.equal(eff1.status.usedSeconds, 2700);
  assert.equal(eff1.status.remainingSeconds, 900);
  assert.equal(eff1.status.isLocked, false);

  // Case 2: reddit.com has BOTH 20m individual (10m used -> 10m left) AND 60m group (55m used -> 5m left)
  // Group is stricter (5m left < 10m left), so group binds!
  const usage2 = { 'x.com': 2700, 'reddit.com': 600 };
  const eff2 = Core.computeEffectiveStatus('https://old.reddit.com', sites, groups, usage2, { enabled: true });
  assert.equal(eff2.status.isGroup, true);
  assert.equal(eff2.status.remainingSeconds, 300);

  // Case 3: Master switch off unlocks even when usage >= limit
  const usage3 = { 'x.com': 4000 };
  const eff3 = Core.computeEffectiveStatus('https://x.com/home', sites, groups, usage3, { enabled: false });
  assert.equal(eff3.status.isActive, false);
  assert.equal(eff3.status.isLocked, false);
});

test('aggregateUsage sums per-device G-Counter buckets without overwriting and flags stale days', () => {
  const today = '2026-11-29';
  const syncData = {
    usage_devA: {
      date: today,
      deviceName: 'MacBook',
      updatedAt: 2000,
      seconds: { 'youtube.com': 600, 'x.com': 300 },
    },
    usage_devB: {
      date: today,
      deviceName: 'Desktop',
      updatedAt: 3000,
      seconds: { 'youtube.com': 400, 'reddit.com': 500 },
    },
    usage_oldDev: {
      date: '2026-11-28',
      deviceName: 'Old Day',
      updatedAt: 1000,
      seconds: { 'youtube.com': 9999 },
    },
  };

  // Local overlay for devA has 50 more unsynced seconds on youtube.com
  const localOverlay = {
    deviceId: 'devA',
    deviceName: 'MacBook',
    date: today,
    updatedAt: 4000,
    seconds: { 'youtube.com': 650, 'x.com': 300 },
  };

  const agg = Core.aggregateUsage(syncData, today, localOverlay);
  assert.equal(agg.totals['youtube.com'], 1050);
  assert.equal(agg.totals['x.com'], 300);
  assert.equal(agg.totals['reddit.com'], 500);
  assert.equal(agg.byDevice.length, 2);
  assert.deepEqual(agg.staleKeys, ['usage_oldDev']);
});

test('formatDuration formats compact, clock, badge, and short strings cleanly', () => {
  assert.equal(Core.formatDuration(45, 'compact'), '45s');
  assert.equal(Core.formatDuration(155, 'compact'), '2:35');
  assert.equal(Core.formatDuration(1500, 'compact'), '25m');
  assert.equal(Core.formatDuration(5400, 'compact'), '1h30m');
  assert.equal(Core.formatDuration(3661, 'clock'), '1:01:01');
  assert.equal(Core.formatDuration(125, 'clock'), '2:05');
  assert.equal(Core.formatDuration(0, 'badge'), '0');
});

test('getDateKey and getSecondsUntilReset honor 4:00 AM daily reset', () => {
  assert.equal(Core.DEFAULT_SETTINGS.resetHour, 4);
  assert.equal(Core.DEFAULT_SETTINGS.widgetPosition, 'top-right');

  // 11:55 PM on Nov 29 -> belongs to Nov 29
  const lateNight = new Date(2026, 10, 29, 23, 55, 0);
  assert.equal(Core.getDateKey(lateNight, 4), '2026-11-29');

  // 1:30 AM on Nov 30 -> still belongs to Nov 29 (before 4 AM reset)
  const afterMidnight = new Date(2026, 10, 30, 1, 30, 0);
  assert.equal(Core.getDateKey(afterMidnight, 4), '2026-11-29');
  assert.equal(Core.getSecondsUntilReset(afterMidnight, 4), 2.5 * 3600);

  // 3:59 AM on Nov 30 -> still belongs to Nov 29
  const justBeforeReset = new Date(2026, 10, 30, 3, 59, 0);
  assert.equal(Core.getDateKey(justBeforeReset, 4), '2026-11-29');
  assert.equal(Core.getSecondsUntilReset(justBeforeReset, 4), 60);

  // 4:00 AM on Nov 30 -> rolls over to Nov 30
  const atReset = new Date(2026, 10, 30, 4, 0, 0);
  assert.equal(Core.getDateKey(atReset, 4), '2026-11-30');
  assert.equal(Core.getSecondsUntilReset(atReset, 4), 24 * 3600);

  assert.equal(Core.formatResetHour(4), '4:00 AM');
  assert.equal(Core.formatResetHour(0), '12:00 AM');
});
