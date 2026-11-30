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
  const RING_RADIUS = 25;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const HUD_RADIUS = 16;
  const HUD_CIRCUMFERENCE = 2 * Math.PI * HUD_RADIUS;
  const MINI_RADIUS = 8;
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
      font-family: "Geist", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #ededed;
      line-height: normal;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    * {
      box-sizing: border-box;
    }

    /* ---------- Positioning ---------- */
    .sl-widget {
      position: fixed;
      pointer-events: auto;
      user-select: none;
      touch-action: none;
      transition: transform 0.16s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease, border-color 0.16s ease;
      z-index: 10;
    }

    .sl-widget.dragging {
      transition: none;
      cursor: grabbing !important;
    }

    .sl-pos-top-right    { right: 16px; top: 16px; }
    .sl-pos-bottom-right { right: 16px; bottom: 16px; }
    .sl-pos-top-left     { left: 16px; top: 16px; }
    .sl-pos-bottom-left  { left: 16px; bottom: 16px; }

    /* ---------- Functional accent tokens (restrained, no neon) ---------- */
    .sl-normal   { --sl-stroke: #ededed; --sl-dot: #ededed; }
    .sl-warning  { --sl-stroke: #f5a623; --sl-dot: #f5a623; }
    .sl-critical { --sl-stroke: #ff4d4d; --sl-dot: #ff4d4d; }

    /* ---------- Style 1: Minimal Radial Wheel ---------- */
    .sl-wheel {
      width: 78px;
      height: 78px;
      border-radius: 50%;
      background: rgba(10, 10, 10, 0.92);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: grab;
    }

    .sl-wheel.sl-size-compact { width: 60px; height: 60px; }
    .sl-wheel.sl-size-large   { width: 96px; height: 96px; }

    .sl-wheel:hover {
      border-color: rgba(255, 255, 255, 0.24);
      transform: scale(1.03);
    }

    .sl-wheel.collapsed {
      width: 24px !important;
      height: 24px !important;
      background: rgba(10, 10, 10, 0.96);
    }

    .sl-wheel.collapsed .sl-wheel-svg,
    .sl-wheel.collapsed .sl-wheel-center {
      display: none;
    }

    .sl-dot {
      display: none;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--sl-dot);
    }

    .sl-wheel.collapsed .sl-dot,
    .sl-hud.collapsed .sl-dot {
      display: block;
    }

    .sl-wheel-svg {
      width: 86%;
      height: 86%;
      transform: rotate(-90deg);
    }

    .sl-ring-bg {
      fill: none;
      stroke: rgba(255, 255, 255, 0.1);
      stroke-width: 2.8;
    }

    .sl-ring-fg {
      fill: none;
      stroke: var(--sl-stroke);
      stroke-width: 2.8;
      stroke-linecap: round;
      transition: stroke-dashoffset 0.6s linear, stroke 0.25s ease;
    }

    .sl-wheel-center {
      position: absolute;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }

    .sl-wheel-label {
      font-family: "Geist Mono", ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.04em;
      color: #ededed;
      font-variant-numeric: tabular-nums;
      line-height: 1;
    }

    .sl-wheel.sl-size-compact .sl-wheel-label { font-size: 11.5px; }
    .sl-wheel.sl-size-large   .sl-wheel-label { font-size: 17px; }

    .sl-wheel-sub {
      font-size: 8.5px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #6e6e6e;
      margin-top: 3px;
    }

    .sl-wheel.sl-size-compact .sl-wheel-sub { display: none; }
    .sl-wheel.sl-size-large   .sl-wheel-sub { font-size: 9.5px; }

    /* ---------- Style 2: Sharp Corner Card (HUD) ---------- */
    .sl-hud {
      display: flex;
      align-items: center;
      gap: 11px;
      padding: 9px 14px 9px 10px;
      border-radius: 10px;
      background: rgba(10, 10, 10, 0.92);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.48);
      cursor: grab;
      min-width: 146px;
    }

    .sl-hud.sl-size-compact { padding: 7px 11px 7px 8px; gap: 8px; min-width: 122px; }
    .sl-hud.sl-size-large   { padding: 12px 17px 12px 12px; gap: 13px; min-width: 172px; }

    .sl-hud:hover {
      border-color: rgba(255, 255, 255, 0.22);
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

    .sl-hud-ring {
      width: 36px;
      height: 36px;
      transform: rotate(-90deg);
      flex-shrink: 0;
    }

    .sl-hud.sl-size-compact .sl-hud-ring { width: 28px; height: 28px; }
    .sl-hud.sl-size-large   .sl-hud-ring { width: 44px; height: 44px; }

    .sl-hud-text {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    .sl-hud-time {
      font-family: "Geist Mono", ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
      font-size: 17px;
      font-weight: 600;
      letter-spacing: -0.04em;
      font-variant-numeric: tabular-nums;
      line-height: 1.1;
      color: #ededed;
    }

    .sl-hud.sl-size-compact .sl-hud-time { font-size: 14px; }
    .sl-hud.sl-size-compact .sl-hud-label { font-size: 10.5px; max-width: 110px; }
    .sl-hud.sl-size-large   .sl-hud-time { font-size: 21px; }

    .sl-hud-label {
      font-size: 11px;
      font-weight: 500;
      color: #8f8f8f;
      margin-top: 3px;
      max-width: 132px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* ---------- Style 3: Minimal Pill ---------- */
    .sl-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px 6px 8px;
      border-radius: 999px;
      background: rgba(10, 10, 10, 0.92);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42);
      cursor: grab;
      font-size: 12.5px;
    }

    .sl-pill.sl-size-compact {
      padding: 5px 10px 5px 7px;
      gap: 6px;
      font-size: 11.5px;
    }

    .sl-pill.sl-size-compact .sl-pill-svg { width: 16px; height: 16px; }

    .sl-pill.sl-size-large {
      padding: 8px 15px 8px 10px;
      font-size: 14px;
    }

    .sl-pill.sl-size-large .sl-pill-svg { width: 22px; height: 22px; }

    .sl-pill:hover {
      border-color: rgba(255, 255, 255, 0.22);
    }

    .sl-pill-svg {
      width: 20px;
      height: 20px;
      transform: rotate(-90deg);
      flex-shrink: 0;
    }

    .sl-pill-time {
      font-family: "Geist Mono", ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: #ededed;
      letter-spacing: -0.03em;
    }

    .sl-pill-sep {
      color: #444444;
      margin: 0 -1px;
    }

    .sl-pill-domain {
      color: #8f8f8f;
      font-size: 0.92em;
      font-weight: 500;
      max-width: 120px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* ---------- Style 4: Top Hairline Bar ---------- */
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
      height: 2px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }

    .sl-bar-fill {
      height: 100%;
      background: var(--sl-stroke);
      transition: width 0.6s linear, background-color 0.25s ease;
    }

    .sl-bar-chip {
      position: fixed;
      top: 10px;
      right: 14px;
      pointer-events: auto;
      padding: 4px 10px;
      border-radius: 6px;
      background: rgba(10, 10, 10, 0.92);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      font-family: "Geist Mono", ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
      font-size: 12px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: #ededed;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.36);
      cursor: pointer;
    }

    .sl-bar-chip:hover {
      border-color: rgba(255, 255, 255, 0.24);
    }

    .sl-bar-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--sl-dot);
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
      background: rgba(0, 0, 0, 0.78);
      backdrop-filter: blur(var(--sl-blur, 18px));
      -webkit-backdrop-filter: blur(var(--sl-blur, 18px));
      z-index: 100;
      animation: sl-fade-in 0.18s ease-out;
    }

    @keyframes sl-fade-in {
      from { opacity: 0; }
      to   { opacity: 1; }
    }

    .sl-card {
      width: 100%;
      max-width: 404px;
      background: #0a0a0a;
      border: 1px solid #262626;
      border-radius: 14px;
      padding: 28px 28px 24px;
      text-align: left;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.7);
      color: #ededed;
    }

    .sl-lock-head {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 14px;
    }

    .sl-lock-icon {
      width: 36px;
      height: 36px;
      border-radius: 8px;
      background: #141414;
      border: 1px solid #262626;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .sl-lock-icon svg {
      width: 18px;
      height: 18px;
      stroke: #ededed;
      fill: none;
      stroke-width: 1.75;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .sl-lock-title {
      margin: 0;
      font-family: inherit;
      line-height: 1.2;
      font-size: 19px;
      font-weight: 600;
      letter-spacing: -0.03em;
      color: #ededed;
    }

    .sl-lock-sub {
      margin: 0 0 18px;
      font-size: 13.5px;
      line-height: 1.55;
      color: #888888;
    }

    .sl-lock-sub strong {
      color: #ededed;
      font-weight: 500;
    }

    .sl-stats {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 14px 0;
      margin-bottom: 22px;
      border-top: 1px solid #1f1f1f;
      border-bottom: 1px solid #1f1f1f;
      font-size: 13px;
      color: #8f8f8f;
    }

    .sl-stat-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .sl-stat-val {
      font-family: "Geist Mono", ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
      color: #ededed;
      font-variant-numeric: tabular-nums;
    }

    .sl-actions {
      display: flex;
      gap: 8px;
    }

    .sl-btn {
      appearance: none;
      height: 40px;
      border-radius: 8px;
      padding: 0 14px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.14s ease, border-color 0.14s ease;
      font-family: inherit;
      flex: 1;
      text-align: center;
    }

    .sl-btn-primary {
      border: 1px solid #ededed;
      background: #ededed;
      color: #000000;
    }

    .sl-btn-primary:hover {
      background: #ffffff;
    }

    .sl-btn-secondary {
      background: #0a0a0a;
      color: #ededed;
      border: 1px solid #2a2a2a;
    }

    .sl-btn-secondary:hover {
      background: #141414;
      border-color: #3d3d3d;
    }

    .sl-btn:focus-visible,
    .sl-bar-chip:focus-visible {
      outline: 2px solid #ededed;
      outline-offset: 2px;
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

  function updateLockScreenInPlace(lockEl, payload) {
    const { status, settings, devicesContributing, secondsUntilReset } = payload;
    lockPageInteraction();
    lockEl.style.setProperty('--sl-blur', `${Number(settings.blurStrength) || 18}px`);

    const sub = lockEl.querySelector('.sl-lock-sub');
    if (sub) {
      sub.textContent = '';
      const targetStrong = document.createElement('strong');
      if (status.isGroup && status.groupName) {
        targetStrong.textContent = status.groupName;
        sub.append('Daily limit reached for ', targetStrong, ` (${status.domain}).`);
      } else {
        targetStrong.textContent = status.domain;
        sub.append('Daily limit reached on ', targetStrong, '.');
      }
    }

    const stats = lockEl.querySelector('.sl-stats');
    if (stats) {
      stats.textContent = '';
      const makeRow = (k, v) => {
        const row = document.createElement('div');
        row.className = 'sl-stat-row';
        const label = document.createElement('span');
        label.textContent = k;
        const val = document.createElement('span');
        val.className = 'sl-stat-val';
        val.textContent = v;
        row.append(label, val);
        return row;
      };

      stats.appendChild(
        makeRow(
          'Used today',
          `${Core.formatDuration(status.usedSeconds, 'short')} / ${Core.formatDuration(status.limitSeconds, 'short')}`
        )
      );

      const resetLabel = Core.formatResetHour(settings.resetHour);
      const secsLeft = secondsUntilReset != null
        ? secondsUntilReset
        : Core.getSecondsUntilReset(new Date(), settings.resetHour);
      stats.appendChild(makeRow('Resets', `${resetLabel} (${Core.formatDuration(secsLeft, 'short')})`));

      if (Array.isArray(devicesContributing) && devicesContributing.length > 1) {
        stats.appendChild(makeRow('Synced', `${devicesContributing.length} devices`));
      }
    }
  }

  function renderLockScreen(container, payload) {
    const existingLock = container.querySelector('.sl-lock');
    if (existingLock) {
      updateLockScreenInPlace(existingLock, payload);
      return;
    }

    container.textContent = '';
    const lock = document.createElement('div');
    lock.className = 'sl-lock';

    const card = document.createElement('div');
    card.className = 'sl-card';

    const head = document.createElement('div');
    head.className = 'sl-lock-head';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'sl-lock-icon';
    const svgNS = 'http://www.w3.org/2000/svg';
    const clockSvg = document.createElementNS(svgNS, 'svg');
    clockSvg.setAttribute('viewBox', '0 0 24 24');
    clockSvg.setAttribute('aria-hidden', 'true');
    const clockCircle = document.createElementNS(svgNS, 'circle');
    clockCircle.setAttribute('cx', '12');
    clockCircle.setAttribute('cy', '12');
    clockCircle.setAttribute('r', '9');
    const clockHands = document.createElementNS(svgNS, 'polyline');
    clockHands.setAttribute('points', '12 7 12 12 15 14');
    clockSvg.append(clockCircle, clockHands);
    iconWrap.appendChild(clockSvg);

    const title = document.createElement('h1');
    title.className = 'sl-lock-title';
    title.textContent = "Time's up";
    head.append(iconWrap, title);

    const sub = document.createElement('p');
    sub.className = 'sl-lock-sub';

    const stats = document.createElement('div');
    stats.className = 'sl-stats';

    const actions = document.createElement('div');
    actions.className = 'sl-actions';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sl-btn sl-btn-primary';
    closeBtn.textContent = 'Close tab';
    closeBtn.addEventListener('click', () => {
      api.runtime.sendMessage({ type: 'CLOSE_THIS_TAB' }).catch(() => {});
    });

    actions.append(closeBtn);
    card.append(head, sub, stats, actions);
    lock.appendChild(card);
    container.appendChild(lock);

    updateLockScreenInPlace(lock, payload);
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
    const tooltip = `${tooltipTarget} — ${Core.formatDuration(status.remainingSeconds, 'short')} left of ${Core.formatDuration(status.limitSeconds, 'short')} · Drag to move, click to minimize`;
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
        chip.title = `${tooltipTarget} — open settings`;
        const dot = document.createElement('span');
        dot.className = 'sl-bar-dot';
        const txt = document.createElement('span');
        txt.textContent = Core.formatDuration(status.remainingSeconds, 'clock');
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
      svg.setAttribute('viewBox', '0 0 40 40');

      const bgCircle = document.createElementNS(svgNS, 'circle');
      bgCircle.setAttribute('class', 'sl-ring-bg');
      bgCircle.setAttribute('cx', '20');
      bgCircle.setAttribute('cy', '20');
      bgCircle.setAttribute('r', String(HUD_RADIUS));
      bgCircle.style.strokeWidth = '2.6';

      const fgCircle = document.createElementNS(svgNS, 'circle');
      fgCircle.setAttribute('class', 'sl-ring-fg');
      fgCircle.setAttribute('cx', '20');
      fgCircle.setAttribute('cy', '20');
      fgCircle.setAttribute('r', String(HUD_RADIUS));
      fgCircle.style.strokeWidth = '2.6';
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
      dot.className = 'sl-dot';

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
      svg.setAttribute('viewBox', '0 0 22 22');

      const bgCircle = document.createElementNS(svgNS, 'circle');
      bgCircle.setAttribute('class', 'sl-ring-bg');
      bgCircle.setAttribute('cx', '11');
      bgCircle.setAttribute('cy', '11');
      bgCircle.setAttribute('r', String(MINI_RADIUS));
      bgCircle.style.strokeWidth = '2.2';

      const fgCircle = document.createElementNS(svgNS, 'circle');
      fgCircle.setAttribute('class', 'sl-ring-fg');
      fgCircle.setAttribute('cx', '11');
      fgCircle.setAttribute('cy', '11');
      fgCircle.setAttribute('r', String(MINI_RADIUS));
      fgCircle.style.strokeWidth = '2.2';
      fgCircle.setAttribute('stroke-dasharray', String(MINI_CIRCUMFERENCE));
      fgCircle.setAttribute('stroke-dashoffset', String(offset));

      svg.append(bgCircle, fgCircle);
      pill.appendChild(svg);

      const timeEl = document.createElement('span');
      timeEl.className = 'sl-pill-time';
      timeEl.textContent = Core.formatDuration(status.remainingSeconds, 'clock');
      pill.appendChild(timeEl);

      const sep = document.createElement('span');
      sep.className = 'sl-pill-sep';
      sep.textContent = '·';
      pill.appendChild(sep);

      const domainEl = document.createElement('span');
      domainEl.className = 'sl-pill-domain';
      domainEl.textContent = displayLabel;
      pill.appendChild(domainEl);

      attachDragBehavior(pill, null);
      container.appendChild(pill);
      return;
    }

    // Default: Minimal Radial Wheel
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
    dot.className = 'sl-dot';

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

    const rootShadow = ensureHost();
    const container = rootShadow.getElementById('sl-container');
    if (!container) return;

    if (currentPayload.status.isLocked) {
      renderLockScreen(container, currentPayload);
    } else {
      container.textContent = '';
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
