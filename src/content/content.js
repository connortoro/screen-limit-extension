(function () {
  'use strict';

  const Core = window.ScreenLimitCore;
  const api = typeof browser !== 'undefined' ? browser : chrome;

  if (!Core || !api || !api.runtime) return;

  const HOST_ID = 'screen-limit-extension-root';
  const RING_RADIUS = 24;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const MINI_RADIUS = 9;
  const MINI_CIRCUMFERENCE = 2 * Math.PI * MINI_RADIUS;

  let port = null;
  let hostEl = null;
  let shadow = null;
  let currentPayload = null;
  let isCollapsed = false;
  let customOffset = null; // { left, top } when user drags widget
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

    .sl-pos-bottom-right { right: 20px; bottom: 20px; }
    .sl-pos-top-right    { right: 20px; top: 20px; }
    .sl-pos-bottom-left  { left: 20px; bottom: 20px; }
    .sl-pos-top-left     { left: 20px; top: 20px; }

    /* ---------- Urgency colors ---------- */
    .sl-normal   { --sl-accent: #38bdf8; --sl-glow: rgba(56, 189, 248, 0.28); }
    .sl-warning  { --sl-accent: #f59e0b; --sl-glow: rgba(245, 158, 11, 0.34); }
    .sl-critical { --sl-accent: #ef4444; --sl-glow: rgba(239, 68, 68, 0.42); }

    /* ---------- Style 1: Radial Wheel ---------- */
    .sl-wheel {
      width: 64px;
      height: 64px;
      border-radius: 50%;
      background: rgba(15, 23, 42, 0.86);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid rgba(148, 163, 184, 0.22);
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.38), 0 0 0 1px var(--sl-glow);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: grab;
    }

    .sl-wheel:hover {
      transform: scale(1.06);
      box-shadow: 0 10px 32px rgba(0, 0, 0, 0.48), 0 0 14px var(--sl-glow);
    }

    .sl-wheel.collapsed {
      width: 24px;
      height: 24px;
      background: rgba(15, 23, 42, 0.92);
    }

    .sl-wheel.collapsed .sl-wheel-svg,
    .sl-wheel.collapsed .sl-wheel-label {
      display: none;
    }

    .sl-wheel-dot {
      display: none;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--sl-accent);
      box-shadow: 0 0 8px var(--sl-accent);
    }

    .sl-wheel.collapsed .sl-wheel-dot {
      display: block;
    }

    .sl-wheel-svg {
      width: 58px;
      height: 58px;
      transform: rotate(-90deg);
    }

    .sl-ring-bg {
      fill: none;
      stroke: rgba(148, 163, 184, 0.22);
      stroke-width: 4.5;
    }

    .sl-ring-fg {
      fill: none;
      stroke: var(--sl-accent);
      stroke-width: 4.5;
      stroke-linecap: round;
      transition: stroke-dashoffset 0.6s linear, stroke 0.3s ease;
    }

    .sl-wheel-label {
      position: absolute;
      font-size: 11.5px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #f8fafc;
      font-variant-numeric: tabular-nums;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
      pointer-events: none;
    }

    .sl-critical.sl-wheel {
      animation: sl-pulse 1.6s ease-in-out infinite;
    }

    @keyframes sl-pulse {
      0%, 100% { box-shadow: 0 8px 28px rgba(0, 0, 0, 0.38), 0 0 0 1px rgba(239, 68, 68, 0.5); }
      50%      { box-shadow: 0 8px 28px rgba(0, 0, 0, 0.38), 0 0 18px 2px rgba(239, 68, 68, 0.65); }
    }

    /* ---------- Style 2: Compact Pill ---------- */
    .sl-pill {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      padding: 7px 13px 7px 9px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.88);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid rgba(148, 163, 184, 0.22);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35), 0 0 0 1px var(--sl-glow);
      cursor: grab;
      font-size: 12.5px;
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
      font-size: 11.5px;
      max-width: 120px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* ---------- Style 3: Top Edge Progress Bar ---------- */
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
      height: 4px;
      background: rgba(15, 23, 42, 0.45);
      overflow: hidden;
    }

    .sl-bar-fill {
      height: 100%;
      background: var(--sl-accent);
      box-shadow: 0 0 10px var(--sl-glow);
      transition: width 0.6s linear, background-color 0.3s ease;
    }

    .sl-bar-chip {
      position: fixed;
      top: 10px;
      right: 14px;
      pointer-events: auto;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.85);
      backdrop-filter: blur(10px);
      border: 1px solid rgba(148, 163, 184, 0.22);
      font-size: 11.5px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: #f8fafc;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
      cursor: pointer;
    }

    .sl-bar-dot {
      width: 7px;
      height: 7px;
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
    if (hostEl && document.documentElement.contains(hostEl)) {
      return shadow;
    }
    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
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

    // Double-click snaps back to configured corner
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
      el.classList.add(`sl-pos-${position || 'bottom-right'}`);
    }
  }

  function renderLockScreen(container, payload) {
    const { status, settings, devicesContributing, secondsUntilMidnight } = payload;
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

    const resetChip = document.createElement('span');
    resetChip.className = 'sl-stat-chip';
    resetChip.textContent = `Resets in ${Core.formatDuration(secondsUntilMidnight || Core.getSecondsUntilMidnight(), 'short')}`;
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
    note.textContent = 'You can pause Screen Limit or adjust this site’s limit anytime in Settings.';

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
    const opacity = Math.max(0.3, Math.min(1, Number(settings.widgetOpacity) || 0.92));
    const displayLabel = status.isGroup && status.groupName ? status.groupName : status.domain;
    const tooltipTarget = status.isGroup && status.groupName
      ? `${status.groupName} (${status.domain})`
      : status.domain;
    const tooltip = `${tooltipTarget} — ${Core.formatDuration(status.remainingSeconds, 'short')} left of ${Core.formatDuration(status.limitSeconds, 'short')} (drag to move, click to minimize)`;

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
        chip.title = `${status.domain} — click to open settings`;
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

    if (style === 'pill') {
      const pill = document.createElement('div');
      pill.className = `sl-widget sl-pill ${urgencyClass}`;
      pill.style.opacity = String(opacity);
      pill.title = tooltip;
      applyPosition(pill, settings.widgetPosition);

      const offset = MINI_CIRCUMFERENCE * (1 - status.ratioRemaining);
      const svgNS = 'http://www.w3.org/2000/svg';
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
    wheel.className = `sl-widget sl-wheel ${urgencyClass}${isCollapsed ? ' collapsed' : ''}`;
    wheel.style.opacity = String(opacity);
    wheel.title = tooltip;
    applyPosition(wheel, settings.widgetPosition);

    const offset = RING_CIRCUMFERENCE * (1 - status.ratioRemaining);
    const svgNS = 'http://www.w3.org/2000/svg';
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

    const label = document.createElement('span');
    label.className = 'sl-wheel-label';
    label.textContent = settings.showExactTime !== false
      ? Core.formatDuration(status.remainingSeconds, 'compact')
      : '';

    const dot = document.createElement('span');
    dot.className = 'sl-wheel-dot';

    wheel.append(svg, label, dot);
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

    // Fast path: if already rendered and state is same mode (widget vs lock), update in place to keep drag smooth
    const isLocked = currentPayload.status.isLocked;
    container.textContent = '';

    if (isLocked) {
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

  // Listen for direct updates (e.g., when user adds the currently open site to the list!)
  api.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'STATUS_UPDATE') {
      handleStatus(msg);
    }
  });

  // Initial check as early as document_start so already-locked sites blur immediately
  api.runtime
    .sendMessage({ type: 'GET_PAGE_STATUS', url: window.location.href })
    .then(handleStatus)
    .catch(() => {});
})();
