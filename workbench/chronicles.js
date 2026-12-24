/* ==========================================================================
   HushAI Studio · 「X 的人物传」多期系列工作台模块 (workbench/chronicles.js)
   支持 1 → 100 位人物规模化生产：画廊/排期双视图、新建脚手架、4-Tab 制作台、
   内嵌活态 HTML 多端预览、X 富文本一键复制、Chrome 桥接 Gemini 封面直出、
   Evidence Gate 实时门禁体检与 Cloudflare Pages 合集总站一键导出。
   ========================================================================== */
(function () {
  'use strict';

  const cState = {
    loaded: false,
    loading: false,
    items: [],
    summary: { total: 0, target: 100, published: 0, ready: 0, drafting: 0, gatePassed: 0, nextIssueNo: 'No.001' },
    quadrants: [],
    statuses: [],
    bridgeOnline: false,
    // Directory filters
    mode: 'list', // list | detail
    layout: 'gallery', // gallery | table
    quadrant: 'all',
    statusFilter: 'all',
    query: '',
    // Active episode detail
    activeHandle: '',
    detail: null,
    tab: 'preview', // preview | article | cover | profile
    previewDevice: 'desktop', // desktop | tablet | mobile
    previewLang: 'zh', // zh | en
    previewNonce: 0,
    busyAction: '',
    actionLog: '',
    exportResult: null,
    // Draft edit buffers for current episode
    draftArticle: '',
    draftProfileRaw: '',
    draftCover: { mainTitle: '', subEn: '', subZh: '', footerEn: '' },
    draftStatus: 'drafting',
    draftXUrl: '',
  };

  let host = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, type) {
    if (host && typeof host.toast === 'function') host.toast(msg, type || '');
  }

  async function api(url, opts) {
    const o = opts ? { ...opts } : {};
    if (typeof o.body === 'string') {
      try { o.body = JSON.parse(o.body); } catch {}
    }
    if (host && typeof host.api === 'function') return host.api(url, o);
    const init = { method: o.method || 'GET' };
    if (o.body !== undefined) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(o.body);
    }
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('请求失败 ' + res.status));
    return data;
  }

  async function copyPlain(text, label) {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      toast((label || '内容') + '已复制到剪贴板', 'ok');
    } catch {
      if (host && typeof host.showManualCopyFallback === 'function') {
        host.showManualCopyFallback(text);
      }
    }
  }

  async function copyRichArticle(html, plain) {
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        const item = new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        });
        await navigator.clipboard.write([item]);
        toast('X 长文富文本已复制，可直接 ⌘V 粘贴进 X Articles', 'ok');
        return;
      }
      await navigator.clipboard.writeText(plain);
      toast('已复制纯文本正文（当前浏览器不支持富文本剪贴板）', 'ok');
    } catch {
      if (host && typeof host.showManualCopyFallback === 'function') {
        host.showManualCopyFallback(plain);
      }
    }
  }

  function syncNavBadge() {
    const b = document.getElementById('navChroniclesBadge');
    if (b) {
      b.textContent = String(cState.summary.total || 0);
      b.style.display = cState.summary.total > 0 ? '' : 'none';
    }
  }

  function statusMeta(st) {
    if (st === 'published') return { label: '已发布', cls: 'green' };
    if (st === 'pilot-ready') return { label: '可发布', cls: 'blue' };
    if (st === 'planning') return { label: '筹备中', cls: '' };
    return { label: '采写中', cls: 'amber' };
  }

  async function loadList({ silent = false } = {}) {
    if (!silent) cState.loading = true;
    render();
    try {
      const data = await api('/api/chronicles');
      cState.items = data.items || [];
      cState.summary = data.summary || cState.summary;
      cState.quadrants = data.quadrants || [];
      cState.statuses = data.statuses || [];
      cState.bridgeOnline = Boolean(data.bridgeOnline);
      cState.loaded = true;
      syncNavBadge();
    } catch (err) {
      toast('加载人物传列表失败：' + err.message, 'err');
    } finally {
      cState.loading = false;
      render();
    }
  }

  async function openDetail(handle, tab, { syncUrl = true } = {}) {
    if (!handle) return;
    cState.mode = 'detail';
    cState.activeHandle = handle;
    if (tab) cState.tab = tab;
    cState.loading = true;
    cState.actionLog = '';
    render();
    try {
      const res = await api('/api/chronicles/' + encodeURIComponent(handle));
      hydrateDetail(res.detail);
      if (syncUrl && host && typeof host.syncRouteUrl === 'function') {
        host.syncRouteUrl({ view: 'chronicles', id: handle, tab: cState.tab });
      }
      if (host && typeof host.updateTopbar === 'function') {
        host.updateTopbar(
          '<strong>人物传</strong> <span class="muted">/ ' + esc(res.detail.issueNo) + ' · @' + esc(res.detail.handle) + '</span>',
          res.detail.gate?.passed ? '门禁已通过' : '待补齐 ' + (res.detail.gate?.errors?.length || 0) + ' 项'
        );
      }
    } catch (err) {
      toast(err.message, 'err');
      cState.mode = 'list';
    } finally {
      cState.loading = false;
      render();
    }
  }

  function hydrateDetail(detail) {
    cState.detail = detail;
    cState.draftArticle = detail.articleMd || '';
    cState.draftProfileRaw = detail.profileRaw || JSON.stringify(detail.profile || {}, null, 2);
    cState.draftCover = {
      mainTitle: detail.coverMeta?.mainTitle || '',
      subEn: detail.coverMeta?.subEn || '',
      subZh: detail.coverMeta?.subZh || '',
      footerEn: detail.coverMeta?.footerEn || '',
    };
    cState.draftStatus = detail.status || 'drafting';
    cState.draftXUrl = detail.xPostUrl || '';
    cState.previewNonce = Date.now();
  }

  function getFilteredItems() {
    const q = cState.query.trim().toLowerCase();
    return cState.items.filter((it) => {
      if (cState.quadrant !== 'all' && it.quadrant !== cState.quadrant) return false;
      if (cState.statusFilter !== 'all' && it.status !== cState.statusFilter) return false;
      if (q) {
        const hay = [it.issueNo, it.handle, it.displayName, it.quadrantLabelZh, it.taglineZh, it.coverMeta?.mainTitle].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderDirectory() {
    const s = cState.summary;
    const pct = Math.max(2, Math.min(100, Math.round((s.total / Math.max(1, s.target)) * 100)));
    const list = getFilteredItems();

    const exportBanner = cState.exportResult
      ? '<div class="ch-banner">' +
          '<div><strong>合集静态站已构建：</strong><span class="mono">' + esc(cState.exportResult.relDir) + '</span>（共 ' + cState.exportResult.exportedCount + ' 位人物，可直接部署 Cloudflare Pages）</div>' +
          '<a class="btn btn-xs btn-primary" href="/chronicles-hub" target="_blank" rel="noopener">预览合集总站 ↗</a>' +
        '</div>'
      : '';

    const quadTabs = [{ id: 'all', zh: '全部象限 (' + cState.items.length + ')' }]
      .concat(
        cState.quadrants.map((q) => ({
          id: q.id,
          zh: q.zh + ' (' + cState.items.filter((x) => x.quadrant === q.id).length + ')',
        }))
      )
      .map(
        (q) =>
          '<button type="button" class="ch-pill-btn' + (cState.quadrant === q.id ? ' active' : '') + '" data-ch-action="filter-quadrant" data-val="' + esc(q.id) + '">' + esc(q.zh) + '</button>'
      )
      .join('');

    const statusPills = [
      { id: 'all', label: '全部状态' },
      { id: 'pilot-ready', label: '可发布' },
      { id: 'drafting', label: '采写中' },
      { id: 'published', label: '已发布' },
    ]
      .map(
        (st) =>
          '<button type="button" class="ch-pill-btn' + (cState.statusFilter === st.id ? ' active' : '') + '" data-ch-action="filter-status" data-val="' + esc(st.id) + '">' + esc(st.label) + '</button>'
      )
      .join('');

    let bodyHtml = '';
    if (!list.length) {
      bodyHtml =
        '<div class="empty-state" style="padding:48px 20px;">' +
          '<strong>当前筛选下还没有人物传档案</strong>' +
          '<p class="small muted" style="margin-top:6px;">点击右上角「+ 新建人物传」，1 秒自动生成 profile.json、双图封面 Prompt 与活态交互 HTML。</p>' +
          '<button class="btn btn-primary" type="button" data-ch-action="open-create" style="margin-top:12px;">+ 新建第 ' + esc(s.nextIssueNo) + ' 期</button>' +
        '</div>';
    } else if (cState.layout === 'table') {
      bodyHtml =
        '<div class="card ch-table-wrap"><table class="ch-table"><thead><tr>' +
          '<th>期号</th><th>人物</th><th>象限</th><th>就绪矩阵 (门/封/网/文)</th><th>状态</th><th style="text-align:right">操作</th>' +
        '</tr></thead><tbody>' +
        list
          .map((it) => {
            const sm = statusMeta(it.status);
            const dot = (ok, title) => '<span class="ch-dot ' + (ok ? 'ok' : '') + '" title="' + esc(title) + '">' + esc(title.slice(0, 1)) + '</span>';
            return (
              '<tr>' +
                '<td class="mono" style="font-weight:700">' + esc(it.issueNo) + '</td>' +
                '<td><div class="ch-tbl-user"><img src="' + esc(it.avatarUrl) + '" alt="" /><div><strong>' + esc(it.displayName) + '</strong><div class="xs muted mono">@' + esc(it.handle) + ' · ' + esc(it.coverMeta?.mainTitle || '') + '</div></div></div></td>' +
                '<td><span class="tag">' + esc(it.quadrantLabelZh) + '</span></td>' +
                '<td><div class="ch-dots">' +
                  dot(it.gatePassed, '门禁') +
                  dot(it.hasCover, '封面') +
                  dot(it.hasHtml, '网页') +
                  dot(it.hasArticle, '长文') +
                '</div></td>' +
                '<td><span class="tag ' + sm.cls + '">' + sm.label + '</span></td>' +
                '<td style="text-align:right;white-space:nowrap">' +
                  '<button class="btn btn-xs btn-primary" type="button" data-ch-action="open-detail" data-handle="' + esc(it.handle) + '">制作台</button> ' +
                  '<a class="btn btn-xs" href="' + esc(it.previewUrl) + '" target="_blank" rel="noopener">预览 ↗</a>' +
                '</td>' +
              '</tr>'
            );
          })
          .join('') +
        '</tbody></table></div>';
    } else {
      bodyHtml =
        '<div class="ch-grid">' +
        list
          .map((it) => {
            const sm = statusMeta(it.status);
            const chip = (ok, lbl) => '<span class="ch-ready-chip ' + (ok ? 'ok' : '') + '">' + (ok ? '✓ ' : '○ ') + esc(lbl) + '</span>';
            return (
              '<article class="ch-card">' +
                '<div class="ch-card-cover" data-ch-action="open-detail" data-handle="' + esc(it.handle) + '">' +
                  (it.hasCover
                    ? '<img src="' + esc(it.coverUrl) + '" alt="' + esc(it.displayName) + '" loading="lazy" />'
                    : '<div class="ch-cover-empty"><span class="mono">' + esc(it.issueNo) + '</span><strong>' + esc(it.coverMeta?.mainTitle || it.displayName) + '</strong><small>@' + esc(it.handle) + ' · 待生成 5:2 封面</small></div>') +
                  '<span class="ch-cover-no">' + esc(it.issueNo) + '</span>' +
                  '<span class="tag ' + sm.cls + ' ch-cover-st">' + sm.label + '</span>' +
                '</div>' +
                '<div class="ch-card-body">' +
                  '<div class="ch-card-id">' +
                    '<img src="' + esc(it.avatarUrl) + '" alt="@' + esc(it.handle) + '" />' +
                    '<div style="min-width:0;flex:1">' +
                      '<div class="row between" style="gap:6px"><strong style="font-size:16px">' + esc(it.displayName) + '</strong><span class="tag">' + esc(it.quadrantLabelZh) + '</span></div>' +
                      '<div class="xs muted mono">@' + esc(it.handle) + (it.joinedYm ? ' · Joined ' + esc(it.joinedYm) : '') + '</div>' +
                    '</div>' +
                  '</div>' +
                  '<p class="ch-card-tag">' + esc(it.taglineZh || it.coverMeta?.subZh || '待补充简介') + '</p>' +
                  '<div class="ch-ready-row">' +
                    chip(it.gatePassed, '门禁') +
                    chip(it.hasCover, '5:2封面') +
                    chip(it.hasHtml, '活态HTML') +
                    chip(it.hasArticle, '长文') +
                  '</div>' +
                  '<div class="ch-card-foot">' +
                    '<button class="btn btn-sm btn-primary" type="button" data-ch-action="open-detail" data-handle="' + esc(it.handle) + '">进入制作台</button>' +
                    '<div class="row" style="gap:6px">' +
                      '<a class="btn btn-xs" href="' + esc(it.previewUrl) + '" target="_blank" rel="noopener">活态页 ↗</a>' +
                      (cState.items.length >= 2
                        ? '<a class="btn btn-xs ch-pk-link" href="/chronicles-hub?view=pk&a=' + encodeURIComponent((cState.items.find((x) => x.handle !== it.handle) || it).handle) + '&b=' + encodeURIComponent(it.handle) + '" target="_blank" rel="noopener">⚔️ PK</a>'
                        : '') +
                      '<button class="btn btn-xs" type="button" data-ch-action="copy-route" data-route="' + esc(it.route) + '">复制路由</button>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
              '</article>'
            );
          })
          .join('') +
        '</div>';
    }

    return (
      '<div class="ch-wrap">' +
        '<section class="card ch-hero">' +
          '<div class="ch-hero-left">' +
            '<div class="row" style="gap:8px;flex-wrap:wrap">' +
              '<span class="tag blue">X 的人物传 · SERIES STUDIO</span>' +
              '<span class="tag ' + (cState.bridgeOnline ? 'green' : '') + '">' + (cState.bridgeOnline ? '● Chrome 桥接在线 (0弹窗生图)' : '○ Chrome 桥接未连') + '</span>' +
            '</div>' +
            '<h1 class="ch-h1">100 位 X 顶流创作者 · 活态档案库</h1>' +
            '<p class="small muted">从单个爆款扩展到 100 期系列：统一管理一手事实源、Living Kinetic HTML、5:2 杂志水粉封面、X 长文富文本与 Cloudflare Pages 总站一键导出。</p>' +
            '<div class="ch-progress-row">' +
              '<span class="mono" style="font-weight:750;font-size:15px">' + String(s.total).padStart(2, '0') + ' / ' + s.target + '</span>' +
              '<div class="ch-prog-track"><div class="ch-prog-fill" style="width:' + pct + '%"></div></div>' +
              '<span class="xs muted">门禁通过 ' + s.gatePassed + ' · 可发布 ' + s.ready + ' · 已发布 ' + s.published + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="ch-hero-actions">' +
            '<button class="btn btn-primary" type="button" data-ch-action="open-create">+ 新建人物传 (' + esc(s.nextIssueNo) + ')</button>' +
            '<a class="btn" href="/chronicles-hub" target="_blank" rel="noopener">总站画廊 ↗</a>' +
            '<a class="btn ch-pk-link" href="/chronicles-hub?view=pk" target="_blank" rel="noopener">⚔️ 双人流派 PK ↗</a>' +
            '<a class="btn" href="/chronicles-hub?view=graph" target="_blank" rel="noopener">✦ 关系神经网 ↗</a>' +
            '<button class="btn" type="button" data-ch-action="export-site"' + (cState.busyAction === 'export' ? ' disabled' : '') + '>' + (cState.busyAction === 'export' ? '打包中…' : '导出部署包') + '</button>' +
          '</div>' +
        '</section>' +
        exportBanner +
        '<section class="ch-toolbar">' +
          '<div class="ch-pills">' + quadTabs + '</div>' +
          '<div class="row wrap" style="gap:8px">' +
            '<div class="ch-pills">' + statusPills + '</div>' +
            '<input class="ch-search" id="chSearchInput" type="search" value="' + esc(cState.query) + '" placeholder="搜索 @handle / 姓名 / 标题…" />' +
            '<div class="ch-pills">' +
              '<button type="button" class="ch-pill-btn' + (cState.layout === 'gallery' ? ' active' : '') + '" data-ch-action="set-layout" data-val="gallery">画廊</button>' +
              '<button type="button" class="ch-pill-btn' + (cState.layout === 'table' ? ' active' : '') + '" data-ch-action="set-layout" data-val="table">排期表</button>' +
            '</div>' +
          '</div>' +
        '</section>' +
        bodyHtml +
      '</div>'
    );
  }

  function renderDetail() {
    const d = cState.detail;
    if (!d) return '<div class="empty-state" style="padding:48px;">正在加载档案…</div>';

    const tabs = [
      { id: 'preview', label: '活态 HTML 预览' },
      { id: 'article', label: '长文与 X 富文本' },
      { id: 'cover', label: '封面与视觉' },
      { id: 'profile', label: '事实源与门禁 (' + (d.gate?.passed ? '✓' : (d.gate?.errors?.length || 0) + ' 项待修') + ')' },
    ];

    let tabBody = '';
    if (cState.tab === 'preview') {
      const iframeSrc = d.previewUrl + '?lang=' + cState.previewLang + '&v=' + cState.previewNonce;
      const widthCss = cState.previewDevice === 'mobile' ? '390px' : cState.previewDevice === 'tablet' ? '780px' : '100%';
      tabBody =
        '<div class="card ch-pane">' +
          '<div class="row between wrap" style="gap:10px;margin-bottom:14px">' +
            '<div class="ch-pills">' +
              '<button type="button" class="ch-pill-btn' + (cState.previewDevice === 'desktop' ? ' active' : '') + '" data-ch-action="preview-device" data-val="desktop">桌面 100%</button>' +
              '<button type="button" class="ch-pill-btn' + (cState.previewDevice === 'tablet' ? ' active' : '') + '" data-ch-action="preview-device" data-val="tablet">平板 780px</button>' +
              '<button type="button" class="ch-pill-btn' + (cState.previewDevice === 'mobile' ? ' active' : '') + '" data-ch-action="preview-device" data-val="mobile">手机 390px</button>' +
            '</div>' +
            '<div class="row wrap" style="gap:8px">' +
              '<div class="ch-pills">' +
                '<button type="button" class="ch-pill-btn' + (cState.previewLang === 'zh' ? ' active' : '') + '" data-ch-action="preview-lang" data-val="zh">中文</button>' +
                '<button type="button" class="ch-pill-btn' + (cState.previewLang === 'en' ? ' active' : '') + '" data-ch-action="preview-lang" data-val="en">English</button>' +
              '</div>' +
              '<button class="btn btn-xs" type="button" data-ch-action="rebuild-html"' + (cState.busyAction === 'build-html' ? ' disabled' : '') + '>同步重建 HTML</button>' +
              '<a class="btn btn-xs btn-primary" href="' + esc(iframeSrc) + '" target="_blank" rel="noopener">新窗口全屏打开 ↗</a>' +
            '</div>' +
          '</div>' +
          '<div class="ch-iframe-stage">' +
            '<iframe class="ch-iframe" style="width:' + widthCss + '" src="' + esc(iframeSrc) + '" title="Living HTML Preview"></iframe>' +
          '</div>' +
        '</div>';
    } else if (cState.tab === 'article') {
      tabBody =
        '<div class="card ch-pane">' +
          '<div class="row between wrap" style="gap:10px;margin-bottom:12px">' +
            '<div><strong>article_final.md · 长文与宣发稿</strong><span class="xs muted" style="margin-left:8px">' + (cState.draftArticle || '').length + ' 字符</span></div>' +
            '<div class="row wrap" style="gap:8px">' +
              '<button class="btn btn-sm btn-primary" type="button" data-ch-action="copy-rich-article">一键复制 X 富文本正文</button>' +
              '<button class="btn btn-sm" type="button" data-ch-action="copy-plain-article">复制纯文本</button>' +
              '<button class="btn btn-sm" type="button" data-ch-action="save-article"' + (cState.busyAction === 'save-article' ? ' disabled' : '') + '>' + (cState.busyAction === 'save-article' ? '保存中…' : '保存 Markdown') + '</button>' +
            '</div>' +
          '</div>' +
          '<textarea class="ch-code-area" id="chArticleBox" rows="24">' + esc(cState.draftArticle) + '</textarea>' +
        '</div>';
    } else if (cState.tab === 'cover') {
      const mainLen = Array.from(cState.draftCover.mainTitle || '').length;
      const mainOk = mainLen >= 4 && mainLen <= 6 && /^[\u4e00-\u9fa5]+$/.test(cState.draftCover.mainTitle || '');
      const subLen = Array.from(cState.draftCover.subZh || '').length;
      const subOk = subLen > 0 && subLen <= 24;
      tabBody =
        '<div class="ch-cover-layout">' +
          '<div class="card ch-pane">' +
            '<div class="row between" style="margin-bottom:12px"><strong>正式视觉资产预览</strong><span class="xs muted mono">5:2 (2000×800) · OG (1200×630)</span></div>' +
            (d.hasCover
              ? '<img class="ch-cover-full" src="' + esc(d.coverUrl) + '" alt="5:2 Cover" />'
              : '<div class="empty-state" style="padding:36px">尚未生成 5:2 正式封面，可使用右侧工具一键出图</div>') +
            '<div class="ch-sub-assets">' +
              '<div><div class="xs muted" style="margin-bottom:6px">OG 分享卡 (1200×630)</div>' +
                (d.hasOg ? '<img class="ch-sub-img" src="' + esc(d.ogUrl) + '" alt="OG" />' : '<div class="ch-sub-empty">暂无 OG 卡</div>') +
              '</div>' +
              '<div><div class="xs muted" style="margin-bottom:6px">风格化水粉头像 (avatar_styled.png)</div>' +
                (d.hasStyledAvatar ? '<img class="ch-sub-img square" src="' + esc(d.styledAvatarUrl) + '" alt="Styled Avatar" />' : '<div class="ch-sub-empty">点击右侧预处理头像</div>') +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="card ch-pane">' +
            '<div class="row between" style="margin-bottom:12px"><strong>5 层封面文案 &amp; Gemini 网页版生图流水线</strong></div>' +
            '<div class="stack" style="gap:10px">' +
              '<div><label class="field-label">书法主标（4–6 纯汉字 · 当前 ' + mainLen + ' 字 ' + (mainOk ? '✓' : '⚠️') + '）</label><input type="text" id="chCovMain" value="' + esc(cState.draftCover.mainTitle) + '" /></div>' +
              '<div><label class="field-label">英文缩进小标</label><input type="text" id="chCovSubEn" value="' + esc(cState.draftCover.subEn) + '" /></div>' +
              '<div><label class="field-label">底部单行副标（≤24 字 · 当前 ' + subLen + ' 字 ' + (subOk ? '✓' : '⚠️') + '）</label><input type="text" id="chCovSubZh" value="' + esc(cState.draftCover.subZh) + '" /></div>' +
              '<div><label class="field-label">底部署名（须含 HUSHAI）</label><input type="text" id="chCovFooter" value="' + esc(cState.draftCover.footerEn) + '" /></div>' +
              '<div class="row wrap" style="gap:8px;margin-top:4px">' +
                '<button class="btn btn-sm" type="button" data-ch-action="save-cover-meta">保存封面文案</button>' +
                '<button class="btn btn-sm" type="button" data-ch-action="stylize-avatar"' + (cState.busyAction === 'stylize' ? ' disabled' : '') + '>' + (cState.busyAction === 'stylize' ? '处理中…' : '1. 风格化头像 & 刷 Prompt') + '</button>' +
                '<button class="btn btn-sm" type="button" data-ch-action="copy-cover-prompt">2. 复制双图 Prompt</button>' +
                '<button class="btn btn-sm btn-primary" type="button" data-ch-action="gen-cover"' + (cState.busyAction === 'gen-cover' ? ' disabled' : '') + '>' + (cState.busyAction === 'gen-cover' ? 'Chrome 网页版生图中（约60s）…' : '3. Chrome 桥接直出 Gemini 封面') + '</button>' +
              '</div>' +
              (cState.actionLog ? '<pre class="ch-log">' + esc(cState.actionLog) + '</pre>' : '') +
              '<div><label class="field-label">当前双图锁母版 Prompt（cover_gemini_prompt.txt）</label><textarea class="ch-code-area" rows="8" readonly>' + esc(d.coverPrompt || '点击「1. 风格化头像 & 刷 Prompt」自动生成') + '</textarea></div>' +
            '</div>' +
          '</div>' +
        '</div>';
    } else {
      const checks = d.gate?.checks || [];
      tabBody =
        '<div class="ch-cover-layout">' +
          '<div class="card ch-pane">' +
            '<div class="row between" style="margin-bottom:12px"><strong>Evidence Gate 实时门禁体检</strong><span class="tag ' + (d.gate?.passed ? 'green' : 'amber') + '">' + (d.gate?.passed ? 'ALL PASSED ✓' : (d.gate?.errors?.length || 0) + ' 项未通过') + '</span></div>' +
            '<div class="ch-gate-list">' +
              checks
                .map(
                  (c) =>
                    '<div class="ch-gate-row ' + c.level + '">' +
                      '<span>' + (c.ok ? '✓' : c.level === 'warn' ? '!' : '✕') + '</span>' +
                      '<div><strong>' + esc(c.label) + '</strong><div class="xs muted">' + esc(c.detail) + '</div></div>' +
                    '</div>'
                )
                .join('') +
            '</div>' +
          '</div>' +
          '<div class="card ch-pane">' +
            '<div class="row between wrap" style="gap:8px;margin-bottom:10px">' +
              '<strong>唯一事实源 · profile.json</strong>' +
              '<div class="row" style="gap:6px">' +
                '<button class="btn btn-xs" type="button" data-ch-action="format-profile">格式化</button>' +
                '<button class="btn btn-xs" type="button" data-ch-action="save-profile">仅保存 JSON</button>' +
                '<button class="btn btn-xs btn-primary" type="button" data-ch-action="save-profile-rebuild">保存并同步 HTML</button>' +
              '</div>' +
            '</div>' +
            '<textarea class="ch-code-area" id="chProfileBox" rows="24">' + esc(cState.draftProfileRaw) + '</textarea>' +
          '</div>' +
        '</div>';
    }

    return (
      '<div class="ch-wrap">' +
        '<section class="card ch-detail-head">' +
          '<div class="row between wrap" style="gap:12px">' +
            '<div class="row" style="gap:10px;flex-wrap:wrap">' +
              '<button class="btn btn-sm" type="button" data-ch-action="back-list">← 全部人物 (' + cState.items.length + ')</button>' +
              '<img class="ch-head-av" src="' + esc(d.avatarUrl) + '" alt="" />' +
              '<div>' +
                '<div class="row" style="gap:8px"><strong style="font-size:17px">' + esc(d.displayName) + '</strong><span class="tag blue mono">' + esc(d.issueNo) + '</span><span class="xs muted mono">@' + esc(d.handle) + '</span></div>' +
                '<div class="xs muted">' + esc(d.quadrantLabelZh) + ' · 路由 <span class="mono">' + esc(d.route) + '</span></div>' +
              '</div>' +
            '</div>' +
            '<div class="row wrap" style="gap:8px">' +
              (d.prevHandle ? '<button class="btn btn-xs" type="button" data-ch-action="switch-episode" data-handle="' + esc(d.prevHandle) + '">← ' + esc(d.prevItem?.issueNo || '上一期') + ' @' + esc(d.prevHandle) + '</button>' : '') +
              (d.nextHandle ? '<button class="btn btn-xs" type="button" data-ch-action="switch-episode" data-handle="' + esc(d.nextHandle) + '">' + esc(d.nextItem?.issueNo || '下一期') + ' @' + esc(d.nextHandle) + ' →</button>' : '') +
              '<a class="btn btn-xs" href="/chronicles-hub" target="_blank" rel="noopener">总站 ↗</a>' +
              (cState.items.length >= 2
                ? '<a class="btn btn-xs ch-pk-link" href="/chronicles-hub?view=pk&a=' + encodeURIComponent((cState.items.find((x) => x.handle !== d.handle) || d).handle) + '&b=' + encodeURIComponent(d.handle) + '" target="_blank" rel="noopener">⚔️ PK ↗</a>'
                : '') +
              '<select id="chStatusSel" class="ch-mini-select">' +
                (cState.statuses || []).map((st) => '<option value="' + esc(st.id) + '"' + (cState.draftStatus === st.id ? ' selected' : '') + '>' + esc(st.label) + '</option>').join('') +
              '</select>' +
              '<input id="chXUrlInput" class="ch-mini-input" type="url" value="' + esc(cState.draftXUrl) + '" placeholder="回填 X 首发链接 https://x.com/..." />' +
              '<button class="btn btn-sm btn-primary" type="button" data-ch-action="save-status">保存</button>' +
            '</div>' +
          '</div>' +
          '<div class="ch-detail-tabs">' +
            tabs
              .map(
                (t) =>
                  '<button type="button" class="u-tab' + (cState.tab === t.id ? ' active' : '') + '" data-ch-action="detail-tab" data-val="' + t.id + '">' + esc(t.label) + '</button>'
              )
              .join('') +
          '</div>' +
        '</section>' +
        tabBody +
      '</div>'
    );
  }

  function render() {
    const mount = document.getElementById('chroniclesMount');
    if (!mount) return;
    mount.innerHTML = cState.mode === 'detail' ? renderDetail() : renderDirectory();
  }

  function openCreateModal() {
    const nextNo = cState.summary.nextIssueNo || 'No.002';
    const titleEl = document.getElementById('modalNewChronicleTitle');
    if (titleEl) titleEl.textContent = '新建人物传 · ' + nextNo;
    ['chNewHandle', 'chNewName', 'chNewMainTitle', 'chNewSubZh', 'chNewGithub', 'chNewSite'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    const ym = document.getElementById('chNewJoinedYm');
    if (ym) ym.value = '2016-01';
    if (host && typeof host.openModal === 'function') host.openModal('modalNewChronicle');
  }

  async function submitCreateEpisode() {
    const handle = (document.getElementById('chNewHandle')?.value || '').trim();
    const displayName = (document.getElementById('chNewName')?.value || '').trim();
    const quadrant = document.getElementById('chNewQuadrant')?.value || 'ai-oss-builder';
    const joinedYm = (document.getElementById('chNewJoinedYm')?.value || '').trim();
    const mainTitle = (document.getElementById('chNewMainTitle')?.value || '').trim();
    const subZh = (document.getElementById('chNewSubZh')?.value || '').trim();
    const githubUrl = (document.getElementById('chNewGithub')?.value || '').trim();
    const officialSite = (document.getElementById('chNewSite')?.value || '').trim();

    if (!handle) {
      toast('请填写人物的 X Handle（如 karpathy）', 'warn');
      return;
    }
    try {
      const res = await api('/api/chronicles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle, displayName, quadrant, joinedYm, mainTitle, subZh, githubUrl, officialSite }),
      });
      if (res.list) {
        cState.items = res.list.items || cState.items;
        cState.summary = res.list.summary || cState.summary;
        syncNavBadge();
      }
      if (host && typeof host.closeModal === 'function') host.closeModal();
      toast('已创建 ' + res.detail.issueNo + ' · @' + res.detail.handle + ' 并生成活态 HTML！', 'ok');
      hydrateDetail(res.detail);
      cState.mode = 'detail';
      cState.tab = 'preview';
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  async function handleAction(el) {
    const act = el.dataset.chAction;
    if (!act) return;

    switch (act) {
      case 'open-create':
        openCreateModal();
        break;
      case 'submit-create':
        await submitCreateEpisode();
        break;
      case 'filter-quadrant':
        cState.quadrant = el.dataset.val || 'all';
        render();
        break;
      case 'filter-status':
        cState.statusFilter = el.dataset.val || 'all';
        render();
        break;
      case 'set-layout':
        cState.layout = el.dataset.val === 'table' ? 'table' : 'gallery';
        render();
        break;
      case 'copy-route':
        await copyPlain(el.dataset.route || '', '路由地址');
        break;
      case 'open-detail':
        await openDetail(el.dataset.handle, 'preview');
        break;
      case 'switch-episode':
        await openDetail(el.dataset.handle, cState.tab || 'preview');
        break;
      case 'back-list':
        cState.mode = 'list';
        cState.activeHandle = '';
        if (host && typeof host.syncRouteUrl === 'function') host.syncRouteUrl({ view: 'chronicles' });
        if (host && typeof host.updateTopbar === 'function') host.updateTopbar('<strong>人物传</strong>', cState.summary.total + ' / 100 期');
        await loadList({ silent: true });
        break;
      case 'detail-tab':
        cState.tab = el.dataset.val || 'preview';
        if (host && typeof host.syncRouteUrl === 'function') {
          host.syncRouteUrl({ view: 'chronicles', id: cState.activeHandle, tab: cState.tab });
        }
        render();
        break;
      case 'preview-device':
        cState.previewDevice = el.dataset.val || 'desktop';
        render();
        break;
      case 'preview-lang':
        cState.previewLang = el.dataset.val === 'en' ? 'en' : 'zh';
        render();
        break;
      case 'rebuild-html': {
        cState.busyAction = 'build-html';
        render();
        try {
          const res = await api('/api/chronicles/' + encodeURIComponent(cState.activeHandle) + '/build-html', { method: 'POST' });
          hydrateDetail(res.detail);
          toast(res.preservedCustom ? '已保留 @shadcn 定制活态页并刷新预览' : '活态 HTML 已按最新 profile.json 重建', 'ok');
        } catch (err) {
          toast(err.message, 'err');
        } finally {
          cState.busyAction = '';
          render();
        }
        break;
      }
      case 'copy-rich-article':
        if (cState.detail) await copyRichArticle(cState.detail.articleRichHtml || '', cState.detail.articlePlainText || cState.draftArticle);
        break;
      case 'copy-plain-article':
        await copyPlain(cState.draftArticle, 'Markdown 正文');
        break;
      case 'save-article': {
        cState.busyAction = 'save-article';
        render();
        try {
          const res = await api('/api/chronicles/' + encodeURIComponent(cState.activeHandle), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ articleMd: cState.draftArticle }),
          });
          hydrateDetail(res.detail);
          toast('article_final.md 已保存到磁盘', 'ok');
        } catch (err) {
          toast(err.message, 'err');
        } finally {
          cState.busyAction = '';
          render();
        }
        break;
      }
      case 'save-status': {
        try {
          const res = await api('/api/chronicles/' + encodeURIComponent(cState.activeHandle), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: cState.draftStatus, xPostUrl: cState.draftXUrl }),
          });
          hydrateDetail(res.detail);
          if (res.list) {
            cState.items = res.list.items || cState.items;
            cState.summary = res.list.summary || cState.summary;
          }
          toast('发布状态与链接已更新', 'ok');
          render();
        } catch (err) {
          toast(err.message, 'err');
        }
        break;
      }
      case 'save-cover-meta': {
        try {
          const res = await api('/api/chronicles/' + encodeURIComponent(cState.activeHandle), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cover: cState.draftCover }),
          });
          hydrateDetail(res.detail);
          toast('5 层封面文案已保存', 'ok');
          render();
        } catch (err) {
          toast(err.message, 'err');
        }
        break;
      }
      case 'stylize-avatar': {
        cState.busyAction = 'stylize';
        cState.actionLog = '正在预处理水粉头像并生成最新双图 Prompt…';
        render();
        try {
          const res = await api('/api/chronicles/' + encodeURIComponent(cState.activeHandle) + '/stylize-avatar', { method: 'POST' });
          cState.actionLog = res.log || '完成';
          hydrateDetail(res.detail);
          toast('头像风格化 & 双图 Prompt 已更新', 'ok');
        } catch (err) {
          cState.actionLog = err.message;
          toast(err.message, 'err');
        } finally {
          cState.busyAction = '';
          render();
        }
        break;
      }
      case 'copy-cover-prompt':
        await copyPlain(cState.detail?.coverPrompt || '', 'Gemini 双图锁母版 Prompt');
        break;
      case 'gen-cover': {
        cState.busyAction = 'gen-cover';
        cState.actionLog = '正在连接本机 Chrome 桥接服务向 Gemini 网页版提交双图生图，请耐心等待约 60 秒…';
        render();
        try {
          const res = await api('/api/chronicles/' + encodeURIComponent(cState.activeHandle) + '/gen-cover', { method: 'POST' });
          cState.actionLog = res.log || '生成完成';
          hydrateDetail(res.detail);
          toast('Gemini 网页版 5:2 封面 + OG 卡已自动裁切落盘！', 'ok');
        } catch (err) {
          cState.actionLog = err.message;
          toast('自动生图失败：' + err.message, 'err');
        } finally {
          cState.busyAction = '';
          render();
        }
        break;
      }
      case 'format-profile': {
        try {
          cState.draftProfileRaw = JSON.stringify(JSON.parse(cState.draftProfileRaw), null, 2);
          render();
          toast('JSON 已格式化', 'ok');
        } catch (err) {
          toast('JSON 语法有误：' + err.message, 'err');
        }
        break;
      }
      case 'save-profile':
      case 'save-profile-rebuild': {
        try {
          const res = await api('/api/chronicles/' + encodeURIComponent(cState.activeHandle), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              profileRaw: cState.draftProfileRaw,
              rebuildHtml: act === 'save-profile-rebuild',
            }),
          });
          hydrateDetail(res.detail);
          toast(act === 'save-profile-rebuild' ? 'profile.json 已保存并同步活态 HTML' : 'profile.json 已保存并重新体检', 'ok');
          render();
        } catch (err) {
          toast(err.message, 'err');
        }
        break;
      }
      case 'export-site': {
        cState.busyAction = 'export';
        render();
        try {
          const res = await api('/api/chronicles/export-site', { method: 'POST' });
          cState.exportResult = res;
          toast('合集站点已导出至 ' + res.relDir + '（共 ' + res.exportedCount + ' 期）', 'ok');
        } catch (err) {
          toast(err.message, 'err');
        } finally {
          cState.busyAction = '';
          render();
        }
        break;
      }
      default:
        break;
    }
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-ch-action]');
    if (el) handleAction(el);
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t || !t.id) return;
    if (t.id === 'chSearchInput') {
      cState.query = t.value;
      render();
      const box = document.getElementById('chSearchInput');
      if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
    } else if (t.id === 'chArticleBox') {
      cState.draftArticle = t.value;
    } else if (t.id === 'chProfileBox') {
      cState.draftProfileRaw = t.value;
    } else if (t.id === 'chXUrlInput') {
      cState.draftXUrl = t.value;
    } else if (t.id === 'chCovMain') {
      cState.draftCover.mainTitle = t.value;
    } else if (t.id === 'chCovSubEn') {
      cState.draftCover.subEn = t.value;
    } else if (t.id === 'chCovSubZh') {
      cState.draftCover.subZh = t.value;
    } else if (t.id === 'chCovFooter') {
      cState.draftCover.footerEn = t.value;
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target && e.target.id === 'chStatusSel') {
      cState.draftStatus = e.target.value;
    }
  });

  window.StudioChronicles = {
    init(bridge) {
      host = bridge;
      loadList({ silent: true });
    },
    async enter({ id = '', tab = '' } = {}) {
      await loadList({ silent: cState.loaded });
      if (id) {
        await openDetail(id, tab || 'preview', { syncUrl: false });
      } else {
        cState.mode = 'list';
        cState.activeHandle = '';
        if (host && typeof host.updateTopbar === 'function') {
          host.updateTopbar('<strong>人物传</strong>', cState.summary.total + ' / ' + cState.summary.target + ' 期');
        }
        render();
      }
    },
    openCreateModal,
  };
})();
