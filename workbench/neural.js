/* ==========================================================================
   HushAI Studio · 神经自动化控制台 (workbench/neural.js)
   真实本地自动化流程的可视化神经网络执行引擎：
   - 3 条真实可执行链：人物传全自动流 / X 长文日更流 / 抖音一鱼多吃流
   - 拖拽节点、实时突触电流动画、Dropout 启用/跳过开关、单步点射 & 全链前向传播
   - SSE 毫秒级实时流式 stdout/stderr 终端 + 熔断报错定位 + 执行历史
   ========================================================================== */
(function () {
  'use strict';

  const nState = {
    loaded: false,
    pipelines: [],
    targets: { chronicle: [], post: [], douyin: [] },
    bridgeOnline: false,
    activePipelineId: 'chronicles',
    selectedTarget: '',
    selectedNodeId: '',
    skippedByPipe: {}, // { pipeId: Set<nodeId> }
    nodePosByPipe: {}, // { pipeId: { nodeId: { rx, ry } } }
    activeRun: null,
    history: [],
    rsiState: null,
    genomeDiff: null,
    sse: null,
    rafId: 0,
    pulses: [],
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

  function getPipe() {
    return nState.pipelines.find((p) => p.id === nState.activePipelineId) || nState.pipelines[0] || null;
  }

  function getSkippedSet(pipeId) {
    if (!nState.skippedByPipe[pipeId]) {
      const pipe = nState.pipelines.find((p) => p.id === pipeId);
      const set = new Set();
      if (pipe) {
        pipe.nodes.forEach((n) => { if (n.defaultSkip) set.add(n.id); });
      }
      nState.skippedByPipe[pipeId] = set;
    }
    return nState.skippedByPipe[pipeId];
  }

  function getPosMap(pipe) {
    if (!nState.nodePosByPipe[pipe.id]) {
      nState.nodePosByPipe[pipe.id] = Object.fromEntries(pipe.nodes.map((n) => [n.id, { rx: n.x, ry: n.y }]));
    }
    return nState.nodePosByPipe[pipe.id];
  }

  function getNodeRunState(nodeId) {
    const run = nState.activeRun;
    if (run && run.pipelineId === nState.activePipelineId && run.nodeStates && run.nodeStates[nodeId]) {
      return run.nodeStates[nodeId];
    }
    const skipSet = getSkippedSet(nState.activePipelineId);
    return { status: skipSet.has(nodeId) ? 'skipped' : 'idle', ms: 0, error: '' };
  }

  function isRunningNow() {
    return Boolean(nState.activeRun && nState.activeRun.status === 'running');
  }

  function syncSidebarDot() {
    const dot = document.getElementById('navNeuralDot');
    if (dot) dot.style.display = isRunningNow() ? '' : 'none';
  }

  function ensureTargetForPipe(pipe) {
    if (!pipe) return;
    const list = nState.targets[pipe.targetType] || [];
    if (!list.some((t) => t.id === nState.selectedTarget)) {
      nState.selectedTarget = list[0]?.id || '';
    }
    if (!pipe.nodes.some((n) => n.id === nState.selectedNodeId)) {
      nState.selectedNodeId = pipe.nodes[0]?.id || '';
    }
  }

  function connectSse() {
    if (nState.sse) return;
    try {
      const es = new EventSource('/api/neural/stream');
      nState.sse = es;
      es.addEventListener('run-start', (ev) => {
        const { run } = JSON.parse(ev.data);
        nState.activeRun = run;
        nState.activePipelineId = run.pipelineId;
        nState.selectedTarget = run.target;
        syncSidebarDot();
        render();
      });
      es.addEventListener('node-update', (ev) => {
        const { runId, nodeId, state } = JSON.parse(ev.data);
        if (nState.activeRun && nState.activeRun.id === runId) {
          nState.activeRun.nodeStates[nodeId] = state;
          if (state.status === 'running' || state.status === 'error') {
            nState.selectedNodeId = nodeId;
          }
          updateNodeBadgesFast();
          renderInspectorOnly();
        }
      });
      es.addEventListener('log', (ev) => {
        const { runId, entry } = JSON.parse(ev.data);
        if (nState.activeRun && nState.activeRun.id === runId) {
          nState.activeRun.logs.push(entry);
          appendLogLineDom(entry);
        }
      });
      es.addEventListener('run-end', (ev) => {
        const { run, history } = JSON.parse(ev.data);
        nState.activeRun = run;
        if (history) nState.history = history;
        syncSidebarDot();
        if (run.pipelineId === 'article' || run.pipelineId === 'rsi_backprop' || run.pipelineId === 'chronicles') {
          Promise.all([
            api('/api/rsi/state').catch(() => null),
            api('/api/rsi/genome-diff').catch(() => null),
          ]).then(([st, diff]) => {
            if (st) nState.rsiState = st;
            if (diff) nState.genomeDiff = diff;
            render();
          });
        }
        render();
        if (run.status === 'done') toast('神经流水线执行完成 (' + (run.totalMs / 1000).toFixed(2) + 's)', 'ok');
        else if (run.status === 'awaiting_human') toast('反向传播完成，已停在人工审批门禁，请核对 Diff 后拍板', 'warn');
        else if (run.status === 'error') toast('流水线在异常节点熔断，请查看右侧日志', 'err');
      });
      es.onerror = () => {
        es.close();
        nState.sse = null;
        setTimeout(() => { if (document.getElementById('view-neural')?.classList.contains('active')) connectSse(); }, 3000);
      };
    } catch {}
  }

  async function loadState() {
    const [data, rsiData, diffData] = await Promise.all([
      api('/api/neural/state'),
      api('/api/rsi/state').catch(() => null),
      api('/api/rsi/genome-diff').catch(() => null),
    ]);
    nState.pipelines = data.pipelines || [];
    nState.targets = data.targets || nState.targets;
    nState.bridgeOnline = Boolean(data.bridgeOnline);
    nState.activeRun = data.activeRun || nState.activeRun;
    if (nState.activeRun && nState.activeRun.pipelineId && nState.pipelines.some((p) => p.id === nState.activeRun.pipelineId)) {
      nState.activePipelineId = nState.activeRun.pipelineId;
      if (nState.activeRun.target) nState.selectedTarget = nState.activeRun.target;
    }
    nState.history = data.history || [];
    nState.rsiState = rsiData;
    nState.genomeDiff = diffData;
    nState.loaded = true;
    ensureTargetForPipe(getPipe());
    syncSidebarDot();
    connectSse();
    render();
  }

  function statusTagHtml(st) {
    if (st.status === 'running') return '<span class="np-st running">● RUNNING</span>';
    if (st.status === 'awaiting_human') return '<span class="np-st awaiting_human">⏸ 待审批</span>';
    if (st.status === 'done') return '<span class="np-st done">✓ ' + (st.ms ? (st.ms / 1000).toFixed(1) + 's' : 'DONE') + '</span>';
    if (st.status === 'error') return '<span class="np-st error">✕ ERR</span>';
    if (st.status === 'queued') return '<span class="np-st queued">◷ QUEUE</span>';
    if (st.status === 'skipped') return '<span class="np-st skipped">SKIP</span>';
    return '<span class="np-st idle">READY</span>';
  }

  function appendLogLineDom(entry) {
    const box = document.getElementById('npTermBody');
    if (!box) return;
    const div = document.createElement('div');
    div.className = 'np-log-line ' + (entry.level || 'info');
    div.innerHTML =
      '<span class="np-log-ts">' + esc(entry.ts) + '</span>' +
      (entry.nodeId ? '<span class="np-log-node">[' + esc(entry.nodeId) + ']</span>' : '') +
      '<span class="np-log-txt">' + esc(entry.text) + '</span>';
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  function updateNodeBadgesFast() {
    const layer = document.getElementById('npNodesLayer');
    if (!layer) return;
    layer.querySelectorAll('.np-neuron').forEach((el) => {
      const id = el.dataset.nid;
      const st = getNodeRunState(id);
      el.dataset.status = st.status;
      el.classList.toggle('selected', id === nState.selectedNodeId);
      const badge = el.querySelector('.np-st-slot');
      if (badge) badge.innerHTML = statusTagHtml(st);
    });
  }

  function formatStrategyVer(ver) {
    const m = String(ver || '').match(/(\d+)/);
    return m ? ('v' + Number(m[1])) : 'v1';
  }

  function renderBackpropRsiSummary() {
    const rsi = nState.rsiState;
    if (!rsi || !rsi.genome) {
      return (
        '<div class="np-rsi-box">' +
          '<div class="np-rsi-meta">' +
            '<span class="xs muted">自动复盘与改进建议尚未加载</span>' +
            '<a class="btn btn-xs" href="?view=analytics&amp;tab=rsi" data-np-action="open-rsi">前往 数据 › 进化建议 ↗</a>' +
          '</div>' +
        '</div>'
      );
    }
    const verLabel = formatStrategyVer(rsi.genome.version);
    const attr = rsi.attribution || null;
    const hyps = Array.isArray(rsi.hypotheses) ? rsi.hypotheses : [];
    const pending = hyps.filter((h) => !['promoted', 'canary', 'rejected', 'rolled_back', 'deferred'].includes(h.status));
    const eligible = pending.filter((h) => !h.advisoryOnly && h.evalReport?.canPromote);
    const gEval = rsi.goldenEval || { total: 32, failedCount: 0, passed: true };
    const snaps = Array.isArray(rsi.snapshots) ? rsi.snapshots : [];
    const summaryText = attr
      ? '有效样本 ' + (attr.eligibleTotal || 0) + '/20 篇（总计 ' + (attr.totalCsvRows || 0) + ' 条）' +
        (attr.shadowOnlyMode || (attr.eligibleTotal || 0) < 20 ? ' · 观察期（攒够 20 篇解锁调权）' : ' · 已达调权门槛') +
        ' · 金标自检 ' + (gEval.total - gEval.failedCount) + '/' + gEval.total
      : '尚未运行体检，点击运行节点即可更新数据复盘与改进建议';

    const hitlCards = pending.slice(0, 4).map((h) => {
      const canPromo = Boolean(!h.advisoryOnly && h.evalReport?.canPromote);
      const beforeTxt = typeof h.before === 'object' ? JSON.stringify(h.before) : String(h.before ?? '—');
      const afterTxt = typeof h.after === 'object' ? JSON.stringify(h.after) : String(h.after ?? '—');
      const gatesTxt = h.evalReport ? h.evalReport.passedGates + '/' + h.evalReport.totalGates + ' 门禁' : '待检';
      return (
        '<div class="np-hitl-card">' +
          '<div class="row between wrap" style="gap:6px">' +
            '<span class="mono xs" style="color:#fbbf24">' + esc(h.targetPath || h.id) + '</span>' +
            '<span class="tag ' + (canPromo ? 'green' : 'amber') + '">' + (canPromo ? '可采纳 · ' : '先观察 · ') + esc(gatesTxt) + '</span>' +
          '</div>' +
          '<div class="np-diff-row mono">' +
            '<span class="np-diff-before">' + esc(beforeTxt.slice(0, 48)) + '</span>' +
            '<span>→</span>' +
            '<span class="np-diff-after">' + esc(afterTxt.slice(0, 68)) + '</span>' +
          '</div>' +
          '<div class="xs muted" style="line-height:1.45;margin:4px 0 8px">' + esc(h.rationale || '') + '</div>' +
          '<div class="row wrap" style="gap:6px">' +
            '<button class="btn btn-xs btn-primary" type="button" data-np-action="rsi-decide" data-hid="' + esc(h.id) + '" data-decision="approve"' + (!canPromo ? ' disabled title="样本量未达标，目前仅作观察参考"' : '') + '>✓ 采纳试运行</button>' +
            '<button class="btn btn-xs" type="button" data-np-action="rsi-decide" data-hid="' + esc(h.id) + '" data-decision="defer">暂缓</button>' +
            '<button class="btn btn-xs" type="button" data-np-action="rsi-decide" data-hid="' + esc(h.id) + '" data-decision="reject">拒绝(14天冷静)</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    const timelineHtml = snaps.length
      ? '<div class="np-timeline mono">' +
          '<span class="xs muted">版本快照：</span>' +
          snaps.slice(0, 5).map((s) => '<span class="tag">' + esc(s.version) + '</span>').join('') +
          (snaps.length >= 1
            ? '<button class="btn btn-xs" type="button" data-np-action="rsi-rollback" style="margin-left:auto">↺ 一键恢复上一版</button>'
            : '') +
        '</div>'
      : '';

    return (
      '<div class="np-rsi-box">' +
        '<div class="np-rsi-meta">' +
          '<div class="row wrap" style="gap:6px">' +
            '<span class="tag blue">当前策略 ' + esc(rsi.genome.version) + ' (' + esc(verLabel) + ')</span>' +
            '<span class="tag ' + (pending.length ? (eligible.length ? 'green' : 'amber') : '') + '">待拍板 ' + pending.length + ' 条' + (eligible.length ? '（可采纳 ' + eligible.length + '）' : (pending.length ? '（先观察）' : '')) + '</span>' +
          '</div>' +
          '<a class="btn btn-xs" href="?view=analytics&amp;tab=rsi" data-np-action="open-rsi">完整复盘台 ↗</a>' +
        '</div>' +
        '<div class="xs muted" style="margin-bottom:8px">' + esc(summaryText) + '</div>' +
        (hitlCards ? '<div class="np-hitl-list">' + hitlCards + '</div>' : '<div class="xs muted">当前无待拍板建议。</div>') +
        timelineHtml +
      '</div>'
    );
  }

  function renderInspectorOnly() {
    const box = document.getElementById('npInspector');
    const pipe = getPipe();
    if (!box || !pipe) return;
    const node = pipe.nodes.find((n) => n.id === nState.selectedNodeId) || pipe.nodes[0];
    if (!node) return;
    const st = getNodeRunState(node.id);
    const skipSet = getSkippedSet(pipe.id);
    const isSkipped = skipSet.has(node.id);
    const running = isRunningNow();
    const resolvedCmd = node.cmdPreview.replace(/\{target\}/g, nState.selectedTarget || '<target>');
    const isBackprop = pipe.isBackprop || node.id === 'csv_analyze' || node.id === 'bio_bet_sync';

    box.innerHTML =
      '<div class="row between wrap" style="gap:8px;margin-bottom:8px">' +
        '<div class="row" style="gap:8px">' +
          '<strong style="font-size:15.5px">' + esc(node.title) + '</strong>' +
          '<span class="tag blue mono">' + esc(node.tag) + '</span>' +
          statusTagHtml(st) +
        '</div>' +
        '<label class="np-switch">' +
          '<input type="checkbox" data-np-action="toggle-skip" data-nid="' + esc(node.id) + '"' + (!isSkipped ? ' checked' : '') + (running ? ' disabled' : '') + ' />' +
          '<span>' + (isSkipped ? '已跳过 (Dropout)' : '全链启用') + '</span>' +
        '</label>' +
      '</div>' +
      '<p class="small muted" style="margin:0 0 10px;line-height:1.6">' + esc(node.desc) + '</p>' +
      (node.skipHint ? '<div class="xs muted" style="margin-bottom:10px">💡 ' + esc(node.skipHint) + '</div>' : '') +
      '<div class="np-cmd-box mono">' + esc(resolvedCmd) + '</div>' +
      (isBackprop ? renderBackpropRsiSummary() : '') +
      (st.error ? '<div class="np-err-box">熔断报错：' + esc(st.error) + '</div>' : '') +
      '<div class="row wrap" style="gap:8px;margin-top:12px">' +
        '<button class="btn btn-sm btn-primary" type="button" data-np-action="run-single" data-nid="' + esc(node.id) + '"' + (running ? ' disabled' : '') + '>▶ 单步点射此节点</button>' +
        (isBackprop
          ? '<a class="btn btn-sm" href="?view=analytics&amp;tab=rsi" data-np-action="open-rsi">打开 数据 › 进化建议 ↗</a>'
          : '') +
        (pipe.id === 'chronicles' && nState.selectedTarget
          ? '<a class="btn btn-sm" href="/c/' + encodeURIComponent(nState.selectedTarget) + '/" target="_blank" rel="noopener">预览活态页 ↗</a>'
          : '') +
        (pipe.id === 'chronicles'
          ? '<a class="btn btn-sm" href="/chronicles-hub" target="_blank" rel="noopener">合集总站 ↗</a>'
          : '') +
      '</div>';
  }

  function startCanvasLoop() {
    if (nState.rafId) cancelAnimationFrame(nState.rafId);
    const stage = document.getElementById('npStage');
    const canvas = document.getElementById('npCanvas');
    const layer = document.getElementById('npNodesLayer');
    const pipe = getPipe();
    if (!stage || !canvas || !layer || !pipe) return;

    const ctx = canvas.getContext('2d');
    const posMap = getPosMap(pipe);
    nState.pulses = pipe.edges.map((_, i) => ({ t: (i * 0.23) % 1, speed: 0.0045 + (i % 3) * 0.0012 }));

    let W = 900, H = 410;
    const resize = () => {
      const r = stage.getBoundingClientRect();
      W = Math.max(320, r.width);
      H = r.height || 410;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      layer.querySelectorAll('.np-neuron').forEach((el) => {
        const p = posMap[el.dataset.nid];
        if (!p) return;
        el.style.left = (p.rx * W) + 'px';
        el.style.top = (p.ry * H) + 'px';
      });
    };
    resize();

    // Pointer drag & click selection
    let dragging = null;
    layer.querySelectorAll('.np-neuron').forEach((el) => {
      const nid = el.dataset.nid;
      el.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        dragging = { nid, sx: ev.clientX, sy: ev.clientY, moved: false };
        try { el.setPointerCapture(ev.pointerId); } catch {}
      });
      el.addEventListener('pointermove', (ev) => {
        if (!dragging || dragging.nid !== nid) return;
        if (Math.hypot(ev.clientX - dragging.sx, ev.clientY - dragging.sy) > 4) dragging.moved = true;
        if (!dragging.moved) return;
        const r = stage.getBoundingClientRect();
        posMap[nid].rx = Math.min(0.92, Math.max(0.08, (ev.clientX - r.left) / r.width));
        posMap[nid].ry = Math.min(0.86, Math.max(0.16, (ev.clientY - r.top) / r.height));
        el.style.left = (posMap[nid].rx * W) + 'px';
        el.style.top = (posMap[nid].ry * H) + 'px';
      });
      el.addEventListener('pointerup', () => {
        if (dragging && !dragging.moved) {
          nState.selectedNodeId = nid;
          updateNodeBadgesFast();
          renderInspectorOnly();
        }
        dragging = null;
      });
    });

    const bezier = (p0, cp1, cp2, p3, t) => {
      const u = 1 - t;
      return {
        x: u*u*u*p0.x + 3*u*u*t*cp1.x + 3*u*t*t*cp2.x + t*t*t*p3.x,
        y: u*u*u*p0.y + 3*u*u*t*cp1.y + 3*u*t*t*cp2.y + t*t*t*p3.y,
      };
    };

    const tick = () => {
      if (!document.getElementById('npCanvas')) return;
      ctx.clearRect(0, 0, W, H);
      pipe.edges.forEach((e, idx) => {
        const a = posMap[e.from], b = posMap[e.to];
        if (!a || !b) return;
        const p0 = { x: a.rx * W, y: a.ry * H };
        const p3 = { x: b.rx * W, y: b.ry * H };
        const dx = (p3.x - p0.x) * 0.52;
        const cp1 = { x: p0.x + dx, y: p0.y };
        const cp2 = { x: p3.x - dx, y: p3.y };

        const stA = getNodeRunState(e.from).status;
        const stB = getNodeRunState(e.to).status;
        const isSkipped = stA === 'skipped' || stB === 'skipped';
        const isLive = stA === 'running' || stB === 'running';
        const isAwait = stA === 'awaiting_human' || stB === 'awaiting_human';
        const isDone = stA === 'done' && (stB === 'done' || stB === 'running' || stB === 'queued' || stB === 'awaiting_human');
        const isErr = stA === 'error' || stB === 'error';
        const isFocus = e.from === nState.selectedNodeId || e.to === nState.selectedNodeId;
        const isBackpropEdge = Boolean(pipe.isBackprop || e.reverse);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, p3.x, p3.y);
        if (isSkipped) ctx.setLineDash([4, 5]);
        else if (isBackpropEdge) ctx.setLineDash([6, 4]);
        ctx.lineWidth = isLive || isAwait ? 2.6 : isFocus || isDone ? 2 : 1.35;
        ctx.strokeStyle = isErr
          ? 'rgba(240, 120, 120, 0.85)'
          : isAwait
            ? 'rgba(244, 114, 182, 0.92)'
            : isLive
              ? isBackpropEdge ? 'rgba(251, 191, 36, 0.95)' : 'rgba(56, 189, 248, 0.92)'
              : isDone
                ? isBackpropEdge ? 'rgba(245, 158, 11, 0.78)' : 'rgba(52, 211, 153, 0.72)'
                : isSkipped
                  ? 'rgba(148, 163, 184, 0.18)'
                  : isBackpropEdge
                    ? 'rgba(251, 191, 36, 0.42)'
                    : isFocus
                      ? 'rgba(96, 165, 250, 0.75)'
                      : 'rgba(148, 184, 255, 0.25)';
        ctx.stroke();
        ctx.restore();

        if (!isSkipped) {
          const pl = nState.pulses[idx];
          pl.t = (pl.t + (isLive ? pl.speed * 3.4 : isDone || isFocus || isAwait ? pl.speed * 1.4 : pl.speed * 0.6)) % 1;
          const pt = bezier(p0, cp1, cp2, p3, pl.t);
          ctx.save();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, isLive || isAwait ? 4.8 : 3.4, 0, Math.PI * 2);
          ctx.fillStyle = isErr ? '#f87171' : isAwait ? '#f472b6' : isBackpropEdge ? '#fbbf24' : isDone ? '#34d399' : '#38bdf8';
          ctx.shadowColor = isErr ? '#ef4444' : isAwait ? '#ec4899' : isBackpropEdge ? '#f59e0b' : isDone ? '#10b981' : '#38bdf8';
          ctx.shadowBlur = isLive || isAwait ? 14 : 8;
          ctx.fill();
          ctx.restore();
        }
      });
      nState.rafId = requestAnimationFrame(tick);
    };
    nState.rafId = requestAnimationFrame(tick);
  }

  function render() {
    const mount = document.getElementById('neuralMount');
    if (!mount) return;
    const pipe = getPipe();
    if (!pipe) {
      mount.innerHTML = '<div class="empty-state" style="padding:48px">正在唤醒神经自动化中枢…</div>';
      return;
    }
    ensureTargetForPipe(pipe);
    const running = isRunningNow();
    const targetList = nState.targets[pipe.targetType] || [];
    const logs = (nState.activeRun && nState.activeRun.logs) || [];

    const pipeTabs = nState.pipelines
      .map(
        (p) =>
          '<button type="button" class="ch-pill-btn' + (p.id === pipe.id ? ' active' : '') + '" data-np-action="select-pipe" data-pid="' + esc(p.id) + '"' + (running ? ' disabled' : '') + '>' + esc(p.name) + '</button>'
      )
      .join('');

    const targetOpts = targetList
      .map((t) => '<option value="' + esc(t.id) + '"' + (t.id === nState.selectedTarget ? ' selected' : '') + '>' + esc(t.label) + '</option>')
      .join('');

    const nodesHtml = pipe.nodes
      .map((n) => {
        const st = getNodeRunState(n.id);
        return (
          '<button type="button" class="np-neuron' + (n.id === nState.selectedNodeId ? ' selected' : '') + '" data-nid="' + esc(n.id) + '" data-status="' + esc(st.status) + '">' +
            '<div class="np-n-top">' +
              '<span class="mono np-n-tag">' + esc(n.tag) + '</span>' +
              '<span class="np-st-slot">' + statusTagHtml(st) + '</span>' +
            '</div>' +
            '<div class="np-n-title">' + esc(n.title) + '</div>' +
            '<div class="np-n-cmd mono">' + esc(n.id) + '</div>' +
          '</button>'
        );
      })
      .join('');

    const histHtml = nState.history.length
      ? nState.history
          .slice(0, 6)
          .map(
            (h) =>
              '<span class="np-hist-chip ' + esc(h.status) + '">' +
                (h.status === 'done' ? '✓ ' : h.status === 'error' ? '✕ ' : '⏹ ') +
                esc(h.pipelineName) + ' · ' + esc(h.target) + ' (' + (h.totalMs / 1000).toFixed(1) + 's)' +
              '</span>'
          )
          .join('')
      : '<span class="xs muted">尚无本次会话执行记录</span>';

    const rsiPill = nState.rsiState?.genome
      ? '<span class="tag amber mono">RSI ' +
        esc(nState.rsiState.genome.version) +
        ' · ' +
        esc((nState.rsiState.attribution?.eligibleTotal ?? 0) + '/20 ' + (nState.rsiState.attribution?.shadowOnlyMode === false ? '已解锁' : '观察期')) +
        ' · 金标 ' +
        esc(((nState.rsiState.goldenEval?.total || 0) - (nState.rsiState.goldenEval?.failedCount || 0)) + '/' + (nState.rsiState.goldenEval?.total || 0)) +
        '</span>'
      : '';

    const layerHeaders = pipe.isBackprop
      ? '<span>L0 · 真数据回收</span><span>L1 · 归因与离线回放</span><span>L2 · 32项金标体检</span><span>L3 · 人工审批门禁</span>'
      : '<span>L0 · 输入/校验</span><span>L1 · 预处理/构建</span><span>L2 · 渲染/编译</span><span>L3 · 打包/归因</span>';

    mount.innerHTML =
      '<div class="np-wrap">' +
        '<section class="card np-bar">' +
          '<div class="np-bar-left">' +
            '<div class="row" style="gap:8px;flex-wrap:wrap">' +
              '<span class="tag blue mono">NEURAL AUTOMATION ENGINE</span>' +
              '<span class="tag ' + (running ? 'amber' : 'green') + '">' + (running ? '● 串行执行中' : '● 单飞安全锁就绪') + '</span>' +
              '<span class="tag ' + (nState.bridgeOnline ? 'green' : '') + '">' + (nState.bridgeOnline ? 'Chrome 桥接在线' : 'Chrome 桥接未连') + '</span>' +
              rsiPill +
            '</div>' +
            '<div class="row wrap" style="gap:10px;margin-top:8px">' +
              '<div class="ch-pills">' + pipeTabs + '</div>' +
              '<select id="npTargetSel" class="ch-mini-select" style="min-width:220px"' + (running ? ' disabled' : '') + '>' + targetOpts + '</select>' +
            '</div>' +
            '<div class="xs muted" style="margin-top:6px">' + esc(pipe.subtitle) + '</div>' +
          '</div>' +
          '<div class="row wrap" style="gap:8px">' +
            (running
              ? '<button class="btn np-stop-btn" type="button" data-np-action="stop-run">■ 紧急熔断停止</button>'
              : '<button class="btn btn-primary" type="button" data-np-action="run-chain">' + (pipe.isBackprop ? '⚡ 运行反向传播体检' : '⚡ 执行整条神经链') + '</button>') +
            '<button class="btn" type="button" data-np-action="reset-view"' + (running ? ' disabled' : '') + '>↺ 重置状态</button>' +
          '</div>' +
        '</section>' +

        '<section class="np-stage' + (pipe.isBackprop ? ' is-backprop' : '') + '" id="npStage">' +
          '<div class="np-grid-bg"></div>' +
          '<div class="np-layers mono">' + layerHeaders + '</div>' +
          '<canvas id="npCanvas"></canvas>' +
          '<div class="np-nodes-layer" id="npNodesLayer">' + nodesHtml + '</div>' +
          '<div class="np-stage-foot mono"><span>点击神经元单步运行或开关 Dropout · 拖拽节点可微调拓扑</span><span>严格串行执行 · 绝不并行双渲染</span></div>' +
        '</section>' +

        '<section class="np-bottom">' +
          '<div class="card np-panel" id="npInspector"></div>' +
          '<div class="card np-panel np-term-card">' +
            '<div class="row between" style="margin-bottom:8px">' +
              '<strong class="mono" style="font-size:13px">LIVE EXECUTION STREAM</strong>' +
              '<button class="btn btn-xs" type="button" data-np-action="clear-logs">清空日志</button>' +
            '</div>' +
            '<div class="np-term-body mono" id="npTermBody">' +
              (logs.length
                ? logs
                    .map(
                      (l) =>
                        '<div class="np-log-line ' + esc(l.level || 'info') + '">' +
                          '<span class="np-log-ts">' + esc(l.ts) + '</span>' +
                          (l.nodeId ? '<span class="np-log-node">[' + esc(l.nodeId) + ']</span>' : '') +
                          '<span class="np-log-txt">' + esc(l.text) + '</span>' +
                        '</div>'
                    )
                    .join('')
                : '<div class="np-log-empty">点击「⚡ 执行整条神经链」或选中任意神经元「▶ 单步点射」，真实本地脚本输出将在此实时流式滚动…</div>') +
            '</div>' +
            '<div class="np-hist-bar">' + histHtml + '</div>' +
          '</div>' +
        '</section>' +
      '</div>';

    renderInspectorOnly();
    const term = document.getElementById('npTermBody');
    if (term) term.scrollTop = term.scrollHeight;
    requestAnimationFrame(startCanvasLoop);
  }

  async function runPipeline(singleNodeId) {
    const pipe = getPipe();
    if (!pipe) return;
    const skipIds = Array.from(getSkippedSet(pipe.id));
    try {
      await api('/api/neural/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pipelineId: pipe.id,
          target: nState.selectedTarget,
          nodeIds: singleNodeId ? [singleNodeId] : null,
          skipIds: singleNodeId ? [] : skipIds,
        }),
      });
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-np-action]');
    if (!el) return;
    const act = el.dataset.npAction;
    if (act === 'select-pipe') {
      nState.activePipelineId = el.dataset.pid;
      ensureTargetForPipe(getPipe());
      render();
    } else if (act === 'run-chain') {
      await runPipeline(null);
    } else if (act === 'run-single') {
      await runPipeline(el.dataset.nid);
    } else if (act === 'stop-run') {
      await api('/api/neural/stop', { method: 'POST' });
      toast('已发送熔断停止信号', 'warn');
    } else if (act === 'reset-view') {
      if (!isRunningNow()) {
        nState.activeRun = null;
        render();
      }
    } else if (act === 'clear-logs') {
      if (nState.activeRun) nState.activeRun.logs = [];
      const box = document.getElementById('npTermBody');
      if (box) box.innerHTML = '<div class="np-log-empty">日志已清空</div>';
    } else if (act === 'open-rsi') {
      e.preventDefault();
      if (host && typeof host.openAnalyticsRsi === 'function') {
        host.openAnalyticsRsi();
      } else {
        window.location.href = '?view=analytics&tab=rsi';
      }
    } else if (act === 'rsi-decide') {
      const hid = el.dataset.hid;
      const decision = el.dataset.decision;
      if (!hid || !decision) return;
      try {
        const res = await fetch('/api/rsi/hypotheses/' + encodeURIComponent(hid) + '/decide', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-HushAI-Confirm': '1' },
          body: JSON.stringify({ decision }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('决策失败 ' + res.status));
        toast(decision === 'approve' ? '已采纳并进入灰度试运行' : decision === 'reject' ? '已拒绝（进入 14 天冷静期）' : '已暂缓', 'ok');
        const [st, diff] = await Promise.all([api('/api/rsi/state').catch(() => null), api('/api/rsi/genome-diff').catch(() => null)]);
        if (st) nState.rsiState = st;
        if (diff) nState.genomeDiff = diff;
        render();
      } catch (err) {
        toast(err.message, 'err');
      }
    } else if (act === 'rsi-rollback') {
      if (!window.confirm('确认一键恢复到上一个已保存的策略快照？')) return;
      try {
        const res = await fetch('/api/rsi/rollback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-HushAI-Confirm': '1' },
          body: JSON.stringify({ reason: 'neural-canvas-rollback' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('回滚失败 ' + res.status));
        toast('已恢复至 ' + (data.toVersion || '上一版'), 'ok');
        const [st, diff] = await Promise.all([api('/api/rsi/state').catch(() => null), api('/api/rsi/genome-diff').catch(() => null)]);
        if (st) nState.rsiState = st;
        if (diff) nState.genomeDiff = diff;
        render();
      } catch (err) {
        toast(err.message, 'err');
      }
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'npTargetSel') {
      nState.selectedTarget = t.value;
      renderInspectorOnly();
    } else if (t.dataset && t.dataset.npAction === 'toggle-skip') {
      const set = getSkippedSet(nState.activePipelineId);
      const nid = t.dataset.nid;
      if (t.checked) set.delete(nid);
      else set.add(nid);
      updateNodeBadgesFast();
      renderInspectorOnly();
    }
  });

  window.StudioNeural = {
    init(bridge) {
      host = bridge;
    },
    async enter() {
      if (host && typeof host.updateTopbar === 'function') {
        host.updateTopbar('<strong>神经流水线</strong>', '本地自动化执行中枢');
      }
      await loadState();
    },
  };
})();
