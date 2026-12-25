/* ==========================================================================
   HushAI Studio v4.0 — Personal X Creator Workbench
   5 Clean Modules: 今天 · 找选题 · 我的内容 · 互动 · 数据复盘 (+ 设置)
   Single-page content lifecycles, zero jargon, strict file-driven state machine
   ========================================================================== */
(function () {
  'use strict';

  const LS_COLOR = 'x90.workbench.colorMode';
  const LS_CIRCLE_THEME = 'x90.workbench.circleTheme';
  const LS_CIRCLE_HOOK = 'x90.workbench.circleHook';
  const LS_ENGINE = 'x90.workbench.defaultEngine';
  const LS_DRAFT_ART = 'x90.draft.article.';
  const LS_DRAFT_SP = 'x90.draft.short.';

  const state = {
    view: 'today',
    // Today
    today: null,
    // Topics (Radar v3.0)
    topicsData: null,
    topicTab: 'hot', // hot | cn-ai | opensource | x | resonance | starred | all
    topicWindow: '24h', // 6h | 24h | 72h | all
    topicSort: 'score', // score | latest | rising
    topicQuery: '',
    topicHideCovered: false,
    selectedTopicFp: '',
    topicStreamVersion: '',
    topicPendingUpdate: null,
    topicHealthOpen: false,
    topicSitesOpen: false,
    topicManualOpen: false,
    topicManualUrl: '',
    topicManualTitle: '',
    topicLimit: 60,
    topicAngleTab: 'article', // article | short | douyin
    topicRefreshing: false,
    // Content (Unified Library + Short Editor + Long Article)
    contentMode: 'list', // list | short | article
    contentFilter: 'all', // all | draft | ready | published
    posts: [],
    shortPosts: [],
    douyin: {
      status: null,
      loading: false,
      open: false,
      log: '',
      schedule: '',
      selectedEpisode: '',
    },
    // Active Short Post
    sp: {
      id: '',
      title: '',
      status: 'draft',
      xUrl: '',
      mainText: '',
      replyText: '',
      threadItems: [],
      sourceUrl: '',
      repoUrl: '',
      savedAt: '',
      dirty: false,
      restoredDraft: false,
      audit: null,
      auditSeq: 0,
      auditFailed: false,
      splitUndo: null,
      dismissedLinkWarn: false,
      drawer: '', // '' | 'source' | 'ai' | 'publish'
      variants: [],
      topic: '',
      verdict: '',
      metrics: '',
      pitfalls: '',
    },
    // Active Long Article (3 tabs: write | assets | publish)
    art: {
      id: '',
      tab: 'publish', // write | assets | publish
      detail: null,
      teaserIdx: 0,
      dirty: false,
      restoredDraft: false,
      savedAt: '',
      draftTitle: '',
      draftShortTitle: '',
      draftMarkdown: '',
      draftTeasers: ['', '', ''],
      draftReply: '',
      draftClip: '',
      coverMain: '',
      coverSubEn: '',
      coverSubZh: '',
      showOrderList: false,
      flywheelDrafts: [],
      seriesPlan: [],
      // Phase 2 RSI Inner Loop (Long-Article Audit & K=3 Hook Tournament)
      longAudit: null,
      auditDrawerOpen: false,
      auditBusy: false,
      tournament: null,
      tourneyOpen: false,
      tourneyBusy: false,
    },
    // Interact (circle | peers)
    interactTab: 'circle',
    circleSnapshot: null,
    circleLoaded: false,
    circleTheme: 'cobalt',
    circleHookKey: 'dataHook',
    circleStudio: null,
    peersRefreshing: false,
    // Analytics (trend | posts | profile | rsi)
    analyticsTab: 'trend',
    analytics: null,
    liveMetrics: null,
    liveMetricsBusy: false,
    rsiState: null,
    rsiBusy: false,
    liveProfile: null,
    growth: null,
    pbDirty: {},
    // Settings
    aiEngines: [],
    aiCustomConfig: {},
    selectedEngine: 'builtin',
    // Modal & CmdK & Unsaved Leave Guard
    activeModalId: '',
    lastFocusEl: null,
    pendingLeaveAction: null,
    cmdkIdx: 0,
    cmdkFiltered: [],
  };

  let spAuditTimer = 0;
  let goldenTickTimer = 0;
  let topicStream = null;
  let topicPollTimer = 0;
  let topicSearchTimer = 0;

  /* -------------------------------------------------------------- helpers */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function lsGet(k, fb) { try { return localStorage.getItem(k) || fb; } catch { return fb; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch {} }

  function saveArtDraftBuffer() {
    if (!state.art.id || !state.art.dirty) return;
    try {
      lsSet(LS_DRAFT_ART + state.art.id, JSON.stringify({
        baseSavedAt: state.art.savedAt || '',
        updatedAt: new Date().toISOString(),
        draftTitle: state.art.draftTitle,
        draftShortTitle: state.art.draftShortTitle,
        draftMarkdown: state.art.draftMarkdown,
        draftTeasers: state.art.draftTeasers,
        draftReply: state.art.draftReply,
        draftClip: state.art.draftClip,
        coverMain: state.art.coverMain,
        coverSubEn: state.art.coverSubEn,
        coverSubZh: state.art.coverSubZh,
      }));
    } catch {}
  }

  function loadArtDraftBuffer(id) {
    if (!id) return null;
    try {
      const raw = lsGet(LS_DRAFT_ART + id, '');
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  function clearArtDraftBuffer(id) {
    if (id) lsDel(LS_DRAFT_ART + id);
  }

  function saveSpDraftBuffer() {
    if (!state.sp.dirty) return;
    const key = LS_DRAFT_SP + (state.sp.id || 'new');
    try {
      lsSet(key, JSON.stringify({
        baseSavedAt: state.sp.savedAt || '',
        updatedAt: new Date().toISOString(),
        title: state.sp.title,
        mainText: state.sp.mainText,
        replyText: state.sp.replyText,
        threadItems: state.sp.threadItems,
        sourceUrl: state.sp.sourceUrl,
        repoUrl: state.sp.repoUrl,
      }));
    } catch {}
  }

  function loadSpDraftBuffer(id) {
    try {
      const raw = lsGet(LS_DRAFT_SP + (id || 'new'), '');
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  function clearSpDraftBuffer(id) {
    lsDel(LS_DRAFT_SP + (id || 'new'));
    if (id) lsDel(LS_DRAFT_SP + 'new');
  }

  function isEditorDirty() {
    if (state.view !== 'content') return false;
    if (state.contentMode === 'article' && state.art.id && state.art.dirty) return true;
    if (state.contentMode === 'short' && state.sp.dirty) return true;
    return false;
  }

  function guardLeaveIfDirty(nextFn) {
    if (!isEditorDirty()) {
      nextFn();
      return;
    }
    state.pendingLeaveAction = nextFn;
    openModal('modalUnsavedGuard');
  }

  function showManualCopyFallback(text) {
    const box = $('#manualCopyBox');
    if (box) box.value = String(text || '');
    openModal('modalManualCopy');
    setTimeout(() => {
      if (box) { box.focus(); box.select(); }
    }, 40);
    toast('自动复制失败，请手动按 ⌘C / Ctrl+C 复制（未标记为已复制）', 'warn');
  }

  function fmtNum(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString('zh-CN') : esc(v);
  }

  function fmtCompactNum(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '0';
    if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 1 : 2).replace(/\.?0+$/, '') + '万';
    return n.toLocaleString('zh-CN');
  }

  function normalizeLiveMetrics(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const src = raw.snapshot && typeof raw.snapshot === 'object' ? raw.snapshot : raw;
    return {
      syncedAt: src.syncedAt || null,
      handle: src.handle || 'Jinshen0716',
      summary: src.summary || null,
      articles: Array.isArray(src.articles) ? src.articles : [],
      statuses: Array.isArray(src.statuses) ? src.statuses : [],
      matchedPosts: Array.isArray(src.matchedPosts) ? src.matchedPosts : [],
      backfilledPosts: Array.isArray(src.backfilledPosts) ? src.backfilledPosts : [],
    };
  }

  function findPeerLatestPost(handle) {
    const low = String(handle || '').replace(/^@+/, '').toLowerCase();
    if (!low) return null;
    const map = state.circleSnapshot?.peerLatestPosts;
    if (map && map[low]) return map[low];
    const node = (state.circleSnapshot?.nodes || []).find((n) => String(n.handle || '').toLowerCase() === low);
    return node?.latestPost || null;
  }

  function renderPeerLatestPostHtml(lp) {
    if (!lp || (!lp.text && !lp.url)) return '';
    const rel = lp.createdAt ? fmtRelativeTime(lp.createdAt) : null;
    const views = Number(lp.views || 0);
    const bookmarks = Number(lp.bookmarks || 0);
    const likes = Number(lp.likes || 0);
    const statsParts = [];
    if (views > 0) statsParts.push(fmtCompactNum(views) + ' 浏览');
    if (bookmarks > 0) statsParts.push(fmtCompactNum(bookmarks) + ' 收藏');
    if (views === 0 && likes > 0) statsParts.push(fmtCompactNum(likes) + ' 赞');
    if (rel && rel.label && rel.label !== '时间未知') statsParts.push(rel.label);

    return (
      '<div class="peer-latest-post">' +
        '<div class="peer-latest-head">' +
          '<div class="row wrap" style="gap:6px;">' +
            '<span class="tag blue">最新动态</span>' +
            (statsParts.length ? '<span class="xs faint peer-latest-metrics">' + esc(statsParts.join(' · ')) + '</span>' : '') +
          '</div>' +
          (lp.url
            ? '<a class="peer-latest-cta" href="' + esc(lp.url) + '" target="_blank" rel="noopener">去写增量评论 ↗</a>'
            : '') +
        '</div>' +
        (lp.text ? '<div class="peer-latest-text" title="' + esc(lp.text) + '">' + esc(lp.text) + '</div>' : '') +
      '</div>'
    );
  }

  function fmtTimeHM(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    } catch { return ''; }
  }

  function fmtDateTimeFull(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    } catch { return ''; }
  }

  function fmtRelativeTime(publishedAt, firstSeenAt) {
    const useIso = publishedAt || firstSeenAt;
    const isFallback = !publishedAt && Boolean(firstSeenAt);
    if (!useIso) return { label: '时间未知', exact: '', isFallback: false };
    const ts = new Date(useIso).getTime();
    if (!Number.isFinite(ts)) return { label: '时间未知', exact: '', isFallback: false };
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    let rel = '刚刚';
    if (diffSec >= 60 && diffSec < 3600) rel = Math.floor(diffSec / 60) + ' 分钟前';
    else if (diffSec >= 3600 && diffSec < 86400) rel = Math.floor(diffSec / 3600) + ' 小时前';
    else if (diffSec >= 86400) rel = Math.floor(diffSec / 86400) + ' 天前';
    return {
      label: isFallback ? ('首次发现 ' + rel) : rel,
      exact: (isFallback ? '首次发现于 ' : '发布于 ') + fmtDateTimeFull(useIso),
      isFallback,
    };
  }

  function toastUndo(msg, undoLabel, onUndo, durationMs = 5200) {
    const wrap = $('#toastWrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast info';
    const span = document.createElement('span');
    span.textContent = msg;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-undo-btn';
    btn.textContent = undoLabel || '撤销';
    el.appendChild(span);
    el.appendChild(btn);
    let closed = false;
    const closeNow = () => {
      if (closed) return;
      closed = true;
      el.classList.add('out');
      setTimeout(() => el.remove(), 220);
    };
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeNow();
      if (typeof onUndo === 'function') onUndo();
    });
    wrap.appendChild(el);
    setTimeout(closeNow, durationMs);
    while (wrap.children.length > 3) wrap.firstChild.remove();
  }

  function xLen(text) {
    if (window.XText && typeof window.XText.xWeightedLength === 'function') {
      return window.XText.xWeightedLength(text);
    }
    return String(text || '').length;
  }

  function toast(msg, type, opts) {
    const wrap = $('#toastWrap');
    if (!wrap) return;
    const key = opts && opts.key ? String(opts.key) : '';
    if (key) {
      const existing = wrap.querySelector('[data-toast-key="' + key + '"]');
      if (existing) existing.remove();
    }
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    if (key) el.setAttribute('data-toast-key', key);
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.classList.add('out'), 2400);
    setTimeout(() => el.remove(), 2700);
    while (wrap.children.length > 3) wrap.firstChild.remove();
  }

  async function api(url, opts) {
    const o = opts || {};
    const init = { method: o.method || 'GET' };
    if (o.body !== undefined) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(o.body);
    }
    const res = await fetch(url, init);
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok || (data && data.error)) {
      throw new Error((data && data.error) || ('请求失败 (' + res.status + ')'));
    }
    return data;
  }

  const ICON = {
    check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>',
    checkPlain: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L20 7"/></svg>',
    warn: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m10.29 3.86-8.4 14.55A2 2 0 0 0 3.6 21h16.8a2 2 0 0 0 1.71-2.59L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4M12 17h.01"/></svg>',
    clock: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    img: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
    spark: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/></svg>',
    ext: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M7 7h10v10"/></svg>',
    dots: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>',
    upload: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>',
  };

  function flashCopied(btn, text) {
    if (!btn || btn.dataset.copyTimer) return;
    const prev = btn.innerHTML;
    btn.classList.add('is-copied');
    btn.innerHTML = ICON.checkPlain + '<span>' + esc(text || '已复制') + '</span>';
    btn.dataset.copyTimer = String(setTimeout(() => {
      btn.classList.remove('is-copied');
      btn.innerHTML = prev;
      delete btn.dataset.copyTimer;
    }, 1200));
  }

  async function copyText(text, msg, btn) {
    const str = String(text || '');
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(str);
        ok = true;
      }
    } catch {}
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
      document.body.appendChild(ta);
      ta.select();
      try { ok = Boolean(document.execCommand('copy')); } catch { ok = false; }
      ta.remove();
    }
    if (!ok) {
      showManualCopyFallback(str);
      return false;
    }
    if (btn) flashCopied(btn);
    toast(msg || '已复制');
    return true;
  }

  async function copyRich(html, plain, msg, btn) {
    let ok = false;
    try {
      if (window.ClipboardItem && navigator.clipboard && typeof navigator.clipboard.write === 'function') {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html || ''], { type: 'text/html' }),
            'text/plain': new Blob([plain || ''], { type: 'text/plain' }),
          }),
        ]);
        ok = true;
      }
    } catch {}
    if (!ok) {
      const div = document.createElement('div');
      div.contentEditable = 'true';
      div.style.cssText = 'position:fixed;left:-9999px;top:0;';
      div.innerHTML = html || '';
      document.body.appendChild(div);
      const range = document.createRange();
      range.selectNodeContents(div);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      try { ok = Boolean(document.execCommand('copy')); } catch { ok = false; }
      sel.removeAllRanges();
      div.remove();
    }
    if (!ok) {
      showManualCopyFallback(plain || html || '');
      return false;
    }
    if (btn) flashCopied(btn);
    toast(msg || '富文本正文已复制');
    return true;
  }

  /* -------------------------------------------------------- Theme & Chrome */
  function getColorMode() {
    return document.documentElement.dataset.mode === 'light' ? 'light' : 'dark';
  }
  function applyColorMode(mode) {
    const m = mode === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.mode = m;
    lsSet(LS_COLOR, m);
    $$('[data-action="set-theme"]').forEach((button) => {
      const selected = button.dataset.mode === m;
      button.classList.toggle('btn-primary', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    const meta = $('#metaThemeColor');
    if (meta) meta.setAttribute('content', m === 'light' ? '#F6F3EC' : '#0B0D11');
  }

  function updateTopbar(crumbHtml, statusText) {
    if ($('#topbarCrumb') && crumbHtml) $('#topbarCrumb').innerHTML = crumbHtml;
    if ($('#topbarStatus') && statusText !== undefined) $('#topbarStatus').textContent = statusText;
  }

  function syncNavGlider() {
    if (window.StudioMotion && window.innerWidth > 780) {
      window.StudioMotion.syncGlider($('#mainNav'), '.nav-item.active');
    }
  }

  /* ------------------------------------------------------------ Navigation */
  const VIEW_ALIASES = {
    today: 'today',
    topics: 'topics',
    content: 'content',
    shortpost: 'content',
    publish: 'content',
    chronicles: 'chronicles',
    bio: 'chronicles',
    neural: 'neural',
    pipeline: 'neural',
    'ip-brand': 'ip-brand',
    interact: 'interact',
    circle: 'interact',
    analytics: 'analytics',
    playbook: 'analytics',
    settings: 'settings',
  };

  function syncRouteUrl(params = {}, { replace = false, skip = false } = {}) {
    if (skip || !window.history || !window.history.pushState) return;
    const url = new URL(window.location.href);
    const keys = ['view', 'mode', 'id', 'tab', 'filter', 'window', 'sort', 'q'];
    keys.forEach((k) => {
      if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
        url.searchParams.set(k, String(params[k]));
      } else {
        url.searchParams.delete(k);
      }
    });
    const nextHref = url.toString();
    if (nextHref === window.location.href) return;
    window.history[replace ? 'replaceState' : 'pushState'](params, '', nextHref);
  }

  function buildTopicsRouteParams() {
    const p = { view: 'topics' };
    if (state.topicTab && state.topicTab !== 'hot') p.tab = state.topicTab;
    if (state.topicWindow && state.topicWindow !== '24h') p.window = state.topicWindow;
    if (state.topicSort && state.topicSort !== 'score') p.sort = state.topicSort;
    if (state.topicQuery && state.topicQuery.trim()) p.q = state.topicQuery.trim();
    return p;
  }

  async function switchView(rawView, opts = {}) {
    const view = VIEW_ALIASES[rawView] || 'today';
    const isLeavingEditor = !opts.skipGuard && !opts.fromPopState && isEditorDirty() && (view !== 'content' || (!opts.keepMode && rawView !== 'content'));
    if (isLeavingEditor) {
      guardLeaveIfDirty(() => switchView(rawView, { ...opts, skipGuard: true }));
      return;
    }

    state.view = view;

    if (!opts.fromPopState && !opts.deferRouteSync) {
      const routeParams = view === 'topics' ? buildTopicsRouteParams() : { view };
      if (view === 'content' && !opts.keepMode && rawView !== 'shortpost' && rawView !== 'publish') {
        if (state.contentFilter !== 'all') routeParams.filter = state.contentFilter;
      }
      if (view === 'interact' && state.interactTab) routeParams.tab = state.interactTab;
      if (view === 'analytics' && state.analyticsTab) routeParams.tab = state.analyticsTab;
      syncRouteUrl(routeParams, { replace: Boolean(opts.replaceHistory) });
    }

    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    $$('.sidebar .nav-item[data-view]').forEach((b) => {
      const on = b.dataset.view === view;
      b.classList.toggle('active', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    requestAnimationFrame(syncNavGlider);

    const bjTime = state.today?.beijing?.timeStr ? '北京时间 ' + state.today.beijing.timeStr : '';

    if (view === 'today') {
      updateTopbar('<strong>今天</strong>', bjTime);
      document.title = '今天 · HushAI Studio';
      await loadToday();
    } else if (view === 'topics') {
      updateTopbar('<strong>找选题</strong>', bjTime);
      document.title = '找选题 · HushAI Studio';
      ensureTopicsStream();
      await loadTopics({ mergePending: true });
    } else if (view === 'content') {
      if (rawView === 'shortpost' && !opts.keepMode) {
        await openShortEditor(null, null, { fromPopState: opts.fromPopState, replaceHistory: opts.replaceHistory, skipGuard: true });
      } else if (rawView === 'publish' && !opts.keepMode) {
        await loadAllContent();
        if (state.posts[0]) await openArticle(state.posts[0].id, 'publish', { fromPopState: opts.fromPopState, replaceHistory: opts.replaceHistory, skipGuard: true });
        else renderContent();
      } else {
        if (!opts.keepMode) state.contentMode = 'list';
        await loadAllContent();
        renderContent();
      }
    } else if (view === 'chronicles') {
      updateTopbar('<strong>人物传</strong>', bjTime);
      document.title = '人物传 · HushAI Studio';
      if (window.StudioChronicles) {
        await window.StudioChronicles.enter({ id: opts.chronicleId || '', tab: opts.chronicleTab || '' });
      }
    } else if (view === 'neural') {
      updateTopbar('<strong>神经流水线</strong>', '本地自动化执行中枢');
      document.title = '神经流水线 · HushAI Studio';
      if (window.StudioNeural) {
        await window.StudioNeural.enter();
      }
    } else if (view === 'ip-brand') {
      updateTopbar('<strong>IP 资产库</strong>', bjTime);
      document.title = 'IP 资产库 · HushAI Studio';
      await window.IpBrandModule?.enter();
    } else if (view === 'interact') {
      if (rawView === 'circle') state.interactTab = 'circle';
      updateTopbar('<strong>互动</strong>', bjTime);
      document.title = '互动 · HushAI Studio';
      await loadInteract();
    } else if (view === 'analytics') {
      if (rawView === 'playbook') state.analyticsTab = 'profile';
      updateTopbar('<strong>数据复盘</strong>', bjTime);
      document.title = '数据复盘 · HushAI Studio';
      await loadAnalyticsView();
    } else if (view === 'settings') {
      updateTopbar('<strong>设置</strong>', '');
      document.title = '设置 · HushAI Studio';
      await loadSettingsView();
    }
  }

  async function restoreRouteFromUrl({ replace = false, fromPopState = false } = {}) {
    const qp = new URLSearchParams(window.location.search);
    const rawView = qp.get('view') || 'today';
    const view = VIEW_ALIASES[rawView] || 'today';
    const mode = qp.get('mode') || '';
    const id = qp.get('id') || '';
    const tab = qp.get('tab') || '';
    const filter = qp.get('filter') || '';

    const qpWindow = qp.get('window') || '';
    const qpSort = qp.get('sort') || '';
    const qpQ = qp.get('q') || '';
    if (view === 'topics') {
      const validTabs = ['hot', 'cn-ai', 'opensource', 'x', 'resonance', 'starred', 'all'];
      if (validTabs.includes(tab)) state.topicTab = tab;
      else if (filter === 'all') state.topicTab = 'all';
      else if (filter === 'seriesA') state.topicTab = 'cn-ai';
      else if (filter === 'seriesB') state.topicTab = 'opensource';
      else state.topicTab = 'hot';
      state.topicWindow = ['6h', '24h', '72h', 'all'].includes(qpWindow) ? qpWindow : '24h';
      state.topicSort = ['score', 'latest', 'rising'].includes(qpSort) ? qpSort : 'score';
      state.topicQuery = qpQ;
    }
    if (view === 'content' && ['all', 'draft', 'ready', 'published'].includes(filter)) {
      state.contentFilter = filter;
    }
    if (view === 'interact' && ['circle', 'peers'].includes(tab)) {
      state.interactTab = tab;
    }
    if (view === 'analytics' && ['trend', 'posts', 'profile', 'rsi'].includes(tab)) {
      state.analyticsTab = tab;
    }

    if (view === 'content' && mode === 'article' && id) {
      await openArticle(id, tab || 'publish', { fromPopState, replaceHistory: replace, skipGuard: true });
      return;
    }
    if (view === 'content' && mode === 'short') {
      await openShortEditor(id && id !== 'new' ? id : null, null, { fromPopState, replaceHistory: replace, skipGuard: true });
      return;
    }
    if (view === 'chronicles') {
      await switchView('chronicles', { fromPopState, replaceHistory: replace, skipGuard: true, chronicleId: id, chronicleTab: tab });
      return;
    }
    await switchView(rawView, { fromPopState, replaceHistory: replace, skipGuard: true });
  }

  /* ======================================================================
     MODULE 1 · 今天 (Today State-Driven Home — 1:1 Mockup 01 & 04)
     ====================================================================== */
  async function loadToday() {
    try {
      const data = await api('/api/today');
      state.today = data;
      const badge = $('#navUnlinkedBadge');
      if (badge) {
        const n = data.counts?.unlinked || 0;
        badge.style.display = n > 0 ? '' : 'none';
        badge.textContent = String(n);
      }
      if (state.view === 'today') {
        updateTopbar('<strong>今天</strong>', '北京时间 ' + (data.beijing?.timeStr || '--:--'));
        renderToday();
      }
    } catch (err) {
      if ($('#todayMount')) {
        $('#todayMount').innerHTML = '<div class="empty-state"><strong>无法加载今日状态</strong>' + esc(err.message) + '</div>';
      }
    }
  }

  function computeLiveGoldenHint(h) {
    if (!h || h.kind !== 'golden_hour' || !h.goldenHourEndAt) return { remainMin: null, text: h?.hint || '' };
    const remMs = new Date(h.goldenHourEndAt).getTime() - Date.now();
    if (remMs <= 0) return { remainMin: 0, text: '黄金 1 小时回评已结束' };
    const mins = Math.max(1, Math.ceil(remMs / 60000));
    return { remainMin: mins, text: '发布后 1 小时黄金回评还剩 ' + mins + ' 分钟' };
  }

  function refreshLiveGoldenCountdown() {
    if (state.view !== 'today') return;
    const h = state.today?.heroTask;
    if (!h || h.kind !== 'golden_hour' || !h.goldenHourEndAt) return;
    const live = computeLiveGoldenHint(h);
    const el = $('#goldenCountdownText');
    if (live.remainMin === 0) {
      loadToday();
      return;
    }
    if (el) el.textContent = live.text;
  }

  function renderToday() {
    const t = state.today;
    const mount = $('#todayMount');
    if (!t || !mount) return;
    const h = t.heroTask || {};
    const exp = t.experiment || { currentDay: 0, activeDay: 1, nextDay: 1, totalDays: 90, publishedCount: 0, inProgressCount: 0, grid: [] };
    const unlinked = t.unlinkedPosts || [];
    const drafts = t.recentDrafts || [];
    const liveGolden = computeLiveGoldenHint(h);
    const hintText = h.kind === 'golden_hour' ? liveGolden.text : (h.hint || '');

    const primaryBtnHtml = h.primaryCta
      ? (h.primaryCta.url
        ? '<a class="btn btn-lg btn-primary" href="' + esc(h.primaryCta.url) + '" target="_blank" rel="noopener">' + esc(h.primaryCta.label) + '</a>'
        : '<button class="btn btn-lg btn-primary" type="button" data-action="today-cta" data-kind="primary">' + esc(h.primaryCta.label) + '</button>')
      : '';

    const secondaryBtnHtml = h.secondaryCta
      ? (h.secondaryCta.url
        ? '<a class="btn btn-text" href="' + esc(h.secondaryCta.url) + '" target="_blank" rel="noopener">' + esc(h.secondaryCta.label) + '</a>'
        : '<button class="btn btn-text" type="button" data-action="today-cta" data-kind="secondary">' + esc(h.secondaryCta.label) + '</button>')
      : '';

    const unlinkedHint = unlinked.length
      ? '<button class="btn btn-text xs" type="button" data-action="open-article" data-id="' + esc(unlinked[0].id) + '" data-tab="publish">' +
          esc(unlinked.map((u) => 'Day ' + u.day).join('、')) + ' 尚未回填 X 链接 · 去补充' +
        '</button>'
      : '<span class="hero-cover-caption">当前所有定稿均已关联 X 链接</span>';

    const draftsHtml = drafts.length
      ? '<div class="draft-list">' + drafts.map((d) =>
          '<div class="draft-row" role="button" tabindex="0" data-action="open-today-draft" data-kind="' + esc(d.kind) + '" data-id="' + esc(d.id) + '" data-tab="' + esc(d.tab || 'publish') + '">' +
            '<div style="min-width:0;">' +
              '<div class="draft-title">' + esc(d.title) + '</div>' +
              '<div class="draft-meta">' + esc(d.meta) + '</div>' +
            '</div>' +
            '<span class="btn-text small" style="white-space:nowrap;">' + esc(d.cta) + '</span>' +
          '</div>'
        ).join('') + '</div>'
      : '<div class="empty-state" style="padding:24px 12px;"><strong>没有未完成的草稿</strong><button class="btn btn-sm" type="button" data-action="create-short-now" style="margin-top:8px;">写一条新短帖</button></div>';

    const gridCells = (exp.grid || []).map((cell) => {
      const cls = ['day-cell', 'state-' + cell.state, cell.isToday ? 'is-today' : '', cell.postId ? 'has-post' : ''].filter(Boolean).join(' ');
      const act = cell.postId ? ' data-action="open-article" data-id="' + esc(cell.postId) + '" data-tab="publish"' : '';
      return '<button type="button" class="' + cls + '"' + act + ' title="' + esc(cell.title) + '" aria-label="' + esc(cell.title) + '"></button>';
    }).join('');

    const heroDayText = h.dayLabel || (h.day ? ('Day ' + h.day + ' / ' + exp.totalDays) : ('Day ' + (exp.nextDay || 1) + ' / ' + exp.totalDays));
    const rightHeroVisual = h.recordType === 'short'
      ? '<div class="hero-cover-thumb" data-action="open-short" data-id="' + esc(h.recordId || '') + '" style="display:flex;flex-direction:column;justify-content:center;align-items:flex-start;padding:18px;gap:6px;cursor:pointer;" title="打开刚发布的短帖">' +
          '<span class="tag green">刚发布短帖</span>' +
          '<div style="font-size:15px;font-weight:600;color:var(--text);line-height:1.45;">' + esc(h.subtitle ? h.subtitle.replace(/ · 发布后黄金互动窗口$/, '') : '最新短帖') + '</div>' +
          '<div class="xs faint">点击查看或修改这条短帖记录</div>' +
        '</div>'
      : (h.coverUrl
          ? '<div class="hero-cover-thumb" data-action="open-article" data-id="' + esc(h.postId || '') + '" data-tab="publish" title="打开文章发布页"><img src="' + esc(h.coverUrl) + '" alt="封面预览" /></div>'
          : '<div class="hero-cover-thumb" style="display:grid;place-items:center;color:var(--text-3);font-size:13px;">暂无封面</div>');

    const progressSummary = '已发布 ' + (exp.publishedCount || 0) + ' / ' + exp.totalDays +
      (exp.inProgressCount > 0 ? ' · 进行中 ' + exp.inProgressCount : '');

    const topTopics = Array.isArray(t.topTopics) ? t.topTopics : [];
    const todayTopicsHtml = topTopics.length
      ? '<div class="card" style="margin-bottom:20px;">' +
          '<div class="card-head" style="margin-bottom:12px;">' +
            '<div class="row" style="gap:8px;"><h3 class="card-title">今日 Top 3 实时爆点</h3><span class="tag blue">24 路信源 · 实时衰减排序</span></div>' +
            '<button class="btn btn-text small" type="button" data-action="nav" data-view="topics">进入选题雷达 →</button>' +
          '</div>' +
          '<div class="today-topics-grid">' +
            topTopics.slice(0, 3).map((tp) => {
              const rel = fmtRelativeTime(tp.publishedAt, tp.firstSeenAt);
              const badgeHtml = (tp.badgeLabels || []).slice(0, 2).map((lbl, bi) => {
                const code = (tp.badges || [])[bi] || '';
                const cls = code === 'NEW' ? 'badge-new' : code === 'RISING' ? 'badge-rising' : code === 'RESONANCE' ? 'badge-resonance' : code === 'X' ? 'badge-x' : '';
                return '<span class="tag ' + cls + '">' + esc(lbl) + '</span>';
              }).join('');
              return '<div class="today-topic-card" role="button" tabindex="0" data-action="open-today-topic" data-fp="' + esc(tp.fingerprint || '') + '" data-starred="' + (tp.starred ? '1' : '0') + '">' +
                '<div>' +
                  '<div class="row between wrap" style="gap:6px;margin-bottom:6px;">' +
                    '<div class="row wrap" style="gap:5px;"><span class="tag">' + esc(tp.source || tp.sourceName || '公开源') + '</span>' + (tp.starred ? '<span class="tag amber">⭐ 待写</span>' : '') + badgeHtml + '</div>' +
                    '<span class="xs faint" style="font-variant-numeric:tabular-nums;">' + esc(tp.scores?.total || 0) + '分</span>' +
                  '</div>' +
                  '<div style="font-size:14px;font-weight:600;line-height:1.45;color:var(--text);">' + esc(tp.title) + '</div>' +
                  '<div class="xs muted" style="margin-top:5px;line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">' + esc(tp.whyNow || tp.summary || '') + '</div>' +
                '</div>' +
                '<div class="row between" style="padding-top:6px;border-top:1px solid var(--line-soft);">' +
                  '<span class="xs faint" title="' + esc(rel.exact) + '">' + esc(rel.label) + '</span>' +
                  '<span class="xs" style="color:var(--link);">查看切入角度 →</span>' +
                '</div>' +
              '</div>';
            }).join('') +
          '</div>' +
        '</div>'
      : '';

    mount.innerHTML =
      '<div class="page-head">' +
        '<h1 class="page-title">今天</h1>' +
        '<div class="page-sub">' + esc(t.beijing?.dateLabel || '') + ' · 90天手搓公开实验</div>' +
      '</div>' +

      // Hero Card (65% Left Task + 35% Right Cover / Short Card)
      '<div class="card hero-card">' +
        '<div class="hero-left">' +
          '<div class="hero-meta-row">' +
            '<span class="status-pill ' + esc(h.statusTone || 'blue') + '"><span class="status-dot"></span>' + esc(h.statusLabel || '待开始') + '</span>' +
            '<span class="hero-day-brush">' + esc(heroDayText) + '</span>' +
          '</div>' +
          '<h2 class="hero-title">' + esc(h.title || '') + '</h2>' +
          '<div class="hero-sub">' + esc(h.subtitle || '') + '</div>' +
          (hintText ? '<div class="hero-hint ' + esc(h.hintTone || '') + '">' + ICON.clock + '<span' + (h.kind === 'golden_hour' ? ' id="goldenCountdownText"' : '') + '>' + esc(hintText) + '</span></div>' : '') +
          '<div class="hero-actions">' + primaryBtnHtml + secondaryBtnHtml + '</div>' +
        '</div>' +
        '<div class="hero-right">' +
          rightHeroVisual +
          unlinkedHint +
        '</div>' +
      '</div>' +

      todayTopicsHtml +

      // Bottom Two Columns: Recent Drafts + 90-Day Experiment Grid
      '<div class="split-today">' +
        '<div class="card">' +
          '<div class="card-head">' +
            '<h3 class="card-title">最近草稿</h3>' +
            '<button class="btn btn-text small" type="button" data-action="nav" data-view="content">查看全部 →</button>' +
          '</div>' +
          draftsHtml +
        '</div>' +

        '<div class="card">' +
          '<div class="card-head">' +
            '<h3 class="card-title">90 天实验进度</h3>' +
            '<span class="small faint" style="font-variant-numeric:tabular-nums;">' + esc(progressSummary) + '</span>' +
          '</div>' +
          '<div class="day-grid-90" aria-label="90 天公开实验进度矩阵">' + gridCells + '</div>' +
          '<div class="row between" style="gap:10px;padding-top:10px;border-top:1px solid var(--line-soft);">' +
            '<span class="xs muted" style="min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">准备 Day ' + esc(exp.nextDay || 1) + ' 选题 · 从 24 路实时信源挑一个值得动手的项目</span>' +
            '<button class="btn btn-text small" type="button" data-action="nav" data-view="topics" style="white-space:nowrap;flex-shrink:0;padding:2px 0;">去挑选题 →</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ======================================================================
     MODULE 2 · 找选题 (Topic Radar v3.0 — Real-Time SSE, Resonance & Angles)
     ====================================================================== */
  function buildTopicsApiUrl({ includeSince = false } = {}) {
    const qp = new URLSearchParams();
    qp.set('tab', state.topicTab || 'hot');
    qp.set('window', state.topicWindow || '24h');
    qp.set('sort', state.topicSort || 'score');
    if (state.topicQuery && state.topicQuery.trim()) qp.set('q', state.topicQuery.trim());
    if (state.topicHideCovered) qp.set('hideCovered', '1');
    if (includeSince && state.topicsData?.version) qp.set('since', state.topicsData.version);
    return '/api/topics?' + qp.toString();
  }

  function renderPendingTopicsBanner() {
    const slot = $('#topicPendingSlot');
    if (!slot) return;
    if (!state.topicPendingUpdate) {
      slot.innerHTML = '';
      return;
    }
    const n = Number(state.topicPendingUpdate.newCount || 0);
    slot.innerHTML =
      '<button type="button" class="new-items-pill" data-action="topic-merge-pending">' +
        '↑ 雷达刚捕获新变化' + (n > 0 ? '（' + n + ' 条新爆点）' : '') + ' · 点击合并最新榜单' +
      '</button>';
  }

  function ensureTopicsStream() {
    if (topicStream || typeof EventSource !== 'function') return;
    try {
      topicStream = new EventSource('/api/topics/stream');
      topicStream.addEventListener('hello', (ev) => {
        try {
          const msg = JSON.parse(ev.data || '{}');
          if (msg.version) state.topicStreamVersion = msg.version;
        } catch {}
      });
      topicStream.addEventListener('updated', (ev) => {
        try {
          const msg = JSON.parse(ev.data || '{}');
          if (!msg.version) return;
          if (state.topicStreamVersion && msg.version === state.topicStreamVersion) return;
          state.topicStreamVersion = msg.version;
          if (state.topicsData?.fetchedAt && msg.fetchedAt && msg.fetchedAt === state.topicsData.fetchedAt) return;
          if (state.topicsData?.allTopics?.length) {
            state.topicPendingUpdate = {
              version: msg.version,
              newCount: Number(msg.newCount || 0),
              fetchedAt: msg.fetchedAt || '',
            };
            if (state.view === 'topics') renderPendingTopicsBanner();
          } else if (state.view === 'topics') {
            loadTopics({ mergePending: true, silent: true });
          }
        } catch {}
      });
      topicStream.onerror = () => {
        // Browser EventSource auto-reconnects; fallback poll also guards visibility
      };
    } catch {}
    if (!topicPollTimer) {
      topicPollTimer = setInterval(() => {
        if (document.hidden || state.view !== 'topics') return;
        checkTopicsUpdateConditional();
      }, 45000);
    }
  }

  async function checkTopicsUpdateConditional() {
    if (!state.topicsData?.version) return;
    try {
      const res = await fetch(buildTopicsApiUrl({ includeSince: true }));
      if (res.status === 304) return;
      if (!res.ok) return;
      const next = await res.json();
      if (next && next.version && next.version !== state.topicsData.version) {
        state.topicPendingUpdate = {
          version: next.version,
          newCount: Number(next.newCount || 0),
          fetchedAt: next.fetchedAt || '',
          prefetchedPayload: next,
        };
        if (state.view === 'topics') renderPendingTopicsBanner();
      }
    } catch {}
  }

  async function loadTopicBriefing({ silent = true } = {}) {
    try {
      const res = await fetch('/api/topics/briefing');
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok) {
        state.topicBriefing = data.briefing || null;
        state.topicBriefingDates = Array.isArray(data.archiveDates) ? data.archiveDates : [];
        if (state.view === 'topics') renderTopics();
      }
    } catch (err) {
      if (!silent) toast('读取 AI 选题简报失败：' + err.message, 'warn');
    }
  }

  async function loadTopics({ mergePending = true, silent = false } = {}) {
    try {
      if (state.topicBriefing === undefined) {
        state.topicBriefing = null;
        loadTopicBriefing({ silent: true });
      }
      if (mergePending && state.topicPendingUpdate?.prefetchedPayload) {
        state.topicsData = state.topicPendingUpdate.prefetchedPayload;
        state.topicPendingUpdate = null;
        ensureSelectedTopicFp();
        renderTopics();
        return;
      }
      const res = await fetch(buildTopicsApiUrl({ includeSince: false }));
      if (res.status === 304) {
        state.topicPendingUpdate = null;
        renderTopics();
        return;
      }
      const data = await res.json();
      if (!res.ok || (data && data.error)) {
        throw new Error((data && data.error) || ('加载失败 (' + res.status + ')'));
      }
      state.topicsData = data;
      if (mergePending) state.topicPendingUpdate = null;
      state.topicRefreshing = Boolean(data.refreshing);
      ensureSelectedTopicFp();
      renderTopics();
    } catch (err) {
      if (!silent && $('#topicsMount')) {
        $('#topicsMount').innerHTML = '<div class="empty-state"><strong>加载选题失败</strong>' + esc(err.message) + '</div>';
      }
    }
  }

  function getVisibleTopics() {
    // Strictly preserve backend order (keeps MMR diversity intact for score sort!)
    return Array.isArray(state.topicsData?.allTopics) ? state.topicsData.allTopics : [];
  }

  function ensureSelectedTopicFp() {
    const list = getVisibleTopics();
    if (!list.length) {
      state.selectedTopicFp = '';
      return;
    }
    if (!state.selectedTopicFp || !list.some((t) => t.fingerprint === state.selectedTopicFp)) {
      state.selectedTopicFp = list[0].fingerprint || '';
    }
  }

  function getSelectedTopic() {
    const list = getVisibleTopics();
    if (!list.length) return null;
    return list.find((t) => t.fingerprint === state.selectedTopicFp) || list[0] || null;
  }

  function badgeClassByCode(code) {
    if (code === 'NEW') return 'badge-new';
    if (code === 'RISING') return 'badge-rising';
    if (code === 'RESONANCE') return 'badge-resonance';
    if (code === 'X') return 'badge-x';
    if (code === 'COOLING') return 'badge-cooling';
    return '';
  }

  function renderTopicBadges(topic) {
    const codes = Array.isArray(topic.badges) ? topic.badges : [];
    const labels = Array.isArray(topic.badgeLabels) && topic.badgeLabels.length ? topic.badgeLabels : codes;
    return labels.map((lbl, idx) => {
      const code = codes[idx] || '';
      return '<span class="tag ' + badgeClassByCode(code) + '">' + esc(lbl) + '</span>';
    }).join('');
  }

  function renderMiniScoreBars(scores = {}) {
    const dims = [
      { k: '热度 H', v: Number(scores.H || 0) },
      { k: '新鲜 F', v: Number(scores.F_eff ?? scores.F ?? 0) },
      { k: '适配 P', v: Number(scores.P || 0) },
      { k: '共振 R', v: Number(scores.Rn ?? scores.R ?? 0) },
      { k: '飙升 V', v: Number(scores.V || 0) },
    ];
    const title = dims.map((d) => d.k + ' ' + Math.round(d.v * 100)).join(' · ');
    return '<div class="score-bars" title="' + esc(title) + '">' +
      dims.map((d) => '<span style="height:' + Math.max(2, Math.round(Math.min(1, Math.max(0, d.v)) * 14)) + 'px;"></span>').join('') +
      '</div>';
  }

  function buildXSearchUrl(topic) {
    const entities = Array.isArray(topic?.entities) ? topic.entities.filter(Boolean) : [];
    const q = entities.length ? entities.slice(0, 2).join(' ') : String(topic?.title || '').slice(0, 24);
    return 'https://x.com/search?q=' + encodeURIComponent(q) + '&f=live';
  }

  function renderTopics() {
    const mount = $('#topicsMount');
    if (!mount) return;
    const td = state.topicsData || {};
    const list = getVisibleTopics();
    ensureSelectedTopicFp();
    const sel = getSelectedTopic();
    const userState = td.userState || { starred: [], hidden: [], mutedSources: [], mutedKeywords: [], autoRefresh: true };
    const sourceList = Array.isArray(td.sourceStatus) ? td.sourceStatus : Object.values(td.sourceHealth || {});
    const okCount = sourceList.filter((s) => s.ok).length;
    const totalSources = sourceList.length;
    const autoOn = userState.autoRefresh !== false;
    const fetchedRel = td.fetchedAt ? fmtRelativeTime(td.fetchedAt, null) : { label: '尚未抓取', exact: '' };
    const nextDueStr = td.nextDueAt ? fmtTimeHM(td.nextDueAt) : '';
    const tabCounts = td.tabCounts || {};

    const tabs = [
      { id: 'hot', label: '🔥 实时爆点', count: tabCounts.hot },
      { id: 'cn-ai', label: '🇨🇳 中文 AI 圈', count: tabCounts['cn-ai'] },
      { id: 'opensource', label: '🛠 开源手搓', count: tabCounts.opensource },
      { id: 'x', label: '𝕏 热点风向', count: tabCounts.x },
      { id: 'resonance', label: '🔗 跨源共振', count: tabCounts.resonance },
      { id: 'starred', label: '⭐ 待写收藏', count: tabCounts.starred },
      { id: 'all', label: '全部来源', count: tabCounts.all },
    ];
    const windows = [
      { id: '6h', label: '6h' },
      { id: '24h', label: '24h' },
      { id: '72h', label: '72h' },
      { id: 'all', label: '全部' },
    ];

    const mutedSet = new Set(userState.mutedSources || []);
    const healthDotsHtml = sourceList.map((s) => {
      const sid = s.sourceId || s.id || s.name;
      const isMuted = mutedSet.has(sid);
      const cls = isMuted
        ? 'muted'
        : (!s.ok || s.circuit === 'open' ? 'fail' : (s.circuit === 'backoff' || (s.latencyMs || 0) > 2200 ? 'slow' : 'ok'));
      const tip = (s.name || sid) + ' · ' + (s.ok ? ((s.count || 0) + '条 · ' + (s.latencyMs || 0) + 'ms') : ('异常: ' + (s.error || '跳过'))) + (isMuted ? '（已静音）' : '');
      return '<button type="button" class="src-dot ' + cls + '" data-action="topic-toggle-health" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"></button>';
    }).join('');

    const healthDrawerHtml = state.topicHealthOpen
      ? '<div class="radar-health-drawer">' +
          '<div class="row between wrap" style="gap:8px;">' +
            '<div class="small"><strong>信源健康监控</strong> · ' + okCount + '/' + totalSources + ' 在线' + (td.fetchedAt ? ' · 最近更新 ' + esc(fmtDateTimeFull(td.fetchedAt)) : '') + '</div>' +
            '<button class="btn btn-xs" type="button" data-action="topic-toggle-health">收起</button>' +
          '</div>' +
          '<div class="radar-health-grid">' +
            sourceList.map((s) => {
              const sid = s.sourceId || s.id || s.name;
              const isMuted = mutedSet.has(sid);
              const dotCls = isMuted ? 'muted' : (!s.ok || s.circuit === 'open' ? 'fail' : (s.circuit === 'backoff' || (s.latencyMs || 0) > 2200 ? 'slow' : 'ok'));
              return '<div class="radar-health-card">' +
                '<div style="min-width:0;">' +
                  '<div class="row" style="gap:6px;"><span class="src-dot ' + dotCls + '" style="cursor:default;"></span><strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(s.name || sid) + '</strong></div>' +
                  '<div class="xs faint" style="margin-top:2px;">' + (s.ok ? ((s.count || 0) + ' 条 · ' + (s.latencyMs || 0) + 'ms') : esc(s.error || '异常')) + '</div>' +
                '</div>' +
                '<div class="row" style="gap:4px;flex-shrink:0;">' +
                  '<button class="btn btn-xs" type="button" data-action="topic-retry-source" data-source-id="' + esc(sid) + '" title="单源立即刷新">刷新</button>' +
                  '<button class="btn btn-xs" type="button" data-action="' + (isMuted ? 'topic-unmute-source' : 'topic-mute-source') + '" data-source-id="' + esc(sid) + '">' + (isMuted ? '恢复' : '静音') + '</button>' +
                '</div>' +
              '</div>';
            }).join('') +
          '</div>' +
        '</div>'
      : '';

    const xipingSites = Array.isArray(td.xipingSites) ? td.xipingSites : [];
    const researchGuides = Array.isArray(td.researchGuides) ? td.researchGuides : [];
    const sitesDrawerHtml = state.topicSitesOpen
      ? '<div class="radar-health-drawer">' +
          '<div class="row between wrap" style="gap:8px;">' +
            '<div class="small"><strong>12 大热点站快捷导航 & 调研指南</strong> · 人工补灵感与 X 实时深链</div>' +
            '<button class="btn btn-xs" type="button" data-action="topic-toggle-sites">收起</button>' +
          '</div>' +
          '<div class="radar-sites-grid">' +
            xipingSites.map((site) =>
              '<a class="radar-site-card" href="' + esc(site.url) + '" target="_blank" rel="noopener">' +
                '<div class="row between" style="gap:6px;"><strong class="small">' + esc(site.name) + '</strong>' + (site.auto ? '<span class="tag green">已自动接入</span>' : '<span class="tag">人工巡检 ↗</span>') + '</div>' +
                '<div class="xs muted" style="line-height:1.45;">' + esc(site.note || '') + '</div>' +
              '</a>'
            ).join('') +
          '</div>' +
          (researchGuides.length
            ? '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line-soft);">' +
                '<div class="xs faint" style="margin-bottom:8px;">差异化选品与证伪指南</div>' +
                '<div class="radar-sites-grid">' +
                  researchGuides.map((g) =>
                    '<a class="radar-site-card" href="' + esc(g.url) + '" target="_blank" rel="noopener">' +
                      '<strong class="small">' + esc(g.name) + ' ↗</strong>' +
                      '<div class="xs muted" style="line-height:1.45;">' + esc(g.note || '') + '</div>' +
                    '</a>'
                  ).join('') +
                '</div>' +
              '</div>'
            : '') +
        '</div>'
      : '';

    const renderTopicDetailCard = (topic, extraCls) => {
      const sc = topic.scores || {};
      const rel = fmtRelativeTime(topic.publishedAt, topic.firstSeenAt);
      const angles = topic.angles || {
        article: topic.angleSuggestion || '本地从零跑通并记录真实耗时、内存与踩坑点',
        short: '',
        douyin: '',
      };
      const activeAngleKey = ['article', 'short', 'douyin'].includes(state.topicAngleTab) ? state.topicAngleTab : 'article';
      const activeAngleText = angles[activeAngleKey] || angles.article || '';
      const shortLen = angles.short ? xLen(angles.short) : 0;
      const members = Array.isArray(topic.members) ? topic.members : [];
      const xSearchUrl = buildXSearchUrl(topic);

      return '<div class="card ' + extraCls + '"' + (extraCls.includes('desktop') ? ' style="position:sticky;top:84px;max-height:calc(100vh - 104px);overflow-y:auto;"' : ' style="padding:16px;"') + '>' +
        '<div class="row between wrap" style="gap:6px;margin-bottom:10px;">' +
          '<div class="row wrap" style="gap:5px;">' +
            '<span class="tag blue">' + esc(topic.source || topic.sourceName || '公开来源') + '</span>' +
            renderTopicBadges(topic) +
            (topic.alreadyCovered ? '<span class="tag amber">已写过</span>' : '<span class="tag green">综合 ' + esc(sc.total || 0) + ' 分</span>') +
          '</div>' +
          '<div class="row" style="gap:4px;">' +
            '<button class="btn btn-xs' + (topic.starred ? ' btn-primary' : '') + '" type="button" data-action="topic-star" data-fp="' + esc(topic.fingerprint) + '" title="收藏待写 (s)">' + (topic.starred ? '★ 已收藏' : '☆ 收藏') + '</button>' +
            '<button class="btn btn-xs" type="button" data-action="topic-hide" data-fp="' + esc(topic.fingerprint) + '" title="屏蔽此选题 (h)">屏蔽</button>' +
            '<button class="btn btn-xs" type="button" data-action="topic-mute-source" data-source-id="' + esc(topic.sourceId || '') + '" title="静音该信源">静音源</button>' +
          '</div>' +
        '</div>' +

        '<div class="xs faint" style="margin-bottom:6px;" title="' + esc(rel.exact) + '">' +
          esc(rel.exact || rel.label) +
          (topic.author ? ' · 作者 ' + esc(topic.author) : '') +
          (topic.metricLabel ? ' · ' + esc(topic.metricLabel) : '') +
          (topic.archetype ? ' · ' + esc(topic.archetype) : '') +
        '</div>' +

        '<h3 style="margin:0 0 8px;font-size:17.5px;line-height:1.45;">' + esc(topic.title) + '</h3>' +
        (topic.originalTitle && topic.originalTitle !== topic.title
          ? '<div class="xs faint" style="margin:0 0 8px;line-height:1.45;">原标题：' + esc(topic.originalTitle) + '</div>'
          : '') +
        '<p class="small muted" style="margin:0 0 12px;line-height:1.65;">' + esc(topic.summary || '点击下方原文链接查看完整信息') + '</p>' +

        (topic.whyNow
          ? '<div class="angle-box" style="margin-bottom:12px;">' +
              '<div class="xs faint" style="margin-bottom:4px;">为什么现在值得跟（实时信号）</div>' +
              '<div class="small" style="line-height:1.55;">' + esc(topic.whyNow) + '</div>' +
            '</div>'
          : '') +

        '<div class="topic-score-grid">' +
          '<div class="topic-score-cell"><div class="k">热度 H</div><div class="v">' + Math.round((sc.H || 0) * 100) + '</div></div>' +
          '<div class="topic-score-cell"><div class="k">新鲜 F</div><div class="v">' + Math.round((sc.F_eff ?? sc.F ?? 0) * 100) + '</div></div>' +
          '<div class="topic-score-cell"><div class="k">适配 P</div><div class="v">' + Math.round((sc.P || 0) * 100) + '</div></div>' +
          '<div class="topic-score-cell"><div class="k">共振 R</div><div class="v">' + Math.round((sc.Rn ?? sc.R ?? 0) * 100) + '</div></div>' +
          '<div class="topic-score-cell"><div class="k">飙升 V</div><div class="v">' + Math.round((sc.V || 0) * 100) + '</div></div>' +
        '</div>' +

        '<div class="angle-box" style="margin-bottom:14px;">' +
          '<div class="row between wrap" style="gap:6px;margin-bottom:8px;">' +
            '<div class="radar-seg">' +
              '<button type="button" class="' + (activeAngleKey === 'article' ? 'active' : '') + '" data-action="topic-angle-tab" data-angle="article">长文实测</button>' +
              '<button type="button" class="' + (activeAngleKey === 'short' ? 'active' : '') + '" data-action="topic-angle-tab" data-angle="short">短帖钩子</button>' +
              '<button type="button" class="' + (activeAngleKey === 'douyin' ? 'active' : '') + '" data-action="topic-angle-tab" data-angle="douyin">抖音画面</button>' +
            '</div>' +
            '<button class="btn btn-xs" type="button" data-action="topic-copy-angle" data-angle="' + esc(activeAngleKey) + '">复制角度</button>' +
          '</div>' +
          '<div class="small" style="line-height:1.65;white-space:pre-wrap;">' + esc(activeAngleText) + '</div>' +
          (activeAngleKey === 'short' && shortLen
            ? '<div class="xs faint" style="margin-top:6px;">X 加权字数 ' + shortLen + '/280 · 0 外链合规</div>'
            : '') +
        '</div>' +

        (members.length
          ? '<div style="margin-bottom:14px;">' +
              '<div class="xs faint" style="margin-bottom:6px;">跨源证据时间线（' + members.length + ' 条收录 · ' + (topic.f || 1) + ' 独立源）</div>' +
              '<div>' +
                members.slice(0, 6).map((m) => {
                  const mRel = fmtRelativeTime(m.publishedAt, m.discoveredAt || topic.firstSeenAt);
                  return '<div class="evidence-item">' +
                    '<div style="min-width:0;">' +
                      '<div class="row wrap" style="gap:5px;">' +
                        '<span class="tag">' + esc(m.sourceName || m.sourceId || '信源') + '</span>' +
                        (m.author ? '<span class="xs muted">' + esc(m.author) + '</span>' : '') +
                        '<span class="xs faint">' + esc(mRel.label) + '</span>' +
                      '</div>' +
                      '<div class="xs" style="margin-top:3px;color:var(--text-2);line-height:1.45;">' + esc(m.title || '') + '</div>' +
                    '</div>' +
                    (m.url ? '<a class="btn btn-text btn-xs" href="' + esc(m.url) + '" target="_blank" rel="noopener" style="flex-shrink:0;">原链 ↗</a>' : '') +
                  '</div>';
                }).join('') +
              '</div>' +
            '</div>'
          : '') +

        (topic.attribution && topic.attribution.url
          ? '<div class="xs faint" style="margin-bottom:12px;">数据归属：<a href="' + esc(topic.attribution.url) + '" target="_blank" rel="noopener" style="color:var(--link);">via ' + esc(topic.attribution.name || 'AIHOT') + ' ↗</a></div>'
          : '') +

        '<div class="stack" style="gap:10px;">' +
          '<button class="btn btn-lg btn-primary btn-full" type="button" data-action="topic-start-article">用这个选题写长文</button>' +
          '<div class="row between wrap" style="gap:8px;">' +
            '<div class="row wrap" style="gap:6px;">' +
              '<button class="btn btn-sm" type="button" data-action="topic-start-short">改成写短帖</button>' +
              '<button class="btn btn-sm" type="button" data-action="topic-start-douyin">转抖音代码动画</button>' +
            '</div>' +
            '<div class="row wrap" style="gap:6px;">' +
              '<a class="btn btn-text btn-sm" href="' + esc(xSearchUrl) + '" target="_blank" rel="noopener">在 X 搜此词 ↗</a>' +
              (topic.url ? '<a class="btn btn-text btn-sm" href="' + esc(topic.url) + '" target="_blank" rel="noopener">查看原文 ↗</a>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    };

    const detailHtml = sel
      ? renderTopicDetailCard(sel, 'topic-detail-desktop')
      : '<div class="empty-state topic-detail-desktop"><strong>暂无匹配选题</strong>放宽时间窗、清空搜索词或点右上角「立即刷新」。</div>';

    const visibleLimit = Math.max(60, Number(state.topicLimit) || 60);
    const renderedList = list.slice(0, visibleLimit);
    const remainingCount = Math.max(0, list.length - renderedList.length);
    const pendingBannerHtml =
      '<div id="topicPendingSlot">' +
      (state.topicPendingUpdate
        ? '<button type="button" class="new-items-pill" data-action="topic-merge-pending">' +
            '↑ 雷达刚捕获新变化' + (state.topicPendingUpdate.newCount > 0 ? '（' + state.topicPendingUpdate.newCount + ' 条新爆点）' : '') + ' · 点击合并最新榜单' +
          '</button>'
        : '') +
      '</div>';

    const mutedChipsHtml = (userState.mutedSources || []).length
      ? '<div class="row wrap" style="gap:6px;margin-bottom:12px;">' +
          '<span class="xs faint">已静音信源：</span>' +
          userState.mutedSources.map((sid) =>
            '<button type="button" class="btn btn-xs" data-action="topic-unmute-source" data-source-id="' + esc(sid) + '">' + esc(sid) + ' ✕</button>'
          ).join('') +
        '</div>'
      : '';

    const briefing = state.topicBriefing || null;
    const briefingItems = Array.isArray(briefing?.items) ? briefing.items : [];
    const briefingHot = briefingItems.filter((x) => x.tier === 'must_do' || x.tier === 'worth_writing');
    const briefingSkipped = briefingItems.filter((x) => x.tier === 'skip');
    const briefingMustCount = briefing?.counts?.must_do || 0;
    const briefingDrawerHtml = state.topicBriefingOpen
      ? '<div class="radar-health-drawer briefing-drawer">' +
          '<div class="row between wrap" style="gap:8px;margin-bottom:10px;">' +
            '<div>' +
              '<div class="small"><strong>🌅 每日 AI 选题简报（Horizon 编辑部模式）</strong>' +
                (briefing ? ' · ' + esc(briefing.date) + ' · ' + (briefing.mode === 'ai' ? 'AI 语义精选' : '规则兜底') : '') +
              '</div>' +
              (briefing?.editorNote
                ? '<div class="xs muted" style="margin-top:4px;line-height:1.5;">' + esc(briefing.editorNote) + '</div>'
                : '<div class="xs muted" style="margin-top:4px;">拉取 HN 网友评论 / GitHub README / X 原文互动，按「可见成品 + 省赚落点」做 0–10 分筛选。</div>') +
            '</div>' +
            '<div class="row wrap" style="gap:6px;">' +
              '<button class="btn btn-xs btn-primary" type="button" data-action="topic-generate-briefing"' + (state.topicBriefingBusy ? ' disabled' : '') + '>' + (state.topicBriefingBusy ? 'AI 编辑部深挖中…' : (briefing ? '重新生成今日简报' : '生成今日 AI 简报')) + '</button>' +
              '<button class="btn btn-xs" type="button" data-action="topic-toggle-briefing">收起</button>' +
            '</div>' +
          '</div>' +
          (briefing?.warning ? '<div class="xs" style="color:var(--amber);margin-bottom:8px;">⚠ ' + esc(briefing.warning) + '</div>' : '') +
          (briefingHot.length
            ? '<div class="briefing-grid">' +
                briefingHot.slice(0, 6).map((it) => {
                  const isMust = it.tier === 'must_do';
                  const canOut = it.deliverableCheck?.canBuildRealOutput;
                  return '<div class="briefing-card' + (isMust ? ' is-must' : '') + '">' +
                    '<div class="row between wrap" style="gap:6px;margin-bottom:6px;">' +
                      '<div class="row wrap" style="gap:5px;">' +
                        '<span class="briefing-score ' + (isMust ? 'must' : 'worth') + '">' + esc(it.aiScore) + '/10 ' + (isMust ? '必跟' : '值得写') + '</span>' +
                        '<span class="tag ' + (canOut ? 'green' : '') + '">' + (canOut ? '✅ 可出可见成品' : '偏资讯') + '</span>' +
                        '<span class="xs faint">' + esc(it.source || '') + '</span>' +
                      '</div>' +
                      '<div class="row" style="gap:4px;">' +
                        '<button class="btn btn-xs" type="button" data-action="topic-briefing-pick" data-fp="' + esc(it.fingerprint || '') + '">定位详情</button>' +
                        (it.url ? '<a class="btn btn-text btn-xs" href="' + esc(it.url) + '" target="_blank" rel="noopener">原链 ↗</a>' : '') +
                      '</div>' +
                    '</div>' +
                    '<div class="briefing-title">' + esc(it.title || '') + '</div>' +
                    '<div class="briefing-line"><strong>来龙去脉：</strong>' + esc(it.summary || '') + '</div>' +
                    '<div class="briefing-line"><strong>成品与省赚：</strong>' + esc(it.deliverableCheck?.sampleIdea || '') + '；' + esc(it.moneyAngle || '') + '</div>' +
                    '<div class="briefing-line"><strong>切入角度：</strong>' + esc(it.contentAngle || '') + '</div>' +
                    (it.communityDiscussion ? '<div class="briefing-discussion"><strong>网友热议：</strong>' + esc(it.communityDiscussion) + '</div>' : '') +
                  '</div>';
                }).join('') +
              '</div>'
            : '<div class="xs faint" style="padding:10px 0;">' + (state.topicBriefingBusy ? '正在抓取 HN 评论、GitHub README、X 互动并由 AI 编辑部打分，大约 15–30 秒…' : '尚未生成今日简报，点右上角「生成今日 AI 简报」一键深挖 Top 10 候选。') + '</div>') +
          (briefingSkipped.length
            ? '<div class="xs faint" style="margin-top:10px;padding-top:8px;border-top:1px solid var(--line-soft);">已自动过滤 ' + briefingSkipped.length + ' 条低价值/难出成品噪音：' +
                briefingSkipped.slice(0, 4).map((x) => esc(x.title.slice(0, 26)) + '（' + esc(x.aiScore) + '分）').join(' · ') +
              '</div>'
            : '') +
        '</div>'
      : '';

    mount.innerHTML =
      '<div class="page-head">' +
        '<div>' +
          '<h1 class="page-title">找选题</h1>' +
          '<div class="page-sub">Topic Radar v4.0 · 聚合 ' + (totalSources || 27) + ' 路实时公开信源 + Horizon 模式 AI 编辑简报与社区评论深挖</div>' +
        '</div>' +
        '<div class="row wrap" style="gap:8px;">' +
          '<button class="btn btn-sm' + (state.topicBriefingOpen ? ' btn-primary' : '') + '" type="button" data-action="topic-toggle-briefing">🌅 AI 选题简报' + (briefingMustCount ? ' (' + briefingMustCount + '必跟)' : '') + '</button>' +
          '<button class="btn btn-sm" type="button" data-action="topic-toggle-sites">热点站导航 (' + xipingSites.length + ')</button>' +
          '<button class="btn btn-sm" type="button" data-action="toggle-manual-topic">手动投喂链接</button>' +
          '<button class="btn btn-sm btn-primary" type="button" data-action="topics-refresh"' + (state.topicRefreshing ? ' disabled' : '') + '>' + (state.topicRefreshing ? '刷新中…' : '立即刷新') + '</button>' +
        '</div>' +
      '</div>' +

      // Real-Time Pulse Bar + Source Health Dots
      '<div class="radar-pulse">' +
        '<div class="radar-pulse-left">' +
          '<span class="radar-live-dot ' + (state.topicRefreshing ? 'is-refreshing' : (autoOn ? '' : 'is-paused')) + '"></span>' +
          '<span class="small"><strong>' + (state.topicRefreshing ? '实时抓取中' : (autoOn ? '实时监控中' : '自动刷新已暂停')) + '</strong></span>' +
          '<span class="xs muted" title="' + esc(fetchedRel.exact) + '">更新于 ' + esc(fetchedRel.label) + (nextDueStr && autoOn ? ' · 下次 ' + esc(nextDueStr) : '') + '</span>' +
          '<button class="btn btn-xs" type="button" data-action="topic-toggle-auto">' + (autoOn ? '自动刷新 ●ON' : '自动刷新 OFF') + '</button>' +
        '</div>' +
        '<div class="row wrap" style="gap:8px;">' +
          '<div class="radar-health-strip" aria-label="各信源健康状态">' + healthDotsHtml + '</div>' +
          '<button class="btn btn-text xs" type="button" data-action="topic-toggle-health">' + okCount + '/' + totalSources + ' 在线 ▾</button>' +
        '</div>' +
      '</div>' +

      briefingDrawerHtml +
      healthDrawerHtml +
      sitesDrawerHtml +

      '<div class="sp-drawer' + (state.topicManualOpen ? ' open' : '') + '" id="manualTopicDrawer">' +
        '<div class="split-equal" style="gap:12px;">' +
          '<div><label class="field-label" for="manualUrl">原链接（支持 x.com 公开 oEmbed / GitHub / 任意文章）</label><input type="text" id="manualUrl" value="' + esc(state.topicManualUrl || '') + '" placeholder="https://x.com/... 或 https://github.com/..." /></div>' +
          '<div><label class="field-label" for="manualTitle">选题名称（可选，留空自动解析）</label><input type="text" id="manualTitle" value="' + esc(state.topicManualTitle || '') + '" placeholder="例如：卡兹克用 Blender 复原圆明园实测" /></div>' +
        '</div>' +
        '<div class="row between wrap" style="margin-top:12px;gap:8px;">' +
          '<span class="xs faint">仅解析当前单条并秒级本地重算打分，不触发全量抓取</span>' +
          '<button class="btn btn-sm btn-primary" type="button" data-action="manual-topic-submit">秒级加入候选库</button>' +
        '</div>' +
      '</div>' +

      '<div class="underline-tabs" style="overflow-x:auto;">' +
        tabs.map((f) =>
          '<button type="button" class="u-tab' + (state.topicTab === f.id ? ' active' : '') + '" data-action="topic-tab" data-tab="' + f.id + '">' +
            esc(f.label) +
            (typeof f.count === 'number' ? '<span class="tab-count">' + f.count + '</span>' : '') +
          '</button>'
        ).join('') +
      '</div>' +

      '<div class="radar-toolbar">' +
        '<div class="row wrap" style="gap:8px;">' +
          '<div class="radar-seg" role="group" aria-label="时间窗口">' +
            windows.map((w) =>
              '<button type="button" class="' + (state.topicWindow === w.id ? 'active' : '') + '" data-action="topic-window" data-window="' + w.id + '">' + esc(w.label) + '</button>'
            ).join('') +
          '</div>' +
          '<select id="topicSortSel" aria-label="排序方式" style="height:32px;padding:0 10px;font-size:12.5px;width:auto;">' +
            '<option value="score"' + (state.topicSort === 'score' ? ' selected' : '') + '>综合推荐 (MMR)</option>' +
            '<option value="latest"' + (state.topicSort === 'latest' ? ' selected' : '') + '>最新发布</option>' +
            '<option value="rising"' + (state.topicSort === 'rising' ? ' selected' : '') + '>热度飙升</option>' +
          '</select>' +
          '<button type="button" class="btn btn-xs' + (state.topicHideCovered ? ' btn-primary' : '') + '" data-action="topic-toggle-covered">' + (state.topicHideCovered ? '已隐藏写过 ✓' : '隐藏已写过') + '</button>' +
        '</div>' +
        '<div class="radar-search-wrap">' +
          '<input type="text" id="topicSearchInput" value="' + esc(state.topicQuery) + '" placeholder="搜标题 / 实体 / 信源（如 圆明园、Claude、MCP）" />' +
          '<span class="kbd radar-search-kbd">/</span>' +
        '</div>' +
      '</div>' +

      mutedChipsHtml +
      pendingBannerHtml +

      '<div class="split-main">' +
        '<div class="stack" style="gap:10px;">' +
          (renderedList.length ? renderedList.map((t) => {
            const isSel = t.fingerprint === state.selectedTopicFp;
            const rel = fmtRelativeTime(t.publishedAt, t.firstSeenAt);
            return '<div>' +
              '<div class="topic-row' + (isSel ? ' active' : '') + '" role="button" tabindex="0" data-action="select-topic" data-fp="' + esc(t.fingerprint) + '">' +
                '<div class="row between wrap" style="gap:6px;">' +
                  '<div class="row wrap" style="gap:5px;">' +
                    '<span class="tag">' + esc(t.source || t.sourceName || '公开源') + '</span>' +
                    renderTopicBadges(t) +
                    (t.starred ? '<span class="tag amber">⭐</span>' : '') +
                    (t.alreadyCovered ? '<span class="tag amber">已写过</span>' : '') +
                  '</div>' +
                  '<div class="row" style="gap:8px;align-items:center;">' +
                    '<span class="xs faint" title="' + esc(rel.exact) + '">' + esc(rel.label) + '</span>' +
                    '<span class="xs" style="font-weight:700;color:var(--text);font-variant-numeric:tabular-nums;">' + esc(t.scores?.total || 0) + '分</span>' +
                  '</div>' +
                '</div>' +
                '<div class="topic-row-title">' + esc(t.title) + '</div>' +
                '<div class="topic-row-why">' + esc(t.whyNow || t.summary || '') + '</div>' +
                '<div class="topic-row-foot">' +
                  '<div class="row" style="gap:8px;align-items:center;">' +
                    renderMiniScoreBars(t.scores) +
                    (t.attribution ? '<span class="xs faint">via ' + esc(t.attribution.name || 'AIHOT') + '</span>' : '') +
                  '</div>' +
                  '<div class="row" style="gap:4px;">' +
                    '<button type="button" class="btn btn-xs" data-action="topic-star" data-fp="' + esc(t.fingerprint) + '" title="收藏待写">' + (t.starred ? '★' : '☆') + '</button>' +
                    '<button type="button" class="btn btn-xs" data-action="topic-hide" data-fp="' + esc(t.fingerprint) + '" title="屏蔽">🙈</button>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              (isSel ? renderTopicDetailCard(t, 'topic-inline-detail') : '') +
            '</div>';
          }).join('') + (remainingCount > 0 ? '<button type="button" class="btn btn-full" data-action="topic-load-more">加载更多（还有 ' + remainingCount + ' 条）</button>' : '') : '<div class="empty-state"><strong>当前筛选下没有候选</strong>试试把时间窗切到 72h / 全部，或切回「🔥 实时爆点」。</div>') +
        '</div>' +
        detailHtml +
      '</div>';
  }

  /* ======================================================================
     MODULE 3 · 我的内容 (Unified Library + Short Editor + Long Article 3-Tab)
     ====================================================================== */
  async function loadAllContent() {
    const [pRes, spRes] = await Promise.allSettled([api('/api/posts'), api('/api/short-posts')]);
    if (pRes.status === 'fulfilled') state.posts = pRes.value.posts || [];
    if (spRes.status === 'fulfilled') state.shortPosts = spRes.value.items || [];
  }

  function renderContent() {
    if (state.contentMode === 'short') {
      renderShortEditor();
      return;
    }
    if (state.contentMode === 'article') {
      renderArticleDetail();
      return;
    }
    updateTopbar('<strong>我的内容</strong>', state.today?.beijing?.timeStr ? '北京时间 ' + state.today.beijing.timeStr : '');
    document.title = '我的内容 · HushAI Studio';

    const mount = $('#contentMount');
    if (!mount) return;

    const unified = [];
    for (const p of state.posts) {
      const st = p.status === 'published' && p.xUrl ? 'published' : (p.status === 'polished' || p.status === 'ready' ? 'ready' : 'draft');
      unified.push({
        kind: 'article',
        id: p.id,
        day: p.day,
        date: p.date || '',
        status: st,
        title: p.articleTitle || p.shortTitle,
        meta: 'Day ' + (p.day || '?') + ' 长文 · ' + (p.date || '') + (p.xUrl ? ' · 已关联 X 链接' : ' · 待补充 X 链接'),
        coverUrl: p.coverUrl || '',
        tab: st === 'draft' ? 'write' : 'publish',
      });
    }
    for (const sp of state.shortPosts) {
      const st = sp.status === 'published' && sp.xUrl ? 'published' : 'draft';
      unified.push({
        kind: 'short',
        id: sp.id,
        day: 0,
        date: sp.date || '',
        status: st,
        title: sp.title || '未命名短帖',
        meta: '短帖 · ' + (sp.date || '') + ' · ' + (sp.audit?.weightedLength || 0) + ' / 280 字',
        coverUrl: '',
      });
    }
    unified.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.day || 0) - (a.day || 0));

    const filtered = state.contentFilter === 'all' ? unified : unified.filter((x) => x.status === state.contentFilter);
    const tabs = [
      { id: 'all', label: '全部 (' + unified.length + ')' },
      { id: 'draft', label: '草稿 (' + unified.filter((x) => x.status === 'draft').length + ')' },
      { id: 'ready', label: '待发布 (' + unified.filter((x) => x.status === 'ready').length + ')' },
      { id: 'published', label: '已发布 (' + unified.filter((x) => x.status === 'published').length + ')' },
    ];

    const statusTag = (st) =>
      st === 'published' ? '<span class="tag green">已发布</span>' :
      st === 'ready' ? '<span class="tag amber">待发布</span>' :
      '<span class="tag">草稿</span>';

    mount.innerHTML =
      '<div class="page-head">' +
        '<div><h1 class="page-title">我的内容</h1><div class="page-sub">长文和短帖统一管理，点进去在一页内完成写作、检查与发布</div></div>' +
        '<div class="row wrap">' +
          '<button class="btn btn-sm" type="button" data-action="create-short-now">写短帖</button>' +
          '<button class="btn btn-sm btn-primary" type="button" data-action="open-new-modal">新建长文</button>' +
        '</div>' +
      '</div>' +

      '<div class="underline-tabs">' +
        tabs.map((t) => '<button type="button" class="u-tab' + (state.contentFilter === t.id ? ' active' : '') + '" data-action="content-filter" data-filter="' + t.id + '">' + esc(t.label) + '</button>').join('') +
      '</div>' +

      '<div class="stack" style="gap:10px;">' +
        (filtered.length ? filtered.map((item) =>
          '<div class="content-item" role="button" tabindex="0" data-action="open-content-item" data-kind="' + esc(item.kind) + '" data-id="' + esc(item.id) + '" data-tab="' + esc(item.tab || 'publish') + '">' +
            '<div class="row" style="gap:14px;min-width:0;flex:1;">' +
              (item.coverUrl ? '<img class="content-thumb" src="' + esc(item.coverUrl) + '" alt="" />' : '') +
              '<div style="min-width:0;">' +
                '<div class="row" style="gap:8px;margin-bottom:4px;">' +
                  '<span class="tag ' + (item.kind === 'article' ? 'blue' : '') + '">' + (item.kind === 'article' ? '长文' : '短帖') + '</span>' +
                  statusTag(item.status) +
                '</div>' +
                '<div style="font-size:15px;font-weight:600;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(item.title) + '</div>' +
                '<div class="xs faint" style="margin-top:2px;">' + esc(item.meta) + '</div>' +
              '</div>' +
            '</div>' +
            '<span class="btn-text small" style="white-space:nowrap;">打开 →</span>' +
          '</div>'
        ).join('') : '<div class="empty-state"><strong>这里还没有内容</strong>点右上角开始写一条短帖或新建一篇长文。</div>') +
      '</div>';
  }

  /* ---------------- 3A. Short-Post Single-Screen Editor (1:1 Mockup 02) ---------------- */
  async function openShortEditor(id, prefill = null, opts = {}) {
    if (!opts.skipGuard && !opts.fromPopState && isEditorDirty() && !(state.contentMode === 'short' && state.sp.id === (id || ''))) {
      guardLeaveIfDirty(() => openShortEditor(id, prefill, { ...opts, skipGuard: true }));
      return;
    }
    state.view = 'content';
    state.contentMode = 'short';
    if (!opts.fromPopState) {
      syncRouteUrl({ view: 'content', mode: 'short', id: id || 'new' }, { replace: Boolean(opts.replaceHistory) });
    }
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-content'));
    $$('.sidebar .nav-item[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === 'content'));
    requestAnimationFrame(syncNavGlider);

    if (id) {
      if (!state.shortPosts.length) await loadAllContent();
      const found = state.shortPosts.find((x) => x.id === id);
      if (found) {
        state.sp = {
          ...state.sp,
          id: found.id,
          title: found.title || '',
          status: found.status === 'published' && found.xUrl ? 'published' : 'draft',
          xUrl: found.xUrl || '',
          mainText: found.mainText || '',
          replyText: found.replyText || '',
          threadItems: Array.isArray(found.threadItems) ? found.threadItems.slice() : [],
          sourceUrl: found.sourceUrl || '',
          repoUrl: found.repoUrl || '',
          savedAt: found.savedAt || '',
          dirty: false,
          restoredDraft: false,
          audit: found.audit || null,
          splitUndo: null,
          dismissedLinkWarn: false,
          drawer: '',
        };
        const buf = loadSpDraftBuffer(found.id);
        if (buf && (!buf.baseSavedAt || buf.baseSavedAt === (found.savedAt || ''))) {
          state.sp.title = buf.title ?? state.sp.title;
          state.sp.mainText = buf.mainText ?? state.sp.mainText;
          state.sp.replyText = buf.replyText ?? state.sp.replyText;
          state.sp.threadItems = Array.isArray(buf.threadItems) ? buf.threadItems.slice() : state.sp.threadItems;
          state.sp.sourceUrl = buf.sourceUrl ?? state.sp.sourceUrl;
          state.sp.repoUrl = buf.repoUrl ?? state.sp.repoUrl;
          state.sp.dirty = true;
          state.sp.restoredDraft = true;
        }
      }
    } else {
      // Blank new draft (QA #01: never overwrite history!)
      state.sp = {
        id: '',
        title: prefill?.title || '',
        status: 'draft',
        xUrl: '',
        mainText: prefill?.mainText || '',
        replyText: prefill?.replyText || '',
        threadItems: [],
        sourceUrl: prefill?.sourceUrl || '',
        repoUrl: '',
        savedAt: '',
        dirty: Boolean(prefill?.mainText || prefill?.replyText),
        restoredDraft: false,
        audit: null,
        auditSeq: state.sp.auditSeq,
        auditFailed: false,
        splitUndo: null,
        dismissedLinkWarn: false,
        drawer: prefill?.openDrawer || '',
        variants: [],
        topic: prefill?.title || '',
        verdict: '',
        metrics: '',
        pitfalls: '',
      };
      if (!prefill) {
        const buf = loadSpDraftBuffer('new');
        if (buf && (buf.mainText || buf.replyText || buf.title)) {
          state.sp.title = buf.title || '';
          state.sp.mainText = buf.mainText || '';
          state.sp.replyText = buf.replyText || '';
          state.sp.threadItems = Array.isArray(buf.threadItems) ? buf.threadItems.slice() : [];
          state.sp.sourceUrl = buf.sourceUrl || '';
          state.sp.repoUrl = buf.repoUrl || '';
          state.sp.dirty = true;
          state.sp.restoredDraft = true;
        }
      }
    }

    renderShortEditor();
    if (state.sp.mainText.trim()) runShortAudit();
  }

  function renderShortEditor() {
    const sp = state.sp;
    const savedStr = sp.dirty ? '有未保存的修改' : (sp.savedAt ? '已保存于本机 ' + fmtTimeHM(sp.savedAt) : '新建草稿 · 未保存');
    updateTopbar('<button class="btn btn-muted btn-xs" type="button" data-action="back-content-list" style="padding:0 4px;">我的内容</button><span class="sep">/</span><strong>写短帖</strong>', savedStr);
    document.title = '写短帖 · HushAI Studio';

    const mount = $('#contentMount');
    if (!mount) return;
    const weighted = xLen(sp.mainText);
    const overCls = weighted > 900 ? ' over-hard' : weighted > 280 ? ' over' : '';
    const pct = Math.min(1, weighted / 280);
    const dashOffset = (43.98 * (1 - pct)).toFixed(2);

    const threadHtml = (sp.threadItems || []).map((txt, idx) =>
      '<div style="margin-top:12px;">' +
        '<div class="row between" style="margin-bottom:5px;">' +
          '<span class="field-label" style="margin:0;">串帖第 ' + (idx + 2) + ' 条</span>' +
          '<div class="row" style="gap:6px;"><button class="btn btn-text btn-xs" type="button" data-action="sp-copy-thread" data-idx="' + idx + '">复制</button><button class="btn btn-muted btn-xs" type="button" data-action="sp-del-thread" data-idx="' + idx + '">删除</button></div>' +
        '</div>' +
        '<textarea rows="2" data-sp-thread="' + idx + '" placeholder="继续展开你的下一条观点…">' + esc(txt) + '</textarea>' +
      '</div>'
    ).join('');

    mount.innerHTML =
      '<div class="row between" style="margin-bottom:18px;">' +
        '<div style="min-width:0;flex:1;">' +
          '<div class="row" style="gap:8px;margin-bottom:6px;">' +
            '<span class="tag ' + (sp.status === 'published' ? 'green' : '') + '">' + (sp.status === 'published' ? '已发布短帖' : '短帖草稿') + '</span>' +
            (sp.splitUndo ? '<button class="btn btn-text btn-xs" type="button" data-action="sp-undo-split">撤销移出外链</button>' : '') +
          '</div>' +
          '<input type="text" id="spTitleInput" value="' + esc(sp.title) + '" placeholder="给这条短帖起个草稿名（可选）…" style="border:0;background:transparent;padding:0;font-size:24px;font-weight:650;letter-spacing:-0.02em;" />' +
        '</div>' +
        '<div class="row" style="gap:8px;flex-shrink:0;">' +
          '<button class="btn btn-sm" type="button" data-action="sp-save">保存草稿</button>' +
          (sp.id ? '<button class="btn btn-muted btn-sm" type="button" data-action="sp-delete" title="删除当前草稿">删除</button>' : '') +
        '</div>' +
      '</div>' +

      '<div class="split-main">' +
        // Left 744px: Editor Panel (Mockup 02)
        '<div class="card">' +
          '<div class="row between wrap" style="margin-bottom:14px;">' +
            '<span style="font-size:15px;font-weight:600;">主帖正文</span>' +
            '<div class="row" style="gap:6px;">' +
              '<button class="btn btn-muted btn-sm" type="button" data-action="sp-toggle-drawer" data-drawer="source">' + ICON.img + '<span>添加素材</span></button>' +
              '<button class="btn btn-muted btn-sm" type="button" data-action="sp-toggle-drawer" data-drawer="ai">' + ICON.spark + '<span>AI 辅助改写</span></button>' +
            '</div>' +
          '</div>' +

          // Optional Drawer: Source URL Inspect
          '<div class="sp-drawer' + (sp.drawer === 'source' ? ' open' : '') + '" id="spDrawerSource">' +
            '<label class="field-label" for="spRefUrl">参考推文或 GitHub 链接（改动会自动清除旧缓存）</label>' +
            '<div class="row" style="gap:8px;">' +
              '<input type="text" id="spRefUrl" value="' + esc(sp.sourceUrl) + '" placeholder="https://github.com/... 或 https://x.com/..." />' +
              '<button class="btn btn-sm" type="button" data-action="sp-inspect">解析</button>' +
            '</div>' +
            '<div id="spRefPreview" class="xs muted" style="margin-top:8px;"></div>' +
          '</div>' +

          // Optional Drawer: AI Generate
          '<div class="sp-drawer' + (sp.drawer === 'ai' ? ' open' : '') + '" id="spDrawerAi">' +
            '<div class="stack" style="gap:10px;">' +
              '<div class="split-equal" style="gap:10px;">' +
                '<div><label class="field-label" for="spAiTopic">测评对象</label><input type="text" id="spAiTopic" value="' + esc(sp.topic || sp.title) + '" placeholder="例如：HyperFrames 本地渲染" /></div>' +
                '<div><label class="field-label" for="spAiVerdict">一句话真实总评</label><input type="text" id="spAiVerdict" value="' + esc(sp.verdict) + '" placeholder="例如：11.4秒出片很快，但有 4 个坑" /></div>' +
              '</div>' +
              '<div><label class="field-label" for="spAiMetrics">实测数据或踩坑点（每行 1 条）</label><textarea id="spAiMetrics" rows="2" placeholder="M2 16GB 实测 1080p60 仅 11.4 秒">' + esc(sp.metrics) + '</textarea></div>' +
              '<div class="row between">' +
                '<span class="xs faint">生成后会给出 5 套候选（含 3 条串帖），点选即可替换正文</span>' +
                '<button class="btn btn-sm btn-primary" type="button" data-action="sp-generate">生成 5 套候选</button>' +
              '</div>' +
              '<div id="spVariantsList" class="stack" style="gap:8px;">' +
                (sp.variants || []).map((v, i) =>
                  '<div class="topic-row" role="button" tabindex="0" data-action="sp-use-variant" data-idx="' + i + '" style="padding:10px 12px;">' +
                    '<div class="row between"><strong class="small">' + esc(v.label) + '</strong><span class="xs faint">' + esc(v.audit?.weightedLength || 0) + ' / 280 字</span></div>' +
                    '<div class="xs muted" style="margin-top:4px;white-space:pre-wrap;max-height:60px;overflow:hidden;">' + esc(v.mainText) + '</div>' +
                  '</div>'
                ).join('') +
              '</div>' +
            '</div>' +
          '</div>' +

          // Main Textarea with Circular Ring Counter
          '<div class="sp-editor-box">' +
            '<textarea id="spMainText" placeholder="直接写下你的观点、真机实测结果或避坑发现…">' + esc(sp.mainText) + '</textarea>' +
            '<div class="sp-char-footer' + overCls + '" id="spCharFooter">' +
              '<span id="spCharText">' + weighted + ' / 280 字</span>' +
              '<svg class="char-ring" viewBox="0 0 18 18"><circle class="track" cx="9" cy="9" r="7"/><circle class="fill" id="spCharRing" cx="9" cy="9" r="7" stroke-dasharray="43.98" stroke-dashoffset="' + dashOffset + '"/></svg>' +
            '</div>' +
          '</div>' +

          // First Reply (button always mounted, toggled via disabled — V4-19)
          '<div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--line-soft);">' +
            '<div class="row between" style="margin-bottom:6px;">' +
              '<span class="field-label" style="margin:0;">第一条回复（推荐放外链与补充说明）</span>' +
              '<button class="btn btn-text btn-xs" id="spCopyReplyBtn" type="button" data-action="sp-copy-reply"' + (sp.replyText.trim() ? '' : ' disabled') + '>复制回复</button>' +
            '</div>' +
            '<textarea id="spReplyText" rows="2" placeholder="把开源地址或补充说明放在这里，避免主帖降权…">' + esc(sp.replyText) + '</textarea>' +
            threadHtml +
            '<button class="btn btn-text btn-sm" type="button" data-action="sp-add-thread" style="margin-top:10px;padding-left:0;">＋ 添加串帖下一条</button>' +
          '</div>' +
        '</div>' +

        // Right 360px: Plain-Chinese Pre-Flight Check Panel (1:1 Mockup 02)
        '<div class="card" id="spCheckPanel">' + renderShortCheckInner() + '</div>' +
      '</div>';
  }

  function renderShortCheckInner() {
    const sp = state.sp;
    const text = sp.mainText || '';
    const weighted = xLen(text);
    const a = sp.audit;
    const urls = (window.XText && window.XText.extractUrls ? window.XText.extractUrls(text) : (a?.extractedUrls || []));
    const hasLinkAction = urls.length > 0 && !sp.dismissedLinkWarn;
    const isOver = weighted > 280;

    const rawIssues = (a?.issues || []).filter((it) => it.severity === 'error' || it.severity === 'warn');
    const aiIssues = rawIssues.filter((it) => /AI|空洞|装/.test(it.category || it.reason || ''));
    const suggestCount = (hasLinkAction ? 1 : 0) + (isOver ? 1 : 0) + aiIssues.length;

    const rows = [];
    if (!text.trim()) {
      rows.push('<div class="small faint" style="padding:8px 0;">输入正文后，这里会实时检查字数、外链位置和表达自然度。</div>');
    } else {
      rows.push(
        isOver
          ? '<div class="check-row warn">' + ICON.warn + '<span>超出单帖长度 ' + (weighted - 280) + ' 个加权字符</span></div>'
          : '<div class="check-row ok">' + ICON.check + '<span>长度符合单帖一屏阅读</span></div>'
      );
      const hasData = /\d/.test(text);
      rows.push(
        hasData
          ? '<div class="check-row ok">' + ICON.check + '<span>包含具体数字或实测数据</span></div>'
          : '<div class="check-row warn">' + ICON.warn + '<span>建议补充 1 个具体耗时、内存或实测数据</span></div>'
      );
      rows.push(
        aiIssues.length === 0
          ? '<div class="check-row ok">' + ICON.check + '<span>未发现明显 AI 套话</span></div>'
          : '<div class="check-row warn">' + ICON.warn + '<span>发现 ' + aiIssues.length + ' 处模板化表述：' + esc(aiIssues[0].match || aiIssues[0].reason) + '</span></div>'
      );
      if (urls.length > 0) {
        rows.push('<div class="check-row warn">' + ICON.warn + '<span>主帖包含 ' + urls.length + ' 个外部链接</span></div>');
      }
    }

    // Single Actionable Fix Card (with ONE primary button)
    let actionCard = '';
    if (hasLinkAction) {
      actionCard =
        '<div class="fix-card">' +
          '<p>按你的发布偏好，建议把外部链接移到第一条回复，避免主帖触达受限。</p>' +
          '<div class="row" style="gap:10px;">' +
            '<button class="btn btn-primary" type="button" data-action="sp-split-link">移到第一条回复</button>' +
            '<button class="btn btn-muted" type="button" data-action="sp-keep-link">保留</button>' +
          '</div>' +
        '</div>';
    } else if (isOver) {
      actionCard =
        '<div class="fix-card">' +
          '<p>当前超过普通短帖 280 加权字符上限，手机端可能会折叠。可以继续精简，或拆成 2 条串帖。</p>' +
          '<button class="btn btn-primary" type="button" data-action="sp-add-thread">添加下一条串帖</button>' +
        '</div>';
    }

    const timingLine = a?.cadence
      ? '当前 ' + esc(a.cadence.beijingTime) + ' · ' + esc(a.cadence.spacingLabel || a.cadence.windowLabel)
      : '请复制后去 X 手动发布';

    const copyBtnClass = actionCard ? 'btn btn-full' : 'btn btn-primary btn-full';

    return '<div class="row between" style="margin-bottom:12px;">' +
        '<h3 class="card-title">发布前检查</h3>' +
        '<span class="xs ' + (suggestCount > 0 ? '" style="color:var(--amber);font-weight:600;' : 'faint') + '">' +
          (sp.auditFailed ? '检查失败' : (text.trim() ? (suggestCount > 0 ? suggestCount + ' 项建议' : '全部通过') : '等待输入')) +
        '</span>' +
      '</div>' +
      (sp.auditFailed ? '<div style="margin-bottom:10px;"><button class="btn btn-xs" type="button" data-action="sp-retry-audit">重试检查</button></div>' : '') +
      rows.join('') +
      actionCard +
      '<div style="margin-top:16px;padding-top:16px;border-top:1px solid var(--line-soft);" class="stack">' +
        '<div class="xs faint">' + timingLine + '</div>' +
        '<button class="' + copyBtnClass + '" type="button" data-action="sp-copy-main">复制主帖</button>' +
        '<div style="text-align:center;">' +
          '<button class="btn btn-text btn-xs" type="button" data-action="sp-toggle-drawer" data-drawer="publish">' +
            (sp.xUrl ? '已关联 X 链接 · 查看/修改' : '复制后回填发布链接') +
          '</button>' +
        '</div>' +
        '<div class="sp-drawer' + (sp.drawer === 'publish' ? ' open' : '') + '" style="margin-bottom:0;margin-top:4px;">' +
          '<label class="field-label" for="spXUrlInput">发布后的 X 帖子链接</label>' +
          '<input type="text" id="spXUrlInput" value="' + esc(sp.xUrl) + '" placeholder="https://x.com/Jinshen0716/status/..." />' +
          '<label class="row xs muted" style="margin-top:8px;cursor:pointer;"><input type="checkbox" id="spTriggerGolden" checked style="width:auto;" /> 刚刚发布，提醒我回评 1 小时</label>' +
          '<button class="btn btn-sm btn-primary btn-full" type="button" data-action="sp-save-publish" style="margin-top:10px;">保存发布记录</button>' +
        '</div>' +
      '</div>';
  }

  function updateShortCharLive() {
    const weighted = xLen(state.sp.mainText);
    const foot = $('#spCharFooter');
    const txt = $('#spCharText');
    const ring = $('#spCharRing');
    if (txt) txt.textContent = weighted + ' / 280 字';
    if (foot) foot.className = 'sp-char-footer' + (weighted > 900 ? ' over-hard' : weighted > 280 ? ' over' : '');
    if (ring) ring.setAttribute('stroke-dashoffset', (43.98 * (1 - Math.min(1, weighted / 280))).toFixed(2));
    if ($('#spCheckPanel')) $('#spCheckPanel').innerHTML = renderShortCheckInner();
  }

  async function runShortAudit() {
    const text = state.sp.mainText || '';
    const seq = ++state.sp.auditSeq;
    if (!text.trim()) {
      state.sp.audit = null;
      state.sp.auditFailed = false;
      if ($('#spCheckPanel')) $('#spCheckPanel').innerHTML = renderShortCheckInner();
      return;
    }
    try {
      const res = await api('/api/short-posts/audit', { method: 'POST', body: { text } });
      if (seq !== state.sp.auditSeq) return;
      state.sp.audit = res.audit;
      state.sp.auditFailed = false;
      if ($('#spCheckPanel')) $('#spCheckPanel').innerHTML = renderShortCheckInner();
    } catch {
      if (seq !== state.sp.auditSeq) return;
      state.sp.auditFailed = true;
      if ($('#spCheckPanel')) $('#spCheckPanel').innerHTML = renderShortCheckInner();
    }
  }

  /* ---------------- 3B. Long-Article Single-Page Lifecycle (1:1 Mockup 03) ---------------- */
  async function openArticle(id, tab = 'publish', opts = {}) {
    if (!id) return;
    if (!opts.skipGuard && !opts.fromPopState && isEditorDirty() && !(state.contentMode === 'article' && state.art.id === id)) {
      guardLeaveIfDirty(() => openArticle(id, tab, { ...opts, skipGuard: true }));
      return;
    }
    state.view = 'content';
    state.contentMode = 'article';
    const nextTab = ['write', 'assets', 'publish'].includes(tab) ? tab : 'publish';
    state.art.id = id;
    state.art.tab = nextTab;
    if (!opts.fromPopState) {
      syncRouteUrl({ view: 'content', mode: 'article', id, tab: nextTab }, { replace: Boolean(opts.replaceHistory) });
    }
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-content'));
    $$('.sidebar .nav-item[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === 'content'));
    requestAnimationFrame(syncNavGlider);

    try {
      const d = await api('/api/posts/' + encodeURIComponent(id));
      state.art.detail = d;
      const m = d.meta || {};
      state.art.draftTitle = d.articleTitle || m.articleTitle || '';
      state.art.draftShortTitle = m.shortTitle || '';
      state.art.draftMarkdown = d.rawMarkdown || '';
      state.art.draftTeasers = Array.isArray(m.teasers) && m.teasers.length ? m.teasers.slice() : [''];
      state.art.draftReply = m.selfReply || m.replyText || '';
      state.art.draftClip = m.nextDayClip || m.clipText || '';
      state.art.coverMain = m.cover?.mainTitle || '';
      state.art.coverSubEn = m.cover?.subEn || '';
      state.art.coverSubZh = m.cover?.subZh || '';
      state.art.savedAt = m.savedAt || m.createdAt || '';
      state.art.dirty = false;
      state.art.restoredDraft = false;
      state.art.flywheelDrafts = [];
      state.art.seriesPlan = [];
      state.art.longAudit = null;
      state.art.auditDrawerOpen = false;
      state.art.auditBusy = false;
      state.art.tournament = null;
      state.art.tourneyOpen = false;
      state.art.tourneyBusy = false;

      // Restore unsaved local draft buffer if present for this post version (V4-13)
      const buf = loadArtDraftBuffer(id);
      if (buf && (!buf.baseSavedAt || buf.baseSavedAt === (state.art.savedAt || ''))) {
        if (buf.draftTitle !== undefined) state.art.draftTitle = buf.draftTitle;
        if (buf.draftShortTitle !== undefined) state.art.draftShortTitle = buf.draftShortTitle;
        if (buf.draftMarkdown !== undefined) state.art.draftMarkdown = buf.draftMarkdown;
        if (Array.isArray(buf.draftTeasers) && buf.draftTeasers.length) state.art.draftTeasers = buf.draftTeasers.slice();
        if (buf.draftReply !== undefined) state.art.draftReply = buf.draftReply;
        if (buf.draftClip !== undefined) state.art.draftClip = buf.draftClip;
        if (buf.coverMain !== undefined) state.art.coverMain = buf.coverMain;
        if (buf.coverSubEn !== undefined) state.art.coverSubEn = buf.coverSubEn;
        if (buf.coverSubZh !== undefined) state.art.coverSubZh = buf.coverSubZh;
        state.art.dirty = true;
        state.art.restoredDraft = true;
      }
      renderArticleDetail();
    } catch (err) {
      toast('打开长文失败：' + err.message, 'error');
    }
  }

  function renderArticleAuditDrawer() {
    if (!state.art.auditDrawerOpen || !state.art.longAudit) return '';
    const a = state.art.longAudit;
    const sub = a.subScores || {};
    const scoreCls = (v) => (Number(v) >= 85 ? 'ok' : Number(v) >= 70 ? 'warn' : 'bad');
    const subItems = [
      { label: '去AI味', val: sub.deAi },
      { label: '个人口吻', val: sub.voice },
      { label: '移动节奏', val: sub.rhythm },
      { label: '证据隐私', val: sub.evidence },
      { label: '合规红线', val: sub.compliance },
    ];
    const blockers = Array.isArray(a.blockers) ? a.blockers : [];
    const issues = Array.isArray(a.issues) ? a.issues : [];
    const suggestions = Array.isArray(a.suggestions) ? a.suggestions : [];

    return (
      '<section class="rsi-audit-drawer" aria-label="长文正文体检报告">' +
        '<div class="row between wrap" style="gap:8px;">' +
          '<div class="row wrap" style="gap:8px;">' +
            '<strong style="font-size:14.5px;">正文体检报告</strong>' +
            '<span class="tag ' + (a.passedGate ? 'green' : 'red') + '">' +
              (a.passedGate ? '✓ 通过门禁' : '✕ 未达标') + ' · ' + esc(a.score ?? 0) + ' 分 (' + esc(a.grade || '-') + ') / 阈值 ' + esc(a.minScore ?? 80) +
            '</span>' +
          '</div>' +
          '<button type="button" class="btn btn-xs btn-muted" data-action="art-toggle-audit">收起</button>' +
        '</div>' +
        '<div class="rsi-subscores">' +
          subItems.map((s) =>
            '<div class="rsi-subscore-cell">' +
              '<span class="rsi-subscore-label">' + esc(s.label) + '</span>' +
              '<span class="rsi-subscore-val ' + scoreCls(s.val ?? 0) + '">' + esc(s.val == null ? '—' : Math.round(Number(s.val))) + '</span>' +
            '</div>'
          ).join('') +
        '</div>' +
        (blockers.length
          ? '<div><div class="xs" style="color:var(--red);font-weight:600;margin-bottom:4px;">阻断项（必须修复）</div>' +
              '<ul class="rsi-issue-list blockers">' + blockers.slice(0, 6).map((b) => '<li>' + esc(typeof b === 'string' ? b : (b.category ? (b.category + '：' + (b.reason || b.detail || b.message || '')) : (b.message || b.detail || b.reason || b.label || JSON.stringify(b)))) + '</li>').join('') + '</ul>' +
            '</div>'
          : '') +
        (issues.length
          ? '<div><div class="xs" style="color:var(--amber);font-weight:600;margin-bottom:4px;">告警与扣分项</div>' +
              '<ul class="rsi-issue-list">' + issues.slice(0, 6).map((it) => {
                if (typeof it === 'string') return '<li>' + esc(it) + '</li>';
                const head = it.category || it.label || '';
                const detail = it.reason || it.detail || it.message || '';
                const fix = it.fix ? (' → ' + it.fix) : '';
                return '<li>' + (head ? '<strong>' + esc(head) + '</strong>：' : '') + esc(detail + fix) + '</li>';
              }).join('') + '</ul>' +
            '</div>'
          : '<div class="xs" style="color:var(--green);">✓ 未发现明显 AI 味或节奏异常</div>') +
        (suggestions.length
          ? '<div class="xs faint">优化建议：' + esc(suggestions.slice(0, 3).map((s) => (typeof s === 'string' ? s : (s.message || s.detail || ''))).filter(Boolean).join('；')) + '</div>'
          : '') +
      '</section>'
    );
  }

  function humanizeHookTypeBadge(hookType) {
    const map = {
      'contrast-metric': '数据反差型',
      'pitfall-first': '踩坑避雷型',
      'step-copy': '步骤模板型',
      'story-scar': '翻车复盘型',
      organic: '自然直接型',
    };
    return map[String(hookType || '')] || String(hookType || '开头方案');
  }

  function renderArticleTournamentPanel() {
    if (!state.art.tourneyOpen || !state.art.tournament) return '';
    const t = state.art.tournament;
    const cands = Array.isArray(t.candidates) ? t.candidates : [];
    const div = t.diversity || {};
    const maxJac = Number(div.maxJaccard ?? 0);
    const dupPct = Math.round(maxJac * 100);
    const divOk = div.ok !== false && maxJac < 0.35;

    return (
      '<section class="rsi-tourney-box" aria-label="3 版开头钩子对比">' +
        '<div class="row between wrap" style="gap:8px;">' +
          '<div class="row wrap" style="gap:8px;">' +
            '<strong style="font-size:14.5px;">3 版开头钩子对比</strong>' +
            '<span class="tag ' + (divOk ? 'green' : 'amber') + '">' +
              (divOk ? '3 版差异度很高（重复率 ' + dupPct + '%）' : '3 版略显雷同（重复率 ' + dupPct + '%）') +
            '</span>' +
          '</div>' +
          '<button type="button" class="btn btn-xs btn-muted" data-action="art-close-tourney">收起</button>' +
        '</div>' +
        '<div class="rsi-tourney-grid">' +
          cands.map((c) => {
            const isWin = t.winnerId && c.id === t.winnerId;
            const auditScore = c.audit?.totalScore ?? c.audit?.score ?? c.score ?? 0;
            const auditGrade = c.audit?.grade || '';
            return (
              '<article class="rsi-cand-card' + (isWin ? ' is-winner' : '') + '">' +
                '<div class="row between wrap" style="gap:6px;">' +
                  '<div class="row" style="gap:6px;">' +
                    '<span class="tag blue">' + esc(humanizeHookTypeBadge(c.hookType)) + '</span>' +
                    (isWin ? '<span class="tag green">推荐</span>' : '') +
                  '</div>' +
                  '<span class="tag ' + (Number(auditScore) >= 80 ? 'green' : 'amber') + '">' + esc(Math.round(Number(auditScore))) + ' 分' + (auditGrade ? ' · ' + esc(auditGrade) : '') + '</span>' +
                '</div>' +
                '<div class="rsi-cand-text">' + esc(c.text || '') + '</div>' +
                (c.criticNote ? '<div class="rsi-cand-critic">编辑点评：' + esc(c.criticNote) + '</div>' : '') +
                '<div class="row between" style="margin-top:4px;">' +
                  '<span class="xs faint">' + xLen(c.text || '') + ' / 280 字</span>' +
                  '<button type="button" class="btn btn-xs btn-primary" data-action="art-adopt-hook" data-cand-id="' + esc(c.id || '') + '">采用此钩子</button>' +
                '</div>' +
              '</article>'
            );
          }).join('') +
        '</div>' +
      '</section>'
    );
  }

  function renderArticleDetail() {
    const d = state.art.detail;
    const mount = $('#contentMount');
    if (!d || !mount) return;
    const m = d.meta || {};
    const tab = state.art.tab;
    const savedStr = state.art.dirty ? '有未保存的修改' : (state.art.savedAt ? '已保存于本机 ' + fmtTimeHM(state.art.savedAt) : '');

    updateTopbar(
      '<button class="btn btn-muted btn-xs" type="button" data-action="back-content-list" style="padding:0 4px;">我的内容</button>' +
      '<span class="sep">/</span><strong>Day ' + esc(m.day || '?') + ' 长文</strong>',
      savedStr
    );
    document.title = 'Day ' + (m.day || '?') + ' 长文 · HushAI Studio';

    const tabs = [
      { id: 'write', label: '写正文' },
      { id: 'assets', label: '配图与检查' },
      { id: 'publish', label: '发布' },
    ];

    let bodyHtml = '';
    if (tab === 'write') {
      const teasers = state.art.draftTeasers || [''];
      const curTeaser = teasers[state.art.teaserIdx] || '';
      bodyHtml =
        '<div class="split-main">' +
          '<div class="card stack">' +
            '<div><label class="field-label" for="artTitleIn">文章主标题（唯一标题源，保存后全站同步）</label><input type="text" id="artTitleIn" value="' + esc(state.art.draftTitle) + '" /></div>' +
            '<div>' +
              '<div class="row between" style="margin-bottom:6px;"><span class="field-label" style="margin:0;">正文 Markdown</span><span class="xs faint" id="artLenLabel">' + state.art.draftMarkdown.length + ' 字</span></div>' +
              '<textarea id="artMdIn" rows="18" style="font-family:var(--mono);font-size:13.5px;line-height:1.7;">' + esc(state.art.draftMarkdown) + '</textarea>' +
            '</div>' +
          '</div>' +

          '<div class="card stack">' +
            '<div class="row between"><h3 class="card-title">配套文案</h3><button class="btn btn-sm btn-primary" type="button" data-action="art-save-content">保存到本机</button></div>' +
            '<div>' +
              '<div class="row between" style="margin-bottom:6px;">' +
                '<span class="field-label" style="margin:0;">配套短帖（无外链）</span>' +
                '<div class="row" style="gap:4px;">' + teasers.map((_, idx) =>
                  '<button type="button" class="btn btn-xs ' + (idx === state.art.teaserIdx ? 'btn-primary' : '') + '" data-action="art-teaser-tab" data-idx="' + idx + '">版本' + (idx + 1) + '</button>'
                ).join('') + '</div>' +
              '</div>' +
              '<textarea id="artTeaserIn" rows="5">' + esc(curTeaser) + '</textarea>' +
              '<div class="xs faint" style="margin-top:4px;">' + xLen(curTeaser) + ' / 280 字</div>' +
            '</div>' +
            '<div><label class="field-label" for="artReplyIn">第一条回复（放开源仓库与复现命令）</label><textarea id="artReplyIn" rows="4">' + esc(state.art.draftReply) + '</textarea></div>' +
            '<div><label class="field-label" for="artClipIn">次日切片短帖（可选）</label><textarea id="artClipIn" rows="3">' + esc(state.art.draftClip) + '</textarea></div>' +
            '<div style="padding-top:12px;border-top:1px solid var(--line-soft);" class="row between">' +
              '<button class="btn btn-sm" type="button" data-action="art-ai-draft">AI 生成初稿填充</button>' +
              '<button class="btn btn-text btn-sm" type="button" data-action="art-tab" data-tab="assets">去配图与检查 →</button>' +
            '</div>' +
          '</div>' +
        '</div>';
    } else if (tab === 'assets') {
      const assets = d.assets || [];
      const ev = d.evidence || { ready: true, missing: [] };
      bodyHtml =
        '<div class="split-main">' +
          '<div class="card stack">' +
            '<div class="row between"><h3 class="card-title">5:2 封面图（2000×800 · 含 HushAI 署名）</h3><button class="btn btn-sm" type="button" data-action="art-open-assets">打开配图文件夹 ↗</button></div>' +
            (d.coverUrl
              ? '<div class="article-cover-hero"><img src="' + esc(d.coverUrl) + '?t=' + Date.now() + '" alt="封面" /></div>'
              : '<div class="empty-state"><strong>尚未生成封面图</strong>填写右侧封面文案后点「重新生成封面与表格图」。</div>') +
            '<div><h4 style="margin:0 0 10px;font-size:14.5px;">正文配图与表格卡片（' + assets.filter((a) => a.exists).length + ' / ' + assets.length + ' 已就绪）</h4>' +
              '<div class="stack" style="gap:8px;">' + (assets.length ? assets.map((a, i) =>
                '<div class="row between" style="padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--input);">' +
                  '<span class="small">' + (i + 1) + '. ' + esc(a.filename || a.alt) + '</span>' +
                  '<span class="tag ' + (a.exists ? 'green' : 'amber') + '">' + (a.exists ? '已就绪' : '缺少文件') + '</span>' +
                '</div>'
              ).join('') : '<div class="small faint">正文尚未插入图片或表格</div>') + '</div>' +
            '</div>' +
          '</div>' +

          '<div class="card stack">' +
            '<h3 class="card-title">封面文案与渲染</h3>' +
            '<div><label class="field-label" for="covMainIn">书法大标题（4–6 个纯中文词）</label><input type="text" id="covMainIn" value="' + esc(state.art.coverMain) + '" placeholder="例如：网页直出视频" /></div>' +
            '<div><label class="field-label" for="covEnIn">缩进英文小标（3–4 个大写词）</label><input type="text" id="covEnIn" value="' + esc(state.art.coverSubEn) + '" placeholder="HYPERFRAMES DEEP DIVE" /></div>' +
            '<div><label class="field-label" for="covZhIn">底部单行中文副标题（≤24 字）</label><input type="text" id="covZhIn" value="' + esc(state.art.coverSubZh) + '" placeholder="别只听吹捧了 · M2 实测 4 组跑分" /></div>' +
            '<button class="btn btn-primary btn-full" type="button" data-action="art-render-assets">保存封面文案并重新渲染</button>' +
            (ev.missing && ev.missing.length
              ? '<div class="fix-card"><p>待补充的实测材料：</p><ul style="margin:0;padding-left:18px;font-size:13px;color:var(--text-2);">' + ev.missing.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>'
              : '<div class="check-row ok">' + ICON.check + '<span>所有实测配图与封面均已核验就绪</span></div>') +
            '<button class="btn btn-text btn-sm" type="button" data-action="art-tab" data-tab="publish" style="align-self:flex-end;">进入发布清单 →</button>' +
          '</div>' +
        '</div>';
    } else {
      // PUBLISH VIEW — 1:1 Mockup 03
      const assets = d.assets || [];
      const readyCount = assets.filter((a) => a.exists).length;
      const copied = m.copiedSteps || {};
      const nextStep = !copied.teaser ? 'teaser' : !copied.title ? 'title' : !copied.body ? 'body' : 'done';

      const stepBtn = (stepKey, label, action) =>
        nextStep === stepKey
          ? '<div class="pub-step-body"><button class="btn btn-primary btn-full" type="button" data-action="' + action + '">' + esc(label) + '</button>' +
            (stepKey === 'body' ? '<div class="xs faint">粘贴到 X 长文编辑器，图片需单独拖入。</div>' : '') + '</div>'
          : '';

      const stepStatus = (stepKey, action) =>
        copied[stepKey]
          ? '<button class="btn btn-muted btn-xs" type="button" data-action="' + action + '" style="color:var(--green);">✓ 已复制</button>'
          : (nextStep !== stepKey ? '<button class="btn btn-text btn-xs" type="button" data-action="' + action + '">复制</button>' : '<span class="status-dot" style="background:var(--accent);"></span>');

      const postPublishTools = m.xUrl
        ? '<div class="card stack" style="margin-top:20px;">' +
            '<div class="row between"><h3 class="card-title">已发布 · 后续增长</h3><a class="btn btn-text btn-xs" href="' + esc(m.xUrl) + '" target="_blank" rel="noopener">查看 X 原帖 ↗</a></div>' +
            '<div class="row wrap" style="gap:8px;">' +
              '<button class="btn btn-sm" type="button" data-action="art-gen-quote">引用这篇文章做二次引流</button>' +
              '<button class="btn btn-sm" type="button" data-action="art-gen-series">根据读者问题写下一篇</button>' +
            '</div>' +
            (state.art.flywheelDrafts.length ? '<div class="stack" style="gap:8px;">' + state.art.flywheelDrafts.map((fd, i) =>
              '<div class="topic-row" style="padding:12px;">' +
                '<div class="row between"><strong class="small">' + esc(fd.label) + '</strong><button class="btn btn-text btn-xs" type="button" data-action="art-use-quote" data-idx="' + i + '">载入短帖编辑 →</button></div>' +
                '<div class="xs muted" style="margin-top:4px;white-space:pre-wrap;">' + esc(fd.mainText) + '</div>' +
              '</div>'
            ).join('') + '</div>' : '') +
            (state.art.seriesPlan.length ? '<div class="stack" style="gap:8px;">' + state.art.seriesPlan.map((sp, i) => {
              const sTitle = sp.shortTitle || sp.title || '';
              const sStrategy = sp.strategy || sp.hook || '';
              return '<div class="topic-row" style="padding:12px;">' +
                '<div class="row between wrap" style="gap:6px;margin-bottom:4px;">' +
                  '<strong class="small">' + esc(sTitle || '未命名续集选题') + '</strong>' +
                  (sp.step ? '<span class="tag blue">' + esc(sp.step) + '</span>' : '') +
                '</div>' +
                '<div class="xs muted" style="margin-top:4px;line-height:1.6;">' + esc(sStrategy) + '</div>' +
                (sp.deliverable ? '<div class="xs faint" style="margin-top:4px;">交付物：' + esc(sp.deliverable) + '</div>' : '') +
                '<div class="row wrap" style="gap:8px;margin-top:8px;">' +
                  (sp.teaserText ? '<button class="btn btn-text btn-xs" type="button" data-action="art-use-series-teaser" data-idx="' + i + '" style="padding:0;">载入预告短帖 →</button>' : '') +
                '</div>' +
              '</div>';
            }).join('') + '</div>' : '') +
          '</div>'
        : '';

      const ev = d.evidence || { ready: false, missing: ['尚未完成内容检查'] };
      const readinessMsg = ev.ready
        ? '封面与 ' + readyCount + ' 张配图已就绪（含 HushAI 署名）'
        : '发布前还缺 ' + (ev.missing || []).length + ' 项：' + (ev.missing || []).join('；');

      const syncBannerHtml = state.art.dirty
        ? '<div class="sync-banner">' +
            '<span>当前正文、标题或配套文案有未保存修改（待同步）——复制任意步骤时会自动保存，确保标题、富文本与离线页完全一致。</span>' +
            '<div class="row" style="gap:8px;">' +
              '<button class="btn btn-xs btn-primary" type="button" data-action="art-save-content">立即保存并同步预览</button>' +
              '<button class="btn btn-xs btn-muted" type="button" data-action="art-discard-local">放弃未保存修改</button>' +
            '</div>' +
          '</div>'
        : '';

      bodyHtml =
        syncBannerHtml +
        '<div class="split-main">' +
          // Left 744px: Article Preview Panel
          '<div class="card">' +
            '<div class="row between" style="margin-bottom:16px;"><h3 class="card-title">长文预览面板</h3><a class="btn btn-text btn-xs" href="/post-asset/' + encodeURIComponent(m.id) + '/07_publish_ready.html" target="_blank" rel="noopener">离线发布页 ↗</a></div>' +
            (d.coverUrl ? '<div class="article-cover-hero"><img src="' + esc(d.coverUrl) + '" alt="5:2 封面图" /></div>' : '') +
            '<div class="prose">' + (d.previewHtml || '<p class="faint">暂无正文内容，请先切到「写正文」。</p>') + '</div>' +
          '</div>' +

          // Right 360px: Sequential 5-Step Publish Panel (1:1 Mockup 03)
          '<div>' +
            '<div class="card" style="position:sticky;top:84px;">' +
              '<h3 class="card-title" style="margin-bottom:8px;">发布到 X</h3>' +
              '<div class="check-row ' + (ev.ready ? 'ok' : 'warn') + '" style="padding:0 0 12px;border-bottom:1px solid var(--line-soft);font-size:13px;align-items:flex-start;">' +
                (ev.ready ? ICON.check : ICON.warn) +
                '<span>' + esc(readinessMsg) + '</span>' +
              '</div>' +

              '<div style="margin:12px 0;padding:10px 12px;border-radius:10px;background:var(--input);border:1px solid var(--line);">' +
                '<div class="xs" style="font-weight:700;margin-bottom:6px;color:var(--text-1);">⚡ 后台自动存草稿（ego-browser · 不抢鼠标）</div>' +
                '<div class="xs muted" style="line-height:1.45;margin-bottom:8px;">一键复制带封面与插图顺序的后台存草稿指令（严禁点发布，存完草稿等你人工点发布）。</div>' +
                '<button class="btn btn-sm btn-full" type="button" data-action="pub-copy-ego-draft">复制 ego-browser 后台存草稿指令</button>' +
              '</div>' +

              '<div class="pub-steps">' +
                '<div><div class="pub-step-head"><span class="pub-step-label"><span class="pub-step-num">01</span>配套短帖（无外链）</span>' + stepStatus('teaser', 'pub-copy-teaser') + '</div>' + stepBtn('teaser', '复制配套短帖', 'pub-copy-teaser') + '</div>' +
                '<div><div class="pub-step-head"><span class="pub-step-label"><span class="pub-step-num">02</span>长文标题</span>' + stepStatus('title', 'pub-copy-title') + '</div>' + stepBtn('title', '复制长文标题', 'pub-copy-title') + '</div>' +
                '<div><div class="pub-step-head"><span class="pub-step-label"><span class="pub-step-num">03</span>富文本正文</span>' + stepStatus('body', 'pub-copy-body') + '</div>' + stepBtn('body', '复制富文本正文', 'pub-copy-body') + '</div>' +

                '<div>' +
                  '<div class="pub-step-head"><span class="pub-step-label"><span class="pub-step-num">04</span>拖入 ' + readyCount + ' 张配图</span></div>' +
                  '<div class="pub-step-body">' +
                    '<div class="row" style="gap:10px;">' +
                      '<button class="btn btn-text btn-xs" type="button" data-action="art-open-assets" style="padding:0;">打开配图文件夹 ↗</button>' +
                      '<span class="faint">·</span>' +
                      '<button class="btn btn-text btn-xs" type="button" data-action="pub-toggle-order" style="padding:0;">查看插图顺序</button>' +
                    '</div>' +
                    (state.art.showOrderList ? '<div class="xs muted" style="padding:8px 10px;border-radius:6px;background:var(--input);border:1px solid var(--line);">' + assets.map((a, i) => (i + 1) + '. ' + esc(a.filename || a.alt)).join('<br/>') + '</div>' : '') +
                  '</div>' +
                '</div>' +

                '<div>' +
                  '<div class="pub-step-head"><span class="pub-step-label"><span class="pub-step-num">05</span>发布后回填链接</span>' + (m.xUrl ? '<span class="pub-step-done">✓ 已记录</span>' : '') + '</div>' +
                  '<div class="pub-step-body">' +
                    '<input type="text" id="pubXUrlIn" value="' + esc(m.xUrl || '') + '" placeholder="粘贴发布后的 X 帖子链接" />' +
                    '<label class="row xs muted" style="cursor:pointer;"><input type="checkbox" id="pubTriggerGolden" checked style="width:auto;" /> 刚刚发布，提醒我回评 1 小时</label>' +
                    '<button class="btn ' + (nextStep === 'done' ? 'btn-primary' : '') + ' btn-full" type="button" data-action="pub-save-xurl">保存发布记录</button>' +
                    '<button class="btn btn-sm btn-full" type="button" data-action="pub-auto-backfill"' + (state.art.autoBackfillBusy ? ' disabled' : '') + ' style="margin-top:6px;">' + (state.art.autoBackfillBusy ? '免登录拉取中…' : '⚡ 我已发布 · 免登录自动回填链接') + '</button>' +
                    (state.art.draftReply ? '<button class="btn btn-text btn-xs" type="button" data-action="pub-copy-reply" style="align-self:flex-start;padding:0;margin-top:2px;">复制第一条回复（含仓库链接）</button>' : '') +
                  '</div>' +
                '</div>' +
              '</div>' +

              '<div class="xs faint" style="margin-top:18px;padding-top:14px;border-top:1px solid var(--line-soft);">' +
                (m.xUrl ? '已解锁下方二次引流与写续集功能。' : '发完后如需二次引流或写续集，回填链接后会自动解锁。') +
              '</div>' +
            '</div>' +
            postPublishTools +
            renderDouyinBridgeCard(m) +
          '</div>' +
        '</div>';
    }

    const la = state.art.longAudit;
    const auditBadgeHtml = la
      ? '<button type="button" class="tag ' + (la.passedGate ? 'green' : 'red') + '" style="cursor:pointer;" data-action="art-toggle-audit" title="点击展开/收起体检详情">' +
          '正文体检分 ' + esc(la.score ?? 0) + ' (' + esc(la.grade || '-') + ')' +
        '</button>'
      : '<span class="tag">正文体检分：未检</span>';

    mount.innerHTML =
      '<div class="art-head-row">' +
        '<div>' +
          '<div class="xs faint" style="margin-bottom:4px;">Day ' + esc(m.day || '?') + ' / ' + esc(m.totalDays || 90) + ' · ' + esc(m.series || m.category || 'AI 工具实测') + '</div>' +
          '<h1 class="page-title" style="font-size:24px;">' + esc(m.shortTitle || d.articleTitle) + '</h1>' +
        '</div>' +
        '<div class="art-inner-tools">' +
          auditBadgeHtml +
          '<button type="button" class="btn btn-sm" data-action="art-audit-long"' + (state.art.auditBusy ? ' disabled' : '') + '>' +
            (state.art.auditBusy ? '体检中…' : '体检长文') +
          '</button>' +
          '<button type="button" class="btn btn-sm" data-action="art-hook-tournament"' + (state.art.tourneyBusy ? ' disabled' : '') + '>' +
            (state.art.tourneyBusy ? '竞赛生成中…' : '3 版钩子竞赛') +
          '</button>' +
        '</div>' +
      '</div>' +
      renderArticleAuditDrawer() +
      renderArticleTournamentPanel() +
      (state.art.restoredDraft && tab !== 'publish'
        ? '<div class="sync-banner"><span>已自动恢复你上次未保存的本地编辑草稿。</span><div class="row" style="gap:8px;"><button class="btn btn-xs btn-primary" type="button" data-action="art-save-content">保存到本机</button><button class="btn btn-xs btn-muted" type="button" data-action="art-discard-local">放弃本地草稿</button></div></div>'
        : '') +
      '<div class="underline-tabs">' +
        tabs.map((t) => '<button type="button" class="u-tab' + (tab === t.id ? ' active' : '') + '" data-action="art-tab" data-tab="' + t.id + '">' + esc(t.label) + '</button>').join('') +
      '</div>' +
      bodyHtml;
  }

  function renderDouyinBridgeCard(m) {
    const dy = state.douyin || {};
    const st = dy.status;
    const linked = m?.douyinVideo || null;
    const epCode = dy.selectedEpisode || linked?.episode || st?.nextEpisode || 'EP08';
    const schedVal = dy.schedule || linked?.scheduleTime || st?.defaultSchedule || '';
    const cookieSt = st?.cookie?.status || 'unknown';
    const cookieTag = cookieSt === 'valid'
      ? '<span class="tag green">HushAI Cookie 有效</span>'
      : cookieSt === 'invalid'
        ? '<span class="tag red">Cookie 已失效 · 需扫码</span>'
        : '<span class="tag">Cookie 未实时验活</span>';

    if (!dy.open) {
      return (
        '<div class="card" style="padding:14px 18px;">' +
          '<div class="row between wrap" style="gap:10px;">' +
            '<div>' +
              '<div class="small" style="font-weight:600;">抖音（HushAI）一鱼多吃 · 1080p 代码动画闭环</div>' +
              '<div class="xs faint" style="margin-top:2px;">' +
                (linked ? '已关联 ' + esc(linked.episode) + '（' + esc(linked.stage || 'initialized') + '）' : '将该篇 X 内容一键初始化为纯代码 1080p 动画 → -16 LUFS 母带 → 抖音定时发布') +
              '</div>' +
            '</div>' +
            '<button class="btn btn-sm" type="button" data-action="dy-toggle-panel">展开抖音管线 ▾</button>' +
          '</div>' +
        '</div>'
      );
    }

    return (
      '<div class="card" style="padding:18px;">' +
        '<div class="row between wrap" style="gap:10px;margin-bottom:12px;">' +
          '<div>' +
            '<div class="small" style="font-weight:700;">抖音（HushAI）一鱼多吃 · 1080p 代码动画管线</div>' +
            '<div class="xs faint" style="margin-top:2px;">复用 dashi-animationstyle (Node ≥22) + EP07 -16 LUFS 母带 + Patchright 定时上传</div>' +
          '</div>' +
          '<div class="row" style="gap:8px;">' +
            cookieTag +
            '<button class="btn btn-xs" type="button" data-action="dy-check-cookie"' + (dy.loading ? ' disabled' : '') + '>实时验活</button>' +
            '<button class="btn btn-text btn-xs" type="button" data-action="dy-toggle-panel">收起 ▴</button>' +
          '</div>' +
        '</div>' +
        '<div class="grid-2" style="gap:10px;margin-bottom:12px;">' +
          '<div>' +
            '<label class="xs faint" style="display:block;margin-bottom:4px;">目标期号（自动顺延，可改）</label>' +
            '<input id="dyEpisodeIn" class="input" value="' + esc(epCode) + '" placeholder="例如 EP08" />' +
          '</div>' +
          '<div>' +
            '<label class="xs faint" style="display:block;margin-bottom:4px;">定时排期（距今 ≥ 2h，默认次日 07:00）</label>' +
            '<input id="dyScheduleIn" class="input" value="' + esc(schedVal) + '" placeholder="YYYY-MM-DD 07:00" />' +
          '</div>' +
        '</div>' +
        '<div class="row wrap" style="gap:8px;margin-bottom:12px;">' +
          '<button class="btn btn-sm btn-primary" type="button" data-action="dy-init-post"' + (dy.loading ? ' disabled' : '') + '>1. 初始化 ' + esc(epCode) + ' 工程</button>' +
          '<button class="btn btn-sm" type="button" data-action="dy-tts"' + (dy.loading ? ' disabled' : '') + '>2. TTS + timeline</button>' +
          '<button class="btn btn-sm" type="button" data-action="dy-gate"' + (dy.loading ? ' disabled' : '') + '>3. 三重机器门禁</button>' +
          '<button class="btn btn-sm" type="button" data-action="dy-render-master"' + (dy.loading ? ' disabled' : '') + '>4. 串行渲染 + 母带归档</button>' +
          '<button class="btn btn-sm" type="button" data-action="dy-dry-run"' + (dy.loading ? ' disabled' : '') + '>5. 抖音预检 (Dry-Run)</button>' +
          '<button class="btn btn-sm" type="button" data-action="dy-publish-confirm"' + (dy.loading ? ' disabled' : '') + ' style="border-color:var(--accent);color:var(--accent);">6. 确认定时上传抖音</button>' +
          '<button class="btn btn-sm" type="button" data-action="dy-copy-ego-draft" style="border-color:var(--link);color:var(--link);">🤖 复制抖音 ego 后台存草稿指令</button>' +
        '</div>' +
        (st?.pending?.length
          ? '<div class="row wrap xs faint" style="gap:6px;margin-bottom:10px;align-items:center;"><span>待发布归档一键存草稿：</span>' +
              st.pending
                .map(
                  (p) =>
                    '<button type="button" class="btn btn-xs" data-action="dy-copy-ego-draft" data-episode="' +
                    esc(p.episode || p.name) +
                    '">' +
                    esc(p.episode || p.name) +
                    ' 存草稿指令</button>'
                )
                .join('') +
            '</div>'
          : '') +
        (dy.log
          ? '<pre class="xs mono" style="margin:0;padding:12px;border-radius:10px;background:var(--input);border:1px solid var(--line-soft);max-height:220px;overflow:auto;white-space:pre-wrap;word-break:break-word;">' + esc(dy.log) + '</pre>'
          : '<div class="xs faint">提示：点击「1. 初始化」后可在工程目录完善 20-24 行口播与分镜，再依次过三重门禁、渲染归档与预检；真上传前会再次弹窗让你核对标题与排期。</div>') +
      '</div>'
    );
  }

  /* ======================================================================
     MODULE 4 · 互动 (Interaction Circle + Peers)
     ====================================================================== */
  async function loadInteract() {
    renderInteractShell();
    if (state.interactTab === 'circle') {
      if (!state.circleLoaded) {
        try {
          state.circleSnapshot = await api('/api/circle');
          state.circleLoaded = true;
        } catch (err) {
          toast('加载互动圈失败：' + err.message, 'error');
        }
      }
      renderInteractCircle();
    } else {
      const tasks = [api('/api/growth')];
      if (!state.circleLoaded) tasks.push(api('/api/circle'));
      const [gRes, cRes] = await Promise.allSettled(tasks);
      if (gRes.status === 'fulfilled') state.growth = gRes.value;
      if (cRes && cRes.status === 'fulfilled') {
        state.circleSnapshot = cRes.value;
        state.circleLoaded = true;
      }
      renderInteractPeers();
    }
  }

  function renderInteractShell() {
    const mount = $('#interactMount');
    if (!mount) return;
    mount.innerHTML =
      '<div class="page-head">' +
        '<div><h1 class="page-title">互动</h1><div class="page-sub">维护真实同频关系，生成带 HushAI 标识的 2000×2000 互动圈配图</div></div>' +
      '</div>' +
      '<div class="underline-tabs">' +
        '<button type="button" class="u-tab' + (state.interactTab === 'circle' ? ' active' : '') + '" data-action="interact-tab" data-tab="circle">每日互动圈</button>' +
        '<button type="button" class="u-tab' + (state.interactTab === 'peers' ? ' active' : '') + '" data-action="interact-tab" data-tab="peers">常联系的人</button>' +
      '</div>' +
      '<div id="interactBody"></div>';
  }

  function renderInteractCircle() {
    const body = $('#interactBody');
    if (!body) return;
    const snap = state.circleSnapshot || { nodes: [], companionTweets: {} };
    const hooks = snap.companionTweets || snap.hooks || {};
    const hookText = hooks[state.circleHookKey] || hooks.dataHook || hooks.storyHook || hooks.shoutoutHook || '';
    const hookTabs = [
      { key: 'dataHook', label: '数据版' },
      { key: 'shoutoutHook', label: '点名版' },
      { key: 'storyHook', label: '故事版' },
    ];
    const circleLatestNodes = (snap.nodes || []).filter((n) => n && n.latestPost && (n.latestPost.text || n.latestPost.url)).slice(0, 5);
    const circleLatestCardHtml = circleLatestNodes.length
      ? '<div class="card stack" style="gap:10px;">' +
          '<div class="row between wrap" style="gap:8px;">' +
            '<h3 class="card-title">内圈最新动态</h3>' +
            '<span class="xs faint">挑一条去写增量评论</span>' +
          '</div>' +
          '<div class="stack" style="gap:8px;">' +
            circleLatestNodes.map((n) =>
              '<div class="circle-latest-item">' +
                '<div class="row between" style="gap:8px;margin-bottom:4px;">' +
                  '<a href="https://x.com/' + esc(n.handle) + '" target="_blank" rel="noopener" class="small" style="font-weight:600;">' + esc(n.name || n.handle) + ' <span class="xs faint">@' + esc(n.handle) + '</span></a>' +
                  '<span class="xs faint">#' + esc(n.rank) + '</span>' +
                '</div>' +
                renderPeerLatestPostHtml(n.latestPost) +
              '</div>'
            ).join('') +
          '</div>' +
        '</div>'
      : '';

    body.innerHTML =
      '<div class="split-main">' +
        '<div class="card" style="padding:18px;">' +
          '<div class="row between wrap" style="margin-bottom:12px;">' +
            '<div class="row" style="gap:8px;"><span class="tag blue">真实互动 ' + (snap.nodes || []).length + ' 人</span><span class="xs faint">' + esc(snap.date || '') + '</span></div>' +
            '<div class="row wrap" style="gap:8px;">' +
              '<select id="circleThemeSel" style="width:auto;height:32px;padding:0 10px;font-size:12.5px;">' +
                '<option value="cobalt"' + (state.circleTheme === 'cobalt' ? ' selected' : '') + '>钴蓝轨道</option>' +
                '<option value="space"' + (state.circleTheme === 'space' ? ' selected' : '') + '>深空高密</option>' +
                '<option value="editorial"' + (state.circleTheme === 'editorial' ? ' selected' : '') + '>浅色纸感</option>' +
              '</select>' +
              '<button class="btn btn-sm" type="button" data-action="circle-refresh">刷新</button>' +
              '<button class="btn btn-sm btn-primary" type="button" data-action="circle-export">导出 2000px PNG</button>' +
            '</div>' +
          '</div>' +
          '<div class="circle-stage" id="circleStage"><canvas id="circleCanvas"></canvas><div class="circle-tip" id="circleTip"></div></div>' +
        '</div>' +

        '<div class="stack">' +
          '<div class="card stack" style="gap:12px;">' +
            '<div class="row between wrap" style="gap:8px;">' +
              '<h3 class="card-title">配套互动短帖</h3>' +
              '<div class="row" style="gap:4px;">' + hookTabs.map((ht) =>
                '<button type="button" class="btn btn-xs ' + (state.circleHookKey === ht.key ? 'btn-primary' : '') + '" data-action="circle-hook-tab" data-key="' + ht.key + '">' + ht.label + '</button>'
              ).join('') + '</div>' +
            '</div>' +
            '<textarea id="circleHookBox" rows="6">' + esc(hookText) + '</textarea>' +
            '<button class="btn btn-sm" type="button" data-action="circle-copy-hook">复制互动文案</button>' +
          '</div>' +
          circleLatestCardHtml +
          '<div class="card stack" style="gap:10px;">' +
            '<h3 class="card-title">导入互动名单</h3>' +
            '<textarea id="circleImportText" rows="3" placeholder="粘贴 @用户名（每行或空格分隔）或 NekoCircle 名单…"></textarea>' +
            '<button class="btn btn-sm" type="button" data-action="circle-import">导入并重绘</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    if (state.circleStudio && typeof state.circleStudio.destroy === 'function') {
      state.circleStudio.destroy();
      state.circleStudio = null;
    }
    if (window.CircleStudio && $('#circleCanvas')) {
      state.circleStudio = new window.CircleStudio({
        canvas: $('#circleCanvas'),
        stage: $('#circleStage'),
        tooltip: $('#circleTip'),
        theme: state.circleTheme,
        onPin: (node) => toggleCirclePin(typeof node === 'string' ? node : node?.handle),
      });
      state.circleStudio.setSnapshot(snap);
      requestAnimationFrame(() => state.circleStudio && state.circleStudio.resize());
    }
  }

  function renderInteractPeers() {
    const body = $('#interactBody');
    if (!body) return;
    const peers = state.growth?.peers || [];
    body.innerHTML =
      '<div class="split-main">' +
        '<div class="card stack">' +
          '<div class="row between wrap" style="gap:8px;">' +
            '<div><h3 class="card-title">常联系的同频创作者（' + peers.length + ' 人）</h3><div class="xs faint" style="margin-top:2px;">纯手工真诚互动，记录后自动同步互动圈</div></div>' +
            '<button class="btn btn-xs" type="button" data-action="peers-refresh-posts"' + (state.peersRefreshing ? ' disabled' : '') + '>' + (state.peersRefreshing ? '正在拉取最新动态…' : '刷新最新动态') + '</button>' +
          '</div>' +
          '<div class="stack" style="gap:10px;">' + peers.map((p) => {
            const lp = p.latestPost || findPeerLatestPost(p.handle);
            return '<div class="peer-card">' +
              '<div class="row between wrap" style="gap:10px;">' +
                '<div style="min-width:0;flex:1;">' +
                  '<div class="row wrap" style="gap:6px;">' +
                    '<a href="https://x.com/' + esc(p.handle) + '" target="_blank" rel="noopener" style="font-weight:600;">' + esc(p.name) + ' <span class="faint">@' + esc(p.handle) + '</span> ↗</a>' +
                    (p.role ? '<span class="tag">' + esc(p.role) + '</span>' : '') +
                  '</div>' +
                  '<div class="xs faint" style="margin-top:2px;">' + esc(p.note || '') + (p.count ? ' · 已互动 ' + p.count + ' 次' : '') + '</div>' +
                '</div>' +
                '<div class="row" style="gap:6px;flex-shrink:0;">' +
                  '<button class="btn btn-xs" type="button" data-action="peer-plus" data-id="' + esc(p.id) + '">记录互动 +1</button>' +
                  '<button class="btn btn-muted btn-xs" type="button" data-action="peer-del" data-id="' + esc(p.id) + '">移除</button>' +
                '</div>' +
              '</div>' +
              renderPeerLatestPostHtml(lp) +
            '</div>';
          }).join('') + '</div>' +
        '</div>' +
        '<div class="card stack">' +
          '<h3 class="card-title">添加同频博主</h3>' +
          '<div><label class="field-label" for="peerHandleIn">X 用户名（不含 @）</label><input type="text" id="peerHandleIn" placeholder="例如：leaf_sanren" /></div>' +
          '<div><label class="field-label" for="peerNameIn">昵称</label><input type="text" id="peerNameIn" placeholder="例如：Leaf" /></div>' +
          '<div><label class="field-label" for="peerNoteIn">备注</label><textarea id="peerNoteIn" rows="2" placeholder="擅长领域或互动切入点"></textarea></div>' +
          '<button class="btn btn-primary btn-full" type="button" data-action="peer-add">加入名单</button>' +
        '</div>' +
      '</div>';
  }

  /* ======================================================================
     MODULE 5 · 数据复盘 (Analytics + Profile & Bio + RSI 进化建议)
     ====================================================================== */
  async function loadAnalyticsView() {
    if (state.analyticsTab === 'profile') {
      const [pRes, gRes] = await Promise.allSettled([api('/api/profile'), api('/api/growth')]);
      if (pRes.status === 'fulfilled') state.liveProfile = pRes.value.profile;
      if (gRes.status === 'fulfilled') state.growth = gRes.value;
    } else if (state.analyticsTab === 'rsi') {
      try {
        state.rsiState = await api('/api/rsi/state');
      } catch (err) {
        state.rsiState = { ok: false, error: err.message || '加载 RSI 状态失败' };
      }
    } else {
      const [aRes, lRes] = await Promise.allSettled([api('/api/analytics'), api('/api/analytics/live')]);
      if (aRes.status === 'fulfilled') state.analytics = aRes.value;
      if (lRes.status === 'fulfilled') state.liveMetrics = normalizeLiveMetrics(lRes.value);
    }
    renderAnalyticsView();
  }

  function formatStrategyVersion(ver) {
    const m = String(ver || '').match(/(\d+)/);
    return m ? ('v' + Number(m[1])) : 'v1';
  }

  function humanizeLane(lane) {
    const map = {
      reply: '回复助手',
      article: '长文',
      short: '短推',
      short_post: '短推',
      chronicle: '人物传',
      chronicles: '人物传',
      radar: '找选题',
      general: '全站策略',
      all: '全站策略',
    };
    return map[String(lane || '').toLowerCase()] || String(lane || '内容策略');
  }

  function humanizeArm(raw) {
    const key = String(raw || '').trim();
    if (!key) return '—';
    const map = {
      'short-post': '短推',
      short_post: '短推',
      article: '长文',
      self_quote: '自引用二次引流',
      chronicle: '人物传',
      unattributed_short: '未关联短推',
      'ai-lab': 'AI 工具实测',
      workflow: '开源工作流',
      growth: 'X 增长复盘',
      'tech-review': '避坑对比清单',
      organic: '自然直接开头',
      'contrast-metric': '数据反差开头',
      'pitfall-first': '踩坑避雷开头',
      'step-copy': '步骤抄作业开头',
      'story-scar': '翻车复盘开头',
      'short_<=280': '280字内短推',
      'short_>280': '280字以上长推',
      article_short: '精简长文',
      article_medium: '中长文',
      article_long: '深度长文',
      '06-09,22': '早间/晚尾 (06–09 / 22点)',
      '10-12': '上午黄金档 (10–12点)',
      '13-17': '午后错峰 (13–17点)',
      '18-21': '晚间黄金档 (18–21点)',
      '23-05': '深夜禁区 (不推荐)',
      unknown: '未知时段',
      'aihot-all': 'AI热点全榜',
      'aihot-selected': 'AI热点精选',
      'aihot-hot': 'AI热榜',
      'baidu-hot': '百度热搜',
      'toutiao-hot': '头条热榜',
      'zhihu-hot': '知乎热榜',
      ithome: 'IT之家',
      qbitai: '量子位',
      sspai: '少数派',
      '36kr': '36氪',
      'juejin-hot': '掘金热榜',
      'v2ex-hot': 'V2EX 热帖',
      'v2ex-latest': 'V2EX 最新',
      'github-new-ai': 'GitHub AI 新项目',
      'github-trending': 'GitHub 热榜',
      'hn-front': 'Hacker News 首页',
      'hn-show': 'Show HN',
      'hf-papers': 'HF 论文',
      'hf-models': 'HF 模型',
      producthunt: 'Product Hunt',
      'manual-inbox': '手动投喂',
      'ai-oss-builder': 'AI × 开源 Builder',
      'indie-hacker': '独立开发者',
      'ai-researcher': 'AI 研究与思想者',
      'creator-growth': 'X 增长与内容创作者',
    };
    return map[key] || key;
  }

  function humanizeProposalTitle(p) {
    const pType = p.patchType || p.type || 'genome_numeric';
    const tp = String(p.targetPath || '');
    if (tp === 'RSI:LEARNED_RULES' || (pType === 'rule_slot' && p.slotType !== 'samples')) {
      return '给回复助手加一条新规矩';
    }
    if (tp === 'RSI:SAMPLES' || (pType === 'rule_slot' && p.slotType === 'samples')) {
      return '更新回复助手范例库';
    }
    if (pType === 'learned_hints' || tp.includes('learnedHints')) {
      return '给写稿助手加一条避坑提醒';
    }
    if (tp.startsWith('radar.sourceWeights.')) {
      return '调整选题信源权重 · ' + humanizeArm(tp.replace('radar.sourceWeights.', ''));
    }
    if (tp.startsWith('generation.hookArmPriors.')) {
      return '调整开头写法权重 · ' + humanizeArm(tp.replace('generation.hookArmPriors.', ''));
    }
    if (tp.startsWith('chronicles.quadrantPriors.')) {
      return '调整人物传象限权重 · ' + humanizeArm(tp.replace('chronicles.quadrantPriors.', ''));
    }
    return '调整选题/打分权重';
  }

  function stripRsiJargon(text) {
    return String(text || '')
      .replace(/触发模式坍塌/g, '风格太雷同')
      .replace(/出现模式坍塌/g, '风格太雷同')
      .replace(/模式坍塌/g, '回复太雷同')
      .replace(/受限\s*RSI\s*槽位/g, '回复助手规矩栏')
      .replace(/Empirical Bayes\s*\(m=\d+\)/gi, '综合数据统计')
      .replace(/Advisory Only[：:]\s*/gi, '')
      .replace(/Golden Eval/gi, '安全自检')
      .replace(/Canary|金丝雀/gi, '试运行')
      .replace(/Genome/gi, '策略版本')
      .replace(/npm run rsi:rollback/g, '右上角「恢复上一版」');
  }

  function renderRsiDiffPreview(p) {
    const pType = p.patchType || p.type || 'genome_numeric';
    if (pType === 'learned_hints' || Array.isArray(p.after)) {
      const beforeArr = Array.isArray(p.before) ? p.before : [];
      const afterArr = Array.isArray(p.after) ? p.after : String(p.after || '').split(/\r?\n/).filter(Boolean);
      const added = afterArr.filter((x) => !beforeArr.includes(x));
      const lines = (added.length ? added : afterArr).slice(0, 6);
      return (
        '<div class="rsi-diff">' +
          '<div class="rsi-diff-row"><span class="xs faint">拟新增给写稿助手的提醒（共 ' + afterArr.length + ' 条）：</span></div>' +
          (lines.length
            ? lines.map((ln) => '<div class="rsi-diff-row"><span class="rsi-diff-new">+ ' + esc(ln) + '</span></div>').join('')
            : '<div class="rsi-diff-row"><span class="rsi-diff-old">（无新增内容）</span></div>') +
        '</div>'
      );
    }
    if (pType === 'rule_slot' || typeof p.after === 'string') {
      const lines = String(p.after || '').split(/\r?\n/).filter(Boolean).slice(0, 6);
      return (
        '<div class="rsi-diff">' +
          '<div class="rsi-diff-row"><span class="xs faint">拟写入回复助手的新规矩（不影响你的核心风格文档）：</span></div>' +
          (lines.length
            ? lines.map((ln) => '<div class="rsi-diff-row"><span class="rsi-diff-new">+ ' + esc(ln) + '</span></div>').join('')
            : '<div class="rsi-diff-row"><span class="rsi-diff-old">（无新增内容）</span></div>') +
        '</div>'
      );
    }
    const beforeNum = Number(p.before);
    const afterNum = Number(p.after);
    let deltaHtml = '';
    if (Number.isFinite(beforeNum) && Number.isFinite(afterNum) && beforeNum !== 0) {
      const pct = ((afterNum - beforeNum) / Math.abs(beforeNum)) * 100;
      const sign = pct >= 0 ? '+' : '';
      deltaHtml = '<span class="rsi-diff-delta' + (pct < 0 ? ' neg' : '') + '">(' + sign + pct.toFixed(1) + '%)</span>';
    }
    return (
      '<div class="rsi-diff">' +
        '<div class="rsi-diff-row">' +
          '<span class="rsi-diff-path">推荐权重微调</span>' +
          '<span class="rsi-diff-old">' + esc(p.before == null ? '—' : String(p.before)) + '</span>' +
          '<span class="rsi-diff-arrow">→</span>' +
          '<span class="rsi-diff-new">' + esc(p.after == null ? '—' : String(p.after)) + '</span>' +
          deltaHtml +
        '</div>' +
      '</div>'
    );
  }

  function renderRsiCanaryHealthBar(rsi) {
    const ch = rsi.canaryHealth || null;
    const activeCanaries = Array.isArray(ch?.activeCanaries) ? ch.activeCanaries : (Array.isArray(rsi.activeCanaries) ? rsi.activeCanaries : []);
    const alerts = Array.isArray(ch?.alerts) ? ch.alerts : [];
    const status = ch?.status || (alerts.length ? 'warning' : 'healthy');
    const isDanger = status === 'fast_fail_triggered' || status === 'outcome_rollback_triggered';
    const barCls = isDanger ? 'is-danger' : status === 'warning' ? 'is-warning' : 'is-healthy';
    const statusLabel = isDanger
      ? '建议立即恢复上一版'
      : status === 'warning'
        ? '需要注意'
        : '健康正常';
    const statusTagCls = isDanger ? 'red' : status === 'warning' ? 'amber' : 'green';
    const rolling = ch?.metrics || ch?.rolling || {};
    const collapse = rsi.modeCollapse || rsi.attribution?.replyStats?.modeCollapse || null;

    const rollingChips = [];
    const deAi3 = rolling.rollingDeAi ?? rolling.avgDeAi3;
    const vert3 = rolling.rollingVertical ?? rolling.avgVertical3;
    if (deAi3 != null) {
      rollingChips.push('<span class="tag ' + (Number(deAi3) < 85 ? 'red' : 'green') + '">近 3 篇去 AI 味 ' + Number(deAi3).toFixed(0) + ' 分</span>');
    }
    if (vert3 != null) {
      rollingChips.push('<span class="tag ' + (Number(vert3) < 75 ? 'red' : 'green') + '">近 3 篇垂类纯度 ' + Number(vert3).toFixed(0) + ' 分</span>');
    }
    const repCount = rolling.replyWindowCount != null && rolling.replyWindowCount > 0 ? rolling.replyWindowCount : (collapse ? 10 : 0);
    const tailRate = rolling.replyWindowCount > 0 ? rolling.replyEmojiTailRate : collapse?.emojiTailRate;
    const entropy = rolling.replyWindowCount > 0 ? rolling.replyAngleEntropyBits : collapse?.angleEntropyBits;
    const collapsed = rolling.replyWindowCount > 0 ? rolling.replyModeCollapsed : collapse?.collapsed;
    if (repCount > 0 && tailRate != null) {
      const tailPct = Math.round(Number(tailRate) * 100);
      const angleLabel = Number(entropy ?? 2) < 1.5 ? '话题角度偏单一' : '话题角度够丰富';
      rollingChips.push(
        '<span class="tag ' + (collapsed ? 'amber' : 'green') + '">最近 ' + repCount + ' 条回复：' + tailPct + '% 带表情结尾（建议 ≤25%）· ' + angleLabel + '</span>'
      );
    }

    return (
      '<section class="rsi-canary-bar ' + barCls + '" aria-label="风格防跑偏监控">' +
        '<div class="row between wrap" style="gap:8px;">' +
          '<div class="row wrap" style="gap:8px;">' +
            '<strong style="font-size:13.5px;">风格防跑偏监控</strong>' +
            '<span class="tag ' + statusTagCls + '">' + esc(statusLabel) + '</span>' +
            rollingChips.join('') +
          '</div>' +
          (ch?.recommendedAction && ch.recommendedAction !== 'none'
            ? '<span class="xs" style="color:' + (isDanger ? 'var(--red)' : 'var(--amber)') + ';font-weight:600;">建议：' + esc(stripRsiJargon(ch.recommendedAction)) + '</span>'
            : '<span class="xs faint">自动监测近期文章风格与回复雷同度，防止越改越偏</span>') +
        '</div>' +
        (activeCanaries.length
          ? '<div class="row wrap" style="gap:6px;">' +
              activeCanaries.map((c) =>
                '<span class="tag blue">正在试运行：' + esc(humanizeLane(c.lane)) + ' · ' + esc(formatStrategyVersion(c.promotedVersion)) +
                '（已收集 ' + ((c.collectedEpisodeIds || []).length) + '/' + (c.requiredSamples || 0) + ' 条）</span>'
              ).join('') +
            '</div>'
          : '<div class="xs faint">当前没有试运行中的新改动（每次只试 1 项，稳定 7 天后再改下一项）</div>') +
        (alerts.length
          ? '<div class="rsi-canary-alerts">' +
              alerts.slice(0, 4).map((al) => {
                const rawTxt = typeof al === 'string' ? al : (al.message || al.detail || al.reason || JSON.stringify(al));
                const txt = stripRsiJargon(rawTxt);
                const sev = typeof al === 'object' && (al.level === 'critical' || al.severity === 'critical' || al.severity === 'high' || al.level === 'error');
                return '<div class="rsi-canary-alert-item' + (sev || isDanger ? ' danger' : '') + '">⚠ ' + esc(txt) + '</div>';
              }).join('') +
            '</div>'
          : '') +
      '</section>'
    );
  }

  function renderAnalyticsRsiPanel() {
    const rsi = state.rsiState;
    if (!rsi) {
      return '<div class="empty-state"><strong>正在读取自动体检与进化建议…</strong></div>';
    }
    if (rsi.ok === false && rsi.error && !rsi.genome) {
      return (
        '<div class="empty-state">' +
          '<strong>暂时无法读取体检数据</strong>' +
          '<div class="small muted" style="margin-top:6px;">' + esc(rsi.error) + '</div>' +
          '<div style="margin-top:12px;"><button type="button" class="btn btn-sm btn-primary" data-action="rsi-refresh">重新加载</button></div>' +
        '</div>'
      );
    }

    const genome = rsi.genome || { version: 'g_0001' };
    const strategyVer = formatStrategyVersion(genome.version);
    const golden = rsi.goldenEval || { passed: false, total: 0, failedCount: 0 };
    const canaries = Array.isArray(rsi.activeCanaries) ? rsi.activeCanaries : [];
    const snapshots = Array.isArray(rsi.snapshots) ? rsi.snapshots : [];
    const allHyps = Array.isArray(rsi.hypotheses) ? rsi.hypotheses : [];
    const visibleHyps = allHyps
      .filter((h) => !['rejected', 'rolled_back'].includes(h.status))
      .slice(0, 5);
    const hiddenCount = Math.max(0, allHyps.filter((h) => !['rejected', 'rolled_back'].includes(h.status)).length - visibleHyps.length);
    const attr = rsi.attribution || null;
    const modeCollapse = rsi.modeCollapse || attr?.replyStats?.modeCollapse || null;

    const goldenBadge = golden.passed
      ? '<span class="tag green">✓ 安全自检 ' + (golden.total || 0) + '/' + (golden.total || 0) + ' 通过</span>'
      : '<span class="tag red">✕ 安全自检未通过（' + (golden.failedCount || 0) + '/' + (golden.total || 0) + ' 项异常）</span>';

    const canaryBadge = canaries.length
      ? '<span class="tag amber">● 正在试跑：' +
          canaries.map((c) => esc(humanizeLane(c.lane)) + ' · ' + esc(formatStrategyVersion(c.promotedVersion))).join(' / ') +
        '</span>'
      : '<span class="tag">试运行：无（每次仅试跑 1 项）</span>';

    const collapseBadge = modeCollapse && modeCollapse.collapsed
      ? '<span class="tag amber" title="' + esc(stripRsiJargon((modeCollapse.reasons || []).join('；'))) + '">⚠ 回复太雷同预警</span>'
      : '';

    const topBarHtml =
      '<div class="card rsi-topbar">' +
        '<div class="rsi-status-pills">' +
          '<span class="rsi-genome-pill">当前策略 ' + esc(strategyVer) + '</span>' +
          goldenBadge +
          canaryBadge +
          collapseBadge +
          (rsi.lockActive ? '<span class="tag amber">正在后台计算中</span>' : '') +
        '</div>' +
        '<div class="rsi-actions">' +
          '<button type="button" class="btn btn-sm btn-primary" data-action="rsi-run-cycle"' + (state.rsiBusy ? ' disabled' : '') + '>' +
            (state.rsiBusy ? '正在体检…' : '重新体检') +
          '</button>' +
          '<button type="button" class="btn btn-sm btn-danger-ghost" data-action="rsi-rollback"' + (state.rsiBusy ? ' disabled' : '') +
            ' title="' + esc(snapshots.length ? '恢复到上一版 ' + formatStrategyVersion(snapshots[0].version) : '恢复到初始策略 v1') + '">恢复上一版</button>' +
        '</div>' +
      '</div>';

    const propCardsHtml = visibleHyps.length
      ? '<div class="rsi-prop-list">' +
          visibleHyps.map((p) => {
            const report = p.evalReport || {};
            const checks = Array.isArray(report.checks) ? report.checks : [];
            const passedGates = Number.isFinite(report.passedGates) ? report.passedGates : checks.filter((c) => c.ok).length;
            const totalGates = Number.isFinite(report.totalGates) && report.totalGates > 0 ? report.totalGates : (checks.length || 4);
            const isAdvisory = Boolean(p.advisoryOnly || report.advisoryOnly || p.status === 'advisory_only');
            const isCanary = p.status === 'canary';
            const isDeferred = p.status === 'deferred';
            const canPromote = Boolean(!isAdvisory && !isCanary && report.canPromote);

            const cardCls = isAdvisory ? 'is-advisory' : (canPromote || isCanary) ? 'is-eligible' : 'is-blocked';
            const statusTag = isCanary
              ? '<span class="tag amber">正在试运行</span>'
              : isAdvisory
                ? '<span class="tag amber">先观察 · 数据还不够多</span>'
                : isDeferred
                  ? '<span class="tag">先放着</span>'
                  : canPromote
                    ? '<span class="tag green">可以应用</span>'
                    : '<span class="tag red">暂未通过检查</span>';

            const failedChecks = checks.filter((c) => !c.ok);
            const gate4Check = checks.find((c) => c.id === 'gate4_stats_canary') || failedChecks[0];
            const missingHint = failedChecks.length
              ? stripRsiJargon(failedChecks[0].detail || failedChecks[0].label || '还需多积累几天数据才能正式应用')
              : '全部安全检查已通过，可以点右侧应用';

            const safetySummaryHtml =
              '<div class="rsi-safety-summary">' +
                '<span class="tag ' + (passedGates === totalGates ? 'green' : (isAdvisory ? 'amber' : 'red')) + '">已通过 ' + passedGates + '/' + totalGates + ' 项安全检查</span>' +
                '<span>' + (passedGates === totalGates ? '可以安全应用，随时支持一键恢复' : '还差：' + esc(missingHint)) + '</span>' +
              '</div>';

            const ev = p.evidence || {};
            const evMeta = [];
            if (ev.nTotal != null) evMeta.push('有效正文=' + ev.nTotal + '篇');
            if (ev.nArm != null) evMeta.push('该类样本=' + ev.nArm + '篇');
            if (ev.consistentEdits != null && ev.consistentEdits > 0) evMeta.push('人工改写=' + ev.consistentEdits + '次');
            if (ev.replyEvents != null) evMeta.push('回复记录=' + ev.replyEvents + '条');
            if (ev.distinctDays != null) evMeta.push('跨天数=' + ev.distinctDays + '天');

            const techDetailsHtml =
              '<details class="rsi-tech-details">' +
                '<summary>查看技术检查明细</summary>' +
                '<div class="rsi-tech-body">' +
                  '<div class="mono xs">提案 ID：' + esc(p.id || '-') + ' · 类型：' + esc(p.patchType || p.type || 'genome_numeric') + ' · 目标：' + esc((p.targetFile || 'data/rsi/genome.json') + ' › ' + (p.targetPath || '-')) + '</div>' +
                  (evMeta.length ? '<div class="xs muted">统计样本：' + esc(evMeta.join(' · ')) + '</div>' : '') +
                  '<div class="rsi-gates">' +
                    checks.map((c, idx) => {
                      const chipCls = c.ok ? 'pass' : (isAdvisory && idx === checks.length - 1 ? 'warn' : 'fail');
                      return '<span class="rsi-gate-chip ' + chipCls + '" title="' + esc(c.detail || c.label || '') + '">' +
                        (c.ok ? '✓ ' : '· ') + '第' + (idx + 1) + '关 ' + esc(c.label || '') +
                      '</span>';
                    }).join('') +
                  '</div>' +
                  (gate4Check && !gate4Check.ok ? '<div class="xs faint">' + esc(gate4Check.detail || '') + '</div>' : '') +
                '</div>' +
              '</details>';

            return (
              '<article class="rsi-prop-card ' + cardCls + '">' +
                '<div class="rsi-prop-head">' +
                  '<div class="stack" style="gap:4px;">' +
                    '<div class="row wrap" style="gap:6px;">' +
                      '<h4 class="rsi-prop-title">' + esc(humanizeProposalTitle(p)) + '</h4>' +
                      '<span class="tag blue">' + esc(humanizeLane(p.lane)) + '</span>' +
                      statusTag +
                    '</div>' +
                    (p.rationale ? '<div class="small muted">' + esc(stripRsiJargon(p.rationale)) + '</div>' : '') +
                  '</div>' +
                '</div>' +
                renderRsiDiffPreview(p) +
                safetySummaryHtml +
                techDetailsHtml +
                '<div class="rsi-prop-foot">' +
                  '<div class="xs faint">' + (isAdvisory ? '数据量还不够大，系统已自动锁住应用按钮，防止误调' : '由你亲自确认后才会生效，并自动留备份') + '</div>' +
                  '<div class="row wrap" style="gap:8px;">' +
                    (isCanary
                      ? '<span class="xs muted">已于 ' + esc(String(p.promotedAt || '').slice(0, 10)) + ' 启用为 ' + esc(formatStrategyVersion(p.promotedVersion)) + '</span>'
                      : '<button type="button" class="btn btn-sm btn-primary" data-action="rsi-decide" data-id="' + esc(p.id) + '" data-decision="approve"' +
                          ((!canPromote || isAdvisory || state.rsiBusy) ? ' disabled' : '') +
                          (isAdvisory ? ' title="样本还不够多，暂不允许应用"' : '') + '>' +
                          (isAdvisory || !canPromote ? '攒够数据后可应用' : '应用这条改动') +
                        '</button>' +
                        '<button type="button" class="btn btn-sm" data-action="rsi-decide" data-id="' + esc(p.id) + '" data-decision="defer"' + (state.rsiBusy ? ' disabled' : '') + '>先放着</button>' +
                        '<button type="button" class="btn btn-sm btn-danger-ghost" data-action="rsi-decide" data-id="' + esc(p.id) + '" data-decision="reject"' + (state.rsiBusy ? ' disabled' : '') + '>不用这条</button>') +
                  '</div>' +
                '</div>' +
              '</article>'
            );
          }).join('') +
          (hiddenCount > 0 ? '<div class="xs faint" style="text-align:right;">仅展示前 5 条建议（另有 ' + hiddenCount + ' 条未展开）</div>' : '') +
        '</div>'
      : '<div class="card empty-state" style="padding:28px 20px;">' +
          '<strong>目前没有待处理的改进建议</strong>' +
          '<div class="small muted" style="margin-top:6px;">点击右上角「重新体检」分析最新导入的 X 数据（只出建议，绝不未经同意私自改你的规则）。</div>' +
        '</div>';

    // Plain-Chinese attribution summary table ("发什么内容数据更好？")
    const DIM_META = [
      { key: 'radarSource', label: '1. 选题来源' },
      { key: 'category', label: '2. 内容类型' },
      { key: 'hookType', label: '3. 开头写法' },
      { key: 'lengthBucket', label: '4. 字数篇幅' },
      { key: 'publishWindowCN', label: '5. 发布时间段' },
      { key: 'replyAngle', label: '6. 回复角度' },
    ];
    const quadKey = attr?.dimensions?.chronicleQuadrant
      ? 'chronicleQuadrant'
      : attr?.dimensions?.chroniclesQuadrant
        ? 'chroniclesQuadrant'
        : attr?.dimensions?.quadrant
          ? 'quadrant'
          : '';
    if (quadKey) {
      DIM_META.push({
        key: quadKey,
        label: '7. 人物传象限',
      });
    }
    const baseline = Number(attr?.baselineRewardMean ?? 0);
    const dims = attr?.dimensions || {};
    const eligibleTotal = Number(attr?.eligibleTotal || 0);
    const attrRowsHtml = DIM_META.map((dm) => {
      const arms = Array.isArray(dims[dm.key]) ? dims[dm.key] : [];
      // Never surface 23-05 night-freeze window as the recommended winner if daylight windows exist
      const top = dm.key === 'publishWindowCN'
        ? (arms.find((a) => a.arm !== '23-05' && a.arm !== 'unknown') || arms.find((a) => a.arm !== '23-05') || arms[0] || null)
        : (arms[0] || null);
      if (!top) {
        return (
          '<tr>' +
            '<td><strong>' + esc(dm.label) + '</strong></td>' +
            '<td class="muted">暂无数据</td>' +
            '<td class="num muted">0</td>' +
            '<td class="num muted">—</td>' +
            '<td class="num muted">—</td>' +
            '<td><span class="tag">待积累</span></td>' +
          '</tr>'
        );
      }
      const shrunk = Number(top.shrunkMean ?? 0);
      const lift = dm.key === 'radarSource' || dm.key === 'replyAngle' ? shrunk : (shrunk - baseline);
      const liftCls = lift > 0.02 ? 'pos' : lift < -0.02 ? 'neg' : 'flat';
      const liftStr = (lift >= 0 ? '+' : '') + lift.toFixed(2);
      const nVal = Number(top.n ?? 0);
      const ready = dm.key === 'replyAngle' ? (Number(attr?.replyStats?.totalReplies || 0) >= 25) : (eligibleTotal >= 20 && nVal >= 8);
      return (
        '<tr>' +
          '<td><strong>' + esc(dm.label) + '</strong></td>' +
          '<td><strong>' + esc(humanizeArm(top.arm)) + '</strong>' + (arms.length > 1 ? ' <span class="xs faint">（共对比 ' + arms.length + ' 项）</span>' : '') + '</td>' +
          '<td class="num">' + fmtNum(nVal) + '</td>' +
          '<td class="num mono">' + shrunk.toFixed(2) + '</td>' +
          '<td class="num"><span class="rsi-lift ' + liftCls + '">' + esc(liftStr) + '</span></td>' +
          '<td>' + (ready ? '<span class="tag green">数据充足</span>' : '<span class="tag amber">观察中</span>') + '</td>' +
        '</tr>'
      );
    }).join('');

    const attrTableHtml =
      '<div class="card stack">' +
        '<div class="row between wrap" style="gap:8px;">' +
          '<div>' +
            '<h3 class="card-title">发什么内容数据更好？</h3>' +
            '<div class="xs faint" style="margin-top:2px;">' +
              (attr
                ? '已筛选 ' + fmtNum(eligibleTotal) + ' 篇有效正文（共 ' + fmtNum(attr.totalCsvRows || 0) + ' 条数据，自动过滤了回复与历史互关；' +
                  (eligibleTotal < 20 ? '满 20 篇后开启自动调权，目前仅观察）' : '已达自动调权门槛）') +
                  ' · 更新于 ' + esc(String(attr.generatedAt || '').replace('T', ' ').slice(0, 16))
                : '尚未运行体检，点击上方「重新体检」即可自动对比你的历史数据') +
            '</div>' +
          '</div>' +
          (attr
            ? (attr.shadowOnlyMode || eligibleTotal < 20
                ? '<span class="tag amber">仅观察 · ' + eligibleTotal + '/20 篇</span>'
                : '<span class="tag green">已可调权 · ' + eligibleTotal + ' 篇</span>')
            : '<span class="tag">待体检</span>') +
        '</div>' +
        '<div class="table-wrap">' +
          '<table class="data">' +
            '<thead><tr><th>维度</th><th>目前表现最好</th><th class="num">有效篇数</th><th class="num">综合表现</th><th class="num">比平均高多少</th><th>状态</th></tr></thead>' +
            '<tbody>' + attrRowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>';

    return (
      '<div class="stack" style="gap:16px;">' +
        topBarHtml +
        renderRsiCanaryHealthBar(rsi) +
        '<div class="stack" style="gap:10px;">' +
          '<div class="row between wrap">' +
            '<h3 class="card-title">系统建议的改进（最多 5 条）</h3>' +
            '<span class="xs faint">必须你点头才会生效，随时可一键恢复</span>' +
          '</div>' +
          propCardsHtml +
        '</div>' +
        attrTableHtml +
      '</div>'
    );
  }

  function renderDailyTrendSvg(days) {
    if (!days || days.length < 2) return '';
    const W = 720, H = 176, padL = 46, padR = 28, padT = 16, padB = 28;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const maxImp = Math.max(10, ...days.map((d) => Number(d.impressions) || 0));
    const maxFol = Math.max(5, ...days.map((d) => Number(d.newFollows) || 0));
    const step = plotW / days.length;
    const barW = Math.min(34, Math.max(14, step * 0.44));
    const yGrid = [0, 0.5, 1].map((t) => {
      const y = padT + plotH * (1 - t);
      const val = Math.round(maxImp * t);
      const label = val >= 1000 ? (val / 1000).toFixed(val % 1000 === 0 ? 0 : 1) + 'k' : String(val);
      return '<line class="trend-gridline" x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" />' +
        '<text class="trend-axis-text" x="' + (padL - 8) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + esc(label) + '</text>';
    }).join('');
    const pts = [];
    const bars = days.map((d, i) => {
      const imp = Number(d.impressions) || 0, fol = Number(d.newFollows) || 0;
      const cx = padL + step * (i + 0.5);
      const bh = Math.max(imp > 0 ? 2 : 0, (imp / maxImp) * plotH);
      const by = padT + plotH - bh;
      const fy = padT + plotH - (fol / maxFol) * plotH;
      pts.push(cx.toFixed(1) + ',' + fy.toFixed(1));
      const readout = esc(d.dateDay + ' · 曝光 ' + fmtNum(imp) + ' · 新增关注 +' + fmtNum(fol));
      return '<g class="trend-bar-group" data-trend-readout="' + readout + '">' +
        '<rect class="trend-bar-bg" x="' + (padL + step * i).toFixed(1) + '" y="' + padT + '" width="' + step.toFixed(1) + '" height="' + (plotH + padB) + '" />' +
        '<rect class="trend-bar-imp" x="' + (cx - barW / 2).toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="3" />' +
        '<circle class="trend-dot-fol" cx="' + cx.toFixed(1) + '" cy="' + fy.toFixed(1) + '" r="3.2" />' +
        '<text class="trend-axis-text" x="' + cx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(String(d.dateDay || '').slice(5)) + '</text>' +
      '</g>';
    }).join('');
    const last = days[days.length - 1];
    return '<div class="trend-chart-card">' +
      '<div class="row between wrap" style="margin-bottom:10px;gap:8px;">' +
        '<div class="row xs faint" style="gap:14px;"><span>■ 日曝光（零基线）</span><span style="color:var(--green);">● 新增关注</span></div>' +
        '<span class="xs muted" id="trendReadout" style="font-variant-numeric:tabular-nums;">' + esc(last.dateDay + ' · 曝光 ' + fmtNum(last.impressions) + ' · 新增关注 +' + fmtNum(last.newFollows)) + '</span>' +
      '</div>' +
      '<div style="width:100%;overflow-x:auto;"><svg class="trend-svg" viewBox="0 0 ' + W + ' ' + H + '">' + yGrid + '<polyline class="trend-line-fol" points="' + pts.join(' ') + '" />' + bars + '</svg></div>' +
    '</div>';
  }

  function renderLiveXMetricsCard() {
    const lm = state.liveMetrics;
    const hasSynced = Boolean(lm && (lm.syncedAt || (lm.articles || []).length > 0));
    const sum = lm?.summary || {};
    const articles = Array.isArray(lm?.articles) ? lm.articles : [];
    const backfilled = Array.isArray(lm?.backfilledPosts) ? lm.backfilledPosts : [];
    const matched = Array.isArray(lm?.matchedPosts) ? lm.matchedPosts : [];

    const totalViews = Number(sum.totalArticleViews ?? articles.reduce((acc, a) => acc + Number(a.views || 0), 0));
    const totalLikes = Number(sum.totalArticleLikes ?? articles.reduce((acc, a) => acc + Number(a.likes || 0), 0));
    const totalBookmarks = Number(sum.totalArticleBookmarks ?? articles.reduce((acc, a) => acc + Number(a.bookmarks || 0), 0));
    const avgRatio = sum.avgBookmarkLikeRatio != null
      ? Number(sum.avgBookmarkLikeRatio)
      : (totalLikes > 0 ? totalBookmarks / totalLikes : 0);
    const articleCount = Number(sum.articleCount ?? articles.length);
    const statusCount = Number(sum.statusCount ?? (lm?.statuses || []).length);

    const statusTagsHtml = hasSynced
      ? '<span class="tag green">已同步 · ' + esc(fmtDateTimeFull(lm.syncedAt) || '刚刚') + '</span>' +
        (backfilled.length > 0 ? '<span class="tag blue">自动回填 ' + backfilled.length + ' 条 xUrl</span>' : '') +
        (matched.length > 0 ? '<span class="tag">匹配本地 ' + matched.length + ' 篇</span>' : '')
      : '<span class="tag">未同步</span>';

    let bodyInner = '';
    if (!hasSynced) {
      bodyInner = '<div class="xs muted">点击右侧按钮即可零登录拉取 @Jinshen0716 的 X Articles 实时浏览、点赞、收藏与收藏/点赞比，并自动安全回填本地缺失的 xUrl（严格与官方 CSV 隔离，不重复统计）。</div>';
    } else {
      const kpiHtml =
        '<div class="live-x-kpi-grid">' +
          '<div class="live-x-kpi">' +
            '<div class="live-x-kpi-label">已同步 X 长文</div>' +
            '<div class="live-x-kpi-val">' + fmtNum(articleCount) + '<span class="xs faint" style="font-weight:500;margin-left:4px;">篇</span></div>' +
            '<div class="xs faint">近期动态 ' + fmtNum(statusCount) + ' 条</div>' +
          '</div>' +
          '<div class="live-x-kpi">' +
            '<div class="live-x-kpi-label">长文累计浏览</div>' +
            '<div class="live-x-kpi-val">' + fmtCompactNum(totalViews) + '</div>' +
            '<div class="xs faint">均值 ' + fmtCompactNum(articleCount > 0 ? Math.round(totalViews / articleCount) : 0) + ' / 篇</div>' +
          '</div>' +
          '<div class="live-x-kpi">' +
            '<div class="live-x-kpi-label">长文累计点赞</div>' +
            '<div class="live-x-kpi-val">' + fmtNum(totalLikes) + '</div>' +
            '<div class="xs faint">已匹配本地 ' + fmtNum(matched.length) + ' 篇</div>' +
          '</div>' +
          '<div class="live-x-kpi">' +
            '<div class="live-x-kpi-label">长文累计收藏</div>' +
            '<div class="live-x-kpi-val" style="color:var(--green);">' + fmtNum(totalBookmarks) + '</div>' +
            '<div class="xs faint">收藏/点赞比 ' + (Number.isFinite(avgRatio) ? avgRatio.toFixed(2) : '0.00') + 'x</div>' +
          '</div>' +
        '</div>';

      const backfillHtml = backfilled.length > 0
        ? '<div class="live-x-backfill-bar">' +
            '<span class="tag blue">自动回填 xUrl</span>' +
            '<span class="xs muted">已安全补全 ' + backfilled.length + ' 篇本地文章链接：' +
              esc(backfilled.map((b) => typeof b === 'string' ? b : (b.day ? 'Day ' + b.day : (b.postId || b.id || b.title || ''))).filter(Boolean).slice(0, 6).join('、')) +
            '</span>' +
          '</div>'
        : '<div class="xs faint">本地文章 xUrl 回填状态：本次新增回填 0 条（已有链接均安全保留不覆盖）</div>';

      const rowsHtml = articles.slice(0, 8).map((a) => {
        const title = String(a.articleTitle || a.title || a.text || '未命名 X 长文').replace(/\s+/g, ' ').trim();
        const url = a.url || (a.id ? 'https://x.com/' + (lm.handle || 'Jinshen0716') + '/status/' + a.id : '');
        const v = Number(a.views || 0);
        const l = Number(a.likes || 0);
        const b = Number(a.bookmarks || 0);
        const ratio = a.bookmarkLikeRatio != null ? Number(a.bookmarkLikeRatio) : (l > 0 ? b / l : 0);
        const ratioStr = Number.isFinite(ratio) ? ratio.toFixed(2) + 'x' : '—';
        return (
          '<tr>' +
            '<td class="live-x-title-cell">' +
              (url
                ? '<a href="' + esc(url) + '" target="_blank" rel="noopener" title="' + esc(title) + '">' + esc(title.slice(0, 44) + (title.length > 44 ? '…' : '')) + ' ↗</a>'
                : '<span title="' + esc(title) + '">' + esc(title.slice(0, 44) + (title.length > 44 ? '…' : '')) + '</span>') +
            '</td>' +
            '<td class="num"><strong>' + fmtCompactNum(v) + '</strong></td>' +
            '<td class="num">' + fmtNum(l) + '</td>' +
            '<td class="num" style="color:var(--green);">' + fmtNum(b) + '</td>' +
            '<td class="num"><span class="tag ' + (ratio >= 1 ? 'green' : '') + '">' + esc(ratioStr) + '</span></td>' +
          '</tr>'
        );
      }).join('');

      const tableHtml = articles.length > 0
        ? '<div class="table-wrap"><table class="data"><thead><tr><th>X 长文（点击打开原帖）</th><th class="num">浏览</th><th class="num">点赞</th><th class="num">收藏</th><th class="num">收藏/点赞比</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>'
        : '<div class="xs faint">当前账号暂未拉取到公开 X Articles。</div>';

      bodyInner = kpiHtml + tableHtml + backfillHtml;
    }

    return (
      '<section class="card stack live-x-card" aria-label="X 实时数据同步">' +
        '<div class="row between wrap" style="gap:10px;">' +
          '<div class="row wrap" style="gap:8px;">' +
            '<h3 class="card-title">X 实时文章指标</h3>' +
            statusTagsHtml +
          '</div>' +
          '<button class="btn btn-sm btn-primary" type="button" data-action="sync-x-live"' + (state.liveMetricsBusy ? ' disabled' : '') + '>' +
            (state.liveMetricsBusy ? '正在同步 X 数据…' : '同步 X 实时数据 (免登录)') +
          '</button>' +
        '</div>' +
        bodyInner +
      '</section>'
    );
  }

  function renderAnalyticsView() {
    const mount = $('#analyticsMount');
    if (!mount) return;
    const r = state.analytics || {};
    const ov = r.overviewSummary || null;
    const s = r.summary || null;

    let bodyHtml = '';
    if (state.analyticsTab === 'trend') {
      bodyHtml =
        renderLiveXMetricsCard() +
        '<label class="dropzone" for="csvFileInput" id="csvDropzone" style="margin-bottom:20px;">' +
          ICON.upload +
          '<div><strong style="font-size:14px;">导入官方 X Analytics CSV（按日概览或单帖明细）</strong><div class="xs faint">离线校验表头并自动去重，不混算伪漏斗</div></div>' +
          '<input type="file" id="csvFileInput" accept=".csv,text/csv" hidden />' +
        '</label>' +
        (ov
          ? '<div class="stack" style="gap:20px;">' +
              '<div class="kpi-grid">' +
                '<div class="kpi"><div class="kpi-label">去重后总曝光（' + ov.daysCount + ' 天）</div><div class="kpi-val" data-spring-num="' + ov.totalImpressions + '">' + fmtNum(ov.totalImpressions) + '</div><div class="xs faint" style="margin-top:4px;">日均 ' + fmtNum(ov.avgDailyImpressions) + ' · 500万进度 ' + ov.revenueProgressPct + '%</div></div>' +
                '<div class="kpi"><div class="kpi-label">新增关注（净增 ' + fmtNum(ov.netFollows) + '）</div><div class="kpi-val" style="color:var(--link);" data-spring-num="' + ov.totalNewFollows + '" data-spring-prefix="+">+' + fmtNum(ov.totalNewFollows) + '</div><div class="xs faint" style="margin-top:4px;">取关 ' + fmtNum(ov.totalUnfollows) + ' · 千曝增粉 ' + ov.avgFollowPer1k + '‰</div></div>' +
                '<div class="kpi"><div class="kpi-label">点赞 / 总互动</div><div class="kpi-val" data-spring-num="' + ov.totalLikes + '">' + fmtNum(ov.totalLikes) + '</div><div class="xs faint" style="margin-top:4px;">总互动 ' + fmtNum(ov.totalEngagements) + ' · 收藏 ' + fmtNum(ov.totalBookmarks) + '</div></div>' +
                '<div class="kpi"><div class="kpi-label">主页访问（独立口径）</div><div class="kpi-val" data-spring-num="' + ov.totalProfileVisits + '">' + fmtNum(ov.totalProfileVisits) + '</div><div class="xs faint" style="margin-top:4px;">' + esc(ov.dateRange.from) + ' ~ ' + esc(ov.dateRange.to) + '</div></div>' +
              '</div>' +
              '<div class="card stack">' +
                '<div class="row between"><h3 class="card-title">每日趋势</h3><span class="tag">' + (r.overviewFiles || []).length + ' 份 CSV 已去重</span></div>' +
                renderDailyTrendSvg(r.dailyOverview || []) +
                '<div class="table-wrap"><table class="data"><thead><tr><th>日期</th><th class="num">曝光</th><th class="num">新增关注</th><th class="num">点赞</th><th class="num">收藏</th><th class="num">主页访问</th><th class="num">互动总数</th></tr></thead><tbody>' +
                (r.dailyOverview || []).slice().reverse().map((d) =>
                  '<tr><td>' + esc(d.dateDay) + '</td><td class="num"><strong>' + fmtNum(d.impressions) + '</strong></td><td class="num" style="color:var(--link);">+' + fmtNum(d.newFollows) + '</td><td class="num">' + fmtNum(d.likes) + '</td><td class="num">' + fmtNum(d.bookmarks) + '</td><td class="num">' + fmtNum(d.profileVisits) + '</td><td class="num">' + fmtNum(d.engagements) + '</td></tr>'
                ).join('') +
                '</tbody></table></div>' +
              '</div>' +
            '</div>'
          : '<div class="empty-state"><strong>还没有导入数据</strong>去 X Premium → Analytics 导出 CSV 拖到上方，1 秒看懂真实曝光和增粉趋势。</div>');
    } else if (state.analyticsTab === 'posts') {
      bodyHtml =
        renderLiveXMetricsCard() +
        (s
          ? '<div class="card stack"><h3 class="card-title">单帖表现 · 官方 CSV（共 ' + s.totalPosts + ' 篇 · 收藏/点赞比 ' + s.bookmarkToLikeRatio + 'x）</h3>' +
            '<div class="table-wrap"><table class="data"><thead><tr><th>日期</th><th>摘要</th><th class="num">曝光</th><th class="num">收藏</th><th class="num">点赞</th><th class="num">增粉</th></tr></thead><tbody>' +
            (r.topByImpressions || []).map((p) =>
              '<tr><td>' + esc(p.dateDay) + '</td><td>' + esc(String(p.text || '').slice(0, 48)) + '</td><td class="num">' + fmtNum(p.impressions) + '</td><td class="num">' + fmtNum(p.bookmarks) + '</td><td class="num">' + fmtNum(p.likes) + '</td><td class="num">+' + fmtNum(p.newFollows) + '</td></tr>'
            ).join('') + '</tbody></table></div></div>'
          : '<div class="empty-state"><strong>暂无单帖 CSV 明细数据</strong>上方已展示免登录同步的实时 X 长文指标；如需完整增粉归因，可去 X Analytics → Content 导出单帖 CSV 并拖入「账号趋势」。</div>');
    } else if (state.analyticsTab === 'rsi') {
      bodyHtml = renderAnalyticsRsiPanel();
    } else {
      const p = state.liveProfile || {};
      const g = state.growth || {};
      const bioVal = Object.prototype.hasOwnProperty.call(state.pbDirty, 'bioDraft') ? state.pbDirty.bioDraft : (g.bioDraft || p.bio || '');
      const bioAudit = g.bioAudit || { score: 0, checks: [] };
      bodyHtml =
        '<div class="split-main">' +
          '<div class="card" style="padding:0;overflow:hidden;">' +
            '<div class="profile-banner" style="' + (p.bannerUrl ? 'background-image:url(\'/api/profile/banner?t=' + Date.now() + '\')' : '') + '"></div>' +
            '<div style="padding:0 24px 24px;">' +
              '<div class="row between wrap" style="margin-top:-32px;margin-bottom:14px;">' +
                '<img src="/api/avatar?handle=Jinshen0716" alt="HushAI" style="width:68px;height:68px;border-radius:50%;border:3px solid var(--panel);object-fit:cover;" />' +
                '<button class="btn btn-sm btn-primary" type="button" data-action="sync-profile-now">同步最新主页</button>' +
              '</div>' +
              '<div style="font-size:18px;font-weight:700;">' + esc(p.name || 'HushAI') + ' <span class="small faint">@' + esc(p.handle || 'Jinshen0716') + '</span></div>' +
              '<div class="row wrap small muted" style="gap:16px;margin:8px 0 14px;">' +
                '<span><strong style="color:var(--text);">' + fmtNum(p.followers || 0) + '</strong> 粉丝</span>' +
                '<span><strong style="color:var(--text);">' + fmtNum(p.following || 0) + '</strong> 关注</span>' +
                '<span><strong style="color:var(--text);">' + fmtNum(p.tweets || 0) + '</strong> 推文</span>' +
              '</div>' +
              '<div class="small muted" style="white-space:pre-wrap;padding:12px 14px;border-radius:8px;background:var(--input);border:1px solid var(--line);">' + esc(p.bio || '点击「同步最新主页」获取实时简介') + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="card stack">' +
            '<div class="row between"><h3 class="card-title">简介检查</h3><span class="tag ' + (bioAudit.score >= 80 ? 'green' : 'amber') + '">' + bioAudit.score + ' 分</span></div>' +
            '<textarea id="pbBioIn" rows="4">' + esc(bioVal) + '</textarea>' +
            '<div class="row wrap" style="gap:6px;">' + (bioAudit.checks || []).map((c) => '<span class="tag ' + (c.ok ? 'green' : 'amber') + '">' + (c.ok ? '✓ ' : '· ') + esc(c.label) + '</span>').join('') + '</div>' +
            '<div class="row between">' +
              '<span class="xs faint">' + bioVal.length + ' / 160 字符</span>' +
              '<button class="btn btn-sm btn-primary" type="button" data-action="save-bio-now">保存并检查</button>' +
            '</div>' +
          '</div>' +
        '</div>';
    }

    mount.innerHTML =
      '<div class="page-head"><div><h1 class="page-title">数据复盘</h1><div class="page-sub">离线解析官方 CSV，严格隔离概览与单帖口径</div></div></div>' +
      '<div class="underline-tabs">' +
        '<button type="button" class="u-tab' + (state.analyticsTab === 'trend' ? ' active' : '') + '" data-action="analytics-tab" data-tab="trend" data-analytics-tab="trend">账号趋势</button>' +
        '<button type="button" class="u-tab' + (state.analyticsTab === 'posts' ? ' active' : '') + '" data-action="analytics-tab" data-tab="posts" data-analytics-tab="posts">单帖表现</button>' +
        '<button type="button" class="u-tab' + (state.analyticsTab === 'profile' ? ' active' : '') + '" data-action="analytics-tab" data-tab="profile" data-analytics-tab="profile">账号主页</button>' +
        '<button type="button" class="u-tab' + (state.analyticsTab === 'rsi' ? ' active' : '') + '" data-action="analytics-tab" data-tab="rsi" data-analytics-tab="rsi">进化建议</button>' +
      '</div>' +
      bodyHtml;

    const csvInput = $('#csvFileInput');
    if (csvInput) csvInput.onchange = () => { if (csvInput.files[0]) uploadCsvFile(csvInput.files[0]); csvInput.value = ''; };
    const dz = $('#csvDropzone');
    if (dz) {
      dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('drag'); };
      dz.ondragleave = () => dz.classList.remove('drag');
      dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('drag'); if (e.dataTransfer.files[0]) uploadCsvFile(e.dataTransfer.files[0]); };
    }
    if (state.analyticsTab === 'trend' && window.StudioMotion) {
      $$('[data-spring-num]', mount).forEach((el) => {
        window.StudioMotion.animateNumber(el, Number(el.dataset.springNum), { from: 0, prefix: el.dataset.springPrefix || '' });
      });
      window.StudioMotion.choreographTrendSvg(mount);
    }
  }

  /* ======================================================================
     MODULE 6 · 设置 (Theme + AI Engine + Rules)
     ====================================================================== */
  function hydrateSelectedEngine(res) {
    state.aiEngines = res.engines || [];
    state.aiCustomConfig = res.customConfig || {};
    const persisted = res.defaultEngine || lsGet(LS_ENGINE, 'builtin') || 'builtin';
    state.selectedEngine = persisted;
    lsSet(LS_ENGINE, persisted);
  }

  async function loadSettingsView() {
    const [eRes, gRes] = await Promise.allSettled([api('/api/studio/engines'), api('/api/growth')]);
    if (eRes.status === 'fulfilled') {
      hydrateSelectedEngine(eRes.value);
    }
    if (gRes.status === 'fulfilled') state.growth = gRes.value;
    renderSettingsView();
  }

  function renderSettingsView() {
    const mount = $('#settingsMount');
    if (!mount) return;
    const mode = getColorMode();
    const selEngineObj = (state.aiEngines || []).find((e) => e.id === state.selectedEngine);
    const engineUnavailableWarn = selEngineObj && !selEngineObj.available
      ? '<div class="fix-card" style="margin:0;"><p>当前保存的默认引擎「' + esc(selEngineObj.label) + '」暂不可用：' + esc(selEngineObj.desc || '请检查本机配置或 API Key') + '</p></div>'
      : '';
    const redLines = [
      '严禁爬虫登录、自动发帖、自动点赞或互关刷量',
      '主帖不带外链，项目地址统一放到第一条回复',
      '两条内容间隔不少于 2.5 小时，避免作者多样性衰减',
      '北京时间 23:00–06:00 不发布长文，留到次日 10:00',
      '发前清除明显 AI 套话与空洞提问，只放真机实测数据',
    ];

    mount.innerHTML =
      '<div class="page-head"><div><h1 class="page-title">设置</h1><div class="page-sub">外观主题、本地 AI 写作引擎与发布前拦截规则</div></div></div>' +
      '<div class="split-equal">' +
        '<div class="card stack">' +
          '<h3 class="card-title">外观主题</h3>' +
          '<div class="row wrap" style="gap:10px;">' +
            '<button class="btn ' + (mode === 'dark' ? 'btn-primary' : '') + '" type="button" data-action="set-theme" data-mode="dark" aria-pressed="' + (mode === 'dark') + '">克制深色（钴蓝）</button>' +
            '<button class="btn ' + (mode === 'light' ? 'btn-primary' : '') + '" type="button" data-action="set-theme" data-mode="light" aria-pressed="' + (mode === 'light') + '">暖纸浅色（墨黑）</button>' +
          '</div>' +
          '<div style="padding-top:16px;border-top:1px solid var(--line-soft);" class="stack">' +
            '<h3 class="card-title">发布拦截与自查规则</h3>' +
            redLines.map((line) => '<div class="check-row ok" style="padding:3px 0;font-size:13.5px;">' + ICON.check + '<span>' + esc(line) + '</span></div>').join('') +
          '</div>' +
        '</div>' +

        '<div class="card stack">' +
          '<h3 class="card-title">AI 写作引擎配置</h3>' +
          '<div>' +
            '<label class="field-label" for="setEngineSel">默认辅助写作引擎</label>' +
            '<select id="setEngineSel">' + (state.aiEngines || []).map((e) =>
              '<option value="' + esc(e.id) + '"' + (!e.available && e.id !== state.selectedEngine ? ' disabled' : '') + (e.id === state.selectedEngine ? ' selected' : '') + '>' + esc(e.label) + (!e.available ? '（未就绪）' : '') + '</option>'
            ).join('') + '</select>' +
          '</div>' +
          engineUnavailableWarn +
          '<div class="split-equal" style="gap:10px;">' +
            '<div><label class="field-label" for="cfgBaseUrl">自定义 API 地址</label><input type="text" id="cfgBaseUrl" value="' + esc(state.aiCustomConfig.baseUrl || 'https://api.deepseek.com/v1') + '" /></div>' +
            '<div><label class="field-label" for="cfgModel">模型名</label><input type="text" id="cfgModel" value="' + esc(state.aiCustomConfig.model || 'deepseek-chat') + '" /></div>' +
          '</div>' +
          '<div><label class="field-label" for="cfgApiKey">API Key（仅存本机 .gitignore，留空不改）</label><input type="password" id="cfgApiKey" autocomplete="new-password" placeholder="' + (state.aiCustomConfig.hasApiKey ? '已保存（留空保持不变）' : 'sk-...') + '" /></div>' +
          '<div class="row wrap" style="gap:10px;">' +
            '<button class="btn btn-primary" type="button" data-action="save-ai-cfg" style="flex:1;">保存本机配置</button>' +
            (state.aiCustomConfig.hasApiKey ? '<button class="btn btn-muted" type="button" data-action="clear-ai-key">清除已保存 Key</button>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ======================================================================
     Modals & ⌘K Command Palette (Accessible Focus Trap — V4-20)
     ====================================================================== */
  function getModalFocusable(modalEl) {
    if (!modalEl) return [];
    return $$(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      modalEl
    ).filter((el) => el.offsetParent !== null);
  }

  function openModal(id) {
    if (!state.activeModalId) state.lastFocusEl = document.activeElement;
    state.activeModalId = id;
    const appShell = $('.app');
    if (appShell) {
      appShell.inert = true;
      appShell.setAttribute('aria-hidden', 'true');
    }
    const bd = $('#modalBackdrop');
    if (bd) { bd.classList.add('open'); bd.setAttribute('aria-hidden', 'false'); }
    $$('.modal-card').forEach((c) => { c.style.display = c.id === id ? 'block' : 'none'; });
    const modalEl = document.getElementById(id);
    const focusables = getModalFocusable(modalEl);
    if (focusables.length) setTimeout(() => focusables[0].focus(), 20);
  }

  function closeModal() {
    state.activeModalId = '';
    const appShell = $('.app');
    if (appShell) {
      appShell.inert = false;
      appShell.removeAttribute('aria-hidden');
    }
    const bd = $('#modalBackdrop');
    if (bd) { bd.classList.remove('open'); bd.setAttribute('aria-hidden', 'true'); }
    if (state.lastFocusEl && typeof state.lastFocusEl.focus === 'function') state.lastFocusEl.focus();
  }

  const CMDK_LIST = [
    { label: '今天 · 今日任务与 90 天进度', sub: '首页', run: () => switchView('today') },
    { label: '找选题 · 24 路实时热点与跨源共振雷达', sub: '选题', run: () => switchView('topics') },
    { label: '我的内容 · 全部长文与短帖', sub: '内容', run: () => switchView('content') },
    { label: 'X 的人物传 · 100 位顶流活态图鉴与制作台', sub: '人物传', run: () => switchView('chronicles') },
    { label: '神经流水线 · 本地自动化可视化执行中枢', sub: '自动化', run: () => switchView('neural') },
    { label: '打开 IP 资产库', sub: '品牌', run: () => switchView('ip-brand') },
    { label: '新建一期《X 的人物传》', sub: '新建', run: async () => { await switchView('chronicles'); window.StudioChronicles && window.StudioChronicles.openCreateModal(); } },
    { label: '写一条新短帖', sub: '新建', run: () => openShortEditor(null) },
    { label: '新建一篇 X 长文', sub: '新建', run: () => openModal('modalNewContent') },
    { label: '互动 · 每日互动圈与同行', sub: '互动', run: () => switchView('interact') },
    { label: '数据复盘 · CSV 趋势与主页', sub: '数据', run: () => switchView('analytics') },
    { label: '数据复盘 · 进化建议 (RSI)', sub: '进化', run: () => { state.analyticsTab = 'rsi'; switchView('analytics'); } },
    { label: '设置 · 外观主题、AI 引擎与规则', sub: '设置', run: () => switchView('settings') },
    { label: '切换深色 / 暖纸浅色主题', sub: '外观', run: () => { const next = getColorMode() === 'dark' ? 'light' : 'dark'; applyColorMode(next); toast(next === 'light' ? '已切换至暖纸浅色主题' : '已切换至克制深色主题', '', { key: 'theme' }); } },
    { label: '同步 X 实时主页数据', sub: '同步', run: () => syncProfileNow() },
    { label: '同步 X 实时文章数据 (免登录)', sub: '数据', run: () => { state.analyticsTab = 'trend'; switchView('analytics').then(() => syncLiveXMetricsNow()); } },
  ];

  function openCmdK() {
    state.cmdkIdx = 0;
    if ($('#cmdkInput')) $('#cmdkInput').value = '';
    renderCmdK('');
    openModal('modalCmdK');
    setTimeout(() => $('#cmdkInput') && $('#cmdkInput').focus(), 30);
  }
  function renderCmdK(q) {
    const query = String(q || '').trim().toLowerCase();
    state.cmdkFiltered = query ? CMDK_LIST.filter((x) => (x.label + ' ' + x.sub).toLowerCase().includes(query)) : CMDK_LIST.slice();
    state.cmdkIdx = Math.min(state.cmdkIdx, Math.max(0, state.cmdkFiltered.length - 1));
    const list = $('#cmdkList');
    if (!list) return;
    list.innerHTML = state.cmdkFiltered.map((it, i) =>
      '<button type="button" class="cmdk-item' + (i === state.cmdkIdx ? ' active' : '') + '" data-action="cmdk-run" data-idx="' + i + '">' +
        '<span>' + esc(it.label) + '</span><span class="xs faint">' + esc(it.sub) + '</span>' +
      '</button>'
    ).join('') || '<div class="small faint" style="padding:14px;">没有匹配的命令</div>';
  }

  /* ======================================================================
     Actions & Event Wiring
     ====================================================================== */
  async function syncProfileNow() {
    const trace = window.StudioMotion?.startTrace('同步 X 实时主页', ['拉取公开主页', '更新本地缓存']);
    try {
      const res = await api('/api/profile/sync', { method: 'POST', body: {} });
      state.liveProfile = res.profile;
      if (state.liveProfile?.name && $('#sideName')) $('#sideName').textContent = state.liveProfile.name;
      if (trace) trace.finish(true, '同步完成 · ' + fmtNum(res.profile?.followers || 0) + ' 粉');
      toast('已同步最新主页：' + fmtNum(res.profile?.followers || 0) + ' 粉');
      if (state.view === 'analytics' && state.analyticsTab === 'profile') renderAnalyticsView();
    } catch (err) {
      if (trace) trace.finish(false, '同步失败');
      toast('同步失败：' + err.message, 'error');
    }
  }

  async function syncLiveXMetricsNow() {
    if (state.liveMetricsBusy) return;
    state.liveMetricsBusy = true;
    if (state.view === 'analytics') renderAnalyticsView();
    const trace = window.StudioMotion?.startTrace('同步 X 实时数据 (免登录)', ['拉取 X Articles 与近期动态', '匹配本地文章并回填 xUrl']);
    try {
      const res = await api('/api/analytics/sync-x-live', {
        method: 'POST',
        body: { handle: 'Jinshen0716', backfill: true, force: true },
      });
      state.liveMetrics = normalizeLiveMetrics(res);
      const artCnt = Number(state.liveMetrics?.summary?.articleCount ?? (state.liveMetrics?.articles || []).length);
      const bfCnt = (state.liveMetrics?.backfilledPosts || []).length;
      if (trace) trace.finish(true, '已同步 ' + artCnt + ' 篇长文' + (bfCnt > 0 ? ' · 自动回填 ' + bfCnt + ' 条 xUrl' : ''));
      toast('X 实时数据已同步：' + artCnt + ' 篇长文' + (bfCnt > 0 ? '，自动回填 ' + bfCnt + ' 条 xUrl' : ''), 'ok');
      if (bfCnt > 0) loadToday().catch(() => {});
    } catch (err) {
      if (trace) trace.finish(false, '同步失败');
      toast('同步 X 实时数据失败：' + err.message, 'error');
    } finally {
      state.liveMetricsBusy = false;
      if (state.view === 'analytics') renderAnalyticsView();
    }
  }

  async function uploadCsvFile(file) {
    try {
      const csvContent = await file.text();
      const res = await api('/api/analytics/upload', { method: 'POST', body: { filename: file.name, csvContent } });
      state.analytics = res.report;
      const v = res.validation || {};
      const msg = v.skippedRows > 0
        ? '已导入 ' + (v.validRows || 0) + ' 行有效数据，跳过 ' + v.skippedRows + ' 行无效记录'
        : '已导入 ' + (v.validRows || 0) + ' 行数据';
      toast(msg, v.skippedRows > 0 ? 'warn' : '');
      renderAnalyticsView();
    } catch (err) {
      toast('导入被拒绝：' + err.message, 'error');
    }
  }

  async function toggleCirclePin(handle) {
    if (!handle) return;
    try {
      const res = await api('/api/circle/pin', { method: 'POST', body: { handle } });
      state.circleSnapshot = res.snapshot;
      if (state.view === 'interact' && state.interactTab === 'circle') {
        if (state.circleStudio && typeof state.circleStudio.setSnapshot === 'function') {
          state.circleStudio.setSnapshot(res.snapshot, { animate: false });
        } else {
          renderInteractCircle();
        }
      }
      toast('已更新内圈置顶状态');
    } catch (err) { toast(err.message, 'error'); }
  }

  async function saveActiveArticleContent({ silent = false } = {}) {
    if (!state.art.id) return false;
    const res = await api('/api/posts/' + encodeURIComponent(state.art.id) + '/content', {
      method: 'PUT',
      body: {
        articleTitle: state.art.draftTitle,
        markdown: state.art.draftMarkdown,
        teasers: state.art.draftTeasers,
        selfReply: state.art.draftReply,
        nextDayClip: state.art.draftClip,
        cover: {
          mainTitle: state.art.coverMain,
          subEn: state.art.coverSubEn,
          subZh: state.art.coverSubZh,
          author: 'HushAI',
        },
      },
    });
    state.art.detail = res.detail;
    const m = res.detail?.meta || {};
    state.art.draftTitle = res.detail?.articleTitle || m.articleTitle || state.art.draftTitle;
    state.art.draftMarkdown = res.detail?.rawMarkdown ?? state.art.draftMarkdown;
    state.art.savedAt = res.savedAt;
    state.art.dirty = false;
    state.art.restoredDraft = false;
    clearArtDraftBuffer(state.art.id);
    if (!silent) toast('已保存到本机并更新离线发布页');
    return true;
  }

  async function saveActiveShortPost({ silent = false } = {}) {
    if (!state.sp.mainText.trim()) {
      toast('正文不能为空', 'warn');
      return false;
    }
    const prevId = state.sp.id;
    const res = await api('/api/short-posts/save', {
      method: 'POST',
      body: {
        id: state.sp.id || undefined,
        title: state.sp.title || state.sp.mainText.split('\n')[0].slice(0, 28),
        mainText: state.sp.mainText,
        replyText: state.sp.replyText,
        threadItems: state.sp.threadItems,
        sourceUrl: state.sp.sourceUrl,
        repoUrl: state.sp.sourceUrl ? state.sp.repoUrl : '',
      },
    });
    state.sp.id = res.item.id;
    state.sp.savedAt = res.item.savedAt;
    state.sp.dirty = false;
    state.sp.restoredDraft = false;
    clearSpDraftBuffer(prevId);
    clearSpDraftBuffer(state.sp.id);
    syncRouteUrl({ view: 'content', mode: 'short', id: state.sp.id }, { replace: true });
    state.shortPosts = res.history?.items || [];
    if (state.contentFilter !== 'all' && state.contentFilter !== 'draft') {
      state.contentFilter = 'all';
    }
    if (!silent) toast('已保存到本机草稿箱');
    return true;
  }

  async function onClick(e) {
    if (e.target === $('#modalBackdrop')) {
      if (state.activeModalId === 'modalUnsavedGuard') state.pendingLeaveAction = null;
      closeModal();
      return;
    }
    const navBtn = e.target.closest('.sidebar .nav-item[data-view]');
    if (navBtn) { switchView(navBtn.dataset.view); return; }

    const el = e.target.closest('[data-action]');
    if (!el) return;
    const act = el.dataset.action;

    try {
      switch (act) {
        case 'open-new-modal': openModal('modalNewContent'); setTimeout(() => $('#npTitle')?.focus(), 40); break;
        case 'modal-close':
          if (state.activeModalId === 'modalUnsavedGuard') state.pendingLeaveAction = null;
          closeModal();
          break;
        case 'unsaved-stay':
          state.pendingLeaveAction = null;
          closeModal();
          break;
        case 'unsaved-discard': {
          const next = state.pendingLeaveAction;
          state.pendingLeaveAction = null;
          if (state.contentMode === 'article' && state.art.id) {
            clearArtDraftBuffer(state.art.id);
            state.art.dirty = false;
            state.art.restoredDraft = false;
          } else if (state.contentMode === 'short') {
            clearSpDraftBuffer(state.sp.id);
            state.sp.dirty = false;
            state.sp.restoredDraft = false;
          }
          closeModal();
          if (typeof next === 'function') next();
          break;
        }
        case 'unsaved-save-leave': {
          const next = state.pendingLeaveAction;
          const ok = state.contentMode === 'article'
            ? await saveActiveArticleContent({ silent: false })
            : await saveActiveShortPost({ silent: false });
          if (!ok) break;
          state.pendingLeaveAction = null;
          closeModal();
          if (typeof next === 'function') next();
          break;
        }
        case 'open-cmdk': openCmdK(); break;
        case 'cmdk-run': {
          const it = state.cmdkFiltered[Number(el.dataset.idx)];
          closeModal();
          if (it) it.run();
          break;
        }
        case 'nav': switchView(el.dataset.view); break;
        case 'open-profile-tab': state.analyticsTab = 'profile'; switchView('analytics'); break;
        case 'create-short-now': closeModal(); openShortEditor(null); break;
        case 'create-chronicle-now': closeModal(); await switchView('chronicles'); window.StudioChronicles && window.StudioChronicles.openCreateModal(); break;
        case 'open-article': openArticle(el.dataset.id, el.dataset.tab || 'publish'); break;
        case 'open-short': openShortEditor(el.dataset.id); break;
        case 'back-content-list':
          guardLeaveIfDirty(async () => {
            state.contentMode = 'list';
            syncRouteUrl({ view: 'content', filter: state.contentFilter !== 'all' ? state.contentFilter : '' });
            await loadAllContent();
            renderContent();
          });
          break;
        case 'content-filter':
          state.contentFilter = el.dataset.filter;
          syncRouteUrl({ view: 'content', filter: state.contentFilter !== 'all' ? state.contentFilter : '' }, { replace: true });
          renderContent();
          break;
        case 'open-content-item':
          if (el.dataset.kind === 'short') openShortEditor(el.dataset.id);
          else openArticle(el.dataset.id, el.dataset.tab || 'publish');
          break;
        case 'open-today-draft':
          if (el.dataset.kind === 'short') openShortEditor(el.dataset.id);
          else openArticle(el.dataset.id, el.dataset.tab || 'publish');
          break;
        case 'today-cta': {
          const cta = el.dataset.kind === 'primary' ? state.today?.heroTask?.primaryCta : state.today?.heroTask?.secondaryCta;
          if (!cta) break;
          if (cta.action === 'open-article') openArticle(cta.id, cta.tab || 'publish');
          else if (cta.action === 'open-short') openShortEditor(cta.id);
          else if (cta.action === 'nav') switchView(cta.view);
          else if (cta.action === 'new-shortpost') openShortEditor(null);
          break;
        }

        // New Article submit
        case 'np-submit': {
          const title = ($('#npTitle')?.value || '').trim();
          const category = $('#npCategory')?.value || 'ai-lab';
          const source = ($('#npSource')?.value || '').trim();
          if (!title) return toast('请填写简短选题名', 'warn');
          const res = await api('/api/posts', { method: 'POST', body: { title, category, source } });
          closeModal();
          toast('已创建长文：' + res.folderName);
          await loadAllContent();
          await openArticle(res.folderName, 'write');
          break;
        }

        // Topics (Radar v3.0)
        case 'open-today-topic': {
          const fp = el.dataset.fp || '';
          const isStarred = el.dataset.starred === '1';
          state.topicTab = isStarred ? 'starred' : 'hot';
          state.topicWindow = isStarred ? 'all' : '24h';
          state.topicLimit = 60;
          if (fp) state.selectedTopicFp = fp;
          await switchView('topics');
          break;
        }
        case 'topic-tab': {
          state.topicTab = el.dataset.tab || 'hot';
          state.topicLimit = 60;
          syncRouteUrl(buildTopicsRouteParams(), { replace: true });
          await loadTopics({ mergePending: true });
          break;
        }
        case 'topic-window': {
          state.topicWindow = el.dataset.window || '24h';
          state.topicLimit = 60;
          syncRouteUrl(buildTopicsRouteParams(), { replace: true });
          await loadTopics({ mergePending: true });
          break;
        }
        case 'topic-load-more': {
          state.topicLimit = (Number(state.topicLimit) || 60) + 60;
          renderTopics();
          break;
        }
        case 'topic-toggle-covered': {
          state.topicHideCovered = !state.topicHideCovered;
          await loadTopics({ mergePending: true });
          break;
        }
        case 'select-topic': {
          const fp = el.dataset.fp || '';
          if (fp) {
            state.selectedTopicFp = fp;
            renderTopics();
          }
          break;
        }
        case 'topic-angle-tab': {
          state.topicAngleTab = el.dataset.angle || 'article';
          renderTopics();
          break;
        }
        case 'topic-copy-angle': {
          const sel = getSelectedTopic();
          if (!sel) break;
          const key = el.dataset.angle || state.topicAngleTab || 'article';
          const text = (sel.angles && sel.angles[key]) || sel.angleSuggestion || '';
          if (!text) break;
          await copyText(text, '已复制切入角度', el);
          break;
        }
        case 'topic-toggle-briefing': {
          state.topicBriefingOpen = !state.topicBriefingOpen;
          if (state.topicBriefingOpen && !state.topicBriefing) loadTopicBriefing({ silent: true });
          renderTopics();
          break;
        }
        case 'topic-generate-briefing': {
          if (state.topicBriefingBusy) break;
          state.topicBriefingBusy = true;
          state.topicBriefingOpen = true;
          renderTopics();
          toast('AI 选题编辑部正在深挖 HN 评论 / GitHub / X 互动并打分…', 'info');
          try {
            const res = await api('/api/topics/briefing/generate', { method: 'POST', body: { limit: 10, useAi: true } });
            if (res?.briefing) {
              state.topicBriefing = res.briefing;
              state.topicBriefingDates = res.archiveDates || [];
              toast('今日 AI 选题简报已生成（必跟 ' + (res.briefing.counts?.must_do || 0) + ' 条）');
            }
          } finally {
            state.topicBriefingBusy = false;
            renderTopics();
          }
          break;
        }
        case 'topic-briefing-pick': {
          const fp = el.dataset.fp || '';
          if (fp) {
            state.selectedTopicFp = fp;
            renderTopics();
          }
          break;
        }
        case 'topic-toggle-health': {
          state.topicHealthOpen = !state.topicHealthOpen;
          renderTopics();
          break;
        }
        case 'topic-toggle-sites': {
          state.topicSitesOpen = !state.topicSitesOpen;
          renderTopics();
          break;
        }
        case 'toggle-manual-topic': {
          state.topicManualOpen = !state.topicManualOpen;
          renderTopics();
          if (state.topicManualOpen) setTimeout(() => $('#manualUrl')?.focus(), 40);
          break;
        }
        case 'topic-merge-pending': {
          await loadTopics({ mergePending: true });
          toast('已合并最新实时雷达榜单');
          break;
        }
        case 'topic-toggle-auto': {
          const curOn = state.topicsData?.userState?.autoRefresh !== false;
          const res = await api('/api/topics/action', { method: 'POST', body: { action: 'set-auto-refresh', autoRefresh: !curOn } });
          if (res.payload) state.topicsData = res.payload;
          await loadTopics({ mergePending: true });
          toast(!curOn ? '已开启后台实时自动刷新' : '已暂停后台自动刷新', 'info');
          break;
        }
        case 'topic-star': {
          e.stopPropagation();
          const fp = el.dataset.fp || state.selectedTopicFp;
          if (!fp) break;
          const item = getVisibleTopics().find((t) => t.fingerprint === fp);
          const nextAction = item?.starred ? 'unstar' : 'star';
          await api('/api/topics/action', { method: 'POST', body: { action: nextAction, fingerprint: fp } });
          await loadTopics({ mergePending: true });
          toast(nextAction === 'star' ? '已收藏到「⭐ 待写收藏」（今日页也将优先展示）' : '已取消收藏');
          break;
        }
        case 'topic-hide': {
          e.stopPropagation();
          const fp = el.dataset.fp || state.selectedTopicFp;
          if (!fp) break;
          const curList = getVisibleTopics();
          const curIdx = curList.findIndex((t) => t.fingerprint === fp);
          if (fp === state.selectedTopicFp && curIdx >= 0) {
            state.selectedTopicFp = curList[curIdx + 1]?.fingerprint || curList[curIdx - 1]?.fingerprint || '';
          }
          await api('/api/topics/action', { method: 'POST', body: { action: 'hide', fingerprint: fp } });
          await loadTopics({ mergePending: true });
          toastUndo('已屏蔽该选题', '撤销', async () => {
            try {
              await api('/api/topics/action', { method: 'POST', body: { action: 'unhide', fingerprint: fp } });
              state.selectedTopicFp = fp;
              await loadTopics({ mergePending: true });
              toast('已恢复该选题');
            } catch {}
          });
          break;
        }
        case 'topic-mute-source': {
          e.stopPropagation();
          const sid = el.dataset.sourceId || '';
          if (!sid) break;
          await api('/api/topics/action', { method: 'POST', body: { action: 'mute-source', sourceId: sid } });
          await loadTopics({ mergePending: true });
          toastUndo('已静音信源 ' + sid, '撤销', async () => {
            try {
              await api('/api/topics/action', { method: 'POST', body: { action: 'unmute-source', sourceId: sid } });
              await loadTopics({ mergePending: true });
              toast('已恢复信源 ' + sid);
            } catch {}
          });
          break;
        }
        case 'topic-unmute-source': {
          e.stopPropagation();
          const sid = el.dataset.sourceId || '';
          if (!sid) break;
          await api('/api/topics/action', { method: 'POST', body: { action: 'unmute-source', sourceId: sid } });
          await loadTopics({ mergePending: true });
          toast('已恢复信源 ' + sid);
          break;
        }
        case 'topic-retry-source': {
          e.stopPropagation();
          const sid = el.dataset.sourceId || '';
          if (!sid) break;
          toast('正在单源刷新 ' + sid + '…', 'info');
          await api('/api/topics/refresh', { method: 'POST', body: { force: true, sourceId: sid } });
          await loadTopics({ mergePending: true });
          toast('已完成单源刷新 ' + sid);
          break;
        }
        case 'manual-topic-submit': {
          const title = ($('#manualTitle')?.value || state.topicManualTitle || '').trim();
          const url = ($('#manualUrl')?.value || state.topicManualUrl || '').trim();
          if (!title && !url) return toast('请填写链接或选题名称', 'warn');
          const res = await api('/api/topics/manual', { method: 'POST', body: { title, url } });
          state.topicManualOpen = false;
          state.topicManualUrl = '';
          state.topicManualTitle = '';
          if (res.item?.fingerprint) state.selectedTopicFp = res.item.fingerprint;
          await loadTopics({ mergePending: true });
          toast('已秒级解析并加入候选库（未阻塞全量抓取）');
          break;
        }
        case 'topics-refresh': {
          state.topicRefreshing = true;
          renderTopics();
          const trace = window.StudioMotion?.startTrace('刷新 24 路实时热点信源', ['拉取 AIHOT / 中文热榜 / GitHub / HN / HF', '事件聚类、时间衰减与 MMR 重排']);
          try {
            await api('/api/topics/refresh', { method: 'POST', body: { force: true } });
            await loadTopics({ mergePending: true });
            const cnt = state.topicsData?.allTopics?.length || 0;
            if (trace) trace.finish(true, '已实时更新（当前视图 ' + cnt + ' 条）');
          } catch (err) {
            if (trace) trace.finish(false, '刷新失败');
            throw err;
          } finally {
            state.topicRefreshing = false;
            renderTopics();
          }
          break;
        }
        case 'topic-start-article': {
          const sel = getSelectedTopic();
          if (!sel) break;
          const shortName = String(sel.title || '').replace(/\[[^\]]+\]/g, '').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 14) || '新实测选题';
          const sourceUrls = [...new Set((sel.members || []).map((m) => m.url).filter(Boolean))];
          const res = await api('/api/posts', {
            method: 'POST',
            body: {
              title: shortName,
              category: sel.category || 'ai-lab',
              source: sel.url || '',
              sourceUrls,
              topicFingerprint: sel.fingerprint || '',
            },
          });
          toast('已创建长文草稿，直接开始写作');
          await loadAllContent();
          await openArticle(res.folderName, 'write');
          break;
        }
        case 'topic-start-short': {
          const sel = getSelectedTopic();
          if (!sel) break;
          openShortEditor(null, {
            title: sel.title,
            mainText: sel.angles?.short || '',
            replyText: sel.url ? ('原项目 / 一手参考放 1 楼：\n' + sel.url) : '',
            sourceUrl: sel.url || '',
            openDrawer: sel.angles?.short ? '' : 'ai',
          });
          break;
        }
        case 'topic-start-douyin': {
          const sel = getSelectedTopic();
          if (!sel) break;
          toast('正在初始化抖音代码动画工程…');
          const res = await api('/api/douyin/init', {
            method: 'POST',
            body: { url: sel.url || '', title: sel.title || '', style: '扁平流程图' },
          });
          toast('已初始化 ' + res.episode + '：' + res.folderName);
          break;
        }
        case 'dy-toggle-panel': {
          state.douyin.open = !state.douyin.open;
          if (state.douyin.open && !state.douyin.status) {
            state.douyin.loading = true;
            renderArticleDetail();
            try {
              state.douyin.status = await api('/api/douyin/status');
              if (!state.douyin.schedule && state.douyin.status?.defaultSchedule) {
                state.douyin.schedule = state.douyin.status.defaultSchedule;
              }
            } catch (e) {
              state.douyin.log = '读取抖音状态失败：' + e.message;
            } finally {
              state.douyin.loading = false;
            }
          }
          renderArticleDetail();
          break;
        }
        case 'dy-check-cookie': {
          state.douyin.loading = true;
          state.douyin.log = '正在调用 publish_douyin_sau.py check --account HushAI 实时验活…';
          renderArticleDetail();
          try {
            state.douyin.status = await api('/api/douyin/status?live=1');
            state.douyin.log = 'Cookie 状态：' + (state.douyin.status?.cookie?.status || 'unknown') + '\n' + (state.douyin.status?.cookie?.detail || '');
            toast(state.douyin.status?.cookie?.status === 'valid' ? '抖音 HushAI Cookie 有效' : '抖音 Cookie 异常，请扫码重新登录', state.douyin.status?.cookie?.status === 'valid' ? 'ok' : 'warn');
          } catch (e) {
            state.douyin.log = '验活失败：' + e.message;
          } finally {
            state.douyin.loading = false;
            renderArticleDetail();
          }
          break;
        }
        case 'dy-init-post': {
          const ep = ($('#dyEpisodeIn')?.value || '').trim();
          state.douyin.selectedEpisode = ep;
          state.douyin.loading = true;
          state.douyin.log = '正在为当前 X 作品初始化抖音代码动画工程…';
          renderArticleDetail();
          try {
            const res = await api('/api/douyin/init', {
              method: 'POST',
              body: { fromPost: state.art.id, episode: ep, style: '扁平流程图' },
            });
            state.douyin.selectedEpisode = res.episode;
            state.douyin.log = '✅ 已创建工程目录：\n' + res.projDir + '\n\n下一步：完善 稿子.txt（20-24行）与 分镜.json 后点击「2. TTS + timeline」。';
            toast('已初始化 ' + res.episode);
            await openArticle(state.art.id, 'publish', { skipGuard: true, replaceHistory: true });
          } catch (e) {
            state.douyin.log = '❌ 初始化失败：' + e.message;
          } finally {
            state.douyin.loading = false;
            renderArticleDetail();
          }
          break;
        }
        case 'dy-tts': {
          const ep = ($('#dyEpisodeIn')?.value || '').trim();
          state.douyin.loading = true;
          state.douyin.log = '正在执行 edge-tts + 生成timeline.mjs（Node ≥22）…';
          renderArticleDetail();
          try {
            const res = await api('/api/douyin/tts', { method: 'POST', body: { episode: ep } });
            state.douyin.log = (res.ttsLog || '') + '\n' + (res.timelineLog || '');
            toast('TTS 与 timeline.js 编译完成');
          } catch (e) {
            state.douyin.log = '❌ TTS 失败：' + e.message;
          } finally {
            state.douyin.loading = false;
            renderArticleDetail();
          }
          break;
        }
        case 'dy-gate': {
          const ep = ($('#dyEpisodeIn')?.value || '').trim();
          state.douyin.loading = true;
          state.douyin.log = '正在串行执行三重门禁（确定性 → 扫片/卡点 → 预览丰富度）…';
          renderArticleDetail();
          try {
            const res = await api('/api/douyin/gate', { method: 'POST', body: { episode: ep } });
            state.douyin.log = JSON.stringify(res.report, null, 2);
            toast(res.ok ? '三重门禁全部通过' : '门禁未通过，请查看日志调整', res.ok ? 'ok' : 'warn');
          } catch (e) {
            state.douyin.log = '❌ 门禁执行失败：' + e.message;
          } finally {
            state.douyin.loading = false;
            renderArticleDetail();
          }
          break;
        }
        case 'dy-render-master': {
          const ep = ($('#dyEpisodeIn')?.value || '').trim();
          const sched = ($('#dyScheduleIn')?.value || '').trim();
          state.douyin.schedule = sched;
          state.douyin.loading = true;
          state.douyin.log = '正在串行渲染双版 1080p + -16 LUFS 母带混音 + 双封面归档（请勿关闭服务）…';
          renderArticleDetail();
          try {
            const res = await api('/api/douyin/render-master', { method: 'POST', body: { episode: ep, schedule: sched } });
            state.douyin.log = '✅ 已归档至待发布：\n' + res.archiveDir + '\n\n' + JSON.stringify(res.publishMeta, null, 2);
            state.douyin.status = await api('/api/douyin/status');
            toast('渲染、母带与归档全部完成');
          } catch (e) {
            state.douyin.log = '❌ 渲染归档失败：' + e.message;
          } finally {
            state.douyin.loading = false;
            renderArticleDetail();
          }
          break;
        }
        case 'dy-dry-run': {
          const ep = ($('#dyEpisodeIn')?.value || '').trim();
          const sched = ($('#dyScheduleIn')?.value || '').trim();
          state.douyin.schedule = sched;
          state.douyin.loading = true;
          state.douyin.log = '正在执行抖音上传预检 (check + --dry-run)…';
          renderArticleDetail();
          try {
            const res = await api('/api/douyin/publish', { method: 'POST', body: { episode: ep, schedule: sched, dryRun: true, confirmed: false } });
            state.douyin.log = res.output || JSON.stringify(res, null, 2);
            toast('抖音 Dry-Run 预检通过，核对无误后可点击确认定时上传');
          } catch (e) {
            state.douyin.log = '❌ 预检失败：' + e.message;
          } finally {
            state.douyin.loading = false;
            renderArticleDetail();
          }
          break;
        }
        case 'dy-copy-ego-draft': {
          const ep = el.dataset.episode || ($('#dyEpisodeIn')?.value || '').trim();
          const postId = el.dataset.episode ? '' : (state.art?.id || '');
          const res = await api('/api/ego/douyin-draft-prompt', {
            method: 'POST',
            body: { episode: ep, postId },
          });
          if (res?.douyinDraftPrompt) {
            const warnNote = res.complianceWarnings?.length ? '（已附合规提醒，请人工复核画面）' : '';
            await copyText(
              res.douyinDraftPrompt,
              '已复制抖音后台存草稿指令（' + (res.id || ep) + ' · 自动合规清洗 + 强制勾 AI 声明 + 只存草稿不发布）' + warnNote,
              el
            );
          }
          break;
        }
        case 'dy-publish-confirm': {
          const ep = ($('#dyEpisodeIn')?.value || '').trim();
          const sched = ($('#dyScheduleIn')?.value || '').trim();
          state.douyin.schedule = sched;
          if (!window.confirm('确认将 ' + ep + ' 定时发布到抖音（HushAI）？\n\n排期时间：' + (sched || 'publish.json 默认') + '\n上传成功后将自动归档至 已发布_HushAI/。')) {
            break;
          }
          state.douyin.loading = true;
          state.douyin.log = '正在启动 Patchright 上传抖音（HushAI）…';
          renderArticleDetail();
          try {
            const res = await api('/api/douyin/publish', { method: 'POST', body: { episode: ep, schedule: sched, dryRun: false, confirmed: true } });
            state.douyin.log = res.output || JSON.stringify(res, null, 2);
            state.douyin.status = await api('/api/douyin/status');
            toast('抖音定时上传完成！请复制置顶评论', 'ok');
          } catch (e) {
            state.douyin.log = '❌ 抖音上传失败：' + e.message;
          } finally {
            state.douyin.loading = false;
            renderArticleDetail();
          }
          break;
        }

        // Short-Post Editor Actions
        case 'sp-toggle-drawer':
          state.sp.drawer = state.sp.drawer === el.dataset.drawer ? '' : el.dataset.drawer;
          renderShortEditor();
          break;
        case 'sp-inspect': {
          const url = ($('#spRefUrl')?.value || '').trim();
          if (!url) return toast('请先粘贴链接', 'warn');
          const res = await api('/api/short-posts/inspect-url', { method: 'POST', body: { url } });
          const info = res.info || {};
          state.sp.sourceUrl = url;
          if (info.github) state.sp.repoUrl = info.github.url;
          else if (info.type === 'github') state.sp.repoUrl = info.url;
          if ($('#spRefPreview')) {
            $('#spRefPreview').textContent = info.fullName ? ('已解析：' + info.fullName + ' · ' + (info.stars || 0) + '★') : ('已解析参考链接');
          }
          toast('参考链接解析完成');
          break;
        }
        case 'sp-generate': {
          const topic = ($('#spAiTopic')?.value || state.sp.title || '').trim();
          const verdict = ($('#spAiVerdict')?.value || '').trim();
          const metrics = ($('#spAiMetrics')?.value || '').trim();
          if (!topic && !metrics) return toast('请至少填写测评对象或实测指标', 'warn');
          const trace = window.StudioMotion?.startTrace('AI 辅助生成 4 套短帖', ['整理实测要点', '生成并做发布前检查']);
          try {
            const res = await api('/api/short-posts/generate', {
              method: 'POST',
              body: { topic, verdict, metrics, sourceUrl: state.sp.sourceUrl, repoUrl: state.sp.sourceUrl ? state.sp.repoUrl : '', engine: state.selectedEngine },
            });
            state.sp.variants = res.variants || [];
            if (trace) trace.finish(true, '已生成 ' + state.sp.variants.length + ' 套候选');
            renderShortEditor();
          } catch (err) {
            if (trace) trace.finish(false, '生成失败');
            throw err;
          }
          break;
        }
        case 'sp-use-variant': {
          const v = state.sp.variants[Number(el.dataset.idx)];
          if (!v) break;
          state.sp.mainText = v.mainText || '';
          state.sp.replyText = v.replyText || '';
          state.sp.threadItems = v.threadItems || [];
          state.sp.audit = v.audit || null;
          state.sp.drawer = '';
          renderShortEditor();
          toast('已载入候选方案');
          break;
        }
        case 'sp-split-link': {
          const sp = window.XText?.splitLinksToReply ? window.XText.splitLinksToReply(state.sp.mainText) : null;
          if (!sp || !sp.extractedUrls.length) return toast('主帖里已经没有外部链接', 'info');
          state.sp.splitUndo = { mainText: state.sp.mainText, replyText: state.sp.replyText };
          state.sp.mainText = sp.mainText;
          state.sp.replyText = state.sp.replyText.trim() ? state.sp.replyText.trim() + '\n' + sp.extractedUrls.join('\n') : sp.replyText;
          renderShortEditor();
          runShortAudit();
          toast('已把链接移到第一条回复');
          break;
        }
        case 'sp-undo-split':
          if (state.sp.splitUndo) {
            state.sp.mainText = state.sp.splitUndo.mainText;
            state.sp.replyText = state.sp.splitUndo.replyText;
            state.sp.splitUndo = null;
            renderShortEditor();
            runShortAudit();
            toast('已撤销移出外链', 'info');
          }
          break;
        case 'sp-keep-link':
          state.sp.dismissedLinkWarn = true;
          if ($('#spCheckPanel')) $('#spCheckPanel').innerHTML = renderShortCheckInner();
          break;
        case 'sp-retry-audit': runShortAudit(); break;
        case 'sp-add-thread':
          state.sp.threadItems.push('');
          renderShortEditor();
          break;
        case 'sp-del-thread':
          state.sp.threadItems.splice(Number(el.dataset.idx), 1);
          renderShortEditor();
          break;
        case 'sp-copy-main':
          if (!state.sp.mainText.trim()) return toast('主帖还是空的', 'warn');
          await copyText(state.sp.mainText, '主帖已复制，发完记得回来贴链接', el);
          break;
        case 'sp-copy-reply': await copyText(state.sp.replyText, '第一条回复已复制', el); break;
        case 'sp-copy-thread': await copyText(state.sp.threadItems[Number(el.dataset.idx)] || '', '串帖已复制', el); break;
        case 'sp-save': {
          const ok = await saveActiveShortPost({ silent: false });
          if (ok) renderShortEditor();
          break;
        }
        case 'sp-save-publish': {
          // Atomic save + publish in ONE request so edited content is NEVER lost (V4-04)
          if (!state.sp.mainText.trim()) return toast('请先写好正文', 'warn');
          const xUrl = ($('#spXUrlInput')?.value || '').trim();
          const triggerGoldenHour = $('#spTriggerGolden') ? $('#spTriggerGolden').checked : true;
          const prevId = state.sp.id;
          const res = await api('/api/short-posts/publish', {
            method: 'POST',
            body: {
              id: state.sp.id || undefined,
              title: state.sp.title || state.sp.mainText.split('\n')[0].slice(0, 28),
              mainText: state.sp.mainText,
              replyText: state.sp.replyText,
              threadItems: state.sp.threadItems,
              sourceUrl: state.sp.sourceUrl,
              repoUrl: state.sp.sourceUrl ? state.sp.repoUrl : '',
              xUrl,
              triggerGoldenHour,
            },
          });
          state.sp.id = res.item.id;
          state.sp.title = res.item.title || '';
          state.sp.mainText = res.item.mainText || '';
          state.sp.replyText = res.item.replyText || '';
          state.sp.threadItems = Array.isArray(res.item.threadItems) ? res.item.threadItems.slice() : [];
          state.sp.sourceUrl = res.item.sourceUrl || '';
          state.sp.repoUrl = res.item.repoUrl || '';
          state.sp.xUrl = res.item.xUrl || '';
          state.sp.status = res.item.status;
          state.sp.savedAt = res.item.savedAt;
          state.sp.dirty = false;
          state.sp.restoredDraft = false;
          state.sp.drawer = '';
          state.shortPosts = res.history?.items || state.shortPosts;
          clearSpDraftBuffer(prevId);
          clearSpDraftBuffer(state.sp.id);
          syncRouteUrl({ view: 'content', mode: 'short', id: state.sp.id }, { replace: true });
          renderShortEditor();
          toast(res.item.xUrl ? '已同步正文并记录短帖发布链接' : '已清空链接并恢复为草稿');
          break;
        }
        case 'sp-delete': {
          if (!state.sp.id) break;
          if (!confirm('确认删除这条短帖草稿？')) break;
          const delId = state.sp.id;
          await api('/api/short-posts/' + encodeURIComponent(delId), { method: 'DELETE' });
          clearSpDraftBuffer(delId);
          state.sp.dirty = false;
          toast('已删除草稿', 'info');
          state.contentMode = 'list';
          syncRouteUrl({ view: 'content', filter: state.contentFilter !== 'all' ? state.contentFilter : '' });
          await loadAllContent();
          renderContent();
          break;
        }

        // Long Article Actions
        case 'art-tab':
          state.art.tab = el.dataset.tab;
          syncRouteUrl({ view: 'content', mode: 'article', id: state.art.id, tab: state.art.tab });
          renderArticleDetail();
          break;
        case 'art-teaser-tab': state.art.teaserIdx = Number(el.dataset.idx) || 0; renderArticleDetail(); break;
        case 'art-save-content': {
          await saveActiveArticleContent({ silent: false });
          renderArticleDetail();
          break;
        }
        case 'art-discard-local': {
          clearArtDraftBuffer(state.art.id);
          state.art.dirty = false;
          state.art.restoredDraft = false;
          await openArticle(state.art.id, state.art.tab, { skipGuard: true, replaceHistory: true });
          toast('已放弃本地未保存修改，恢复磁盘版本', 'info');
          break;
        }
        case 'art-ai-draft': {
          const m = state.art.detail?.meta || {};
          const trace = window.StudioMotion?.startTrace('AI 生成长文初稿 [' + state.selectedEngine + ']', ['整理选题与素材', '生成 Markdown 初稿']);
          try {
            // Bind explicitly to current postId + day + original shortTitle (V4-05)
            const res = await api('/api/studio/generate-article', {
              method: 'POST',
              body: {
                postId: state.art.id,
                day: m.day,
                topic: m.shortTitle || state.art.draftShortTitle || state.art.draftTitle,
                sourceUrl: m.sourceUrl || '',
                category: m.category || 'ai-lab',
                engine: state.selectedEngine,
              },
            });
            const a = res.article;
            state.art.draftTitle = a.articleTitle || state.art.draftTitle;
            state.art.draftMarkdown = a.markdown || state.art.draftMarkdown;
            if (a.teasers?.length) state.art.draftTeasers = a.teasers;
            if (a.replyText) state.art.draftReply = a.replyText;
            if (a.clipText) state.art.draftClip = a.clipText;
            state.art.dirty = true;
            saveArtDraftBuffer();
            if (trace) trace.finish(true, '长文初稿已填充（Day ' + (a.day || m.day || '?') + '）');
            renderArticleDetail();
            toast('已生成初稿，记得点击「保存到本机」');
          } catch (err) {
            if (trace) trace.finish(false, '生成失败');
            throw err;
          }
          break;
        }
        case 'art-render-assets': {
          // Save FULL draft (title, markdown, teasers, reply, clip, cover) FIRST so unsaved edits are NEVER lost (V4-02)
          const trace = window.StudioMotion?.startTrace('渲染 HushAI 封面与表格图', ['保存完整稿件与封面文案', '渲染 2000×800 封面与表格']);
          try {
            await saveActiveArticleContent({ silent: true });
            trace?.step(1, 'running');
            const renderRes = await api('/api/render-assets', { method: 'POST', body: { id: state.art.id } });
            if (renderRes.detail) {
              state.art.detail = renderRes.detail;
              state.art.savedAt = renderRes.detail.meta?.savedAt || state.art.savedAt;
            }
            trace?.finish(true, '封面与表格卡片已更新');
            renderArticleDetail();
            toast('完整稿件已保存，封面与表格图已重新渲染');
          } catch (err) {
            trace?.finish(false, '渲染失败');
            // Preserve all memory edits on failure!
            throw err;
          }
          break;
        }
        case 'art-open-assets':
          await api('/api/open-assets', { method: 'POST', body: { id: state.art.id } });
          toast('已在 Finder 中打开配图文件夹', 'info');
          break;
        case 'art-toggle-audit':
          state.art.auditDrawerOpen = !state.art.auditDrawerOpen;
          renderArticleDetail();
          break;
        case 'art-audit-long': {
          if (state.art.auditBusy || !state.art.id) break;
          state.art.auditBusy = true;
          renderArticleDetail();
          try {
            const res = await api('/api/rsi/inner/audit-article', {
              method: 'POST',
              body: {
                postId: state.art.id,
                markdown: state.art.draftMarkdown || undefined,
                meta: state.art.detail?.meta || {},
              },
            });
            state.art.longAudit = res.audit || res;
            state.art.auditDrawerOpen = true;
            toast('正文体检完成：' + (state.art.longAudit?.score ?? 0) + ' 分 (' + (state.art.longAudit?.grade || '-') + ')', state.art.longAudit?.passedGate ? 'ok' : 'warn');
          } finally {
            state.art.auditBusy = false;
            renderArticleDetail();
          }
          break;
        }
        case 'art-hook-tournament': {
          if (state.art.tourneyBusy || !state.art.id) break;
          state.art.tourneyBusy = true;
          renderArticleDetail();
          try {
            const m = state.art.detail?.meta || {};
            const res = await api('/api/rsi/inner/tournament', {
              method: 'POST',
              body: {
                postId: state.art.id,
                topic: state.art.draftTitle || m.articleTitle || m.shortTitle || '',
                articleBody: state.art.draftMarkdown || '',
                category: m.category || 'ai-lab',
              },
            });
            state.art.tournament = res.tournament || res;
            state.art.tourneyOpen = true;
            toast('3 版开头钩子已生成（已自动拉开差异并附编辑点评）', 'ok');
          } finally {
            state.art.tourneyBusy = false;
            renderArticleDetail();
          }
          break;
        }
        case 'art-close-tourney':
          state.art.tourneyOpen = false;
          renderArticleDetail();
          break;
        case 'art-adopt-hook': {
          const candId = el.dataset.candId;
          const cands = state.art.tournament?.candidates || [];
          const chosen = cands.find((c) => c.id === candId);
          if (!chosen) break;
          const rejectedIds = cands.filter((c) => c.id !== candId).map((c) => c.id);
          if (!Array.isArray(state.art.draftTeasers) || !state.art.draftTeasers.length) {
            state.art.draftTeasers = [''];
          }
          state.art.draftTeasers[state.art.teaserIdx] = chosen.text || '';
          markArtDirty();
          api('/api/rsi/feedback', {
            method: 'POST',
            body: {
              type: 'hook_tournament_pick',
              lane: 'article',
              refId: state.art.id,
              chosenId: chosen.id,
              text: chosen.text || '',
              meta: {
                hookType: chosen.hookType || '',
                rejectedIds,
                rejectedHookTypes: cands.filter((c) => c.id !== candId).map((c) => c.hookType || ''),
              },
            },
          }).catch(() => {});
          state.art.tourneyOpen = false;
          renderArticleDetail();
          toast('已采用「' + humanizeHookTypeBadge(chosen.hookType) + '」开头并记下你的偏好，记得保存到本机', 'ok');
          break;
        }
        case 'pub-toggle-order':
          state.art.showOrderList = !state.art.showOrderList;
          renderArticleDetail();
          break;
        case 'pub-copy-teaser': {
          // Freeze & sync version before copying (V4-03) and only mark done if copy succeeds (V4-12)
          if (state.art.dirty) await saveActiveArticleContent({ silent: true });
          const syncedTeasers = state.art.detail?.meta?.teasers || state.art.draftTeasers || [];
          const txt = syncedTeasers[state.art.teaserIdx] || syncedTeasers[0] || '';
          const ok = await copyText(txt, '配套短帖已复制', el);
          if (ok) {
            const p = await api('/api/posts/' + encodeURIComponent(state.art.id), { method: 'PATCH', body: { copiedStep: 'teaser' } });
            state.art.detail.meta = p.meta;
            renderArticleDetail();
          }
          break;
        }
        case 'pub-copy-title': {
          if (state.art.dirty) await saveActiveArticleContent({ silent: true });
          const syncedTitle = state.art.detail?.articleTitle || state.art.draftTitle;
          const ok = await copyText(syncedTitle, '长文标题已复制', el);
          if (ok) {
            const p = await api('/api/posts/' + encodeURIComponent(state.art.id), { method: 'PATCH', body: { copiedStep: 'title' } });
            state.art.detail.meta = p.meta;
            renderArticleDetail();
          }
          break;
        }
        case 'pub-copy-body': {
          if (state.art.dirty) await saveActiveArticleContent({ silent: true });
          const ok = await copyRich(state.art.detail?.xHtml, state.art.detail?.plainText, '富文本正文已复制，去 X 长文粘贴', el);
          if (ok) {
            const p = await api('/api/posts/' + encodeURIComponent(state.art.id), { method: 'PATCH', body: { copiedStep: 'body' } });
            state.art.detail.meta = p.meta;
            renderArticleDetail();
          }
          break;
        }
        case 'pub-copy-reply': {
          if (state.art.dirty) await saveActiveArticleContent({ silent: true });
          const syncedReply = state.art.detail?.meta?.selfReply || state.art.detail?.meta?.replyText || state.art.draftReply;
          await copyText(syncedReply, '第一条回复已复制', el);
          break;
        }
        case 'pub-copy-ego-draft': {
          if (state.art.dirty) await saveActiveArticleContent({ silent: true });
          const res = await api('/api/ego/draft-prompt', {
            method: 'POST',
            body: { postId: state.art.id },
          });
          if (res?.xArticlePrompt) {
            await copyText(
              res.xArticlePrompt,
              res.env?.readyForBackgroundDraft
                ? '已复制 ego-browser 后台存草稿指令（含封面+配图顺序，只存草稿不发布）'
                : '已复制指令（检测到本机尚未装 ego lite，可先装 lite.ego.app + npx skills add citrolabs/ego-lite）',
              el
            );
          }
          break;
        }
        case 'pub-auto-backfill': {
          if (state.art.autoBackfillBusy) break;
          state.art.autoBackfillBusy = true;
          renderArticleDetail();
          try {
            const res = await api('/api/ego/post-publish', {
              method: 'POST',
              body: { postId: state.art.id },
            });
            const bfCount = (res?.backfilledPosts || []).length;
            toast(
              bfCount > 0
                ? '已自动回填 ' + bfCount + ' 篇 X 链接' + (res.goldenHourActivated ? '，黄金 1 小时回评提醒已开启！' : '')
                : '实时同步完成（' + (res?.summary?.articleCount || 0) + ' 篇长文，未发现新增待回填链接）'
            );
            await openArticle(state.art.id, 'publish', { skipGuard: true, replaceHistory: true });
          } finally {
            state.art.autoBackfillBusy = false;
            renderArticleDetail();
          }
          break;
        }
        case 'pub-save-xurl': {
          const xUrl = ($('#pubXUrlIn')?.value || '').trim();
          const triggerGoldenHour = $('#pubTriggerGolden') ? $('#pubTriggerGolden').checked : true;
          if (state.art.dirty) await saveActiveArticleContent({ silent: true });
          const res = await api('/api/posts/' + encodeURIComponent(state.art.id), {
            method: 'PATCH',
            body: { xUrl, triggerGoldenHour },
          });
          toast(res.message || '已保存发布记录');
          await openArticle(state.art.id, 'publish', { skipGuard: true, replaceHistory: true });
          break;
        }
        case 'art-gen-quote': {
          const res = await api('/api/flywheel/generate', { method: 'POST', body: { postId: state.art.id } });
          state.art.flywheelDrafts = res.drafts || [];
          renderArticleDetail();
          toast('已生成 4 个二次引流角度');
          break;
        }
        case 'art-use-quote': {
          const fd = state.art.flywheelDrafts[Number(el.dataset.idx)];
          if (fd) openShortEditor(null, { title: '引用：' + (state.art.draftShortTitle || ''), mainText: fd.mainText, replyText: fd.replyText });
          break;
        }
        case 'art-gen-series': {
          const res = await api('/api/series/plan', { method: 'POST', body: { postId: state.art.id } });
          const list = Array.isArray(res.seriesPlan)
            ? res.seriesPlan.filter((x) => (x.shortTitle || x.title) && (x.strategy || x.hook))
            : [];
          if (!list.length) {
            state.art.seriesPlan = [];
            renderArticleDetail();
            toast('未能生成有效续集方案，请稍后重试', 'warn');
            break;
          }
          state.art.seriesPlan = list;
          renderArticleDetail();
          toast('已拆出 ' + list.length + ' 篇续集思路');
          break;
        }
        case 'art-use-series-teaser': {
          const sp = state.art.seriesPlan[Number(el.dataset.idx)];
          if (sp) openShortEditor(null, { title: sp.shortTitle || sp.title || '续集预告', mainText: sp.teaserText || '', replyText: sp.replyText || '' });
          break;
        }

        // Interact
        case 'interact-tab': state.interactTab = el.dataset.tab; loadInteract(); break;
        case 'circle-refresh': {
          const res = await api('/api/circle/refresh', { method: 'POST' });
          state.circleSnapshot = res.snapshot;
          if (state.view === 'interact' && state.interactTab === 'circle') renderInteractCircle();
          toast('互动圈已刷新');
          break;
        }
        case 'circle-export': {
          if (!state.circleStudio || typeof state.circleStudio.exportPNG !== 'function') {
            return toast('互动圈画布尚未就绪，请稍后重试', 'warn');
          }
          el.disabled = true;
          try {
            const dataUrl = await state.circleStudio.exportPNG(2000);
            const filename = 'interaction_circle_' + (state.circleSnapshot?.date || 'today') + '_' + state.circleTheme + '.png';
            await api('/api/circle/save-png', { method: 'POST', body: { dataUrl, filename } });
            const a = document.createElement('a');
            a.href = dataUrl;
            a.download = filename;
            a.click();
            toast('已导出 2000×2000 高清 PNG 并归档');
          } finally {
            el.disabled = false;
          }
          break;
        }
        case 'circle-hook-tab':
          state.circleHookKey = el.dataset.key || 'dataHook';
          if (state.view === 'interact' && state.interactTab === 'circle') renderInteractCircle();
          break;
        case 'circle-copy-hook': await copyText($('#circleHookBox')?.value || '', '互动文案已复制', el); break;
        case 'circle-import': {
          const text = ($('#circleImportText')?.value || '').trim();
          if (!text) return toast('请先粘贴用户名', 'warn');
          const res = await api('/api/circle/import', { method: 'POST', body: { text, source: 'manual' } });
          state.circleSnapshot = res.snapshot;
          if (state.view === 'interact' && state.interactTab === 'circle') renderInteractCircle();
          toast('已导入并重绘互动圈');
          break;
        }
        case 'peer-plus': {
          const res = await api('/api/growth/peers/interact', { method: 'POST', body: { id: el.dataset.id } });
          state.growth = res.state || res.growth || res;
          state.circleLoaded = false;
          if (state.view === 'interact' && state.interactTab === 'peers') renderInteractPeers();
          toast('已记录互动并同步到互动圈');
          break;
        }
        case 'peer-del': {
          const res = await api('/api/growth/peers/delete', { method: 'POST', body: { id: el.dataset.id } });
          state.growth = res.state || res.growth || res;
          if (state.view === 'interact' && state.interactTab === 'peers') renderInteractPeers();
          toast('已从名单移除');
          break;
        }
        case 'peer-add': {
          const handle = ($('#peerHandleIn')?.value || '').trim().replace(/^@/, '');
          const name = ($('#peerNameIn')?.value || '').trim();
          const note = ($('#peerNoteIn')?.value || '').trim();
          if (!handle) return toast('请填写 X 用户名', 'warn');
          const res = await api('/api/growth/peers/add', { method: 'POST', body: { handle, name: name || handle, note } });
          state.growth = res.state || res.growth || res;
          if (state.view === 'interact' && state.interactTab === 'peers') renderInteractPeers();
          toast('已加入同频名单');
          break;
        }
        case 'peers-refresh-posts': {
          if (state.peersRefreshing) break;
          state.peersRefreshing = true;
          if (state.view === 'interact' && state.interactTab === 'peers') renderInteractPeers();
          try {
            const cRes = await api('/api/circle/refresh', { method: 'POST' });
            state.circleSnapshot = cRes.snapshot;
            state.circleLoaded = true;
            state.growth = await api('/api/growth');
            toast('已刷新同频创作者最新动态');
          } finally {
            state.peersRefreshing = false;
            if (state.view === 'interact' && state.interactTab === 'peers') renderInteractPeers();
          }
          break;
        }

        // Analytics & Profile & RSI
        case 'sync-x-live': await syncLiveXMetricsNow(); break;
        case 'analytics-tab': {
          state.analyticsTab = el.dataset.tab;
          syncRouteUrl({ view: 'analytics', tab: state.analyticsTab }, { replace: true });
          await loadAnalyticsView();
          break;
        }
        case 'rsi-refresh': {
          await loadAnalyticsView();
          break;
        }
        case 'rsi-run-cycle': {
          if (state.rsiBusy) break;
          state.rsiBusy = true;
          renderAnalyticsView();
          try {
            const res = await api('/api/rsi/cycle', { method: 'POST', body: { lane: 'all' } });
            state.rsiState = res?.state || (await api('/api/rsi/state'));
            if (res && (res.throttled || res.skipped)) {
              toast(stripRsiJargon(res.message || res.reason || '今天已经体检过一次了（每天限 1 次）'), 'info');
            } else {
              const cnt = Number(res?.newProposalsCount ?? res?.totalProposals ?? 0);
              toast('体检完成：已更新表现统计与 ' + cnt + ' 条建议（不会自动修改你的规则）', 'ok');
            }
          } finally {
            state.rsiBusy = false;
            renderAnalyticsView();
          }
          break;
        }
        case 'rsi-decide': {
          const id = el.dataset.id;
          const decision = el.dataset.decision;
          if (!id || !decision || state.rsiBusy) break;
          if (decision === 'approve') {
            if (!confirm('确认应用这条改动吗？系统会先自动备份当前版本，并进入试运行观察期，随时可一键恢复。')) break;
          }
          state.rsiBusy = true;
          renderAnalyticsView();
          try {
            const res = await api('/api/rsi/hypotheses/' + encodeURIComponent(id) + '/decide', {
              method: 'POST',
              body: { action: decision },
            });
            state.rsiState = await api('/api/rsi/state');
            if (decision === 'approve') {
              toast('已应用为策略 ' + formatStrategyVersion(res.toVersion) + '，进入试运行观察', 'ok');
            } else if (decision === 'defer') {
              toast('已先放着，下次体检时还可以再看', 'info');
            } else {
              toast('已忽略这条建议（14 天内不会再重复推荐）', 'info');
            }
          } finally {
            state.rsiBusy = false;
            renderAnalyticsView();
          }
          break;
        }
        case 'rsi-rollback': {
          if (state.rsiBusy) break;
          const snaps = state.rsiState?.snapshots || [];
          const targetDesc = snaps.length ? ('上一版策略 ' + formatStrategyVersion(snaps[0].version)) : '初始策略 v1';
          if (!confirm('确定恢复到 ' + targetDesc + ' 吗？正在试运行的改动会被撤回。')) break;
          state.rsiBusy = true;
          renderAnalyticsView();
          try {
            const res = await api('/api/rsi/rollback', { method: 'POST', body: { reason: 'ui-manual' } });
            state.rsiState = await api('/api/rsi/state');
            toast('已恢复到策略 ' + formatStrategyVersion(res.toVersion), 'ok');
          } finally {
            state.rsiBusy = false;
            renderAnalyticsView();
          }
          break;
        }
        case 'sync-profile-now': await syncProfileNow(); break;
        case 'save-bio-now': {
          const bioDraft = ($('#pbBioIn')?.value || '').trim();
          state.growth = await api('/api/growth', { method: 'POST', body: { bioDraft } });
          delete state.pbDirty.bioDraft;
          renderAnalyticsView();
          toast('简介已保存并完成检查');
          break;
        }

        // Settings
        case 'set-theme':
          applyColorMode(el.dataset.mode);
          toast(el.dataset.mode === 'light' ? '已切换至暖纸浅色主题' : '已切换至克制深色主题', '', { key: 'theme' });
          break;
        case 'save-ai-cfg': {
          const baseUrl = ($('#cfgBaseUrl')?.value || '').trim();
          const model = ($('#cfgModel')?.value || '').trim();
          const rawKey = ($('#cfgApiKey')?.value || '').trim();
          const defaultEngine = $('#setEngineSel')?.value || state.selectedEngine || 'builtin';
          const payload = { baseUrl, model, defaultEngine };
          // V4-10: omit apiKey completely when blank so saved key is NEVER cleared!
          if (rawKey) payload.apiKey = rawKey;
          const res = await api('/api/studio/config', { method: 'POST', body: payload });
          hydrateSelectedEngine(res);
          renderSettingsView();
          toast('AI 写作引擎配置已保存到本机');
          break;
        }
        case 'clear-ai-key': {
          if (!confirm('确认清除本机已保存的自定义 API Key？')) break;
          const res = await api('/api/studio/config', { method: 'POST', body: { clearApiKey: true } });
          hydrateSelectedEngine(res);
          renderSettingsView();
          toast('已清除本机保存的 API Key', 'info');
          break;
        }
      }
    } catch (err) {
      toast(err.message || '操作失败', 'error');
    }
  }

  function onInput(e) {
    const t = e.target;
    if (!t) return;
    if (t.id === 'cmdkInput') { state.cmdkIdx = 0; renderCmdK(t.value); return; }
    if (t.id === 'manualUrl') { state.topicManualUrl = t.value; return; }
    if (t.id === 'manualTitle') { state.topicManualTitle = t.value; return; }
    if (t.id === 'topicSearchInput') {
      state.topicQuery = t.value;
      if (e.isComposing) return;
      scheduleTopicSearch(t);
      return;
    }
    if (t.id === 'spTitleInput') { state.sp.title = t.value; state.sp.dirty = true; saveSpDraftBuffer(); updateTopbar(null, '有未保存的修改'); return; }
    if (t.id === 'spRefUrl') {
      state.sp.sourceUrl = t.value.trim();
      state.sp.repoUrl = '';
      state.sp.dirty = true;
      saveSpDraftBuffer();
      updateTopbar(null, '有未保存的修改');
      if ($('#spRefPreview')) $('#spRefPreview').textContent = '';
      return;
    }
    if (t.id === 'spAiTopic') { state.sp.topic = t.value; return; }
    if (t.id === 'spAiVerdict') { state.sp.verdict = t.value; return; }
    if (t.id === 'spAiMetrics') { state.sp.metrics = t.value; return; }
    if (t.id === 'spMainText') {
      state.sp.mainText = t.value;
      state.sp.dirty = true;
      state.sp.dismissedLinkWarn = false;
      saveSpDraftBuffer();
      updateTopbar(null, '有未保存的修改');
      updateShortCharLive();
      clearTimeout(spAuditTimer);
      spAuditTimer = setTimeout(runShortAudit, 180);
      return;
    }
    if (t.id === 'spReplyText') {
      state.sp.replyText = t.value;
      state.sp.dirty = true;
      saveSpDraftBuffer();
      updateTopbar(null, '有未保存的修改');
      // V4-19: immediately toggle disabled state on the always-present copy reply button
      const replyCopyBtn = $('#spCopyReplyBtn');
      if (replyCopyBtn) replyCopyBtn.disabled = !t.value.trim();
      return;
    }
    if (t.dataset.spThread !== undefined) {
      state.sp.threadItems[Number(t.dataset.spThread)] = t.value;
      state.sp.dirty = true;
      saveSpDraftBuffer();
      updateTopbar(null, '有未保存的修改');
      return;
    }
    // Long Article editor live state (unified dirty tracking + local buffer — V4-13)
    const markArtDirty = () => {
      state.art.dirty = true;
      saveArtDraftBuffer();
      updateTopbar(null, '有未保存的修改');
    };
    if (t.id === 'artTitleIn') { state.art.draftTitle = t.value; markArtDirty(); return; }
    if (t.id === 'artMdIn') {
      state.art.draftMarkdown = t.value;
      if ($('#artLenLabel')) $('#artLenLabel').textContent = t.value.length + ' 字';
      markArtDirty();
      return;
    }
    if (t.id === 'artTeaserIn') { state.art.draftTeasers[state.art.teaserIdx] = t.value; markArtDirty(); return; }
    if (t.id === 'artReplyIn') { state.art.draftReply = t.value; markArtDirty(); return; }
    if (t.id === 'artClipIn') { state.art.draftClip = t.value; markArtDirty(); return; }
    if (t.id === 'covMainIn') { state.art.coverMain = t.value; markArtDirty(); return; }
    if (t.id === 'covEnIn') { state.art.coverSubEn = t.value; markArtDirty(); return; }
    if (t.id === 'covZhIn') { state.art.coverSubZh = t.value; markArtDirty(); return; }
    if (t.id === 'pbBioIn') { state.pbDirty.bioDraft = t.value; return; }
  }

  function scheduleTopicSearch(inputEl) {
    clearTimeout(topicSearchTimer);
    topicSearchTimer = setTimeout(async () => {
      const start = inputEl?.selectionStart;
      const end = inputEl?.selectionEnd;
      state.topicLimit = 60;
      syncRouteUrl(buildTopicsRouteParams(), { replace: true });
      await loadTopics({ mergePending: true, silent: true });
      const nextIn = $('#topicSearchInput');
      if (nextIn) {
        nextIn.focus();
        try { if (typeof start === 'number' && typeof end === 'number') nextIn.setSelectionRange(start, end); } catch {}
      }
    }, 180);
  }

  function onChange(e) {
    const t = e.target;
    if (!t) return;
    if (t.id === 'topicSortSel') {
      state.topicSort = t.value || 'score';
      syncRouteUrl(buildTopicsRouteParams(), { replace: true });
      loadTopics({ mergePending: true });
      return;
    }
    if (t.id === 'circleThemeSel') {
      state.circleTheme = t.value;
      lsSet(LS_CIRCLE_THEME, t.value);
      if (state.circleStudio) state.circleStudio.setTheme(t.value);
    }
    if (t.id === 'setEngineSel') {
      state.selectedEngine = t.value;
      lsSet(LS_ENGINE, t.value);
      api('/api/studio/config', { method: 'POST', body: { defaultEngine: t.value } })
        .then((res) => { hydrateSelectedEngine(res); if (state.view === 'settings') renderSettingsView(); })
        .catch(() => {});
    }
  }

  function onKeydown(e) {
    if ((e.metaKey || e.ctrlKey) && String(e.key || '').toLowerCase() === 'k') {
      e.preventDefault();
      if (state.activeModalId === 'modalCmdK') closeModal();
      else openCmdK();
      return;
    }
    if (state.activeModalId) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (state.activeModalId === 'modalUnsavedGuard') state.pendingLeaveAction = null;
        closeModal();
        return;
      }
      // Strict cyclic Tab focus trap inside active modal dialog (V4-20)
      if (e.key === 'Tab') {
        const modalEl = document.getElementById(state.activeModalId);
        const focusables = getModalFocusable(modalEl);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement;
          if (!modalEl.contains(active)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
            return;
          }
          if (e.shiftKey && active === first) {
            e.preventDefault();
            last.focus();
            return;
          }
          if (!e.shiftKey && active === last) {
            e.preventDefault();
            first.focus();
            return;
          }
        }
      }
      if (state.activeModalId === 'modalCmdK') {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (state.cmdkFiltered.length) {
            state.cmdkIdx = (state.cmdkIdx + (e.key === 'ArrowDown' ? 1 : -1) + state.cmdkFiltered.length) % state.cmdkFiltered.length;
            renderCmdK($('#cmdkInput')?.value || '');
            $('#cmdkList .cmdk-item.active')?.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const it = state.cmdkFiltered[state.cmdkIdx];
          closeModal();
          if (it) it.run();
          return;
        }
      }
      return;
    }
    // Topic Radar keyboard shortcuts (j/k navigate, s star, h hide, / search)
    if (state.view === 'topics' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(e.target?.isContentEditable);
      if (!isTyping) {
        if (e.key === '/') {
          e.preventDefault();
          $('#topicSearchInput')?.focus();
          return;
        }
        const list = getVisibleTopics();
        if (list.length && (e.key === 'j' || e.key === 'k')) {
          e.preventDefault();
          const curIdx = Math.max(0, list.findIndex((t) => t.fingerprint === state.selectedTopicFp));
          const nextIdx = e.key === 'j' ? Math.min(list.length - 1, curIdx + 1) : Math.max(0, curIdx - 1);
          state.selectedTopicFp = list[nextIdx].fingerprint;
          renderTopics();
          document.querySelector('.topic-row.active')?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (e.key === 's' && state.selectedTopicFp) {
          e.preventDefault();
          document.querySelector('.topic-detail-desktop [data-action="topic-star"]')?.click();
          return;
        }
        if (e.key === 'h' && state.selectedTopicFp) {
          e.preventDefault();
          document.querySelector('.topic-detail-desktop [data-action="topic-hide"]')?.click();
          return;
        }
      }
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof Element && e.target.getAttribute('role') === 'button' && e.target.dataset.action) {
      e.preventDefault();
      e.target.click();
    }
  }

  /* ------------------------------------------------------------------ boot */
  async function boot() {
    state.circleTheme = lsGet(LS_CIRCLE_THEME, 'cobalt');
    state.circleHookKey = lsGet(LS_CIRCLE_HOOK, 'dataHook');
    state.selectedEngine = lsGet(LS_ENGINE, 'builtin');
    applyColorMode(lsGet(LS_COLOR, 'dark'));

    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
    document.addEventListener('compositionend', (e) => {
      const t = e.target;
      if (t && t.id === 'topicSearchInput') {
        state.topicQuery = t.value;
        scheduleTopicSearch(t);
      }
    });
    document.addEventListener('change', onChange);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('mouseover', (e) => {
      const g = e.target?.closest ? e.target.closest('[data-trend-readout]') : null;
      if (g && $('#trendReadout')) $('#trendReadout').textContent = g.getAttribute('data-trend-readout') || '';
    });
    window.addEventListener('popstate', () => {
      restoreRouteFromUrl({ fromPopState: true });
    });
    window.addEventListener('beforeunload', (e) => {
      if (isEditorDirty()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    // Live golden-hour countdown tick & focus recalibration (V4-09)
    goldenTickTimer = setInterval(refreshLiveGoldenCountdown, 15000);
    window.addEventListener('focus', () => {
      refreshLiveGoldenCountdown();
      if (state.view === 'today') loadToday();
      if (state.view === 'topics') checkTopicsUpdateConditional();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        refreshLiveGoldenCountdown();
        if (state.view === 'today') loadToday();
        if (state.view === 'topics') checkTopicsUpdateConditional();
      }
    });

    if (window.StudioChronicles) {
      window.StudioChronicles.init({
        api,
        toast,
        openModal,
        closeModal,
        updateTopbar,
        syncRouteUrl,
        showManualCopyFallback,
      });
    }

    if (window.StudioNeural) {
      window.StudioNeural.init({
        api,
        toast,
        updateTopbar,
        openAnalyticsRsi: () => {
          state.analyticsTab = 'rsi';
          switchView('analytics');
        },
      });
    }

    window.IpBrandModule?.init({ api, toast, copyText, esc });
    await restoreRouteFromUrl({ replace: true });

    // Background hydrate profile & persisted default engine
    api('/api/profile').then((r) => {
      if (r.profile) {
        state.liveProfile = r.profile;
        if (r.profile.name && $('#sideName')) $('#sideName').textContent = r.profile.name;
      }
    }).catch(() => {});
    api('/api/studio/engines').then((r) => {
      hydrateSelectedEngine(r);
      if (state.view === 'settings') renderSettingsView();
    }).catch(() => {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
