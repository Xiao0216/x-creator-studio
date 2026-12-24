/* ==========================================================================
   𝕏 · 90-Day Studio — Interaction Circle Canvas Engine
   Served at /static/circle_canvas.js · exposes window.CircleStudio
   - High-DPI responsive interactive canvas (hover tooltip, click-to-inspect, pin)
   - Offscreen 2000×2000 HD PNG exporter (avatars via same-origin /api/avatar,
     crossOrigin = 'anonymous' → toDataURL never taints)
   - 3 themes: cobalt (Cobalt Studio) · space (Deep Space) · editorial (Editorial Light)
   ========================================================================== */
(function (global) {
  'use strict';

  var FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", Arial, sans-serif';
  var SERIF = '"Songti SC", "Noto Serif SC", "Source Han Serif SC", Georgia, "Times New Roman", serif';
  var TAU = Math.PI * 2;
  var EXPORT_SIZE = 2000;

  var SOURCE_LABELS = {
    'project-ref': '项目参考',
    ecosystem: '生态推荐',
    'public-mention': '公开提及',
    imported: '手动导入',
    manual: '手动导入',
    reply: '评论互动',
    mention: '提及互动',
  };

  /* ---------------------------------------------------------------- utils */
  function hashStr(str) {
    var h = 2166136261;
    var s = String(str || '');
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function easeOutBack(x) { var c1 = 1.4, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }
  function easeOutCubic(x) { return 1 - Math.pow(1 - x, 3); }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function avatarUrl(handle) { return '/api/avatar?handle=' + encodeURIComponent(handle || ''); }

  function sourceLabel(src) { return SOURCE_LABELS[src] || src || '互动'; }

  function deltaInfo(node) {
    if (!node) return { cls: 'flat', text: '—' };
    if (node.isNew) return { cls: 'new', text: 'NEW' };
    var d = Number(node.rankDelta) || 0;
    if (d > 0) return { cls: 'up', text: '▲ +' + d };
    if (d < 0) return { cls: 'down', text: '▼ ' + Math.abs(d) };
    return { cls: 'flat', text: '持平' };
  }

  function fmtScore(v) {
    var n = Number(v) || 0;
    return n >= 100 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, '');
  }

  /* -------------------------------------------------------- avatar cache */
  var avatarCache = new Map();

  function loadAvatar(handle) {
    var key = String(handle || '').toLowerCase();
    if (avatarCache.has(key)) return avatarCache.get(key);
    var entry = { img: null, ok: false, done: false, promise: null };
    entry.promise = new Promise(function (resolve) {
      var img = new Image();
      img.crossOrigin = 'anonymous'; // must be set BEFORE src → canvas stays untainted
      img.decoding = 'async';
      img.onload = function () { entry.img = img; entry.ok = true; entry.done = true; resolve(entry); };
      img.onerror = function () { entry.done = true; resolve(entry); };
      img.src = avatarUrl(handle);
    });
    avatarCache.set(key, entry);
    return entry;
  }

  /* --------------------------------------------------------------- themes */
  var THEMES = {
    cobalt: {
      key: 'cobalt',
      label: 'Cobalt Studio',
      dark: true,
      fill: 'balanced',
      centerR: 0.15,
      ringR: [0.36, 0.585, 0.765, 0.905],
      nodeR: [0.08, 0.07, 0.062, 0.048],
      pack: 0.8,
      text: '#EEF2FF',
      sub: 'rgba(191, 203, 226, 0.72)',
      faint: 'rgba(148, 163, 184, 0.45)',
      accent: '#3B82F6',
      accent2: '#60A5FA',
      gold: '#F2C14E',
      line: 'rgba(255,255,255,0.10)',
    },
    space: {
      key: 'space',
      label: 'Deep Space',
      dark: true,
      fill: 'pack',
      centerR: 0.165,
      ringR: [0.36, 0.57, 0.76, 0.915],
      nodeR: [0.098, 0.084, 0.072, 0.058],
      pack: 0.93,
      text: '#FFFFFF',
      sub: 'rgba(226, 232, 255, 0.7)',
      faint: 'rgba(226, 232, 255, 0.4)',
      accent: '#A5B4FC',
      accent2: '#E0E7FF',
      gold: '#FDE68A',
      line: 'rgba(255,255,255,0.12)',
    },
    editorial: {
      key: 'editorial',
      label: 'Editorial Light',
      dark: false,
      fill: 'balanced',
      centerR: 0.15,
      ringR: [0.36, 0.585, 0.765, 0.905],
      nodeR: [0.077, 0.066, 0.058, 0.045],
      pack: 0.8,
      text: '#0F172A',
      sub: '#475569',
      faint: 'rgba(15, 23, 42, 0.35)',
      accent: '#1E3A8A',
      accent2: '#334155',
      gold: '#D97706',
      line: 'rgba(15,23,42,0.12)',
    },
  };

  /* --------------------------------------------------------------- layout */
  // Returns positions in units of R (half of the circle diameter) so the
  // same layout drives both the interactive canvas and the 2000×2000 export.
  function computeLayout(snapshot, theme) {
    var nodes = (snapshot && Array.isArray(snapshot.nodes) ? snapshot.nodes.slice() : [])
      .filter(function (n) { return n && n.handle; })
      .sort(function (a, b) { return (a.rank || 9999) - (b.rank || 9999); });

    var inner = nodes.filter(function (n) { return Number(n.ring) === 1; });
    var outer = nodes.filter(function (n) { return Number(n.ring) !== 1; });
    if (!inner.length && outer.length) inner = outer.splice(0, Math.min(7, outer.length));

    var radii = theme.ringR;
    var rings = [inner];

    if (outer.length) {
      var cap = function (i) { return Math.max(1, Math.floor((Math.PI * radii[i]) / (theme.nodeR[i] * 1.08))); };
      if (theme.fill === 'pack') {
        // NekoCircle-style: fill each ring to capacity before moving outward
        var rest = outer.slice();
        for (var i = 1; i < radii.length && rest.length; i++) {
          var take = i === radii.length - 1 ? rest.length : Math.min(rest.length, cap(i));
          rings.push(rest.splice(0, take));
        }
      } else {
        // Balanced orbital look: spread across 1–3 rings proportional to radius
        var k = outer.length >= 34 ? 3 : outer.length >= 10 ? 2 : 1;
        while (k < 3) {
          var total = 0;
          for (var j = 1; j <= k; j++) total += cap(j);
          if (total >= outer.length) break;
          k++;
        }
        var sumR = 0;
        for (var q = 1; q <= k; q++) sumR += radii[q];
        var start = 0;
        for (var r = 1; r <= k; r++) {
          var count = r === k ? outer.length - start : Math.round((outer.length * radii[r]) / sumR);
          rings.push(outer.slice(start, start + count));
          start += count;
        }
      }
    }

    var isSmallSample = nodes.length > 0 && nodes.length <= 5;
    var items = [];
    var ringsInfo = [];
    var gi = 0;
    rings.forEach(function (list, ri) {
      var n = list.length;
      if (!n) return;
      var R = isSmallSample && ri === 0 ? Math.max(radii[0], 0.56) : radii[ri];
      var baseNodeR = isSmallSample && ri === 0 ? Math.max(theme.nodeR[0], 0.155) : theme.nodeR[ri];
      var nodeR = Math.min(baseNodeR, ((Math.PI * R) / n) * theme.pack);
      var offset = -Math.PI / 2 + (ri === 0 ? 0 : (Math.PI / n) * (ri % 2 ? 1 : 0.5));
      ringsInfo.push({ index: ri, radius: R, count: n, nodeR: nodeR });
      list.forEach(function (node, idx) {
        var a = offset + (TAU * idx) / n;
        items.push({ node: node, ring: ri, ux: Math.cos(a) * R, uy: Math.sin(a) * R, ur: nodeR, angle: a, order: gi++, showHandle: isSmallSample });
      });
    });

    return { items: items, rings: ringsInfo, innerCount: inner.length, isSmallSample: isSmallSample };
  }

  /* ----------------------------------------------------- drawing helpers */
  function setFont(ctx, weight, size, family) {
    var w = clamp(Math.round((Number(weight) || 400) / 100) * 100, 100, 900);
    ctx.font = w + ' ' + Math.max(1, size).toFixed(2) + 'px ' + (family || FONT);
  }

  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, h / 2, w / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function circlePath(ctx, x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.1, r), 0, TAU);
    ctx.closePath();
  }

  function initials(handle) {
    var c = String(handle || '?').replace(/[^A-Za-z0-9_]/g, '') || '?';
    return c.slice(0, 2).toUpperCase();
  }

  function drawAvatar(ctx, handle, x, y, r) {
    var entry = loadAvatar(handle);
    ctx.save();
    circlePath(ctx, x, y, r);
    ctx.clip();
    if (entry.ok && entry.img) {
      var img = entry.img;
      var iw = img.naturalWidth || img.width || 1;
      var ih = img.naturalHeight || img.height || 1;
      var s = Math.max((2 * r) / iw, (2 * r) / ih);
      var dw = iw * s;
      var dh = ih * s;
      ctx.drawImage(img, x - dw / 2, y - dh / 2, dw, dh);
    } else {
      var hue = hashStr(handle) % 360;
      var g = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
      g.addColorStop(0, 'hsl(' + hue + ', 70%, 50%)');
      g.addColorStop(1, 'hsl(' + ((hue + 40) % 360) + ', 75%, 32%)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.fillStyle = '#fff';
      setFont(ctx, 800, r * 0.72);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initials(handle), x, y + r * 0.04);
    }
    ctx.restore();
    return entry;
  }

  function drawStar(ctx, x, y, r, fill, stroke, lw) {
    ctx.save();
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var a = -Math.PI / 2 + (i * Math.PI) / 5;
      var rr = i % 2 === 0 ? r : r * 0.45;
      var px = x + Math.cos(a) * rr;
      var py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    if (stroke) { ctx.lineWidth = lw || 1; ctx.strokeStyle = stroke; ctx.stroke(); }
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();
  }

  /* ------------------------------------------------------------ background */
  function drawBackground(ctx, g, theme, seed) {
    var W = g.W, H = g.H, cx = g.cx, cy = g.cy, R = g.R, k = g.k;
    var rnd = mulberry32(seed);
    var grad, i;

    if (theme.key === 'cobalt') {
      ctx.fillStyle = '#060912';
      ctx.fillRect(0, 0, W, H);
      grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.75);
      grad.addColorStop(0, 'rgba(29, 78, 216, 0.34)');
      grad.addColorStop(0.32, 'rgba(30, 58, 138, 0.20)');
      grad.addColorStop(0.62, 'rgba(15, 23, 42, 0.10)');
      grad.addColorStop(1, 'rgba(6, 9, 18, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      // inner luminous core
      grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.55);
      grad.addColorStop(0, 'rgba(96, 165, 250, 0.20)');
      grad.addColorStop(1, 'rgba(96, 165, 250, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      // faint dust particles (deterministic)
      var dust = Math.round((W * H) / 9000);
      for (i = 0; i < dust; i++) {
        var dx = rnd() * W, dy = rnd() * H, ds = (0.4 + rnd() * 0.9) * k;
        ctx.fillStyle = 'rgba(147, 197, 253,' + (0.05 + rnd() * 0.18).toFixed(3) + ')';
        ctx.fillRect(dx, dy, ds, ds);
      }
      // vignette
      grad = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, Math.max(W, H) * 0.8);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.45)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    } else if (theme.key === 'space') {
      ctx.fillStyle = '#03040A';
      ctx.fillRect(0, 0, W, H);
      var nebulae = [
        [cx - R * 0.75, cy - R * 0.55, R * 1.1, 'rgba(124, 58, 237, 0.20)'],
        [cx + R * 0.8, cy + R * 0.6, R * 1.0, 'rgba(14, 165, 233, 0.16)'],
        [cx + R * 0.55, cy - R * 0.8, R * 0.7, 'rgba(236, 72, 153, 0.10)'],
        [cx, cy, R * 1.05, 'rgba(67, 56, 202, 0.22)'],
      ];
      nebulae.forEach(function (nb) {
        var gg = ctx.createRadialGradient(nb[0], nb[1], 0, nb[0], nb[1], nb[2]);
        gg.addColorStop(0, nb[3]);
        gg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gg;
        ctx.fillRect(0, 0, W, H);
      });
      // seeded starfield — positions in 0..1 so resizes never reshuffle
      var stars = Math.round(clamp((W * H) / 1400, 240, 2600));
      for (i = 0; i < stars; i++) {
        var sx = rnd() * W, sy = rnd() * H;
        var mag = rnd();
        var size = (mag > 0.985 ? 1.9 : mag > 0.9 ? 1.2 : 0.6 + rnd() * 0.5) * k;
        var alpha = mag > 0.9 ? 0.85 : 0.25 + rnd() * 0.45;
        var tint = rnd();
        var col = tint > 0.85 ? '199, 210, 254' : tint > 0.7 ? '254, 240, 200' : '255, 255, 255';
        ctx.fillStyle = 'rgba(' + col + ',' + alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(sx, sy, size * 0.5, 0, TAU);
        ctx.fill();
        if (mag > 0.985) {
          ctx.strokeStyle = 'rgba(' + col + ',0.35)';
          ctx.lineWidth = 0.6 * k;
          ctx.beginPath();
          ctx.moveTo(sx - size * 3, sy); ctx.lineTo(sx + size * 3, sy);
          ctx.moveTo(sx, sy - size * 3); ctx.lineTo(sx, sy + size * 3);
          ctx.stroke();
        }
      }
    } else {
      // editorial
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(0, 0, W, H);
      grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.72);
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.55, '#F8FAFC');
      grad.addColorStop(1, '#E2E8F0');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      // paper grain
      var grain = Math.round((W * H) / 2600);
      for (i = 0; i < grain; i++) {
        ctx.fillStyle = 'rgba(15, 23, 42,' + (0.015 + rnd() * 0.035).toFixed(3) + ')';
        ctx.fillRect(rnd() * W, rnd() * H, 0.8 * k, 0.8 * k);
      }
    }
  }

  /* ----------------------------------------------------------------- rings */
  function drawRings(ctx, g, theme, layout, seed) {
    var cx = g.cx, cy = g.cy, R = g.R, k = g.k;
    var rnd = mulberry32(seed ^ 0x9e3779b9);
    var rings = layout.rings;
    var radii = rings.map(function (r) { return r.radius; });
    if (!radii.length) radii = [theme.ringR[0]];
    var outerMost = radii[radii.length - 1];
    var i;

    ctx.save();
    if (theme.key === 'cobalt') {
      // radial constellation spokes (behind rings)
      var spokes = 14;
      for (i = 0; i < spokes; i++) {
        var a = rnd() * TAU;
        var r1 = (theme.centerR + 0.06 + rnd() * 0.25) * R;
        var r2 = r1 + (0.06 + rnd() * 0.14) * R;
        var x1 = cx + Math.cos(a) * r1, y1 = cy + Math.sin(a) * r1;
        var x2 = cx + Math.cos(a + (rnd() - 0.5) * 0.18) * r2, y2 = cy + Math.sin(a + (rnd() - 0.5) * 0.18) * r2;
        ctx.strokeStyle = 'rgba(96, 165, 250, 0.32)';
        ctx.lineWidth = 0.9 * k;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.fillStyle = 'rgba(147, 197, 253, 0.85)';
        ctx.shadowColor = 'rgba(96, 165, 250, 0.9)';
        ctx.shadowBlur = 6 * k;
        circlePath(ctx, x1, y1, 1.8 * k); ctx.fill();
        circlePath(ctx, x2, y2, 1.8 * k); ctx.fill();
        ctx.shadowBlur = 0;
      }
      // faint long radial spokes
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.06)';
      ctx.lineWidth = 0.8 * k;
      for (i = 0; i < 24; i++) {
        var aa = (TAU * i) / 24;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(aa) * theme.centerR * 1.3 * R, cy + Math.sin(aa) * theme.centerR * 1.3 * R);
        ctx.lineTo(cx + Math.cos(aa) * 0.985 * R, cy + Math.sin(aa) * 0.985 * R);
        ctx.stroke();
      }
      // dashed in-between rings
      ctx.setLineDash([4 * k, 7 * k]);
      ctx.strokeStyle = 'rgba(147, 197, 253, 0.26)';
      ctx.lineWidth = 1 * k;
      for (i = 0; i < radii.length - 1; i++) {
        circlePath(ctx, cx, cy, ((radii[i] + radii[i + 1]) / 2) * R);
        ctx.stroke();
      }
      ctx.setLineDash([3 * k, 9 * k]);
      ctx.strokeStyle = 'rgba(147, 197, 253, 0.22)';
      circlePath(ctx, cx, cy, Math.min(0.985, outerMost + 0.075) * R);
      ctx.stroke();
      ctx.setLineDash([]);
      // solid luminous orbitals
      radii.forEach(function (rad, idx) {
        if (idx === 0) {
          ctx.strokeStyle = 'rgba(242, 193, 78, 0.95)';
          ctx.shadowColor = 'rgba(242, 193, 78, 0.75)';
          ctx.lineWidth = 2.2 * k;
          ctx.shadowBlur = 16 * k;
        } else {
          ctx.strokeStyle = idx === 1 ? 'rgba(56, 189, 248, 0.85)' : 'rgba(59, 130, 246, 0.75)';
          ctx.shadowColor = 'rgba(59, 130, 246, 0.85)';
          ctx.lineWidth = 1.7 * k;
          ctx.shadowBlur = 14 * k;
        }
        circlePath(ctx, cx, cy, rad * R);
        ctx.stroke();
        ctx.stroke();
        ctx.shadowBlur = 0;
      });
      // satellites gliding on orbitals
      radii.forEach(function (rad, idx) {
        if (idx === 0) return;
        for (var s = 0; s < 2; s++) {
          var sa = rnd() * TAU;
          ctx.fillStyle = '#BFDBFE';
          ctx.shadowColor = 'rgba(96,165,250,1)';
          ctx.shadowBlur = 10 * k;
          circlePath(ctx, cx + Math.cos(sa) * rad * R, cy + Math.sin(sa) * rad * R, 2.2 * k);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      });
    } else if (theme.key === 'space') {
      radii.forEach(function (rad, idx) {
        ctx.strokeStyle = idx === 0 ? 'rgba(253, 230, 138, 0.55)' : 'rgba(224, 231, 255, 0.22)';
        ctx.lineWidth = (idx === 0 ? 1.6 : 1.1) * k;
        ctx.shadowColor = idx === 0 ? 'rgba(253, 230, 138, 0.6)' : 'rgba(199, 210, 254, 0.5)';
        ctx.shadowBlur = 10 * k;
        circlePath(ctx, cx, cy, rad * R);
        ctx.stroke();
        ctx.shadowBlur = 0;
      });
      ctx.setLineDash([2 * k, 6 * k]);
      ctx.strokeStyle = 'rgba(224, 231, 255, 0.14)';
      ctx.lineWidth = 1 * k;
      circlePath(ctx, cx, cy, Math.min(0.99, outerMost + 0.075) * R);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      // editorial: navy rings + amber inner, museum tick marks
      radii.forEach(function (rad, idx) {
        ctx.strokeStyle = idx === 0 ? 'rgba(217, 119, 6, 0.9)' : 'rgba(30, 41, 59, ' + (0.42 - idx * 0.07).toFixed(2) + ')';
        ctx.lineWidth = (idx === 0 ? 2 : 1.1) * k;
        circlePath(ctx, cx, cy, rad * R);
        ctx.stroke();
      });
      var tickR = Math.min(0.975, outerMost + 0.07) * R;
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
      ctx.lineWidth = 0.9 * k;
      circlePath(ctx, cx, cy, tickR);
      ctx.stroke();
      for (i = 0; i < 72; i++) {
        var ta = (TAU * i) / 72 - Math.PI / 2;
        var len = (i % 6 === 0 ? 10 : 4.5) * k;
        ctx.strokeStyle = i % 6 === 0 ? 'rgba(30, 41, 59, 0.7)' : 'rgba(30, 41, 59, 0.35)';
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ta) * tickR, cy + Math.sin(ta) * tickR);
        ctx.lineTo(cx + Math.cos(ta) * (tickR - len), cy + Math.sin(ta) * (tickR - len));
        ctx.stroke();
      }
      // ring labels on the right horizon
      setFont(ctx, 600, 8.5 * k);
      ctx.fillStyle = 'rgba(71, 85, 105, 0.85)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      var innerCount = layout.innerCount || (layout.rings[0] && layout.rings[0].count) || 0;
      var labels = ['I · TOP ' + innerCount, 'II', 'III', 'IV'];
      radii.forEach(function (rad, idx) {
        if (!layout.rings[idx]) return;
        var lx = cx + Math.cos(-0.18) * rad * R + 4 * k;
        var ly = cy + Math.sin(-0.18) * rad * R;
        ctx.fillText(labels[idx] || '', lx, ly);
      });
    }
    ctx.restore();
  }

  /* ---------------------------------------------------------------- owner */
  function drawOwner(ctx, g, theme, owner, hovered) {
    var cx = g.cx, cy = g.cy, R = g.R, k = g.k;
    var r = theme.centerR * R * (hovered ? 1.04 : 1);
    ctx.save();
    if (theme.key === 'cobalt') {
      var halo = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.9);
      halo.addColorStop(0, 'rgba(96, 165, 250, 0.45)');
      halo.addColorStop(1, 'rgba(96, 165, 250, 0)');
      ctx.fillStyle = halo;
      circlePath(ctx, cx, cy, r * 1.9); ctx.fill();
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.9)';
      ctx.lineWidth = 2.5 * k;
      ctx.shadowColor = 'rgba(59, 130, 246, 1)';
      ctx.shadowBlur = 22 * k;
      circlePath(ctx, cx, cy, r + 9 * k); ctx.stroke();
      ctx.shadowBlur = 0;
    } else if (theme.key === 'space') {
      var sh = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.8);
      sh.addColorStop(0, 'rgba(224, 231, 255, 0.35)');
      sh.addColorStop(1, 'rgba(224, 231, 255, 0)');
      ctx.fillStyle = sh;
      circlePath(ctx, cx, cy, r * 1.8); ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.55)';
      ctx.lineWidth = 1 * k;
      circlePath(ctx, cx, cy, r + 10 * k); ctx.stroke();
    }

    drawAvatar(ctx, owner.handle, cx, cy, r);

    if (theme.key === 'cobalt') {
      var gg = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      gg.addColorStop(0, '#FFE39A');
      gg.addColorStop(0.5, '#F2C14E');
      gg.addColorStop(1, '#C98A1B');
      ctx.strokeStyle = gg;
      ctx.lineWidth = 4 * k;
      ctx.shadowColor = 'rgba(242, 193, 78, 0.8)';
      ctx.shadowBlur = 14 * k;
      circlePath(ctx, cx, cy, r); ctx.stroke();
    } else if (theme.key === 'space') {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 3.5 * k;
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = 18 * k;
      circlePath(ctx, cx, cy, r); ctx.stroke();
    } else {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 5 * k;
      ctx.shadowColor = 'rgba(15, 23, 42, 0.25)';
      ctx.shadowBlur = 12 * k;
      circlePath(ctx, cx, cy, r); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 1.4 * k;
      circlePath(ctx, cx, cy, r + 2.8 * k); ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // owner name chip below avatar
    var label = '@' + (owner.handle || 'Jinshen0716');
    setFont(ctx, 650, 9.5 * k);
    var tw = ctx.measureText(label).width;
    var ph = 17 * k, pw = tw + 16 * k, py = cy + r + 12 * k;
    roundRect(ctx, cx - pw / 2, py, pw, ph, ph / 2);
    if (theme.key === 'editorial') {
      ctx.fillStyle = '#0F172A';
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
    } else {
      ctx.fillStyle = theme.key === 'cobalt' ? 'rgba(10, 16, 32, 0.85)' : 'rgba(255,255,255,0.92)';
      ctx.fill();
      ctx.strokeStyle = theme.key === 'cobalt' ? 'rgba(242, 193, 78, 0.6)' : 'rgba(255,255,255,1)';
      ctx.lineWidth = 1 * k;
      ctx.stroke();
      ctx.fillStyle = theme.key === 'cobalt' ? '#FDE7A9' : '#0B1020';
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, py + ph / 2 + 0.5 * k);
    ctx.restore();
    return r;
  }

  /* ---------------------------------------------------------------- nodes */
  function drawNode(ctx, g, theme, item, scale, state) {
    var k = g.k;
    var node = item.node;
    var x = g.cx + item.ux * g.R;
    var y = g.cy + item.uy * g.R;
    var hovered = state.hover === node.handle;
    var locked = state.locked === node.handle;
    var r = item.ur * g.R * scale * (hovered || locked ? 1.12 : 1);
    if (r < 0.5) return;
    var top = item.ring === 0;

    ctx.save();
    // glow halo under avatar
    if (theme.key === 'cobalt') {
      ctx.shadowColor = top ? 'rgba(242, 193, 78, 0.7)' : 'rgba(59, 130, 246, 0.8)';
      ctx.shadowBlur = (hovered ? 22 : 14) * k;
      ctx.fillStyle = '#0B1222';
      circlePath(ctx, x, y, r); ctx.fill();
    } else if (theme.key === 'space') {
      ctx.shadowColor = 'rgba(255, 255, 255, 0.75)';
      ctx.shadowBlur = (hovered ? 20 : 11) * k;
      ctx.fillStyle = '#0B0E1A';
      circlePath(ctx, x, y, r); ctx.fill();
    } else {
      ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
      ctx.shadowBlur = 10 * k;
      ctx.shadowOffsetY = 2 * k;
      ctx.fillStyle = '#FFFFFF';
      circlePath(ctx, x, y, r); ctx.fill();
    }
    ctx.restore();

    drawAvatar(ctx, node.handle, x, y, r);

    ctx.save();
    // border
    if (theme.key === 'cobalt') {
      if (top) {
        var gg = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
        gg.addColorStop(0, '#FFE39A');
        gg.addColorStop(1, '#D99A22');
        ctx.strokeStyle = gg;
        ctx.lineWidth = 2.6 * k;
      } else {
        ctx.strokeStyle = item.ring === 1 ? 'rgba(125, 211, 252, 0.95)' : 'rgba(96, 165, 250, 0.9)';
        ctx.lineWidth = 1.8 * k;
      }
      circlePath(ctx, x, y, r); ctx.stroke();
    } else if (theme.key === 'space') {
      ctx.strokeStyle = top ? '#FEF3C7' : '#FFFFFF';
      ctx.lineWidth = (top ? 2.6 : 2) * k;
      ctx.shadowColor = 'rgba(255,255,255,0.8)';
      ctx.shadowBlur = 8 * k;
      circlePath(ctx, x, y, r); ctx.stroke();
      ctx.shadowBlur = 0;
    } else {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 3 * k;
      circlePath(ctx, x, y, r); ctx.stroke();
      ctx.strokeStyle = top ? '#D97706' : 'rgba(30, 41, 59, 0.55)';
      ctx.lineWidth = (top ? 1.6 : 1) * k;
      circlePath(ctx, x, y, r + 2.2 * k); ctx.stroke();
    }

    // hover / locked focus ring
    if (hovered || locked) {
      ctx.strokeStyle = theme.dark ? (locked ? 'rgba(147, 197, 253, 0.95)' : 'rgba(255,255,255,0.75)') : 'rgba(30, 58, 138, 0.8)';
      ctx.lineWidth = 1.4 * k;
      ctx.setLineDash(locked ? [] : [3 * k, 3 * k]);
      circlePath(ctx, x, y, r + 6 * k); ctx.stroke();
      ctx.setLineDash([]);
    }

    // rank badge
    var rank = node.rank || item.order + 1;
    var showBadge = scale > 0.85 && (item.ring <= 1 || r > 13 * k || theme.key === 'space');
    if (showBadge) drawRankBadge(ctx, theme, x, y, r, rank, top, k);

    // NEW pill
    if (node.isNew && scale > 0.85) {
      setFont(ctx, 800, 7 * k);
      var nw = ctx.measureText('NEW').width + 8 * k;
      var nh = 11 * k;
      var nx = x - r * 0.95 - nw * 0.3;
      var ny = y - r * 0.95 - nh * 0.2;
      roundRect(ctx, nx, ny, nw, nh, nh / 2);
      ctx.fillStyle = '#10B981';
      ctx.fill();
      ctx.fillStyle = '#ECFDF5';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('NEW', nx + nw / 2, ny + nh / 2 + 0.3 * k);
    } else if ((Number(node.rankDelta) || 0) > 0 && scale > 0.85) {
      var ax = x - r * 0.78, ay = y - r * 0.78, as = Math.max(4 * k, r * 0.2);
      ctx.fillStyle = '#10B981';
      ctx.beginPath();
      ctx.moveTo(ax, ay - as * 0.8);
      ctx.lineTo(ax + as * 0.75, ay + as * 0.5);
      ctx.lineTo(ax - as * 0.75, ay + as * 0.5);
      ctx.closePath();
      ctx.fill();
    }

    // pinned star
    if (node.pinned && scale > 0.85) {
      var sr = Math.max(5 * k, r * 0.26);
      drawStar(ctx, x + r * 0.72, y + r * 0.72, sr, theme.dark ? '#FCD34D' : '#D97706', theme.dark ? '#0B1020' : '#FFFFFF', 1.4 * k);
    }

    // Small-sample handle caption (#20) so <=5 real peers are immediately recognizable
    if (item.showHandle && scale > 0.85) {
      var lbl = '@' + String(node.handle || '').slice(0, 16);
      setFont(ctx, 650, Math.max(9.5 * k, r * 0.23));
      var lw2 = ctx.measureText(lbl).width + 14 * k;
      var lh2 = Math.max(16 * k, r * 0.34);
      var lx2 = x - lw2 / 2;
      var ly2 = y + r + 8 * k;
      roundRect(ctx, lx2, ly2, lw2, lh2, lh2 / 2);
      ctx.fillStyle = theme.dark ? 'rgba(9, 14, 28, 0.86)' : 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.fillStyle = '#F8FAFC';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, x, ly2 + lh2 / 2 + 0.3 * k);
    }
    ctx.restore();
  }

  function drawRankBadge(ctx, theme, x, y, r, rank, top, k) {
    var label = String(rank);
    if (theme.key === 'space') {
      // crisp rank pill under the node
      setFont(ctx, 750, Math.max(7.5 * k, r * 0.3));
      var tw = ctx.measureText('#' + label).width;
      var ph = Math.max(11 * k, r * 0.42), pw = tw + ph * 0.8;
      var px = x - pw / 2, py = y + r - ph * 0.45;
      roundRect(ctx, px, py, pw, ph, ph / 2);
      ctx.fillStyle = top ? 'rgba(254, 243, 199, 0.96)' : 'rgba(10, 12, 26, 0.88)';
      ctx.fill();
      ctx.lineWidth = 1 * k;
      ctx.strokeStyle = top ? 'rgba(255,255,255,1)' : 'rgba(255,255,255,0.75)';
      ctx.stroke();
      ctx.fillStyle = top ? '#3B2A05' : '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('#' + label, x, py + ph / 2 + 0.3 * k);
      return;
    }

    var br = Math.max(6.5 * k, r * 0.33);
    var bx = x + Math.cos(-Math.PI / 4) * r * 0.98;
    var by = y + Math.sin(-Math.PI / 4) * r * 0.98;
    circlePath(ctx, bx, by, br);
    if (theme.key === 'cobalt') {
      if (top) {
        var g = ctx.createLinearGradient(bx, by - br, bx, by + br);
        g.addColorStop(0, '#FFE08A');
        g.addColorStop(1, '#E0A12A');
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = '#16255A';
      }
      ctx.fill();
      ctx.lineWidth = 1.2 * k;
      ctx.strokeStyle = top ? '#0B1020' : 'rgba(147, 197, 253, 0.9)';
      ctx.stroke();
      ctx.fillStyle = top ? '#241703' : '#E0EAFF';
    } else {
      ctx.fillStyle = top ? '#D97706' : '#0F172A';
      ctx.fill();
      ctx.lineWidth = 1.5 * k;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
    }
    setFont(ctx, 800, br * (label.length > 2 ? 0.9 : label.length > 1 ? 1.05 : 1.2), theme.key === 'editorial' ? SERIF : FONT);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx, by + 0.5 * k);
  }

  /* ---------------------------------------------------- export branding */
  function drawBranding(ctx, size, theme, snapshot) {
    var s = size / EXPORT_SIZE;
    var day = Number(snapshot.day) || 0;
    var total = Number(snapshot.totalDays) || 90;
    var owner = (snapshot.owner && snapshot.owner.handle) || 'Jinshen0716';
    var date = snapshot.date || new Date().toISOString().slice(0, 10);
    var nodes = Array.isArray(snapshot.nodes) ? snapshot.nodes.length : 0;
    var L = 110 * s, Rx = size - 110 * s;

    ctx.save();
    ctx.textBaseline = 'alphabetic';

    // Header — kicker
    ctx.textAlign = 'left';
    setFont(ctx, 650, 25 * s);
    ctx.fillStyle = theme.key === 'editorial' ? '#B45309' : theme.key === 'space' ? '#C7D2FE' : '#93C5FD';
    if ('letterSpacing' in ctx) ctx.letterSpacing = (5 * s).toFixed(1) + 'px';
    ctx.fillText('INTERACTION CIRCLE · 每日互动圈', L, 118 * s);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

    // Header — title
    setFont(ctx, 800, 62 * s, theme.key === 'editorial' ? SERIF : FONT);
    ctx.fillStyle = theme.text;
    ctx.fillText('𝕏 · 90天手搓公开实验 · Day ' + day + '/' + total, L, 196 * s);

    // Header — right progress
    var pct = clamp(day / total, 0, 1);
    var bw = 360 * s, bh = 10 * s, bx = Rx - bw, by = 172 * s;
    ctx.textAlign = 'right';
    setFont(ctx, 600, 25 * s);
    ctx.fillStyle = theme.sub;
    ctx.fillText('实验进度 ' + Math.round(pct * 100) + '%', Rx, 150 * s);
    roundRect(ctx, bx, by, bw, bh, bh / 2);
    ctx.fillStyle = theme.dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.10)';
    ctx.fill();
    if (pct > 0) {
      var gw = Math.max(bh, bw * pct);
      var pg = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      if (theme.key === 'editorial') { pg.addColorStop(0, '#1E3A8A'); pg.addColorStop(1, '#D97706'); }
      else if (theme.key === 'space') { pg.addColorStop(0, '#A5B4FC'); pg.addColorStop(1, '#FDE68A'); }
      else { pg.addColorStop(0, '#3B82F6'); pg.addColorStop(1, '#F2C14E'); }
      roundRect(ctx, bx, by, gw, bh, bh / 2);
      ctx.fillStyle = pg;
      ctx.fill();
    }

    // Footer hairline
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1.5 * s;
    ctx.beginPath();
    ctx.moveTo(L, 1840 * s);
    ctx.lineTo(Rx, 1840 * s);
    ctx.stroke();

    // Footer — left
    ctx.textAlign = 'left';
    setFont(ctx, 750, 34 * s);
    ctx.fillStyle = theme.text;
    ctx.fillText('@' + owner + ' · ' + date, L, 1906 * s);

    // Footer — right
    ctx.textAlign = 'right';
    setFont(ctx, 500, 25 * s);
    ctx.fillStyle = theme.sub;
    var newFaces = Number(snapshot.newFacesCount) || 0;
    var actualInner = Math.min(snapshot.innerRingCount || 7, nodes);
    ctx.fillText('内圈 Top ' + actualInner + ' · 全圈 ' + nodes + ' 位 · 今日新面孔 +' + newFaces + ' · ' + theme.label, Rx, 1904 * s);
    ctx.restore();
  }

  /* ----------------------------------------------------------- full scene */
  function drawScene(ctx, g, theme, snapshot, layout, state) {
    var seed = hashStr((snapshot && snapshot.date) + '|' + theme.key);
    drawBackground(ctx, g, theme, seed);
    drawRings(ctx, g, theme, layout, seed);
    var owner = (snapshot && snapshot.owner) || { handle: 'Jinshen0716' };
    drawOwner(ctx, g, theme, owner, state.hover === '__owner__');
    var t = state.t == null ? Infinity : state.t;
    // draw outer rings first so inner ring badges sit on top
    var items = layout.items.slice().sort(function (a, b) { return b.ring - a.ring || a.order - b.order; });
    items.forEach(function (item) {
      var delay = 0.08 + item.order * 0.022;
      var p = clamp((t - delay) / 0.45, 0, 1);
      var scale = p >= 1 ? 1 : Math.max(0, easeOutBack(p));
      drawNode(ctx, g, theme, item, scale, state);
    });
    // re-draw hovered node on top
    if (state.hover && state.hover !== '__owner__') {
      var hv = layout.items.find(function (it) { return it.node.handle === state.hover; });
      if (hv) drawNode(ctx, g, theme, hv, 1, state);
    }
    return items.length ? 0.08 + (layout.items.length - 1) * 0.022 + 0.45 : 0;
  }

  /* ========================================================================
     CircleStudio — public class
     ======================================================================== */
  function CircleStudio(opts) {
    if (!(this instanceof CircleStudio)) return new CircleStudio(opts);
    opts = opts || {};
    this.canvas = opts.canvas;
    this.stage = opts.stage || (this.canvas && this.canvas.parentElement);
    this.tooltip = opts.tooltip || null;
    this.onPin = typeof opts.onPin === 'function' ? opts.onPin : null;
    this.onInspect = typeof opts.onInspect === 'function' ? opts.onInspect : null;
    this.ctx = this.canvas.getContext('2d');
    this.themeKey = THEMES[opts.theme] ? opts.theme : 'cobalt';
    this.snapshot = null;
    this.layout = { items: [], rings: [] };
    this.hover = null;
    this.locked = null;
    this.introStart = 0;
    this.introDuration = 0;
    this.raf = 0;
    this.geo = null;
    this.cssW = 0;
    this.cssH = 0;
    this._bind();
    this.resize();
  }

  CircleStudio.THEMES = THEMES;
  CircleStudio.avatarUrl = avatarUrl;
  CircleStudio.sourceLabel = sourceLabel;
  CircleStudio.deltaInfo = deltaInfo;

  CircleStudio.prototype._bind = function () {
    var self = this;
    if (global.ResizeObserver) {
      this._ro = new ResizeObserver(function () { self.resize(); });
      this._ro.observe(this.stage);
    } else {
      global.addEventListener('resize', function () { self.resize(); });
    }
    this.canvas.addEventListener('pointermove', function (e) { self._onMove(e); });
    this.canvas.addEventListener('pointerleave', function () {
      if (self.hover) { self.hover = null; self._syncHoverClass(); self.requestDraw(); }
      if (!self.locked) self._hideTooltip();
    });
    this.canvas.addEventListener('click', function (e) { self._onClick(e); });
    if (this.tooltip) {
      this.tooltip.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-tt-action]');
        if (!btn) return;
        e.stopPropagation();
        var item = self._findItem(self.locked);
        if (!item) return;
        var act = btn.getAttribute('data-tt-action');
        if (act === 'pin' && self.onPin) self.onPin(item.node);
        if (act === 'open') global.open('https://x.com/' + encodeURIComponent(item.node.handle), '_blank', 'noopener');
        if (act === 'close') self.unlock();
      });
    }
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && self.locked) self.unlock(); });
  };

  CircleStudio.prototype.resize = function () {
    var rect = this.stage.getBoundingClientRect();
    var w = Math.round(rect.width), h = Math.round(rect.height);
    if (!w || !h) return; // hidden view — redraw once visible
    var dpr = Math.min(global.devicePixelRatio || 1, 3);
    if (w === this.cssW && h === this.cssH && this.canvas.width === Math.round(w * dpr)) return;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.draw();
  };

  CircleStudio.prototype.setSnapshot = function (snapshot, options) {
    var animate = !options || options.animate !== false;
    var self = this;
    this.snapshot = snapshot || null;
    this.layout = computeLayout(this.snapshot, THEMES[this.themeKey]);
    if (this.snapshot) {
      var owner = this.snapshot.owner || { handle: 'Jinshen0716' };
      [owner].concat(this.snapshot.nodes || []).forEach(function (n) {
        var entry = loadAvatar(n.handle);
        if (!entry.done) entry.promise.then(function () { self.requestDraw(); });
      });
    }
    if (this.hover && !this._findItem(this.hover)) this.hover = null;
    if (animate) this.introStart = performance.now();
    if (this.locked) {
      var item = this._findItem(this.locked);
      if (item) this._showTooltip(item, true); else this.unlock();
    }
    this.requestDraw();
  };

  CircleStudio.prototype.setTheme = function (key) {
    if (!THEMES[key]) return;
    this.themeKey = key;
    this.layout = computeLayout(this.snapshot, THEMES[key]);
    if (this.stage) {
      this.stage.classList.remove('theme-cobalt', 'theme-space', 'theme-editorial');
      this.stage.classList.add('theme-' + key);
    }
    if (this.locked) {
      var item = this._findItem(this.locked);
      if (item) this._showTooltip(item, true);
    }
    this.requestDraw();
  };

  CircleStudio.prototype.requestDraw = function () {
    var self = this;
    if (this.raf) return;
    this.raf = requestAnimationFrame(function () { self.raf = 0; self.draw(); });
  };

  CircleStudio.prototype._geometry = function () {
    var W = this.cssW, H = this.cssH;
    var R = (Math.min(W, H) / 2) * 0.95;
    return { W: W, H: H, cx: W / 2, cy: H / 2, R: R, k: R / 380 };
  };

  CircleStudio.prototype.draw = function () {
    if (!this.cssW || !this.cssH) return;
    var ctx = this.ctx;
    var theme = THEMES[this.themeKey];
    var g = this._geometry();
    this.geo = g;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, g.W, g.H);
    if (!this.snapshot) {
      drawBackground(ctx, g, theme, hashStr(theme.key));
      drawRings(ctx, g, theme, { items: [], rings: theme.ringR.slice(0, 3).map(function (r, i) { return { index: i, radius: r }; }) }, 7);
      return;
    }
    var t = this.introStart ? (performance.now() - this.introStart) / 1000 : Infinity;
    var dur = drawScene(ctx, g, theme, this.snapshot, this.layout, { t: t, hover: this.hover, locked: this.locked });
    if (t < dur + 0.05) this.requestDraw();
  };

  CircleStudio.prototype._local = function (e) {
    var rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  CircleStudio.prototype._hitTest = function (p) {
    var g = this.geo;
    if (!g || !this.snapshot) return null;
    var theme = THEMES[this.themeKey];
    var best = null, bestD = Infinity;
    for (var i = 0; i < this.layout.items.length; i++) {
      var it = this.layout.items[i];
      var x = g.cx + it.ux * g.R, y = g.cy + it.uy * g.R, r = it.ur * g.R * 1.12;
      var d = Math.hypot(p.x - x, p.y - y);
      if (d <= r && d < bestD) { best = it; bestD = d; }
    }
    if (best) return best;
    if (Math.hypot(p.x - g.cx, p.y - g.cy) <= theme.centerR * g.R) return { owner: true };
    return null;
  };

  CircleStudio.prototype._findItem = function (handle) {
    if (!handle) return null;
    for (var i = 0; i < this.layout.items.length; i++) {
      if (this.layout.items[i].node.handle === handle) return this.layout.items[i];
    }
    return null;
  };

  CircleStudio.prototype._syncHoverClass = function () {
    if (this.stage) this.stage.classList.toggle('is-hovering', !!this.hover);
  };

  CircleStudio.prototype._onMove = function (e) {
    var hit = this._hitTest(this._local(e));
    var key = hit ? (hit.owner ? '__owner__' : hit.node.handle) : null;
    if (key !== this.hover) {
      this.hover = key;
      this._syncHoverClass();
      this.requestDraw();
    }
    if (this.locked) return;
    if (hit && !hit.owner) this._showTooltip(hit, false);
    else if (hit && hit.owner) this._showOwnerTooltip();
    else this._hideTooltip();
  };

  CircleStudio.prototype._onClick = function (e) {
    var hit = this._hitTest(this._local(e));
    if (!hit || hit.owner) { this.unlock(); return; }
    if ((e.altKey || e.shiftKey) && this.onPin) { this.onPin(hit.node); return; }
    if (this.locked === hit.node.handle) { this.unlock(); return; }
    this.locked = hit.node.handle;
    this._showTooltip(hit, true);
    if (this.onInspect) this.onInspect(hit.node);
    this.requestDraw();
  };

  CircleStudio.prototype.unlock = function () {
    if (!this.locked) return;
    this.locked = null;
    this._hideTooltip();
    this.requestDraw();
  };

  CircleStudio.prototype._hideTooltip = function () {
    if (!this.tooltip) return;
    this.tooltip.classList.remove('show', 'locked');
  };

  CircleStudio.prototype._placeTooltip = function (x, y, r) {
    var tt = this.tooltip;
    var W = this.cssW || (this.stage && this.stage.clientWidth) || 540;
    var H = this.cssH || (this.stage && this.stage.clientHeight) || 540;
    var tw = Math.min(tt.offsetWidth || 260, Math.max(180, W - 20));
    var th = Math.min(tt.offsetHeight || 200, Math.max(140, H - 20));
    var gap = 14;
    var left = x + r + gap;
    if (left + tw > W - 10) left = x - r - gap - tw;
    if (left < 10 || left + tw > W - 10) left = clamp(x - tw / 2, 10, Math.max(10, W - tw - 10));
    var top = clamp(y - th / 2, 10, Math.max(10, H - th - 10));
    tt.style.left = Math.round(left) + 'px';
    tt.style.top = Math.round(top) + 'px';
  };

  CircleStudio.prototype._showOwnerTooltip = function () {
    if (!this.tooltip || !this.snapshot || !this.geo) return;
    var o = this.snapshot.owner || { handle: 'Jinshen0716', name: 'Hush-Ai' };
    var s = this.snapshot;
    this.tooltip.innerHTML =
      '<div class="tt-head"><img alt="" src="' + escHtml(avatarUrl(o.handle)) + '" />' +
      '<div class="tt-id"><div class="tt-name">' + escHtml(o.name || o.handle) + '</div><div class="tt-handle">@' + escHtml(o.handle) + ' · 圈主</div></div>' +
      '<span class="badge badge-gold">Day ' + escHtml(s.day || '?') + '/' + escHtml(s.totalDays || 90) + '</span></div>' +
      '<div class="tt-stats">' +
      '<div><b>' + escHtml((s.nodes || []).length) + '</b><span>全圈</span></div>' +
      '<div><b>' + escHtml(s.innerRingCount || 7) + '</b><span>内圈</span></div>' +
      '<div><b>+' + escHtml(s.newFacesCount || 0) + '</b><span>新面孔</span></div>' +
      '<div><b>' + escHtml(s.discoveredPublicCount || 0) + '</b><span>公开发现</span></div></div>' +
      '<div class="tt-hint">每日自动更新 · ' + escHtml(s.date || '') + '</div>';
    this.tooltip.classList.add('show');
    this.tooltip.classList.remove('locked');
    var g = this.geo;
    this._placeTooltip(g.cx, g.cy, THEMES[this.themeKey].centerR * g.R);
  };

  CircleStudio.prototype._showTooltip = function (item, locked) {
    if (!this.tooltip || !this.geo) return;
    var n = item.node;
    var d = deltaInfo(n);
    var rank = n.rank || item.order + 1;
    var top = item.ring === 0;
    this.tooltip.innerHTML =
      '<div class="tt-head"><img alt="" src="' + escHtml(avatarUrl(n.handle)) + '" />' +
      '<div class="tt-id"><div class="tt-name">' + escHtml(n.name || n.handle) + (n.pinned ? ' <span style="color:#fcd34d">★</span>' : '') + '</div>' +
      '<div class="tt-handle">@' + escHtml(n.handle) + '</div></div>' +
      '<span class="rank-chip' + (top ? ' top' : '') + '">#' + escHtml(rank) + '</span></div>' +
      '<div class="tt-stats">' +
      '<div><b>' + escHtml(fmtScore(n.score)) + '</b><span>互动分</span></div>' +
      '<div><b>' + escHtml(n.replies || 0) + '</b><span>回复</span></div>' +
      '<div><b>' + escHtml(n.quotes || 0) + '</b><span>引用</span></div>' +
      '<div><b>' + escHtml(n.mentions || 0) + '</b><span>提及</span></div></div>' +
      '<div class="tt-meta"><span class="delta ' + d.cls + '">' + escHtml(d.text) + '</span>' +
      '<span class="badge">' + escHtml(sourceLabel(n.source)) + '</span>' +
      (top ? '<span class="badge badge-gold">内圈 Top ' + escHtml(Math.min(7, (this.snapshot && this.snapshot.nodes && this.snapshot.nodes.length) || 7)) + '</span>' : '') +
      (n.reciprocal ? '<span class="badge badge-cobalt">双向互动</span>' : '') +
      (n.streakDays > 1 ? '<span class="badge">连续 ' + escHtml(n.streakDays) + ' 天</span>' : '') +
      '</div>' +
      (n.note ? '<div class="tt-note">' + escHtml(n.note) + '</div>' : '') +
      '<div class="tt-actions">' +
      '<button type="button" class="btn btn-xs" data-tt-action="pin">' + (n.pinned ? '★ 取消置顶' : '☆ 置顶') + '</button>' +
      '<button type="button" class="btn btn-xs" data-tt-action="open">↗ X 主页</button>' +
      '<button type="button" class="btn btn-xs btn-ghost" data-tt-action="close" aria-label="关闭">✕</button></div>' +
      '<div class="tt-hint">' + (locked ? '已锁定 · 可直接点击上方按钮置顶或关闭' : '点击头像锁定弹窗并操作置顶') + '</div>';
    this.tooltip.classList.add('show');
    this.tooltip.classList.toggle('locked', !!locked);
    var g = this.geo;
    this._placeTooltip(g.cx + item.ux * g.R, g.cy + item.uy * g.R, item.ur * g.R * 1.12);
  };

  CircleStudio.prototype.preloadAll = function (timeoutMs) {
    if (!this.snapshot) return Promise.resolve();
    var owner = this.snapshot.owner || { handle: 'Jinshen0716' };
    var list = [owner].concat(this.snapshot.nodes || []).map(function (n) { return loadAvatar(n.handle).promise; });
    var timeout = new Promise(function (resolve) { setTimeout(resolve, timeoutMs || 6000); });
    return Promise.race([Promise.all(list), timeout]);
  };

  // Offscreen HD exporter → resolves to a data:image/png;base64 URL
  CircleStudio.prototype.exportPNG = function (size) {
    var self = this;
    size = size || EXPORT_SIZE;
    if (!this.snapshot) return Promise.reject(new Error('互动圈数据尚未加载'));
    return this.preloadAll(8000).then(function () {
      var c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      var ctx = c.getContext('2d');
      var s = size / EXPORT_SIZE;
      var R = 772 * s;
      var g = { W: size, H: size, cx: size / 2, cy: 1028 * s, R: R, k: R / 380 };
      var theme = THEMES[self.themeKey];
      drawScene(ctx, g, theme, self.snapshot, self.layout, { t: Infinity, hover: null, locked: null });
      drawBranding(ctx, size, theme, self.snapshot);
      return c.toDataURL('image/png');
    });
  };

  CircleStudio.prototype.destroy = function () {
    if (this._ro) this._ro.disconnect();
    if (this.raf) cancelAnimationFrame(this.raf);
  };

  global.CircleStudio = CircleStudio;
})(typeof window !== 'undefined' ? window : globalThis);
