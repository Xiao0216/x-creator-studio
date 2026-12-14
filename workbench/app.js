/* ==========================================================================
   𝕏 · 90-Day Studio — Workbench App
   Served at /static/app.js (classic script, depends on /static/circle_canvas.js)
   Workspaces: 互动拉升器 · 长文发布台 · 热点选题雷达 · 账号数据复盘
   ========================================================================== */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- state */
  const VIEWS = {
    shortpost: { zh: '每日短推检测', en: 'Daily Short Post' },
    circle: { zh: '互动拉升器', en: 'Interaction Circle' },
    publish: { zh: '长文发布台', en: 'Publish Studio' },
    topics: { zh: '热点选题雷达', en: 'Topic Radar' },
    analytics: { zh: '账号数据复盘', en: 'Analytics' },
  };
  const HOOKS = [
    { key: 'dataHook', label: '数据复盘' },
    { key: 'shoutoutHook', label: '内圈点名' },
    { key: 'storyHook', label: '90天实验' },
  ];
  const THEME_KEYS = ['cobalt', 'space', 'editorial'];
  const LS_VIEW = 'x90.workbench.view';
  const LS_THEME = 'x90.workbench.circleTheme';
  const LS_HOOK = 'x90.workbench.circleHook';

  const state = {
    view: 'circle',
    posts: [],
    currentPost: null,
    latestDetail: null,
    teaserIdx: 0,
    teaserEdits: {},
    segMode: false,
    snapshot: null,
    hookKey: 'dataHook',
    hookEdits: {},
    circleTheme: 'cobalt',
    topics: [],
    shortPosts: [],
    spVariants: [],
    spCurrentId: '',
    spRepoUrl: '',
    spThreadItems: [],
    busy: {},
  };

  let studio = null;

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

  function lsGet(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, val); } catch { /* private mode */ }
  }

  function toast(msg, type) {
    const wrap = $('#toastWrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.classList.add('out'), 2600);
    setTimeout(() => el.remove(), 2950);
    while (wrap.children.length > 4) wrap.firstChild.remove();
  }

  async function api(path, opts) {
    const o = opts || {};
    const init = { method: o.method || 'GET' };
    if (o.body !== undefined) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(o.body);
    }
    const res = await fetch(path, init);
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok || (data && data.error)) {
      throw new Error((data && data.error) || ('HTTP ' + res.status));
    }
    return data;
  }

  function avatarUrl(handle) { return '/api/avatar?handle=' + encodeURIComponent(handle || ''); }

  // X weighted length: CJK / emoji count 2, URLs count 23
  function xLen(text) {
    const s = String(text || '').replace(/https?:\/\/\S+/g, 'x'.repeat(23));
    let n = 0;
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      const light = cp <= 4351 || (cp >= 8192 && cp <= 8205) || (cp >= 8208 && cp <= 8223) || (cp >= 8242 && cp <= 8247);
      n += light ? 1 : 2;
    }
    return n;
  }

  function setBusy(btn, busy, busyText) {
    if (!btn) return;
    if (busy) {
      btn.dataset.label = btn.innerHTML;
      btn.disabled = true;
      btn.classList.add('is-busy');
      if (busyText) btn.innerHTML = ICON.spinner + '<span>' + esc(busyText) + '</span>';
    } else {
      btn.disabled = false;
      btn.classList.remove('is-busy');
      if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
    }
  }

  const ICON = {
    spinner: '<svg class="spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.2-8.56"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
    palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10.5" cy="7.5" r="1"/><circle cx="15" cy="7.5" r="1"/></svg>',
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    split: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 6h16M4 12h10M4 18h16"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L20 7"/></svg>',
  };

  /* ------------------------------------------------------------ clipboard */
  async function copyText(text, msg) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(msg || '已复制');
  }

  async function copyRich(html, plain, msg) {
    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html || ''], { type: 'text/html' }),
            'text/plain': new Blob([plain || ''], { type: 'text/plain' }),
          }),
        ]);
        toast(msg || '富文本已复制');
        return;
      }
    } catch { /* fall through to contentEditable path */ }
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.style.position = 'fixed';
    div.style.left = '-9999px';
    div.innerHTML = html || '';
    document.body.appendChild(div);
    const range = document.createRange();
    range.selectNodeContents(div);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('copy');
    sel.removeAllRanges();
    div.remove();
    toast(msg || '富文本已复制');
  }

  /* ----------------------------------------------------------- navigation */
  function switchView(name) {
    if (!VIEWS[name]) name = 'circle';
    state.view = name;
    lsSet(LS_VIEW, name);
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
    $$('.nav-item').forEach((b) => {
      const on = b.dataset.view === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    const crumb = $('#viewCrumb');
    if (crumb) crumb.innerHTML = '<strong>' + esc(VIEWS[name].zh) + '</strong><span class="sep">/</span><span>' + esc(VIEWS[name].en) + '</span>';
    document.title = VIEWS[name].zh + ' · 𝕏 90-Day Studio (@Jinshen0716)';
    if (name === 'shortpost') loadShortPosts();
    if (name === 'topics') loadTopics();
    if (name === 'analytics') loadAnalytics();
    if (name === 'circle' && studio) requestAnimationFrame(() => studio.resize());
  }

  function updateDayPill() {
    const snapDay = (state.snapshot && Number(state.snapshot.day)) || 0;
    const postDay = (state.posts[0] && Number(state.posts[0].day)) || 0;
    const day = Math.max(snapDay, postDay);
    const total = (state.snapshot && Number(state.snapshot.totalDays)) || (state.posts[0] && Number(state.posts[0].totalDays)) || 90;
    $('#dayLabel').innerHTML = 'Day <b>' + esc(day || '?') + '</b> / ' + esc(total);
    $('#dayFill').style.width = Math.max(2, Math.min(100, (day / total) * 100)).toFixed(1) + '%';
  }

  /* ======================================================================
     VIEW · 互动拉升器 (Interaction Circle)
     ====================================================================== */
  function initCircleStudio() {
    if (!window.CircleStudio) {
      $('#stageLoading').textContent = 'circle_canvas.js 加载失败，请刷新页面';
      return;
    }
    studio = new window.CircleStudio({
      canvas: $('#circleCanvas'),
      stage: $('#circleStage'),
      tooltip: $('#circleTooltip'),
      theme: state.circleTheme,
      onPin: (node) => togglePin(node.handle),
    });
    studio.setTheme(state.circleTheme);
    syncThemeSeg();
  }

  async function loadCircle() {
    try {
      const snap = await api('/api/circle');
      applySnapshot(snap, { animate: true });
    } catch (err) {
      $('#stageLoading').textContent = '互动圈加载失败：' + err.message;
      toast('互动圈加载失败：' + err.message, 'error');
    }
  }

  function applySnapshot(snap, opts) {
    if (!snap) return;
    state.snapshot = snap;
    $('#stageLoading').style.display = 'none';
    if (studio) studio.setSnapshot(snap, opts);
    renderCircleChrome();
    renderHookBox();
    renderMovers();
    updateDayPill();
  }

  function renderCircleChrome() {
    const s = state.snapshot;
    if (!s) return;
    const nodes = Array.isArray(s.nodes) ? s.nodes : [];
    $('#badgeInner').textContent = '内圈 Top ' + (s.innerRingCount || 7);
    $('#badgeNew').textContent = '今日新面孔 +' + (Number(s.newFacesCount) || 0);
    $('#badgeDate').textContent = '每日自动更新 · ' + (s.date || '—');
    const pinned = nodes.filter((n) => n.pinned).length;
    $('#stageLegend').innerHTML =
      '<span class="badge">全圈 ' + nodes.length + ' 位</span>' +
      (s.discoveredPublicCount ? '<span class="badge">公开发现 ' + esc(s.discoveredPublicCount) + '</span>' : '') +
      (pinned ? '<span class="badge badge-gold">★ 置顶 ' + pinned + '</span>' : '');
    const gen = s.generatedAt ? new Date(s.generatedAt) : null;
    $('#circleStats').textContent = gen ? '快照 ' + gen.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '';
    $('#railSync').textContent = '互动圈 ' + (s.date || '') + ' 已同步';
  }

  function syncThemeSeg() {
    $$('#themeSeg button').forEach((b) => {
      const on = b.dataset.theme === state.circleTheme;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function setCircleTheme(key) {
    if (!THEME_KEYS.includes(key)) return;
    state.circleTheme = key;
    lsSet(LS_THEME, key);
    syncThemeSeg();
    if (studio) studio.setTheme(key);
  }

  /* hooks / companion tweet generator */
  function currentHookText() {
    if (Object.prototype.hasOwnProperty.call(state.hookEdits, state.hookKey)) return state.hookEdits[state.hookKey];
    const tw = (state.snapshot && state.snapshot.companionTweets) || {};
    return tw[state.hookKey] || '';
  }

  function renderHookBox() {
    $('#hookTabs').innerHTML = HOOKS.map(
      (h) => '<button class="tab' + (h.key === state.hookKey ? ' active' : '') + '" data-action="hook-tab" data-hook="' + h.key + '">' + esc(h.label) + '</button>'
    ).join('');
    const ta = $('#hookText');
    ta.value = currentHookText();
    updateHookCount();
  }

  function updateHookCount() {
    const n = xLen($('#hookText').value);
    const el = $('#hookCount');
    el.innerHTML = '<b>' + n + '</b> / 280';
    el.classList.toggle('over', n > 280);
    el.title = 'X 加权字数（中文 / Emoji 记 2，链接记 23）' + (n > 280 ? ' · 超出普通账号上限，Premium 可发长推' : '');
  }

  /* top movers */
  function renderMovers() {
    const s = state.snapshot;
    const wrap = $('#moverList');
    if (!s) return;
    let list = Array.isArray(s.topMovers) && s.topMovers.length ? s.topMovers : (s.nodes || []).slice(0, 6);
    list = list.slice(0, 6);
    if (!list.length) {
      wrap.innerHTML = '<div class="empty"><strong>今天还没有互动数据</strong>点下方「导入/增补互动名单」先投喂一批 @handle</div>';
      return;
    }
    wrap.innerHTML = list.map((n) => {
      const d = window.CircleStudio ? window.CircleStudio.deltaInfo(n) : { cls: 'flat', text: '—' };
      const top = Number(n.ring) === 1 || (n.rank || 99) <= 7;
      return (
        '<div class="mover' + (top ? ' top' : '') + '">' +
        '<span class="rank-chip' + (top ? ' top' : '') + '">#' + esc(n.rank || '?') + '</span>' +
        '<img alt="" loading="lazy" src="' + esc(avatarUrl(n.handle)) + '" />' +
        '<div class="mover-id"><div class="mover-handle">@' + esc(n.handle) + '</div><div class="mover-name">' + esc(n.name || '') + (n.note ? ' · ' + esc(n.note) : '') + '</div></div>' +
        '<span class="delta ' + d.cls + '">' + esc(d.text) + '</span>' +
        '<button class="icon-btn' + (n.pinned ? ' is-on' : '') + '" title="' + (n.pinned ? '取消置顶' : '置顶到内圈') + '" data-action="pin" data-handle="' + esc(n.handle) + '">' + ICON.star + '</button>' +
        '</div>'
      );
    }).join('');
  }

  async function togglePin(handle) {
    if (!handle || state.busy.pin) return;
    state.busy.pin = true;
    try {
      const res = await api('/api/circle/pin', { method: 'POST', body: { handle } });
      applySnapshot(res.snapshot, { animate: false });
      const n = (res.snapshot.nodes || []).find((x) => String(x.handle).toLowerCase() === String(handle).toLowerCase());
      toast(n && n.pinned ? '已置顶 @' + handle + '，明天优先进内圈' : '已取消置顶 @' + handle, 'info');
    } catch (err) {
      toast('置顶失败：' + err.message, 'error');
    } finally {
      state.busy.pin = false;
    }
  }

  async function refreshCircle(btn) {
    setBusy(btn, true, '刷新中…');
    try {
      const res = await api('/api/circle/refresh', { method: 'POST' });
      state.hookEdits = {};
      applySnapshot(res.snapshot, { animate: true });
      toast('今日互动圈已刷新 · 共 ' + ((res.snapshot.nodes || []).length) + ' 位');
    } catch (err) {
      toast('刷新失败：' + err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  }

  async function importPeers(btn) {
    const rawText = $('#importText').value.trim();
    if (!rawText) return toast('先粘贴 @handle、X 评论区内容或 NekoCircle 名单', 'warn');
    const mode = ($('input[name="importMode"]:checked') || {}).value || 'merge';
    if (mode === 'replace' && !confirm('「覆盖」会清空现有互动名单后再导入，确定继续吗？')) return;
    setBusy(btn, true, '导入中…');
    try {
      const res = await api('/api/circle/import', { method: 'POST', body: { rawText, mode } });
      state.hookEdits = {};
      applySnapshot(res.snapshot, { animate: true });
      $('#importText').value = '';
      toast('导入完成：新增 ' + (res.added || 0) + ' 位 · 加权 ' + (res.updated || 0) + ' 位');
    } catch (err) {
      toast('导入失败：' + err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  }

  async function exportCircle(btn) {
    if (!studio || !state.snapshot) return toast('互动圈还没加载完', 'warn');
    setBusy(btn, true, '渲染 2000×2000…');
    try {
      const dataUrl = await studio.exportPNG(2000);
      const s = state.snapshot;
      const filename = 'interaction_circle_' + (s.date || 'today') + '_day' + (s.day || 0) + '_' + state.circleTheme + '.png';
      const blob = await (await fetch(dataUrl)).blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      try {
        await api('/api/circle/save-png', { method: 'POST', body: { dataUrl, filename } });
        toast('已下载，并存入 data/circle/exports/' + filename);
      } catch (err) {
        toast('已下载，但写入 data/circle/exports 失败：' + err.message, 'warn');
      }
    } catch (err) {
      toast('导出失败：' + err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  }

  function renderCoverPeek() {
    const p = state.posts[0];
    const peek = $('#coverPeek');
    const title = $('#coverTitle');
    if (!p) {
      peek.innerHTML = '<span class="cover-empty">还没有每日长文<br/>去「热点选题雷达」选题建目录</span>';
      peek.dataset.id = '';
      title.textContent = '';
      return;
    }
    peek.dataset.id = p.id;
    const day = '<span class="badge badge-cobalt cover-day">Day ' + esc(p.day || '?') + '/' + esc(p.totalDays || 90) + '</span>';
    const go = '<span class="cover-go">进入发布台 →</span>';
    if (p.coverUrl) {
      peek.innerHTML = '<img alt="封面" src="' + esc(p.coverUrl) + '?t=' + Date.now() + '" />' + day + go;
    } else {
      peek.innerHTML = '<span class="cover-empty">' + esc((p.cover && p.cover.mainTitle) || p.shortTitle || p.id) + '<br/><small style="font-weight:500;color:#93c5fd">尚未生成 00_cover.png</small></span>' + day + go;
    }
    title.textContent = p.articleTitle || p.shortTitle || p.id;
  }

  /* ======================================================================
     VIEW · 长文发布台 (Publish Studio)
     ====================================================================== */
  async function loadPosts(selectId) {
    try {
      const res = await api('/api/posts');
      state.posts = res.posts || [];
    } catch (err) {
      $('#postList').innerHTML = '<div class="empty">加载失败：' + esc(err.message) + '</div>';
      return;
    }
    renderPostList(selectId || (state.currentPost && state.currentPost.meta && state.currentPost.meta.id));
    renderCoverPeek();
    updateDayPill();
    if (!state.posts.length) {
      state.currentPost = null;
      renderPublishEmpty();
      return;
    }
    if (selectId) await openPost(selectId);
    else if (!state.currentPost) await openPost(state.posts[0].id);
  }

  function renderPostList(activeId) {
    const wrap = $('#postList');
    if (!state.posts.length) {
      wrap.innerHTML = '<div class="muted small" style="padding:10px 2px">暂无每日目录，点右上角「+ 新建」或从选题雷达一键创建。</div>';
      return;
    }
    wrap.innerHTML = state.posts.map((p) =>
      '<button class="post-card' + (activeId === p.id ? ' active' : '') + '" data-action="open-post" data-id="' + esc(p.id) + '">' +
      '<div class="post-card-meta"><span>Day ' + esc(p.day || '?') + '/' + esc(p.totalDays || 90) + ' · ' + esc(p.date || '') + '</span><span>' + (p.status === 'published' ? '✅ 已发' : '🛠️ 草稿') + '</span></div>' +
      '<div class="post-card-title">' + esc(p.shortTitle || p.id) + '</div>' +
      '</button>'
    ).join('');
  }

  function renderPublishEmpty() {
    $('#publishWorkspace').innerHTML =
      '<div class="panel"><div class="empty"><strong>还没有选中的每日长文</strong>在上方选择一篇，或去「热点选题雷达」选定今日选题自动建目录。</div></div>';
  }

  async function openPost(id) {
    try {
      const detail = await api('/api/posts/' + encodeURIComponent(id));
      state.currentPost = detail;
      if (state.posts[0] && state.posts[0].id === id) state.latestDetail = detail;
      state.teaserIdx = 0;
      state.teaserEdits = {};
      state.segMode = false;
      renderPostList(id);
      renderPublishWorkspace();
    } catch (err) {
      toast('打开失败：' + err.message, 'error');
    }
  }

  function renderPublishWorkspace() {
    const d = state.currentPost;
    if (!d) return renderPublishEmpty();
    const m = d.meta || {};
    const teasers = Array.isArray(m.teasers) && m.teasers.length ? m.teasers : [''];
    if (state.teaserIdx >= teasers.length) state.teaserIdx = 0;
    const actual = Array.isArray(d.actualAssets) ? d.actualAssets : [];
    const order = Array.isArray(d.assetsOrder) ? d.assetsOrder : [];
    const hasCover = actual.includes('00_cover.png');
    const coverUrl = hasCover ? '/post-asset/' + encodeURIComponent(m.id) + '/03_assets/00_cover.png?t=' + Date.now() : '';
    const teaserText = Object.prototype.hasOwnProperty.call(state.teaserEdits, state.teaserIdx) ? state.teaserEdits[state.teaserIdx] : (teasers[state.teaserIdx] || '');
    const readyCount = order.filter((a) => actual.includes(a.filename)).length + (hasCover ? 1 : 0);
    const totalAssets = order.length + 1;

    const assetRows = [
      '<div class="asset-row"><span><strong>封面图</strong> · 00_cover.png (2000×800)</span><span>' + (hasCover ? '✅' : '⏳') + '</span></div>',
    ].concat(order.map((a) =>
      '<div class="asset-row"><span><strong>#' + esc(a.order) + '</strong> ' + esc(a.filename) + ' · ' + esc(a.alt) + '</span><span>' + (actual.includes(a.filename) ? '✅' : '⏳') + '</span></div>'
    )).join('');

    const segs = Array.isArray(d.segments) ? d.segments : [];

    $('#publishWorkspace').innerHTML =
      '<div class="panel publish-hero">' +
        '<div class="grow">' +
          '<div class="row wrap"><span class="badge badge-cobalt">Day ' + esc(m.day || '?') + '/' + esc(m.totalDays || 90) + '</span>' +
          '<span class="badge">' + esc(m.category || 'ai-lab') + '</span>' +
          '<span class="badge ' + (m.status === 'published' ? 'badge-green' : 'badge-gold') + '">' + (m.status === 'published' ? '已发布' : esc(m.status || 'drafting')) + '</span>' +
          '<span class="badge">配图 ' + readyCount + '/' + totalAssets + '</span></div>' +
          '<h2 class="publish-title">' + esc(d.articleTitle) + '</h2>' +
        '</div>' +
        '<div class="panel-actions">' +
          '<button class="btn" data-action="render-assets"><span>🎨 生成封面&amp;表格图</span></button>' +
          '<button class="btn" data-action="open-assets"><span>📂 打开配图目录</span></button>' +
          '<button class="btn" data-action="copy-title">复制标题</button>' +
          '<button class="btn btn-green" data-action="copy-rich">' + ICON.copy + '<span>一键复制 X 长文富文本</span></button>' +
        '</div>' +
      '</div>' +

      '<div class="publish-grid">' +
        '<div class="stack">' +
          '<div class="panel">' +
            '<div class="panel-head"><h3 class="panel-title"><span class="num">1</span>外层引流主推文</h3>' +
            '<button class="btn btn-sm btn-primary" data-action="copy-teaser">' + ICON.copy + '<span>复制</span></button></div>' +
            '<div class="panel-body">' +
              '<div class="tabs" style="margin-bottom:10px">' + teasers.map((_, i) => '<button class="tab' + (i === state.teaserIdx ? ' active' : '') + '" data-action="teaser-tab" data-idx="' + i + '">钩子 ' + (i + 1) + '</button>').join('') + '</div>' +
              '<textarea id="wbTeaser" rows="7">' + esc(teaserText) + '</textarea>' +
              '<div class="counter" id="wbTeaserLen" style="margin-top:6px"></div>' +
            '</div>' +
          '</div>' +

          '<div class="panel">' +
            '<div class="panel-head"><h3 class="panel-title"><span class="num">2</span>封面与配图清单</h3><span class="badge' + (readyCount === totalAssets ? ' badge-green' : '') + '">' + readyCount + ' / ' + totalAssets + '</span></div>' +
            '<div class="panel-body">' +
              (hasCover ? '<img class="cover-preview" src="' + esc(coverUrl) + '" alt="cover" />' : '<div class="muted small">尚未生成 00_cover.png，点上方「🎨 生成封面&amp;表格图」立即合成。</div>') +
              '<div class="asset-list">' + assetRows + '</div>' +
            '</div>' +
          '</div>' +

          '<div class="panel">' +
            '<div class="panel-head"><h3 class="panel-title"><span class="num">3</span>评论区 1 楼自评</h3><button class="btn btn-sm" data-action="copy-reply">' + ICON.copy + '<span>复制</span></button></div>' +
            '<div class="panel-body"><textarea id="wbReply" rows="3">' + esc(m.selfReply || '') + '</textarea></div>' +
          '</div>' +

          '<div class="panel">' +
            '<div class="panel-head"><h3 class="panel-title"><span class="num">4</span>次日切片短推</h3><button class="btn btn-sm" data-action="copy-clip">' + ICON.copy + '<span>复制</span></button></div>' +
            '<div class="panel-body"><textarea id="wbClip" rows="3">' + esc(m.nextDayClip || '') + '</textarea></div>' +
          '</div>' +

          '<div class="panel">' +
            '<div class="panel-head"><h3 class="panel-title"><span class="num">5</span>发布后回填 X 链接</h3><span class="muted small">用于数据归因</span></div>' +
            '<div class="panel-body"><div class="url-row">' +
              '<input type="text" id="xUrlInput" value="' + esc(m.xUrl || '') + '" placeholder="https://x.com/Jinshen0716/status/..." />' +
              '<button class="btn btn-green" data-action="save-xurl">' + ICON.check + '<span>保存</span></button>' +
            '</div>' + (m.xUrl ? '<div class="small" style="margin-top:8px"><a href="' + esc(m.xUrl) + '" target="_blank" rel="noopener">↗ 打开已发布帖子</a></div>' : '') + '</div>' +
          '</div>' +
        '</div>' +

        '<div class="panel preview-shell">' +
          '<div class="panel-head bordered">' +
            '<div style="min-width:0"><h3 class="panel-title">' + ICON.doc + 'X Article 富文本预览</h3><div class="panel-sub">' + (state.segMode ? '按配图分段复制 · 共 ' + segs.length + ' 段' : '整篇预览 · 粘贴到 X Article 即保留格式') + '</div></div>' +
            '<button class="btn btn-sm" data-action="toggle-seg">' + ICON.split + '<span>' + (state.segMode ? '切回整篇预览' : '切换按配图分段复制') + '</span></button>' +
          '</div>' +
          (state.segMode ? '<div class="seg-list">' + renderSegmentsHtml(segs) + '</div>' : '<div class="prose">' + (d.previewHtml || '<p class="muted">06_final_article.md 还是空的。</p>') + '</div>') +
        '</div>' +
      '</div>';

    updateTeaserCount();
  }

  function renderSegmentsHtml(segments) {
    if (!segments.length) return '<div class="empty">没有可分段的内容</div>';
    return segments.map((s, idx) =>
      '<div class="seg-card">' +
        '<div class="row between"><strong>第 ' + esc(s.index) + ' 段</strong>' +
        '<button class="btn btn-sm btn-green" data-action="copy-seg" data-idx="' + idx + '">' + ICON.copy + '<span>复制本段富文本</span></button></div>' +
        '<div class="seg-text">' + esc(s.plainText) + '</div>' +
        (s.followedByAsset ? '<div class="seg-asset">👇 粘贴后拖入配图：<strong>' + esc(s.followedByAsset.filename) + '</strong>（' + esc(s.followedByAsset.alt) + '）</div>' : '') +
      '</div>'
    ).join('');
  }

  function updateTeaserCount() {
    const ta = $('#wbTeaser');
    const el = $('#wbTeaserLen');
    if (!ta || !el) return;
    const n = xLen(ta.value);
    el.innerHTML = '字数：' + ta.value.length + ' · X 加权 <b>' + n + '</b> / 280';
    el.classList.toggle('over', n > 280);
  }

  async function renderAssetsNow(btn) {
    if (!state.currentPost) return;
    setBusy(btn, true, '渲染中…');
    toast('正在用 Chrome 渲染封面与表格图…', 'info');
    try {
      await api('/api/render-assets', { method: 'POST', body: { id: state.currentPost.meta.id } });
      toast('封面与表格图已生成！');
      await openPost(state.currentPost.meta.id);
      loadPosts();
    } catch (err) {
      toast('渲染失败：' + err.message, 'error');
      setBusy(btn, false);
    }
  }

  async function openAssetsDir() {
    if (!state.currentPost) return;
    try {
      await api('/api/open-assets', { method: 'POST', body: { id: state.currentPost.meta.id } });
      toast('已在 Finder 中打开 03_assets 目录', 'info');
    } catch (err) {
      toast('打开失败：' + err.message, 'error');
    }
  }

  async function saveXUrl(btn) {
    if (!state.currentPost) return;
    const xUrl = $('#xUrlInput').value.trim();
    setBusy(btn, true);
    try {
      const res = await api('/api/posts/' + encodeURIComponent(state.currentPost.meta.id), { method: 'PATCH', body: { xUrl } });
      if (res.ok) {
        toast('已保存 X 链接并标记为已发布');
        await loadPosts(state.currentPost.meta.id);
      }
    } catch (err) {
      toast('保存失败：' + err.message, 'error');
      setBusy(btn, false);
    }
  }

  async function promptNewPost() {
    const title = prompt('输入简短选题名（将创建 YYYY-MM-DD_选题名 文件夹）：');
    if (!title) return;
    try {
      const res = await api('/api/posts', { method: 'POST', body: { title } });
      toast('已创建目录：' + res.folderName);
      switchView('publish');
      await loadPosts(res.folderName);
    } catch (err) {
      toast('创建失败：' + err.message, 'error');
    }
  }

  // Global CTA — works from any tab
  async function copyArticleGlobal(btn) {
    let d = state.currentPost || state.latestDetail;
    if (!d) {
      setBusy(btn, true, '准备中…');
      try {
        if (!state.posts.length) await loadPosts();
        if (!state.posts.length) {
          toast('还没有每日长文，先去「热点选题雷达」建目录', 'warn');
          return;
        }
        d = await api('/api/posts/' + encodeURIComponent(state.posts[0].id));
        state.latestDetail = d;
      } catch (err) {
        toast('读取长文失败：' + err.message, 'error');
        return;
      } finally {
        setBusy(btn, false);
      }
    }
    if (!d.xHtml && !d.plainText) return toast('06_final_article.md 还是空的，先写完定稿', 'warn');
    const title = d.articleTitle || (d.meta && d.meta.shortTitle) || '';
    await copyRich(d.xHtml, d.plainText, '已复制《' + (title.length > 18 ? title.slice(0, 18) + '…' : title) + '》富文本，去 X Article 直接粘贴');
  }

  async function prefetchLatestDetail() {
    if (state.latestDetail || !state.posts.length) return;
    try { state.latestDetail = await api('/api/posts/' + encodeURIComponent(state.posts[0].id)); } catch { /* lazy fallback in CTA */ }
  }

  /* ======================================================================
     VIEW · 热点选题雷达 (Topic Radar)
     ====================================================================== */
  async function loadTopics() {
    try {
      renderTopics(await api('/api/topics'));
    } catch (err) {
      $('#topicList').innerHTML = '<div class="empty">加载失败：' + esc(err.message) + '</div>';
    }
  }

  async function refreshTopics(btn) {
    setBusy(btn, true, '全网抓取中…');
    try {
      renderTopics(await api('/api/topics/refresh', { method: 'POST' }));
      toast('热点雷达已更新');
    } catch (err) {
      toast('抓取失败：' + err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  }

  function scoreCls(total) {
    return total >= 80 ? '' : total >= 60 ? ' mid' : ' low';
  }

  function renderTopics(data) {
    data = data || {};
    const statusEl = $('#topicStatus');
    if (data.fetchedAt) {
      statusEl.textContent = '上次抓取：' + new Date(data.fetchedAt).toLocaleString('zh-CN');
    } else {
      statusEl.textContent = '尚未抓取，点右上角「立即全网抓取」拉取最新热点。';
    }
    $('#sourceChips').innerHTML = (data.sourceStatus || []).map((s) =>
      '<span class="source-chip' + (s.ok ? '' : ' bad') + '" title="' + (s.ok ? '信源正常' : '信源异常 / 超时') + '"><i></i>' + esc(s.name) + ' <b>' + esc(s.count) + '</b></span>'
    ).join('');

    const topics = (data.allTopics || []).slice().sort((a, b) => ((b.scores && b.scores.total) || 0) - ((a.scores && a.scores.total) || 0)).slice(0, 20);
    state.topics = topics;
    const listEl = $('#topicList');
    if (!topics.length) {
      listEl.innerHTML = '<div class="empty"><strong>暂无候选选题</strong>点击「立即全网抓取」或在右侧手动投喂灵感</div>';
    } else {
      listEl.innerHTML = topics.map((t, i) => {
        const sc = t.scores || {};
        return (
          '<div class="topic-card">' +
            '<div class="topic-top">' +
              '<div class="grow">' +
                '<div class="topic-tags"><span class="score' + scoreCls(sc.total || 0) + '">' + esc(sc.total || 0) + ' 分</span>' +
                '<span class="badge">' + esc(t.source) + '</span><span class="badge badge-cobalt">' + esc(t.category) + '</span>' +
                (t.metricLabel ? '<span class="badge">🔥 ' + esc(t.metricLabel) + '</span>' : '') + '</div>' +
                '<a class="topic-title" href="' + esc(t.url) + '" target="_blank" rel="noopener">' + (i + 1) + '. ' + esc(t.title) + ' ↗</a>' +
              '</div>' +
              '<button class="btn btn-sm btn-green" data-action="topic-create" data-idx="' + i + '">选定并建目录</button>' +
            '</div>' +
            (t.summary ? '<div class="topic-summary">' + esc(t.summary) + '</div>' : '') +
            (sc.handsOn != null ? '<div class="score-bars"><span>可实测 <b>' + esc(sc.handsOn) + '</b></span><span>热度 <b>' + esc(sc.heat) + '</b></span><span>人设契合 <b>' + esc(sc.nicheFit) + '</b></span></div>' : '') +
            (t.angleSuggestion ? '<div class="topic-angle">💡 切入建议：' + esc(t.angleSuggestion) + '</div>' : '') +
          '</div>'
        );
      }).join('');
    }

    $('#xipingSites').innerHTML = (data.xipingSites || []).map((s, idx) =>
      '<div class="site-item"><span class="site-idx">' + (idx + 1) + '</span><div style="min-width:0">' +
      '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.name) + ' ↗</a>' +
      '<div class="site-note">' + esc(s.note) + '</div></div></div>'
    ).join('') || '<div class="muted small">暂无快捷入口</div>';
  }

  async function createFromTopic(idx) {
    const t = state.topics[idx];
    if (!t) return;
    const shortTitle = prompt('确认当日文件夹简短选题名（建议 6–14 字）：', String(t.title || '').slice(0, 20));
    if (!shortTitle) return;
    try {
      const res = await api('/api/posts', { method: 'POST', body: { title: shortTitle, category: t.category, source: t.url } });
      toast('已建好当日文件夹：' + res.folderName);
      state.currentPost = null;
      switchView('publish');
      await loadPosts(res.folderName);
    } catch (err) {
      toast('创建失败：' + err.message, 'error');
    }
  }

  async function addManualTopic(btn) {
    const title = $('#manualTitle').value.trim();
    const url = $('#manualUrl').value.trim();
    const note = $('#manualNote').value.trim();
    if (!title && !url) return toast('请先填写标题或链接', 'warn');
    setBusy(btn, true, '重新打分中…');
    try {
      const res = await api('/api/topics/manual', { method: 'POST', body: { title, url, note } });
      $('#manualTitle').value = '';
      $('#manualUrl').value = '';
      $('#manualNote').value = '';
      renderTopics(res.payload);
      toast('已加入人工灵感库并重新打分');
    } catch (err) {
      toast('投喂失败：' + err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  }

  /* ======================================================================
     VIEW · 账号数据复盘 (Analytics)
     ====================================================================== */
  async function loadAnalytics() {
    try {
      renderAnalytics(await api('/api/analytics'));
    } catch (err) {
      $('#analyticsContent').innerHTML = '<div class="panel"><div class="empty">加载失败：' + esc(err.message) + '</div></div>';
    }
  }

  async function handleCsvUpload(file) {
    if (!file) return;
    toast('正在导入 ' + file.name + '…', 'info');
    try {
      const csvContent = await file.text();
      const res = await api('/api/analytics/upload', { method: 'POST', body: { filename: file.name, csvContent } });
      if (res.ok) {
        toast('CSV 已导入并完成合规分析 · ' + res.savedAs);
        renderAnalytics(res.report);
      }
    } catch (err) {
      toast('导入失败：' + err.message, 'error');
    }
  }

  function fmtNum(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString('zh-CN') : esc(v);
  }

  function renderAnalytics(r) {
    r = r || {};
    const wrap = $('#analyticsContent');
    if (!r.summary) {
      wrap.innerHTML =
        '<div class="panel"><div class="panel-head"><h3 class="panel-title">待导入数据</h3><span class="badge badge-gold">0 份 CSV</span></div>' +
        '<div class="panel-body"><ol class="reco-list">' + (r.recommendations || []).map((x) => '<li>' + esc(x) + '</li>').join('') + '</ol></div></div>';
      return;
    }
    const s = r.summary;
    const windows = r.byTimeWindow || [];
    const maxWin = Math.max(1, ...windows.map((w) => Number(w.avgImpressions) || 0));
    wrap.innerHTML =
      '<div class="kpi-grid">' +
        '<div class="kpi hero"><div class="kpi-label">千次曝光书签率 · 长文核心</div><div class="kpi-val">' + esc(s.avgBookmarkPer1k) + '‰</div></div>' +
        '<div class="kpi"><div class="kpi-label">统计帖子数</div><div class="kpi-val">' + fmtNum(s.totalPosts) + '</div></div>' +
        '<div class="kpi"><div class="kpi-label">总曝光</div><div class="kpi-val">' + fmtNum(s.totalImpressions) + '</div></div>' +
        '<div class="kpi"><div class="kpi-label">篇均曝光</div><div class="kpi-val">' + fmtNum(s.avgImpressions) + '</div></div>' +
        '<div class="kpi"><div class="kpi-label">平均互动率</div><div class="kpi-val">' + esc(s.avgEngagementRate) + '%</div></div>' +
        '<div class="kpi"><div class="kpi-label">新增关注</div><div class="kpi-val" style="color:#7cb1ff">+' + fmtNum(s.totalNewFollows) + '</div></div>' +
      '</div>' +

      '<div class="panel"><div class="panel-head"><h3 class="panel-title">🎯 策略调整建议</h3><span class="muted small">基于真实数据自动诊断</span></div>' +
      '<div class="panel-body"><ol class="reco-list">' + (r.recommendations || []).map((x) => '<li>' + esc(x) + '</li>').join('') + '</ol></div></div>' +

      '<div class="two-col">' +
        '<div class="panel"><div class="panel-head"><h3 class="panel-title">赛道归因表现</h3></div><div class="panel-body"><div class="table-wrap"><table class="data">' +
        '<thead><tr><th>分类</th><th>篇数</th><th>篇均曝光</th><th>书签率(‰)</th><th>增粉</th></tr></thead><tbody>' +
        (r.byCategory || []).map((c) => '<tr><td>' + esc(c.category) + '</td><td>' + esc(c.count) + '</td><td>' + fmtNum(c.avgImpressions) + '</td><td>' + esc(c.bookmarkPer1k) + '</td><td>+' + esc(c.newFollows) + '</td></tr>').join('') +
        '</tbody></table></div></div></div>' +

        '<div class="panel"><div class="panel-head"><h3 class="panel-title">最佳发布时段</h3><span class="muted small">北京时间</span></div><div class="panel-body">' +
        (windows.length ? windows.map((w) =>
          '<div class="bar-row"><div class="bar-label">' + esc(w.window) + '</div>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + Math.round(((Number(w.avgImpressions) || 0) / maxWin) * 100) + '%"></div></div>' +
          '<div class="bar-val">' + fmtNum(w.avgImpressions) + ' (' + esc(w.count) + '篇)</div></div>'
        ).join('') : '<div class="muted small">暂无时段数据</div>') +
        '</div></div>' +
      '</div>' +

      '<div class="panel"><div class="panel-head"><h3 class="panel-title">Top 高曝光帖子表现</h3></div><div class="panel-body"><div class="table-wrap"><table class="data">' +
      '<thead><tr><th>日期</th><th>内容摘要</th><th>曝光</th><th>书签</th><th>书签率(‰)</th><th>互动率</th><th>增粉</th></tr></thead><tbody>' +
      (r.topByImpressions || []).map((p) =>
        '<tr><td>' + esc(p.dateDay) + '</td><td class="wrap">' + esc(String(p.text || '').replace(/\n/g, ' ').slice(0, 55)) + '</td><td>' + fmtNum(p.impressions) + '</td><td>' + fmtNum(p.bookmarks) + '</td><td>' + esc(p.bookmarkPer1k) + '</td><td>' + esc(p.engagementRate) + '%</td><td>+' + esc(p.newFollows) + '</td></tr>'
      ).join('') +
      '</tbody></table></div></div></div>';
  }

  function bindDropzone() {
    const dz = $('#csvDropzone');
    const input = $('#csvFileInput');
    input.addEventListener('change', () => { handleCsvUpload(input.files[0]); input.value = ''; });
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('drag');
      if (e.dataTransfer.files[0]) handleCsvUpload(e.dataTransfer.files[0]);
    });
  }

  /* ======================================================================
     Event delegation
     ====================================================================== */
  function onClick(e) {
    const nav = e.target.closest('.nav-item[data-view]');
    if (nav) { switchView(nav.dataset.view); return; }

    const themeBtn = e.target.closest('#themeSeg [data-theme]');
    if (themeBtn) { setCircleTheme(themeBtn.dataset.theme); return; }

    const el = e.target.closest('[data-action]');
    if (!el) return;
    const act = el.dataset.action;
    const d = state.currentPost;

    switch (act) {
      // global
      case 'copy-article': copyArticleGlobal(el); break;
      case 'circle-refresh': refreshCircle(el); break;
      // circle
      case 'circle-export': exportCircle(el); break;
      case 'hook-tab':
        state.hookKey = el.dataset.hook;
        lsSet(LS_HOOK, state.hookKey);
        renderHookBox();
        break;
      case 'hook-copy': copyText($('#hookText').value, '互动拉升文案已复制，配上导出的互动圈图发出去吧'); break;
      case 'hook-reset':
        delete state.hookEdits[state.hookKey];
        renderHookBox();
        toast('已恢复为今日自动生成文案', 'info');
        break;
      case 'pin': togglePin(el.dataset.handle); break;
      case 'toggle-import': {
        const panel = $('#importPanel');
        const open = !panel.classList.contains('open');
        panel.classList.toggle('open', open);
        el.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) setTimeout(() => $('#importText').focus(), 50);
        break;
      }
      case 'import-submit': importPeers(el); break;
      case 'cover-jump': {
        const id = el.dataset.id;
        switchView('publish');
        if (id) openPost(id);
        break;
      }
      // publish
      case 'new-post': promptNewPost(); break;
      case 'open-post': openPost(el.dataset.id); break;
      case 'render-assets': renderAssetsNow(el); break;
      case 'open-assets': openAssetsDir(); break;
      case 'copy-title': if (d) copyText(d.articleTitle, '长文标题已复制'); break;
      case 'copy-rich': if (d) copyRich(d.xHtml, d.plainText, 'X 长文富文本正文已复制！直接去 X Article 粘贴'); break;
      case 'teaser-tab':
        state.teaserIdx = Number(el.dataset.idx) || 0;
        renderPublishWorkspace();
        break;
      case 'copy-teaser': copyText($('#wbTeaser').value, '引流主推已复制'); break;
      case 'copy-reply': copyText($('#wbReply').value, '自评已复制'); break;
      case 'copy-clip': copyText($('#wbClip').value, '切片短推已复制'); break;
      case 'save-xurl': saveXUrl(el); break;
      case 'toggle-seg':
        state.segMode = !state.segMode;
        renderPublishWorkspace();
        break;
      case 'copy-seg': {
        const seg = d && d.segments && d.segments[Number(el.dataset.idx)];
        if (seg) copyRich(seg.xHtml, seg.plainText, '第 ' + seg.index + ' 段富文本已复制');
        break;
      }
      // topics
      case 'topics-refresh': refreshTopics(el); break;
      case 'topic-create': createFromTopic(Number(el.dataset.idx)); break;
      case 'manual-add': addManualTopic(el); break;
      // shortpost
      case 'sp-inspect': inspectSpUrl(el); break;
      case 'sp-generate': generateSpVariants(el); break;
      case 'sp-use-variant': useSpVariant(Number(el.dataset.idx)); break;
      case 'sp-split-link': splitSpLinks(); break;
      case 'sp-save': saveSpCurrent(el); break;
      case 'sp-copy-main': copyText($('#spMainText').value, '主推文已复制，去 X 直接粘！'); break;
      case 'sp-copy-reply': copyText($('#spReplyText').value, '1 楼自评已复制'); break;
      case 'sp-copy-thread': {
        const idx = Number(el.dataset.idx);
        const item = state.spThreadItems[idx];
        if (item) copyText(item, '第 ' + (idx + 2) + ' 楼推文已复制');
        break;
      }
      case 'sp-open-history': openSpHistoryItem(el.dataset.id); break;
      default: break;
    }
  }

  let spAuditTimer = null;
  function onInput(e) {
    const t = e.target;
    if (t.id === 'hookText') {
      state.hookEdits[state.hookKey] = t.value;
      updateHookCount();
    } else if (t.id === 'wbTeaser') {
      state.teaserEdits[state.teaserIdx] = t.value;
      updateTeaserCount();
    } else if (t.id === 'spMainText') {
      clearTimeout(spAuditTimer);
      spAuditTimer = setTimeout(() => runLiveSpAudit(), 180);
    }
  }

  /* ======================================================================
     VIEW · 每日短推检测 + 生成 (Daily Short Post Auditor & Generator)
     ====================================================================== */
  async function loadShortPosts() {
    try {
      const data = await api('/api/short-posts');
      state.shortPosts = Array.isArray(data.items) ? data.items : [];
      renderSpHistory();
      if (!$('#spMainText').value.trim() && state.shortPosts.length) {
        openSpHistoryItem(state.shortPosts[0].id);
      } else if ($('#spMainText').value.trim()) {
        runLiveSpAudit();
      }
    } catch (err) {
      toast('加载每日短推失败：' + err.message, 'error');
    }
  }

  function renderSpHistory() {
    const list = state.shortPosts || [];
    $('#spHistoryCount').textContent = list.length + ' 条';
    const wrap = $('#spHistoryList');
    if (!list.length) {
      wrap.innerHTML = '<div class="muted small">暂无已保存短推，右侧生成或粘贴内容保存即可归档。</div>';
      return;
    }
    wrap.innerHTML = list.map((it) => {
      const sc = it.audit ? it.audit.totalScore : '—';
      const gr = it.audit ? it.audit.grade : '';
      return '<div class="sp-history-item" data-action="sp-open-history" data-id="' + esc(it.id) + '">' +
        '<div class="row between" style="margin-bottom:4px;"><span class="badge">' + esc(it.date || '') + '</span><span class="badge badge-green">' + esc(sc) + '分 ' + esc(gr) + '</span></div>' +
        '<div style="font-weight:700;font-size:13.5px;margin-bottom:4px;">' + esc(it.title || '每日短推') + '</div>' +
        '<div class="muted small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc((it.mainText || '').replace(/\n/g, ' ').slice(0, 60)) + '</div>' +
      '</div>';
    }).join('');
  }

  function openSpHistoryItem(id) {
    const it = state.shortPosts.find((x) => x.id === id);
    if (!it) return;
    state.spCurrentId = it.id;
    state.spRepoUrl = it.repoUrl || '';
    state.spThreadItems = Array.isArray(it.threadItems) ? it.threadItems : [];
    $('#spMainText').value = it.mainText || '';
    $('#spReplyText').value = it.replyText || '';
    $('#spRefUrl').value = it.sourceUrl || it.repoUrl || '';
    renderSpThreadBox();
    runLiveSpAudit();
  }

  function renderSpThreadBox() {
    const box = $('#spThreadBox');
    const items = state.spThreadItems || [];
    if (!items.length) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'flex';
    $('#spThreadList').innerHTML = items.map((txt, idx) =>
      '<div class="sp-diag-box"><div class="row between" style="margin-bottom:6px;"><strong class="small">第 ' + (idx + 2) + ' 楼</strong><button class="btn btn-ghost btn-sm" data-action="sp-copy-thread" data-idx="' + idx + '">复制本楼</button></div><div style="white-space:pre-wrap;font-size:13px;color:#cbd5e1;">' + esc(txt) + '</div></div>'
    ).join('');
  }

  async function runLiveSpAudit() {
    const text = $('#spMainText').value;
    try {
      const res = await api('/api/short-posts/audit', { method: 'POST', body: { text } });
      renderSpAuditResult(res.audit);
    } catch {}
  }

  function renderSpAuditResult(a) {
    if (!a) return;
    const ring = $('#spScoreRing');
    ring.className = 'sp-ring grade-' + String(a.grade || 'c').toLowerCase();
    $('#spScoreNum').textContent = a.totalScore;
    $('#spScoreGrade').textContent = a.grade + ' 级';
    $('#spSubComp').textContent = a.subScores.compliance;
    $('#spSubDeai').textContent = a.subScores.deAi;
    $('#spSubRead').textContent = a.subScores.readability;
    $('#spSubHook').textContent = a.subScores.hook;

    const cc = $('#spCharCount');
    cc.textContent = '字数 ' + a.charLength + ' · X 加权 ' + a.weightedLength + ' / 280';
    cc.classList.toggle('over', a.weightedLength > 280);

    const issuesEl = $('#spIssues');
    if (!a.issues.length) {
      issuesEl.innerHTML = '<div class="sp-ok-item">未发现合规降权或 AI 味问题，可以直接发！</div>';
    } else {
      issuesEl.innerHTML = a.issues.map((it) =>
        '<div class="sp-issue sev-' + esc(it.severity) + '">' +
          '<div style="font-weight:700;margin-bottom:2px;">[' + esc(it.category) + '] ' + (it.match ? '<code style="font-size:11.5px;">' + esc(it.match) + '</code>' : '') + '</div>' +
          '<div style="color:#e2e8f0;">' + esc(it.reason) + '</div>' +
          (it.fix ? '<div class="muted" style="margin-top:3px;">💡 ' + esc(it.fix) + '</div>' : '') +
        '</div>'
      ).join('');
    }

    const hiEl = $('#spHighlights');
    hiEl.innerHTML = (a.highlights && a.highlights.length)
      ? a.highlights.map((h) => '<div class="sp-ok-item">✓ ' + esc(h) + '</div>').join('')
      : '<div class="muted small">补充实测数字与互动提问可大幅提升分数</div>';
  }

  async function inspectSpUrl(btn) {
    const url = $('#spRefUrl').value.trim();
    if (!url) return toast('请先粘贴推文或 GitHub 链接', 'warn');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/short-posts/inspect-url', { method: 'POST', body: { url } });
      const info = res.info || {};
      const box = $('#spRefPreview');
      box.style.display = 'block';
      if (info.type === 'x-status') {
        const gh = info.github;
        if (gh) {
          state.spRepoUrl = gh.url;
          if (!$('#spTopic').value.trim()) $('#spTopic').value = gh.fullName + ' (' + Math.round((gh.stars || 0) / 1000 * 10) / 10 + '万星)';
        }
        box.innerHTML = '<strong>' + esc(info.authorName) + ' ' + esc(info.author) + '</strong> · ' +
          (info.metrics?.views || 0).toLocaleString() + ' 浏览 / ' + (info.metrics?.bookmarks || 0) + ' 书签<br/>' +
          esc((info.text || '').slice(0, 140)) + (gh ? '<br/>📦 关联开源：' + esc(gh.fullName) + ' · ' + esc(gh.license) : '');
      } else if (info.type === 'github') {
        state.spRepoUrl = info.url;
        if (!$('#spTopic').value.trim()) $('#spTopic').value = info.fullName;
        box.innerHTML = '<strong>' + esc(info.fullName) + '</strong> · ⭐ ' + (info.stars || 0).toLocaleString() + ' · ' + esc(info.license) + '<br/>' + esc(info.description || '');
      } else {
        box.textContent = '已识别链接：' + url;
      }
      toast('参考链接解析完成');
    } catch (err) {
      toast('解析失败：' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function generateSpVariants(btn) {
    const topic = $('#spTopic').value.trim();
    const sourceUrl = $('#spRefUrl').value.trim();
    const verdict = $('#spVerdict').value.trim();
    const metrics = $('#spMetrics').value.trim();
    const pitfalls = $('#spPitfalls').value.trim();
    if (!topic && !metrics) return toast('请至少填写测评对象或实测指标', 'warn');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/short-posts/generate', {
        method: 'POST',
        body: { topic, sourceUrl, repoUrl: state.spRepoUrl, verdict, metrics, pitfalls, day: 4 },
      });
      state.spVariants = res.variants || [];
      $('#spVariants').innerHTML = state.spVariants.map((v, i) =>
        '<div class="sp-variant-card" data-action="sp-use-variant" data-idx="' + i + '">' +
          '<div class="row between" style="margin-bottom:4px;"><strong style="font-size:13px;">' + esc(v.label) + '</strong><span class="badge badge-green">' + v.audit.totalScore + '分 · ' + v.audit.weightedLength + '/280</span></div>' +
          '<div class="muted small" style="white-space:pre-wrap;max-height:72px;overflow:hidden;">' + esc(v.mainText) + '</div>' +
        '</div>'
      ).join('');
      if (state.spVariants.length) useSpVariant(0);
      toast('已生成 4 套过检测评短贴，点击任意卡片切换');
    } catch (err) {
      toast('生成失败：' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function useSpVariant(idx) {
    const v = state.spVariants[idx];
    if (!v) return;
    state.spCurrentId = '';
    state.spThreadItems = Array.isArray(v.threadItems) ? v.threadItems : [];
    $('#spMainText').value = v.mainText || '';
    $('#spReplyText').value = v.replyText || '';
    renderSpThreadBox();
    renderSpAuditResult(v.audit);
  }

  async function splitSpLinks() {
    const text = $('#spMainText').value;
    const res = await api('/api/short-posts/audit', { method: 'POST', body: { text } });
    const sp = res.audit && res.audit.autoSplit;
    if (!sp || !sp.extractedUrls || !sp.extractedUrls.length) return toast('主推文里已经没有外链啦', 'info');
    $('#spMainText').value = sp.mainText;
    const curReply = $('#spReplyText').value.trim();
    $('#spReplyText').value = curReply ? curReply + '\n' + sp.extractedUrls.join('\n') : sp.replyText;
    runLiveSpAudit();
    toast('已把 ' + sp.extractedUrls.length + ' 个外链抽离到 1 楼防降权');
  }

  async function saveSpCurrent(btn) {
    const mainText = $('#spMainText').value.trim();
    if (!mainText) return toast('请先输入推文内容', 'warn');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/short-posts/save', {
        method: 'POST',
        body: {
          id: state.spCurrentId || undefined,
          title: $('#spTopic').value.trim() || mainText.split('\n')[0].slice(0, 28),
          sourceUrl: $('#spRefUrl').value.trim(),
          repoUrl: state.spRepoUrl,
          mainText,
          replyText: $('#spReplyText').value.trim(),
          threadItems: state.spThreadItems,
        },
      });
      state.spCurrentId = res.item.id;
      state.shortPosts = (res.history && res.history.items) || [];
      renderSpHistory();
      toast('今日短推已归档保存（' + res.item.audit.totalScore + '分）');
    } catch (err) {
      toast('保存失败：' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function onKeydown(e) {
    if (!(e.target instanceof Element)) return;
    if (e.target.matches('#manualTitle, #manualUrl, #manualNote') && e.key === 'Enter') {
      e.preventDefault();
      addManualTopic($('[data-action="manual-add"]'));
    }
    if (e.target.id === 'xUrlInput' && e.key === 'Enter') {
      e.preventDefault();
      saveXUrl($('[data-action="save-xurl"]'));
    }
  }

  /* ----------------------------------------------------------------- boot */
  async function boot() {
    const qp = new URLSearchParams(window.location.search);
    const savedTheme = qp.get('theme') || lsGet(LS_THEME, 'cobalt');
    state.circleTheme = THEME_KEYS.includes(savedTheme) ? savedTheme : 'cobalt';
    const savedHook = lsGet(LS_HOOK, 'dataHook');
    state.hookKey = HOOKS.some((h) => h.key === savedHook) ? savedHook : 'dataHook';

    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
    document.addEventListener('keydown', onKeydown);
    bindDropzone();
    initCircleStudio();
    renderHookBox();

    const initialView = qp.get('view') || lsGet(LS_VIEW, 'circle');
    switchView(VIEWS[initialView] ? initialView : 'circle');

    await Promise.allSettled([loadCircle(), loadPosts()]);
    prefetchLatestDetail();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
