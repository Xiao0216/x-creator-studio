/* HushAI Studio · IP 资产库 */
(function () {
  'use strict';

  let host, esc, mount, data, loading, dialog;
  const state = { tab: 'overview', surface: 'light', backdrop: 'grid', tier: '', character: '', edition: '' };
  const editions = { x: 'X 原味版', douyin: '抖音合规版', neutral: '通用版' };
  const surfaces = { light: '浅色', night: '夜景 #0A142E' };
  const actions = [];
  const icons = {
    open: 'M7 17 17 7M7 7h10v10',
    zoom: 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12m5 11 6 6M7 10h6m-3-3v6',
    check: 'M20 11a8 8 0 1 1-3-5m-9 5 4 4L21 5',
    close: 'M6 6l12 12M6 18 18 6',
    download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  };
  const icon = key => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
  const tag = (text, color = '') => `<span class="tag ${color}">${esc(text)}</span>`;
  const dims = item => [item.width, item.height].join(' × ');
  const qaImage = (url, label) => ({ label, url, relPath: url.replace('/ip-assets/', 'assets/ip_hushai/') });

  // Only indices enter markup. SVG and prompt text stay intact for the clipboard.
  function action(fn) {
    return 'data-ip-action="' + (actions.push(fn) - 1) + '"';
  }

  function copy(value, label, cls = 'btn btn-xs', title = label) {
    return `<button type="button" class="${cls}" title="${esc(title)}" ${action(() => host.copyText(value, '已复制 · ' + label))}>${esc(label)}</button>`;
  }

  function download(url, text = '下载 PNG') {
    return url ? `<a class="btn btn-xs" href="${esc(url)}" download>${esc(text)}</a>` : '';
  }

  function inspect(item, label, surface = 'grid') {
    return `<button type="button" class="btn btn-sm" ${action(() => showImage(item, surface))}>${icon('zoom')}${esc(label)}</button>`;
  }

  function preview(item, surface, cls = '') {
    const label = item.label || item.displayName || item.id;
    return `<button type="button" class="ip-preview ${cls}" data-surface="${surface}" aria-label="放大查看 ${esc(label)}"
      ${action(() => showImage(item, surface))}><img loading="lazy" src="${esc(item.url)}" alt="${esc(label)}">
      <span class="ip-zoom">${icon('zoom')}</span></button>`;
  }

  function assetTools(item, surface) {
    return `<div class="ip-actions">${copy(item.relPath, '复制路径')}${download(item.url)}
      <button type="button" class="btn btn-xs" ${action(() => showImage(item, surface))}>放大</button></div>`;
  }

  function showImage(item, surface) {
    const label = item.label || item.displayName || item.id;
    dialog.innerHTML = `<div class="ip-lightbar">
      <div><strong id="ip-image-title">${esc(label)}</strong> <span class="muted small" data-dims></span></div>
      <div class="ip-actions">
        <button type="button" class="btn btn-xs" data-zoom>原尺寸</button>
        <button type="button" class="btn btn-xs" data-path>复制路径</button>
        ${download(item.url, '下载')}
        <button type="button" class="icon-btn" data-close aria-label="关闭预览" autofocus>${icon('close')}</button>
      </div></div>
      <div class="ip-viewport" data-surface="${surface}"><img alt="${esc(label)}"></div>`;
    const img = dialog.querySelector('img');
    const zoom = dialog.querySelector('[data-zoom]');
    const viewport = img.parentElement;
    img.onload = () => {
      dialog.querySelector('[data-dims]').textContent = img.naturalWidth + ' × ' + img.naturalHeight;
    };
    img.onerror = () => { dialog.querySelector('[data-dims]').textContent = '图片加载失败'; };
    img.src = item.url;
    zoom.onclick = img.onclick = () => {
      const enlarged = viewport.classList.toggle('ip-enlarged');
      zoom.textContent = enlarged ? '适应窗口' : '原尺寸';
      viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
      viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
    };
    dialog.querySelector('[data-path]').onclick = async e => {
      const button = e.currentTarget;
      if (await host.copyText(item.relPath, '路径已复制')) button.textContent = '已复制';
      else dialog.close();
    };
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.onclick = e => { if (e.target === dialog || e.target === viewport) dialog.close(); };
    dialog.showModal();
  }

  function qaStatus() {
    const { douyinLint: lint, linkCheck: links } = data.qa;
    const passed = lint?.passed && links?.passed;
    const count = links?.checkedCount;
    const text = count == null || lint?.hitCount == null ? 'QA 报告不可用'
      : `Douyin Lint ${lint.hitCount} 命中 · ${count - links.brokenCount}/${count} 链接有效`;
    return `<span class="status-pill ${passed ? 'green' : 'ip-fail'}"><span class="status-dot"></span>${esc(text)}${passed ? '' : ' · 待检查'}</span>`;
  }

  async function verify(button) {
    button.disabled = true;
    button.textContent = '复检中…';
    try {
      const result = await host.api('/api/ip-brand/verify', { method: 'POST' });
      Object.assign(data.qa, { douyinLint: result.douyinLint, linkCheck: result.linkCheck });
      mount.querySelector('[data-qa]').innerHTML = qaStatus();
      const log = mount.querySelector('[data-logs]');
      log.hidden = result.passed;
      log.textContent = result.logs.join('\n');
      host.toast(result.passed ? 'QA 复检通过' : 'QA 未通过，请查看检查日志', result.passed ? 'ok' : 'error');
    } catch (err) {
      host.toast('复检失败 · ' + err.message, 'error');
    } finally {
      button.disabled = false;
      button.innerHTML = icon('check') + '一键复检 QA';
    }
  }

  function render() {
    const { brand } = data.tokens;
    const tabs = {
      overview: '品牌总览', vectors: 'Logo & 图标', sprites: '精灵动作库 (' + data.sprites.length + ')',
      social: '双版社媒套件', prompts: 'Gemini 扩展 Prompt',
    };
    mount.innerHTML = `<header class="ip-head">
      <div class="ip-name"><img width="52" height="52" src="/ip-assets/logos/hushai_mark.svg" alt="H-Wave">
        <div><h1 class="page-title">${esc(brand.primaryName)}</h1><div class="page-sub">${esc(brand.descriptor)}</div></div>
        <span class="status-pill blue"><img width="16" height="16" src="/ip-assets/icons/cat.svg" alt="">${esc(brand.sidekick.name)} · ${esc(brand.sidekick.description)}</span>
      </div>
      <div class="ip-actions"><div data-qa aria-live="polite">${qaStatus()}</div>
        <button type="button" class="btn btn-sm btn-primary" data-verify>${icon('check')}一键复检 QA</button>
        <a class="btn btn-sm" href="${esc(data.hubUrl)}" target="_blank" rel="noopener">独立全屏打开${icon('open')}</a>
      </div></header>
      <pre class="ip-log" data-logs hidden></pre>
      <nav class="underline-tabs ip-tabs" aria-label="资产分类">${Object.entries(tabs).map(([id, name]) =>
        `<button class="u-tab" type="button" data-ip-tab="${id}">${esc(name)}</button>`).join('')}</nav>
      <div class="stack" data-panel></div>`;
    renderPanel();
  }

  function renderPanel() {
    actions.length = 0;
    mount.querySelectorAll('[data-ip-tab]').forEach(btn => {
      const on = btn.dataset.ipTab === state.tab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    const panels = { overview, vectors, sprites, social, prompts };
    mount.querySelector('[data-panel]').innerHTML = panels[state.tab]();
  }

  function filter(key, label, options) {
    return `<div class="radar-seg" role="group" aria-label="${label}">${Object.entries(options).map(([value, text]) =>
      `<button type="button" data-filter="${key}" data-option="${esc(value)}" class="${state[key] === value ? 'active' : ''}" aria-pressed="${state[key] === value}">${esc(text)}</button>`
    ).join('')}</div>`;
  }

  function palette(tokens) {
    const colors = Object.entries(tokens.colors);
    const { bodyOnWhite, forbiddenBodyOnWhite, whiteOnSky } = tokens.contrast;
    return `<section class="card ip-palette">
      <div class="card-head"><h2 class="card-title">品牌色 <span class="tab-count">${colors.length}</span></h2>
        <span class="xs muted">点击色值或 CSS 复制</span></div>
      <div class="ip-colors">${colors.map(([key, color]) => {
        const hex = /^#[\da-f]{6}$/i.test(color.hex) ? color.hex : '#000000';
        const safe = bodyOnWhite.includes(key), avoid = forbiddenBodyOnWhite.includes(key);
        const variable = 'var(--hush-' + key + ')';
        return `<div class="ip-swatch" title="${esc(color.role + ' · ' + color.contrast)}">
          <div class="ip-color" style="background:${hex}"></div>
          <div><strong>${esc(key)}</strong>${safe ? tag('AA', 'green') : avoid ? tag('限用', 'amber') : ''}</div>
          <div>${copy(hex, hex, 'ip-code', '复制 ' + hex)}${copy(variable, 'CSS', 'ip-code', '复制 ' + variable)}</div></div>`;
      }).join('')}</div>
      <div class="ip-rules xs muted">WCAG 白底正文 ${tag(bodyOnWhite.join(' / ') + ' 可用', 'green')} ${tag(forbiddenBodyOnWhite.join(' / ') + ' 禁用', 'amber')}
      <span>sky 底白字 ≥ ${esc(whiteOnSky.minPx)}px，字重 ≥ ${esc(whiteOnSky.minWeight)}</span></div></section>`;
  }

  function compliance({ editions: { x, douyin }, compliance: rules }) {
    const rows = [['品牌', 'displayName'], ['账号', 'handle'], ['标识', 'glyphType'], ['系列', 'series'], ['人物专栏', 'bioColumn']];
    const disclosure = e => e.aiDisclosure ? '勾选「' + e.aiDisclosureLabel + '」' : '无强制勾选';
    return `<section class="card stack"><h2 class="card-title">双版发布规范</h2>
      <div class="table-wrap"><table class="data"><thead><tr><th>检查项</th><th>X 原味版</th><th>抖音合规版</th></tr></thead>
      <tbody>${rows.map(([title, key]) => `<tr><td>${title}</td><td>${esc(x[key] || '不展示')}</td><td>${esc(douyin[key] || '不展示')}</td></tr>`).join('')}
      <tr><td>AI 声明</td><td>${esc(disclosure(x))}</td><td>${tag(disclosure(douyin), 'amber')}</td></tr></tbody></table></div>
      <div class="ip-rules small"><strong>全局禁用</strong>${rules.globalForbiddenTerms.map(t => tag(t)).join('')}</div>
      <div class="ip-rules small"><strong>抖音追加禁用</strong>${rules.douyinForbiddenTerms.map(t => tag(t)).join('')}${tag(rules.douyinForbiddenRegex, 'amber')}</div>
    </section>`;
  }

  function overview() {
    const { tokens, socialKit, brandBiblePath } = data;
    const { brand } = tokens;
    const board = socialKit.find(s => s.isMasterBoard);
    const cat = data.sprites.find(s => s.group === 'sidekick');
    return `<div class="ip-hero">
      <section class="card ip-board">
        ${board ? preview(board, 'light', 'ip-master') + `<div class="ip-between"><strong>${esc(board.label)}</strong><span class="small muted">${esc(dims(board))}</span>${assetTools(board, 'light')}</div>` : '品牌总览图待同步'}
      </section>
      <div class="stack"><section class="card ip-spec">
        <div class="ip-between"><h2 class="card-title">${esc(brand.primaryName)} + ${esc(brand.sidekick.name)}</h2>
          ${copy(brandBiblePath, '复制规范路径')}</div>
        <div class="ip-between"><div><strong class="ip-slogan">${esc(brand.sloganZh)}</strong>
          <div class="muted small">${esc(brand.shortTag)}</div><div class="faint xs">${esc(brand.sloganEn)}</div></div>
          ${cat ? `<img src="${esc(cat.url)}" alt="${esc(brand.sidekick.name)}">` : ''}</div>
        <div class="ip-rules small">${tag('Cel · 赛璐璐', 'blue')}${tag('Painterly · 手绘封面')}<span class="muted">${esc(brand.studioName)}</span></div>
      </section>${palette(tokens)}</div>
    </div>${compliance(tokens)}`;
  }

  function vectors() {
    const groups = { logos: 'Logo', icons: '品牌图标', fx: '漫画特效' };
    const sheet = qaImage(data.qa.logoSheetUrl, 'Logo 与图标总表');
    return `<div class="ip-between">${filter('surface', '预览底色', { ...surfaces, light: '浅色预览' })}${inspect(sheet, '查看总表')}</div>
      ${Object.entries(groups).map(([key, title]) => `<section class="stack">
        <h2 class="card-title">${title} <span class="tab-count">${data.vectors[key].length}</span></h2>
        <div class="ip-gallery">${data.vectors[key].map(v => `<article class="card ip-tile">
          ${preview({ url: v.svgUrl, relPath: v.svgRelPath, label: v.id }, state.surface, 'ip-vector')}
          <div class="ip-caption"><strong>${esc(v.id)}</strong>
            <div class="ip-actions">${copy(v.svgCode, '复制 SVG')}${download(v.pngUrl)}${copy(v.svgRelPath, '复制路径')}</div>
          </div></article>`).join('')}</div>
      </section>`).join('')}`;
  }

  function spriteCard(s) {
    const flags = [
      tag('Tier ' + s.tier, { A: 'green', B: 'blue', C: 'amber' }[s.tier]),
      tag(s.renderingMode), ...s.bakedFx.map(fx => tag('内嵌 ' + fx, 'amber')),
    ];
    if (s.needsRedraw) flags.push(tag('待重绘', 'red'));
    const cut = Array.isArray(s.cutEdge) ? s.cutEdge : (s.cutEdge ? [s.cutEdge] : []);
    const flushCls = (cut.includes('bottom') ? ' ip-flush' : '') + (cut.includes('right') ? ' ip-flush-right' : '');
    return `<article class="card ip-tile">
      ${preview(s, state.backdrop, 'ip-sprite' + flushCls)}
      <div class="ip-caption">
        <div class="ip-between"><strong>${esc(s.displayName)}</strong><span class="xs muted">上限 ${esc(s.maxDisplayScale)}×</span></div>
        <div class="ip-rules">${flags.join('')}</div>
        <div class="ip-metrics">${esc(s.nativePx.join('×'))} px · faceCX/CY ${esc(s.faceCX)}/${esc(s.faceCY)}</div>
        ${assetTools(s, state.backdrop)}
      </div></article>`;
  }

  function sprites() {
    const { brand } = data.tokens;
    const sheet = qaImage(data.qa.spriteAuditUrl, '精灵质检表');
    const items = data.sprites.filter(s => (!state.tier || s.tier === state.tier)
      && (!state.character || (s.character === 'xiaoyi' || s.group === 'sidekick') === (state.character === 'sidekick')));
    return `<div class="ip-between"><div class="ip-actions">
      ${filter('tier', '精灵等级', { '': '全部', A: 'Tier A', B: 'Tier B', C: 'Tier C' })}
      ${filter('character', '角色', { '': '全部', hero: brand.primaryName, sidekick: brand.sidekick.name })}
      <span class="muted small" aria-live="polite">${items.length} 个动作</span></div>
      ${inspect(sheet, '精灵质检表')}</div>
      <div class="ip-actions">${filter('backdrop', '精灵背景', { ...surfaces, magenta: '品红质检 #FF00FF', grid: '棋盘格' })}</div>
      ${items.length ? `<div class="ip-gallery">${items.map(spriteCard).join('')}</div>`
        : '<div class="empty-state">当前角色在该等级下没有动作</div>'}`;
  }

  function social() {
    const items = data.socialKit.filter(s => !s.isMasterBoard && (!state.edition || s.edition === state.edition));
    const safe = qaImage(data.safeZonePreviewUrl, '安全区质检');
    return `<div class="ip-between">${filter('edition', '社媒版本', { '': '全部', x: editions.x, douyin: editions.douyin })}
      ${inspect(safe, '查看安全区')}</div>
      <div class="ip-gallery ip-social">${items.map(item => `<article class="card ip-tile">
        ${preview(item, 'grid', 'ip-media')}
        <div class="ip-caption"><div class="ip-between"><strong>${esc(item.label)}</strong>${tag(editions[item.edition] || item.edition, item.edition === 'x' ? 'blue' : '')}</div>
          <span class="ip-metrics">${esc(dims(item))} px</span>${assetTools(item, 'grid')}</div></article>`).join('')}
        <article class="card ip-tile">${preview(safe, 'light', 'ip-media')}
          <div class="ip-caption"><div class="ip-between"><strong>安全区质检</strong>${tag('QA', 'green')}</div>
            <span class="small muted">核对横幅裁切与竖屏遮挡区域</span>${assetTools(safe, 'light')}</div>
        </article>
      </div>`;
  }

  function prompts() {
    return data.prompts.map(pack => `<section class="card stack ip-pack">
      <div class="ip-actions">${tag('Pack ' + pack.id, 'blue')}<h2 class="card-title">${esc(pack.title)}</h2>
        <span class="muted small">${esc(pack.subtitle)}</span></div>
      <div class="ip-rules"><span class="muted small">参考图</span>
        ${pack.references.map(ref => copy(ref, ref.split('/').pop(), 'btn btn-xs', '复制 ' + ref)).join('')}</div>
      ${pack.blocks.map(block => `<div class="ip-block">
        <div class="ip-between"><strong>${esc(block.label)}</strong>${copy(block.text, '复制 Prompt', 'btn btn-sm')}</div>
        <pre tabindex="0">${esc(block.text)}</pre></div>`).join('')}
    </section>`).join('');
  }

  function onClick(event) {
    const button = event.target.closest('button');
    if (!button) return;
    const { ipTab, ipAction, filter, option } = button.dataset;
    if (button.hasAttribute('data-verify')) return verify(button);
    if (ipAction !== undefined) return actions[ipAction]();
    if (ipTab) {
      state.tab = ipTab;
      renderPanel();
    } else if (filter) {
      state[filter] = option;
      renderPanel();
      mount.querySelector(`[data-filter="${filter}"][data-option="${option}"]`)?.focus({ preventScroll: true });
    }
  }

  function load() {
    if (!loading) {
      loading = host.api('/api/ip-brand/overview').then(result => {
        const badge = document.getElementById('navIpBrandBadge');
        badge.textContent = String(result.sprites.length);
        badge.style.display = '';
        return result;
      }).finally(() => { loading = null; });
    }
    return loading;
  }

  async function enter() {
    if (!data) mount.innerHTML = '<div class="empty-state">正在读取本地资产…</div>';
    try {
      data = await load();
      render();
    } catch (err) {
      mount.innerHTML = `<div class="empty-state"><strong>暂时无法加载 IP 资产库</strong>${esc(err.message)}
        <button type="button" class="btn btn-sm" ${action(enter)}>重试</button></div>`;
    }
  }

  function init(studio) {
    host = studio;
    esc = host.esc;
    mount = document.getElementById('ipBrandMount');
    mount.addEventListener('click', onClick);
    dialog = document.createElement('dialog');
    dialog.className = 'ip-lightbox';
    dialog.setAttribute('aria-labelledby', 'ip-image-title');
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('close', () => dialog.replaceChildren());
    document.body.append(dialog);
    window.addEventListener('popstate', () => { if (dialog.open) dialog.close(); });
    load().catch(() => {}); // Hydrate the badge, defer rendering until first entry.
  }

  window.IpBrandModule = { init, enter };
})();
