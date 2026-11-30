(function (root) {
  'use strict';

  if (root.__SCREEN_LIMIT_LOADED__) return;
  root.__SCREEN_LIMIT_LOADED__ = true;

  // In Firefox content scripts, globalThis is the sandbox global (not window),
  // so core.js attaches ScreenLimitCore to globalThis.
  const Core = root.ScreenLimitCore || window.ScreenLimitCore;
  const api = typeof browser !== 'undefined' ? browser : chrome;

  if (!Core || !api || !api.runtime) return;

  const HOST_ID = 'screen-limit-extension-root';
  const RING_RADIUS = 24;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const HUD_RADIUS = 18;
  const HUD_CIRCUMFERENCE = 2 * Math.PI * HUD_RADIUS;
  const MINI_RADIUS = 9;
  const MINI_CIRCUMFERENCE = 2 * Math.PI * MINI_RADIUS;

  let port = null;
  let hostEl = null;
  let shadow = null;
  let currentPayload = null;
  let isCollapsed = false;
  let customOffset = null;
  let mediaEnforcerTimer = null;
  let originalHtmlOverflow = null;
  let scrollLocked = false;

  const STYLES = `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      pointer-events: none;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      color: #f8fafc;
    }

    * {
      box-sizing: border-box;
    }

    /* ---------- Shared widget positioning ---------- */
    .sl-widget {
      position: fixed;
      pointer-events: auto;
      user-select: none;
      touch-action: none;
      transition: transform 0.18s ease, opacity 0.2s ease, box-shadow 0.2s ease;
      z-index: 10;
    }

    .sl-widget.dragging {
      transition: none;
      cursor: grabbing !important;
    }

    .sl-pos-top-right    { right: 18px; top: 18px; }
    .sl-pos-bottom-right { right: 18px; bottom: 18px; }
    .sl-pos-top-left     { left: 18px; top: 18px; }
    .sl-pos-bottom-left  { left: 18px; bottom: 18px; }

    /* ---------- Urgency colors ---------- */
    .sl-normal   { --sl-accent: #38bdf8; --sl-glow: rgba(56, 189, 248, 0.30); }
    .sl-warning  { --sl-accent: #f59e0b; --sl-glow: rgba(245, 158, 11, 0.38); }
    .sl-critical { --sl-accent: #ef4444; --sl-glow: rgba(239, 68, 68, 0.48); }

    /* ---------- Style 1: Radial Wheel ---------- */
    .sl-wheel {
      width: 84px;
      height: 84px;
      border-radius: 50%;
      background: rgba(15, 23, 42, 0.90);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border: 1.5px solid rgba(148, 163, 184, 0.24);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.42), 0 0 0 1px var(--sl-glow);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: grab;
    }

    .sl-wheel.sl-size-compact { width: 64px; height: 64px; }
    .sl-wheel.sl-size-large   { width: 104px; height: 104px; }

    .sl-wheel:hover {
      transform: scale(1.05);
      box-shadow: 0 12px 34px rgba(0, 0, 0, 0.52), 0 0 16px var(--sl-glow);
    }

    .sl-wheel.collapsed {
      width: 28px !important;
      height: 28px !important;
      background: rgba(15, 23, 42, 0.94);
    }

    .sl-wheel.collapsed .sl-wheel-svg,
    .sl-wheel.collapsed .sl-wheel-center {
      display: none;
    }

    .sl-wheel-dot {
      display: none;
      width: 11px;
      height: 11px;
      border-radius: 50%;
      background: var(--sl-accent);
      box-shadow: 0 0 10px var(--sl-accent);
    }

    .sl-wheel.collapsed .sl-wheel-dot {
      display: block;
    }

    .sl-wheel-svg {
      width: 90%;
      height: 90%;
      transform: rotate(-90deg);
    }

    .sl-ring-bg {
      fill: none;
      stroke: rgba(148, 163, 184, 0.22);
      stroke-width: 4.8;
    }

    .sl-ring-fg {
      fill: none;
      stroke: var(--sl-accent);
      stroke-width: 4.8;
      stroke-linecap: round;
      transition: stroke-dashoffset 0.6s linear, stroke 0.3s ease;
    }

    .sl-wheel-center {
      position: absolute;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      line-height: 1.05;
    }

    .sl-wheel-label {
      font-size: 16px;
      font-weight: 800;
      letter-spacing: -0.03em;
      color: #f8fafc;
      font-variant-numeric: tabular-nums;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.65);
    }

    .sl-wheel.sl-size-compact .sl-wheel-label { font-size: 12.5px; }
    .sl-wheel.sl-size-large   .sl-wheel-label { font-size: 20px; }

    .sl-wheel-sub {
      font-size: 9px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #94a3b8;
      margin-top: 2px;
    }

    .sl-wheel.sl-size-compact .sl-wheel-sub { display: none; }
    .sl-wheel.sl-size-large   .sl-wheel-sub { font-size: 10px; }

    .sl-critical.sl-wheel,
    .sl-critical.sl-hud {
      animation: sl-pulse 1.6s ease-in-out infinite;
    }

    @keyframes sl-pulse {
      0%, 100% { box-shadow: 0 10px 30px rgba(0, 0, 0, 0.42), 0 0 0 1px rgba(239, 68, 68, 0.55); }
      50%      { box-shadow: 0 10px 30px rgba(0, 0, 0, 0.42), 0 0 20px 3px rgba(239, 68, 68, 0.7); }
    }

    /* ---------- Style 2: Corner HUD Card ---------- */
    .sl-hud {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 15px 10px 11px;
      border-radius: 16px;
      background: rgba(15, 23, 42, 0.90);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border: 1.5px solid rgba(148, 163, 184, 0.24);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.42), 0 0 0 1px var(--sl-glow);
      cursor: grab;
      min-width: 158px;
    }

    .sl-hud.sl-size-compact { padding: 7px 11px 7px 8px; gap: 9px; min-width: 132px; }
    .sl-hud.sl-size-large   { padding: 13px 18px 13px 14px; gap: 14px; min-width: 185px; }

    .sl-hud:hover {
      transform: translateY(-1px);
      box-shadow: 0 12px 34px rgba(0, 0, 0, 0.5), 0 0 14px var(--sl-glow);
    }

    .sl-hud.collapsed {
      min-width: 0 !important;
      padding: 8px !important;
      border-radius: 999px;
    }

    .sl-hud.collapsed .sl-hud-ring,
    .sl-hud.collapsed .sl-hud-text {
      display: none;
    }

    .sl-hud.collapsed .sl-wheel-dot {
      display: block;
    }

    .sl-hud-ring {
      width: 44px;
      height: 44px;
      transform: rotate(-90deg);
      flex-shrink: 0;
    }

    .sl-hud.sl-size-compact .sl-hud-ring { width: 34px; height: 34px; }
    .sl-hud.sl-size-large   .sl-hud-ring { width: 52px; height: 52px; }

    .sl-hud-text {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    .sl-hud-time {
      font-size: 20px;
      font-weight: 800;
      letter-spacing: -0.03em;
      font-variant-numeric: tabular-nums;
      line-height: 1.1;
      color: #f8fafc;
    }

    .sl-hud.sl-size-compact .sl-hud-time { font-size: 16px; }
    .sl-hud.sl-size-large   .sl-hud-time { font-size: 24px; }

    .sl-hud-label {
      font-size: 11px;
      font-weight: 600;
      color: #94a3b8;
      margin-top: 2px;
      max-width: 130px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* ---------- Style 3: Compact Pill ---------- */
    .sl-pill {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      padding: 8px 14px 8px 10px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.90);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1.5px solid rgba(148, 163, 184, 0.24);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38), 0 0 0 1px var(--sl-glow);
      cursor: grab;
      font-size: 13.5px;
    }

    .sl-pill.sl-size-large {
      padding: 10px 18px 10px 12px;
      font-size: 15.5px;
    }

    .sl-pill:hover {
      transform: translateY(-1px);
    }

    .sl-pill-svg {
      width: 24px;
      height: 24px;
      transform: rotate(-90deg);
      flex-shrink: 0;
    }

    .sl-pill-time {
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: #f8fafc;
    }

    .sl-pill-domain {
      color: #94a3b8;
      font-size: 12px;
      max-width: 130px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* ---------- Style 4: Top Edge Progress Bar ---------- */
    .sl-bar-wrap {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      pointer-events: none;
      z-index: 10;
    }

    .sl-bar-track {
      width: 100%;
      height: 5px;
      background: rgba(15, 23, 42, 0.45);
      overflow: hidden;
    }

    .sl-bar-fill {
      height: 100%;
      background: var(--sl-accent);
      box-shadow: 0 0 12px var(--sl-glow);
      transition: width 0.6s linear, background-color 0.3s ease;
    }

    .sl-bar-chip {
      position: fixed;
      top: 12px;
      right: 16px;
      pointer-events: auto;
      padding: 6px 12px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.90);
      backdrop-filter: blur(10px);
      border: 1.5px solid rgba(148, 163, 184, 0.24);
      font-size: 13px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: #f8fafc;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.34);
      cursor: pointer;
    }

    .sl-bar-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--sl-accent);
    }

    /* ---------- Lock Screen Overlay ---------- */
    .sl-lock {
      position: fixed;
      inset: 0;
      pointer-events: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: rgba(2, 6, 23, 0.72);
      backdrop-filter: blur(var(--sl-blur, 18px));
      -webkit-backdrop-filter: blur(var(--sl-blur, 18px));
      z-index: 100;
      animation: sl-fade-in 0.22s ease-out;
    }

    @keyframes sl-fade-in {
      from { opacity: 0; }
      to   { opacity: 1; }
    }

    .sl-card {
      width: 100%;
      max-width: 430px;
      background: rgba(15, 23, 42, 0.94);
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 20px;
      padding: 32px 28px 26px;
      text-align: center;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
      color: #f8fafc;
    }

    .sl-lock-icon {
      width: 64px;
      height: 64px;
      margin: 0 auto 18px;
      border-radius: 50%;
      background: rgba(239, 68, 68, 0.14);
      border: 2px solid rgba(239, 68, 68, 0.45);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .sl-lock-icon svg {
      width: 30px;
      height: 30px;
      stroke: #f87171;
      fill: none;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .sl-lock-title {
      margin: 0 0 8px;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #f8fafc;
    }

    .sl-lock-sub {
      margin: 0 0 18px;
      font-size: 14px;
      line-height: 1.5;
      color: #94a3b8;
    }

    .sl-lock-sub strong {
      color: #e2e8f0;
      font-weight: 600;
    }

    .sl-stats {
      display: flex;
      justify-content: center;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 22px;
    }

    .sl-stat-chip {
      font-size: 12px;
      color: #cbd5e1;
      background: rgba(30, 41, 59, 0.9);
      border: 1px solid rgba(148, 163, 184, 0.18);
      padding: 5px 11px;
      border-radius: 999px;
      font-variant-numeric: tabular-nums;
    }

    .sl-actions {
      display: flex;
      gap: 10px;
      justify-content: center;
    }

    .sl-btn {
      appearance: none;
      border: none;
      border-radius: 10px;
      padding: 10px 18px;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease, transform 0.1s ease;
      font-family: inherit;
    }

    .sl-btn:active {
      transform: scale(0.98);
    }

    .sl-btn-primary {
      background: #38bdf8;
      color: #0f172a;
    }

    .sl-btn-primary:hover {
      background: #7dd3fc;
    }

    .sl-btn-secondary {
      background: rgba(51, 65, 85, 0.85);
      color: #e2e8f0;
      border: 1px solid rgba(148, 163, 184, 0.22);
    }

    .sl-btn-secondary:hover {
      background: rgba(71, 85, 105, 0.95);
    }

    .sl-lock-note {
      margin: 16px 0 0;
      font-size: 11.5px;
      color: #64748b;
    }
  `;

  function ensureHost() {
    if (hostEl && document.documentElement && document.documentElement.contains(hostEl)) {
      return shadow;
    }
    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.style.setProperty('display', 'block', 'important');
    hostEl.style.setProperty('position', 'fixed', 'important');
    hostEl.style.setProperty('inset', '0', 'important');
    hostEl.style.setProperty('z-index', '2147483647', 'important');
    hostEl.style.setProperty('pointer-events', 'none', 'important');
    shadow = hostEl.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = STYLES;
    shadow.appendChild(styleEl);

    const container = document.createElement('div');
    container.id = 'sl-container';
    shadow.appendChild(container);

    const mount = () => {
      if (document.documentElement && !document.documentElement.contains(hostEl)) {
        document.documentElement.appendChild(hostEl);
      }
    };
    if (document.documentElement) {
      mount();
    } else {
      document.addEventListener('DOMContentLoaded', mount, { once: true });
    }
    return shadow;
  }

  function removeHost() {
    unlockPageInteraction();
    if (hostEl && hostEl.parentNode) {
      hostEl.parentNode.removeChild(hostEl);
    }
    hostEl = null;
    shadow = null;
  }

  function pauseAllMedia() {
    try {
      const media = document.querySelectorAll('video, audio');
      for (const el of media) {
        if (!el.paused) {
          el.pause();
        }
      }
    } catch {
      // ignore
    }
  }

  function lockPageInteraction() {
    if (!scrollLocked && document.documentElement) {
      originalHtmlOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      scrollLocked = true;
    }
    pauseAllMedia();
    if (!mediaEnforcerTimer) {
      mediaEnforcerTimer = setInterval(pauseAllMedia, 1500);
    }
  }

  function unlockPageInteraction() {
    if (scrollLocked && document.documentElement) {
      document.documentElement.style.overflow = originalHtmlOverflow || '';
      scrollLocked = false;
    }
    if (mediaEnforcerTimer) {
      clearInterval(mediaEnforcerTimer);
      mediaEnforcerTimer = null;
    }
  }

  function attachDragBehavior(el, onClickWithoutDrag) {
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;
    let moved = false;

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      startX = e.clientX;
      startY = e.clientY;
      const rect = el.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      moved = false;
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
    });

    el.addEventListener('pointermove', (e) => {
      if (!el.classList.contains('dragging')) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        moved = true;
      }
      if (!moved) return;

      const rect = el.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      const nextLeft = Math.max(8, Math.min(maxLeft, origLeft + dx));
      const nextTop = Math.max(8, Math.min(maxTop, origTop + dy));

      customOffset = { left: nextLeft, top: nextTop };
      el.style.left = `${nextLeft}px`;
      el.style.top = `${nextTop}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    });

    const endDrag = (e) => {
      if (!el.classList.contains('dragging')) return;
      el.classList.remove('dragging');
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (!moved && typeof onClickWithoutDrag === 'function') {
        onClickWithoutDrag();
      }
    };

    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);

    el.addEventListener('dblclick', () => {
      customOffset = null;
      render();
    });
  }

  function applyPosition(el, position) {
    if (customOffset) {
      el.style.left = `${customOffset.left}px`;
      el.style.top = `${customOffset.top}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    } else {
      el.classList.add(`sl-pos-${position || 'top-right'}`);
    }
  }

  function renderLockScreen(container, payload) {
    const { status, settings, devicesContributing, secondsUntilReset } = payload;
    lockPageInteraction();

    const lock = document.createElement('div');
    lock.className = 'sl-lock';
    lock.style.setProperty('--sl-blur', `${Number(settings.blurStrength) || 18}px`);

    const card = document.createElement('div');
    card.className = 'sl-card';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'sl-lock-icon';
    iconWrap.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9"></circle>
        <polyline points="12 7 12 12 15 14"></polyline>
      </svg>
    `;

    const title = document.createElement('h1');
    title.className = 'sl-lock-title';
    title.textContent = "Time's up";

    const sub = document.createElement('p');
    sub.className = 'sl-lock-sub';
    const targetStrong = document.createElement('strong');
    if (status.isGroup && status.groupName) {
      targetStrong.textContent = status.groupName;
      sub.append('You reached your daily limit for ', targetStrong, ` (${status.domain}).`);
    } else {
      targetStrong.textContent = status.domain;
      sub.append('You reached your daily limit on ', targetStrong, '.');
    }

    const stats = document.createElement('div');
    stats.className = 'sl-stats';

    const usedChip = document.createElement('span');
    usedChip.className = 'sl-stat-chip';
    usedChip.textContent = `${Core.formatDuration(status.usedSeconds, 'short')} / ${Core.formatDuration(status.limitSeconds, 'short')} used`;
    stats.appendChild(usedChip);

    const resetLabel = Core.formatResetHour(settings.resetHour);
    const secsLeft = secondsUntilReset != null
      ? secondsUntilReset
      : Core.getSecondsUntilReset(new Date(), settings.resetHour);
    const resetChip = document.createElement('span');
    resetChip.className = 'sl-stat-chip';
    resetChip.textContent = `Resets at ${resetLabel} (${Core.formatDuration(secsLeft, 'short')})`;
    stats.appendChild(resetChip);

    if (Array.isArray(devicesContributing) && devicesContributing.length > 1) {
      const syncChip = document.createElement('span');
      syncChip.className = 'sl-stat-chip';
      syncChip.textContent = `Synced across ${devicesContributing.length} devices`;
      stats.appendChild(syncChip);
    }

    const actions = document.createElement('div');
    actions.className = 'sl-actions';

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'sl-btn sl-btn-primary';
    settingsBtn.textContent = 'Open Settings';
    settingsBtn.addEventListener('click', () => {
      api.runtime.sendMessage({ type: 'OPEN_OPTIONS' }).catch(() => {});
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sl-btn sl-btn-secondary';
    closeBtn.textContent = 'Close Tab';
    closeBtn.addEventListener('click', () => {
      api.runtime.sendMessage({ type: 'CLOSE_THIS_TAB' }).catch(() => {});
    });

    actions.append(settingsBtn, closeBtn);

    const note = document.createElement('p');
    note.className = 'sl-lock-note';
    note.textContent = 'You can pause Screen Limit or adjust this limit anytime in Settings.';

    card.append(iconWrap, title, sub, stats, actions, note);
    lock.appendChild(card);
    container.appendChild(lock);
  }

  function renderTimerWidget(container, payload) {
    unlockPageInteraction();
    const { status, settings } = payload;
    const style = settings.widgetStyle || 'wheel';
    if (style === 'hidden') return;

    const urgencyClass = `sl-${status.urgency || 'normal'}`;
    const sizeClass = `sl-size-${settings.widgetSize || 'medium'}`;
    const opacity = Math.max(0.3, Math.min(1, Number(settings.widgetOpacity) || 0.94));
    const displayLabel = status.isGroup && status.groupName ? status.groupName : status.domain;
    const tooltipTarget = status.isGroup && status.groupName
      ? `${status.groupName} (${status.domain})`
      : status.domain;
    const tooltip = `${tooltipTarget} — ${Core.formatDuration(status.remainingSeconds, 'short')} left of ${Core.formatDuration(status.limitSeconds, 'short')} (drag to move, click to minimize)`;
    const svgNS = 'http://www.w3.org/2000/svg';

    if (style === 'bar') {
      const wrap = document.createElement('div');
      wrap.className = `sl-bar-wrap ${urgencyClass}`;
      wrap.style.opacity = String(opacity);

      const track = document.createElement('div');
      track.className = 'sl-bar-track';

      const fill = document.createElement('div');
      fill.className = 'sl-bar-fill';
      fill.style.width = `${(status.ratioRemaining * 100).toFixed(2)}%`;
      track.appendChild(fill);
      wrap.appendChild(track);

      if (settings.showExactTime !== false) {
        const chip = document.createElement('div');
        chip.className = 'sl-bar-chip';
        chip.title = `${tooltipTarget} — click to open settings`;
        const dot = document.createElement('span');
        dot.className = 'sl-bar-dot';
        const txt = document.createElement('span');
        txt.textContent = `${Core.formatDuration(status.remainingSeconds, 'clock')} · ${displayLabel}`;
        chip.append(dot, txt);
        chip.addEventListener('click', () => {
          api.runtime.sendMessage({ type: 'OPEN_OPTIONS' }).catch(() => {});
        });
        wrap.appendChild(chip);
      }

      container.appendChild(wrap);
      return;
    }

    if (style === 'hud') {
      const hud = document.createElement('div');
      hud.className = `sl-widget sl-hud ${sizeClass} ${urgencyClass}${isCollapsed ? ' collapsed' : ''}`;
      hud.style.opacity = String(opacity);
      hud.title = tooltip;
      applyPosition(hud, settings.widgetPosition);

      const offset = HUD_CIRCUMFERENCE * (1 - status.ratioRemaining);
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('class', 'sl-hud-ring');
      svg.setAttribute('viewBox', '0 0 44 44');

      const bgCircle = document.createElementNS(svgNS, 'circle');
      bgCircle.setAttribute('class', 'sl-ring-bg');
      bgCircle.setAttribute('cx', '22');
      bgCircle.setAttribute('cy', '22');
      bgCircle.setAttribute('r', String(HUD_RADIUS));
      bgCircle.style.strokeWidth = '4';

      const fgCircle = document.createElementNS(svgNS, 'circle');
      fgCircle.setAttribute('class', 'sl-ring-fg');
      fgCircle.setAttribute('cx', '22');
      fgCircle.setAttribute('cy', '22');
      fgCircle.setAttribute('r', String(HUD_RADIUS));
      fgCircle.style.strokeWidth = '4';
      fgCircle.setAttribute('stroke-dasharray', String(HUD_CIRCUMFERENCE));
      fgCircle.setAttribute('stroke-dashoffset', String(offset));

      svg.append(bgCircle, fgCircle);

      const textWrap = document.createElement('div');
      textWrap.className = 'sl-hud-text';

      const timeEl = document.createElement('span');
      timeEl.className = 'sl-hud-time';
      timeEl.textContent = Core.formatDuration(status.remainingSeconds, 'clock');

      const lblEl = document.createElement('span');
      lblEl.className = 'sl-hud-label';
      lblEl.textContent = displayLabel;

      textWrap.append(timeEl, lblEl);

      const dot = document.createElement('span');
      dot.className = 'sl-wheel-dot';

      hud.append(svg, textWrap, dot);
      attachDragBehavior(hud, () => {
        isCollapsed = !isCollapsed;
        render();
      });
      container.appendChild(hud);
      return;
    }

    if (style === 'pill') {
      const pill = document.createElement('div');
      pill.className = `sl-widget sl-pill ${sizeClass} ${urgencyClass}`;
      pill.style.opacity = String(opacity);
      pill.title = tooltip;
      applyPosition(pill, settings.widgetPosition);

      const offset = MINI_CIRCUMFERENCE * (1 - status.ratioRemaining);
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('class', 'sl-pill-svg');
      svg.setAttribute('viewBox', '0 0 24 24');

      const bgCircle = document.createElementNS(svgNS, 'circle');
      bgCircle.setAttribute('class', 'sl-ring-bg');
      bgCircle.setAttribute('cx', '12');
      bgCircle.setAttribute('cy', '12');
      bgCircle.setAttribute('r', String(MINI_RADIUS));
      bgCircle.style.strokeWidth = '3';

      const fgCircle = document.createElementNS(svgNS, 'circle');
      fgCircle.setAttribute('class', 'sl-ring-fg');
      fgCircle.setAttribute('cx', '12');
      fgCircle.setAttribute('cy', '12');
      fgCircle.setAttribute('r', String(MINI_RADIUS));
      fgCircle.style.strokeWidth = '3';
      fgCircle.setAttribute('stroke-dasharray', String(MINI_CIRCUMFERENCE));
      fgCircle.setAttribute('stroke-dashoffset', String(offset));

      svg.append(bgCircle, fgCircle);
      pill.appendChild(svg);

      const timeEl = document.createElement('span');
      timeEl.className = 'sl-pill-time';
      timeEl.textContent = Core.formatDuration(status.remainingSeconds, 'clock');
      pill.appendChild(timeEl);

      const domainEl = document.createElement('span');
      domainEl.className = 'sl-pill-domain';
      domainEl.textContent = displayLabel;
      pill.appendChild(domainEl);

      attachDragBehavior(pill, null);
      container.appendChild(pill);
      return;
    }

    // Default: Radial Wheel
    const wheel = document.createElement('div');
    wheel.className = `sl-widget sl-wheel ${sizeClass} ${urgencyClass}${isCollapsed ? ' collapsed' : ''}`;
    wheel.style.opacity = String(opacity);
    wheel.title = tooltip;
    applyPosition(wheel, settings.widgetPosition);

    const offset = RING_CIRCUMFERENCE * (1 - status.ratioRemaining);
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'sl-wheel-svg');
    svg.setAttribute('viewBox', '0 0 60 60');

    const bgCircle = document.createElementNS(svgNS, 'circle');
    bgCircle.setAttribute('class', 'sl-ring-bg');
    bgCircle.setAttribute('cx', '30');
    bgCircle.setAttribute('cy', '30');
    bgCircle.setAttribute('r', String(RING_RADIUS));

    const fgCircle = document.createElementNS(svgNS, 'circle');
    fgCircle.setAttribute('class', 'sl-ring-fg');
    fgCircle.setAttribute('cx', '30');
    fgCircle.setAttribute('cy', '30');
    fgCircle.setAttribute('r', String(RING_RADIUS));
    fgCircle.setAttribute('stroke-dasharray', String(RING_CIRCUMFERENCE));
    fgCircle.setAttribute('stroke-dashoffset', String(offset));

    svg.append(bgCircle, fgCircle);

    const center = document.createElement('div');
    center.className = 'sl-wheel-center';

    const label = document.createElement('span');
    label.className = 'sl-wheel-label';
    label.textContent = settings.showExactTime !== false
      ? Core.formatDuration(status.remainingSeconds, 'compact')
      : '';

    const sub = document.createElement('span');
    sub.className = 'sl-wheel-sub';
    sub.textContent = settings.showExactTime !== false ? 'left' : '';

    center.append(label, sub);

    const dot = document.createElement('span');
    dot.className = 'sl-wheel-dot';

    wheel.append(svg, center, dot);
    attachDragBehavior(wheel, () => {
      isCollapsed = !isCollapsed;
      render();
    });

    container.appendChild(wheel);
  }

  function render() {
    if (!currentPayload || !currentPayload.matched || !currentPayload.status || !currentPayload.status.isActive) {
      removeHost();
      return;
    }

    const root = ensureHost();
    const container = root.getElementById('sl-container');
    if (!container) return;

    container.textContent = '';

    if (currentPayload.status.isLocked) {
      renderLockScreen(container, currentPayload);
    } else {
      renderTimerWidget(container, currentPayload);
    }
  }

  function connectPortIfNeeded() {
    if (port) return;
    try {
      port = api.runtime.connect({ name: 'screen-limit-page' });
      port.onMessage.addListener((msg) => {
        if (msg && msg.type === 'STATUS_UPDATE') {
          handleStatus(msg);
        }
      });
      port.onDisconnect.addListener(() => {
        port = null;
      });
    } catch {
      port = null;
    }
  }

  function disconnectPort() {
    if (port) {
      try {
        port.disconnect();
      } catch {
        // ignore
      }
      port = null;
    }
  }

  function handleStatus(payload) {
    currentPayload = payload;
    if (payload && payload.matched && payload.status && payload.status.isActive) {
      connectPortIfNeeded();
      render();
    } else {
      disconnectPort();
      removeHost();
    }
  }

  api.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'STATUS_UPDATE') {
      handleStatus(msg);
    }
  });

  api.runtime
    .sendMessage({ type: 'GET_PAGE_STATUS', url: window.location.href })
    .then(handleStatus)
    .catch(() => {});
})(typeof globalThis !== 'undefined' ? globalThis : this);
