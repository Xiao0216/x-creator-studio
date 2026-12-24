/* ==========================================================================
   𝕏 · 90-Day Studio v3.4 — Living UI & Spring Physics Engine (Zero Dependency)
   Inspired by: affectUI (flohoeller/affectui), Motion (motiondivision/motion),
   Anime.js (juliangarnier/anime) & Ola (franciscop/ola)
   Served at /static/motion_engine.js
   ========================================================================== */
(function () {
  'use strict';

  const prefersReduced = () =>
    Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const supportsHover = () =>
    Boolean(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);

  /* ------------------------------------------------ 1. Spring Physics Solver */
  function runSpring({ from, to, stiffness = 320, damping = 28, mass = 1, precision = 0.002, onUpdate, onDone }) {
    if (prefersReduced() || Math.abs(to - from) <= precision) {
      onUpdate(to);
      if (onDone) onDone();
      return () => {};
    }
    let x = from;
    let v = 0;
    let rafId = 0;
    let last = performance.now();
    let stopped = false;

    function tick(now) {
      if (stopped) return;
      const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
      last = now;
      const force = -stiffness * (x - to) - damping * v;
      const acc = force / mass;
      v += acc * dt;
      x += v * dt;

      if (Math.abs(v) < precision && Math.abs(x - to) < precision) {
        onUpdate(to);
        if (onDone) onDone();
        return;
      }
      onUpdate(x);
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }

  /* ----------------------------------------- 2. Ola Spring Number Counters */
  const numberStops = new WeakMap();

  function animateNumber(el, target, opts = {}) {
    if (!el) return;
    const numTarget = Number(target);
    if (!Number.isFinite(numTarget)) return;

    const prevStop = numberStops.get(el);
    if (prevStop) prevStop();

    const prefix = opts.prefix || '';
    const suffix = opts.suffix || '';
    const decimals = Number.isInteger(opts.decimals) ? opts.decimals : 0;
    const format = opts.format || ((n) =>
      decimals > 0
        ? n.toFixed(decimals)
        : Math.round(n).toLocaleString('zh-CN')
    );

    const prevAttr = Number(el.dataset.motionVal);
    const from = Number.isFinite(prevAttr) ? prevAttr : (opts.from !== undefined ? Number(opts.from) : 0);

    if (prefersReduced() || Math.abs(numTarget - from) < 0.001) {
      el.dataset.motionVal = String(numTarget);
      el.textContent = prefix + format(numTarget) + suffix;
      return;
    }

    const stop = runSpring({
      from,
      to: numTarget,
      stiffness: opts.stiffness || 210,
      damping: opts.damping || 26,
      precision: decimals > 0 ? 0.01 : 0.35,
      onUpdate: (val) => {
        el.dataset.motionVal = String(val);
        el.textContent = prefix + format(val) + suffix;
      },
      onDone: () => {
        el.dataset.motionVal = String(numTarget);
        el.textContent = prefix + format(numTarget) + suffix;
      },
    });
    numberStops.set(el, stop);
  }

  /* ---------------------------- 3. Shared Sliding Pill Indicator (layoutId) */
  const gliderRegistry = new Map();

  function syncGlider(container, activeSelector = '.active', opts = {}) {
    if (!container) return;
    if (!opts._fromResync) {
      gliderRegistry.set(container, { activeSelector, opts });
    }

    const active = container.querySelector(activeSelector);
    let glider = container.querySelector(':scope > .motion-glider');

    if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
      if (glider) glider.style.opacity = '0';
      return;
    }

    if (!glider) {
      glider = document.createElement('span');
      glider.className = 'motion-glider ' + (opts.extraClass || '');
      glider.setAttribute('aria-hidden', 'true');
      container.classList.add('has-glider');
      container.insertBefore(glider, container.firstChild);
    }

    const cRect = container.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    const x = aRect.left - cRect.left + container.scrollLeft;
    const y = aRect.top - cRect.top + container.scrollTop;
    const w = aRect.width;
    const h = aRect.height;

    const firstPaint = !glider.dataset.ready;
    if (firstPaint || prefersReduced()) {
      glider.style.transition = 'none';
      glider.style.width = w + 'px';
      glider.style.height = h + 'px';
      glider.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      glider.style.opacity = '1';
      glider.dataset.ready = '1';
      // Force layout commit so subsequent moves animate cleanly
      void glider.offsetWidth;
      glider.style.transition = '';
    } else {
      glider.style.width = w + 'px';
      glider.style.height = h + 'px';
      glider.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      glider.style.opacity = '1';
    }
  }

  function resyncAllGliders() {
    for (const [container, entry] of Array.from(gliderRegistry.entries())) {
      if (!document.contains(container)) {
        gliderRegistry.delete(container);
        continue;
      }
      syncGlider(container, entry.activeSelector, { ...entry.opts, _fromResync: true });
    }
  }

  /* --------------------------------- 4. Anime.js-Style Staggered Entrances */
  function choreographEnter(root, selector = '.panel, .kpi, .topic-card, .case-card, .sp-history-item') {
    if (!root || prefersReduced()) return;
    const els = Array.from(root.querySelectorAll(selector)).filter((el) => el.offsetParent !== null).slice(0, 10);
    els.forEach((el, idx) => {
      if (typeof el.animate !== 'function') return;
      el.animate(
        [
          { opacity: 0, transform: 'translate3d(0, 10px, 0) scale(0.99)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        ],
        {
          duration: 280,
          delay: Math.min(idx * 28, 180),
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        }
      );
    });
  }

  /* ----------------------------- 5. SVG Trend Chart Draw-In Choreography */
  function choreographTrendSvg(root) {
    if (!root || prefersReduced()) return;
    const svg = root.querySelector('.trend-svg');
    if (!svg) return;

    const bars = Array.from(svg.querySelectorAll('.trend-bar-imp'));
    bars.forEach((bar, i) => {
      if (typeof bar.animate !== 'function') return;
      const y = parseFloat(bar.getAttribute('y') || '0');
      const h = parseFloat(bar.getAttribute('height') || '0');
      bar.style.transformOrigin = `center ${y + h}px`;
      bar.animate(
        [
          { transform: 'scaleY(0.02)', opacity: 0.2 },
          { transform: 'scaleY(1)', opacity: 0.85 },
        ],
        {
          duration: 460,
          delay: i * 42,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        }
      );
    });

    const line = svg.querySelector('.trend-line-fol');
    if (line && typeof line.getTotalLength === 'function') {
      const len = Math.ceil(line.getTotalLength());
      line.style.strokeDasharray = `${len}`;
      line.style.strokeDashoffset = `${len}`;
      line.animate(
        [{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
        {
          duration: 760,
          delay: 140,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
        }
      );
    }

    const dots = Array.from(svg.querySelectorAll('.trend-dot-fol'));
    dots.forEach((dot, i) => {
      if (typeof dot.animate !== 'function') return;
      dot.animate(
        [{ opacity: 0 }, { opacity: 1 }],
        { duration: 240, delay: 220 + i * 55, easing: 'ease-out', fill: 'backwards' }
      );
    });
  }

  /* -------------------------- 6. AffectUI Live Agent Tool-Call Trace Dock */
  let traceHost = null;
  let activeTraceTimer = 0;
  let activeTraceHide = 0;

  function ensureTraceHost() {
    if (traceHost && document.contains(traceHost)) return traceHost;
    traceHost = document.createElement('div');
    traceHost.id = 'affectTraceDock';
    traceHost.className = 'affect-trace-dock';
    traceHost.setAttribute('aria-live', 'polite');
    document.body.appendChild(traceHost);
    return traceHost;
  }

  function startTrace(title, steps = []) {
    const host = ensureTraceHost();
    clearInterval(activeTraceTimer);
    clearTimeout(activeTraceHide);

    const startedAt = performance.now();
    const stateSteps = steps.map((label, i) => ({
      label,
      status: i === 0 ? 'running' : 'pending',
    }));

    function render(finalState) {
      const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);
      const pillClass = finalState === 'done' ? 'is-done' : finalState === 'error' ? 'is-error' : 'is-running';
      const statusText = finalState === 'done' ? '完成' : finalState === 'error' ? '失败' : '运行中';
      host.innerHTML =
        '<div class="affect-trace-card ' + pillClass + '">' +
          '<div class="affect-trace-head">' +
            '<span class="affect-trace-dot"></span>' +
            '<strong class="affect-trace-title">' + escapeHtml(title) + '</strong>' +
            '<span class="affect-trace-timer">' + statusText + ' · ' + elapsed + 's</span>' +
          '</div>' +
          '<div class="affect-trace-steps">' +
            stateSteps.map((st) =>
              '<span class="affect-step is-' + st.status + '">' +
                (st.status === 'done' ? '✓ ' : st.status === 'running' ? '◌ ' : st.status === 'error' ? '✕ ' : '· ') +
                escapeHtml(st.label) +
              '</span>'
            ).join('') +
          '</div>' +
        '</div>';
      host.classList.add('open');
    }

    render('running');
    activeTraceTimer = setInterval(() => render('running'), 100);

    return {
      step(idx, nextStatus = 'running') {
        for (let i = 0; i < stateSteps.length; i++) {
          if (i < idx) stateSteps[i].status = 'done';
          else if (i === idx) stateSteps[i].status = nextStatus;
        }
        render('running');
      },
      finish(ok = true, finalTitle) {
        clearInterval(activeTraceTimer);
        if (finalTitle) title = finalTitle;
        stateSteps.forEach((st) => {
          if (ok) st.status = 'done';
          else if (st.status === 'running') st.status = 'error';
        });
        render(ok ? 'done' : 'error');
        activeTraceHide = setTimeout(() => {
          host.classList.remove('open');
        }, ok ? 2600 : 4200);
      },
    };
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ------------------------------ 7. Subtle Desktop Pointer Sheen (rAF) */
  function initPointerSpotlight() {
    if (!supportsHover() || prefersReduced()) return;
    let rafPending = false;
    let lastEvent = null;

    document.addEventListener('pointermove', (e) => {
      lastEvent = e;
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        if (!lastEvent) return;
        const target = lastEvent.target && lastEvent.target.closest
          ? lastEvent.target.closest('.arch-node, .kpi, .post-card, .topic-card')
          : null;
        if (!target) return;
        const r = target.getBoundingClientRect();
        target.style.setProperty('--mx', Math.round(lastEvent.clientX - r.left) + 'px');
        target.style.setProperty('--my', Math.round(lastEvent.clientY - r.top) + 'px');
      });
    }, { passive: true });
  }

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resyncAllGliders, 60);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPointerSpotlight);
  } else {
    initPointerSpotlight();
  }

  window.StudioMotion = {
    runSpring,
    animateNumber,
    syncGlider,
    resyncAllGliders,
    choreographEnter,
    choreographTrendSvg,
    startTrace,
  };
})();
