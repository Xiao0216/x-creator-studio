#!/usr/bin/env node
/**
 * Feishu Studio Sync CLI (v2.1 — Native 6-Column Storyboard Table + Teleprompter Bidirectional Sync)
 *
 * Collaborative Feishu Docx structure (1:1 aligned with《练习资料：分镜设计》):
 *   0. 制作看板（只读 · CLI 自动更新）
 *   1. 分镜设计总表（飞书原生 6 列大表格：口播字幕 | 画面描述 | 花字 | 参考/动效说明 | 后期资料提供 | 负责人/门禁）
 *      - Supports bold section divider rows (e.g. "✅ 一、开头钩子")
 *      - One cue per row with clean spoken copy in Column 1 (tracked via exact cell block_id)
 *   2. 手机录制提词稿（纯净直读版 · 与大表格第 1 列三方 Hash 双向强同步）
 *   3. 审片修改意见表（原生 6 列表格：ID | 状态 | 标签 | 时间码 | 类型 | 问题描述与修复记录）
 *
 * Hardening:
 *   - Handles Feishu Table 9-row creation cap automatically via insert_table_row
 *   - Uses batch_update (chunks of 40) + 429/5xx exponential backoff retry
 *   - 3-way conflict detection across Table Col 1, Teleprompter Section, and Local Snapshot
 *   - Stable sub-numbering (C01a...) for newly inserted lines; orphan warning on deletions
 *
 * Commands:
 *   node scripts/feishu_studio.mjs init --episode EP08_狂飙唇语v2 [--title "..."] [--route A] [--replace-old]
 *   node scripts/feishu_studio.mjs pull --episode EP08_狂飙唇语v2 [--if-changed] [--force-table|--force-script]
 *   node scripts/feishu_studio.mjs push --episode EP08_狂飙唇语v2 [--stage "..."] [--note "..."]
 *   node scripts/feishu_studio.mjs ack  --episode EP08_狂飙唇语v2 --id F01 --status 已修|已验 [--note "..."]
 *   node scripts/feishu_studio.mjs status --episode EP08_狂飙唇语v2
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureEditDiffPreference } from './rsi/inner_loop.mjs';
import { findAnimProject } from './douyin_bridge.mjs';

const FEISHU_BASE = 'https://open.feishu.cn/open-apis';
const STATE_FILE = '.feishu_state.json';

const SEC_BOARD = '0. 制作看板（只读 · CLI 自动更新）';
const SEC_TABLE = '1. 分镜设计总表（逐句 6 列详细表 · 可直接改口播与画面）';
const SEC_SCRIPT = '2. 手机录制提词稿（纯净直读版 · 与分镜表第 1 列双向同步）';
const SEC_FEEDBACK = '3. 审片修改意见表（三态流转：待处理 → 已修 → 已验）';

const STORYBOARD_HEADERS = ['口播字幕', '画面描述', '花字', '参考 / 动效说明', '后期资料提供', '负责人 / 门禁'];
const STORYBOARD_WIDTHS = [270, 230, 140, 250, 230, 120];
const FEEDBACK_HEADERS = ['ID', '状态', '标签', '时间码', '类型', '问题描述与修复记录'];
const FEEDBACK_WIDTHS = [70, 90, 90, 100, 100, 480];

function sha8(text) {
  return crypto.createHash('sha256').update(String(text || '').trim(), 'utf8').digest('hex').slice(0, 8);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadFeishuCredentials() {
  if (process.env.FEISHU_APP_ID && process.env.FEISHU_APP_SECRET) {
    return { appId: process.env.FEISHU_APP_ID, appSecret: process.env.FEISHU_APP_SECRET };
  }
  const candidates = [
    path.join(os.homedir(), '.openclaw-autoclaw', 'openclaw.json'),
    path.join(os.homedir(), '.openclaw', 'openclaw.json'),
    path.join(os.homedir(), '.agents', 'skills', 'feishu-doc-1.2.7', 'config.json'),
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      const acc = data?.channels?.feishu?.accounts?.default;
      if (acc?.appId && acc?.appSecret && String(acc.appId).startsWith('cli_')) {
        return { appId: acc.appId, appSecret: acc.appSecret };
      }
      if (data?.app_id && data?.app_secret && String(data.app_id).startsWith('cli_')) {
        return { appId: data.app_id, appSecret: data.app_secret };
      }
    } catch {
      // ignore
    }
  }
  throw new Error('未找到可用飞书凭证：请设置 FEISHU_APP_ID / FEISHU_APP_SECRET 或检查 ~/.openclaw-autoclaw/openclaw.json');
}

class FeishuClient {
  constructor() {
    const creds = loadFeishuCredentials();
    this.appId = creds.appId;
    this.appSecret = creds.appSecret;
    this.token = null;
    this.tokenExpireAt = 0;
  }

  async getToken() {
    if (this.token && Date.now() < this.tokenExpireAt - 60_000) return this.token;
    const res = await fetch(`${FEISHU_BASE}/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: this.appId, app_secret: this.appSecret }),
    });
    const data = await res.json();
    if (!res.ok || data.code !== 0 || !data.tenant_access_token) {
      throw new Error(`飞书鉴权失败: HTTP ${res.status} code=${data.code} msg=${data.msg}`);
    }
    this.token = data.tenant_access_token;
    this.tokenExpireAt = Date.now() + Number(data.expire || 7200) * 1000;
    return this.token;
  }

  async request(method, apiPath, body = null, attempt = 0) {
    const token = await this.getToken();
    const res = await fetch(`${FEISHU_BASE}${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: body !== null ? JSON.stringify(body) : undefined,
    });

    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await sleep(700 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
      return this.request(method, apiPath, body, attempt + 1);
    }

    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`飞书 API 非 JSON 响应 (${method} ${apiPath}): HTTP ${res.status} ${text.slice(0, 200)}`);
    }
    if ((data.code === 99991400 || data.code === 99991401) && attempt < 5) {
      await sleep(900 * Math.pow(2, attempt));
      return this.request(method, apiPath, body, attempt + 1);
    }
    if (!res.ok || data.code !== 0) {
      throw new Error(`飞书 API 错误 (${method} ${apiPath}): HTTP ${res.status} code=${data.code} msg=${data.msg}`);
    }
    return data.data;
  }

  async createDoc(title) {
    return (await this.request('POST', '/docx/v1/documents', { title })).document;
  }

  async getDocMeta(docId) {
    return (await this.request('GET', `/docx/v1/documents/${docId}`)).document;
  }

  async setPublicEditable(docId) {
    return this.request('PATCH', `/drive/v1/permissions/${docId}/public?type=docx`, {
      external_access_entity: 'open',
      security_entity: 'anyone_can_edit',
      link_share_entity: 'anyone_editable',
    });
  }

  async listAllBlocks(docId) {
    const items = [];
    let pageToken = '';
    while (true) {
      const qs = new URLSearchParams({ page_size: '500', document_revision_id: '-1' });
      if (pageToken) qs.set('page_token', pageToken);
      const d = await this.request('GET', `/docx/v1/documents/${docId}/blocks?${qs.toString()}`);
      if (Array.isArray(d.items)) items.push(...d.items);
      if (!d.has_more || !d.page_token) break;
      pageToken = d.page_token;
    }
    return items;
  }

  async appendChildren(docId, children, parentBlockId = docId) {
    const created = [];
    for (let i = 0; i < children.length; i += 40) {
      const chunk = children.slice(i, i + 40);
      const d = await this.request('POST', `/docx/v1/documents/${docId}/blocks/${parentBlockId}/children`, {
        children: chunk,
      });
      if (Array.isArray(d.children)) created.push(...d.children);
      if (i + 40 < children.length) await sleep(150);
    }
    return created;
  }

  async createNativeTable(docId, totalRows, colWidths) {
    const initRows = Math.min(9, Math.max(1, totalRows));
    const created = await this.appendChildren(docId, [
      {
        block_type: 31,
        table: {
          property: {
            row_size: initRows,
            column_size: colWidths.length,
            column_width: colWidths,
            header_row: true,
          },
        },
      },
    ]);
    const tableBlockId = created[0].block_id;
    for (let r = initRows; r < totalRows; r++) {
      await this.request('PATCH', `/docx/v1/documents/${docId}/blocks/${tableBlockId}?document_revision_id=-1`, {
        insert_table_row: { row_index: -1 },
      });
      if ((r - initRows) % 8 === 7) await sleep(200);
    }
    return tableBlockId;
  }

  async batchUpdateTexts(docId, updates) {
    // updates: [{ blockId, text, bold }]
    const clean = updates.filter((u) => u.blockId && u.text !== undefined);
    for (let i = 0; i < clean.length; i += 35) {
      const chunk = clean.slice(i, i + 35);
      await this.request('PATCH', `/docx/v1/documents/${docId}/blocks/batch_update?document_revision_id=-1`, {
        requests: chunk.map((u) => ({
          block_id: u.blockId,
          update_text_elements: {
            elements: [
              {
                text_run: {
                  content: String(u.text),
                  ...(u.bold ? { text_element_style: { bold: true } } : {}),
                },
              },
            ],
          },
        })),
      });
      if (i + 35 < clean.length) await sleep(180);
    }
  }

  async deleteDoc(docId) {
    return this.request('DELETE', `/drive/v1/files/${docId}?type=docx`);
  }

  async embedImageInCell(docId, cellId, filePath) {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const ext = path.extname(filePath).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const created = await this.appendChildren(docId, [{ block_type: 27, image: {} }], cellId);
    const imgBlockId = created?.[0]?.block_id;
    if (!imgBlockId) return null;

    const buf = fs.readFileSync(filePath);
    const token = await this.getToken();
    let fileToken = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const form = new FormData();
      form.append('file_name', path.basename(filePath));
      form.append('parent_type', 'docx_image');
      form.append('parent_node', imgBlockId);
      form.append('size', String(buf.length));
      form.append('file', new Blob([buf], { type: mime }), path.basename(filePath));
      const res = await fetch(`${FEISHU_BASE}/drive/v1/medias/upload_all`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await sleep(800 * Math.pow(2, attempt));
        continue;
      }
      const data = await res.json();
      if (data.code === 0 && data.data?.file_token) {
        fileToken = data.data.file_token;
        break;
      }
      if ((data.code === 99991400 || data.code === 99991401) && attempt < 3) {
        await sleep(900 * Math.pow(2, attempt));
        continue;
      }
      throw new Error(`上传飞书图片失败 (${path.basename(filePath)}): code=${data.code} msg=${data.msg}`);
    }
    if (!fileToken) return null;
    await this.request('PATCH', `/docx/v1/documents/${docId}/blocks/${imgBlockId}?document_revision_id=-1`, {
      replace_image: { token: fileToken },
    });
    return imgBlockId;
  }
}

function makeHeading2(text) {
  return { block_type: 4, heading2: { elements: [{ text_run: { content: text } }] } };
}

function makeTextBlock(text, bold = false) {
  return {
    block_type: 2,
    text: {
      elements: [{ text_run: { content: text, ...(bold ? { text_element_style: { bold: true } } : {}) } }],
    },
  };
}

function extractBlockText(block) {
  const container =
    block.text ||
    block.heading1 ||
    block.heading2 ||
    block.heading3 ||
    block.bullet ||
    block.ordered ||
    block.quote ||
    block.todo ||
    block.callout;
  if (!container || !Array.isArray(container.elements)) return '';
  return container.elements
    .map((el) => el?.text_run?.content || el?.mention_user?.user_id || el?.equation?.content || '')
    .join('')
    .replace(/\u200b/g, '')
    .trim();
}

function readCellText(blocksById, cellId) {
  const cell = blocksById.get(cellId);
  if (!cell || !Array.isArray(cell.children)) return { text: '', firstTextBlockId: null };
  const parts = [];
  let firstTextBlockId = null;
  for (const kidId of cell.children) {
    const kb = blocksById.get(kidId);
    if (!kb) continue;
    if (!firstTextBlockId && kb.block_type === 2) firstTextBlockId = kidId;
    const t = extractBlockText(kb);
    if (t) parts.push(t);
  }
  return { text: parts.join('\n').trim(), firstTextBlockId };
}

function normalizeModel(raw, projDir) {
  const model = { ...raw };
  model.schemaVersion = 2;
  model.title = model.title || path.basename(projDir);
  model.route = model.route || 'A';
  model.primaryModel = model.primaryModel || 'Gemini 4 Neon High';
  model.deputyModel = model.deputyModel || 'Claude Opus 5.5 High (antigravity)';
  model.stage = model.stage || 'script_draft';
  model.bgm = model.bgm || { source: 'browser_pending', file: '', bpm: null, license: '' };
  model.feedback = Array.isArray(model.feedback) ? model.feedback : [];

  // Ensure every cue has rich per-row storyboard columns (backfill from shots[] if legacy)
  const shotByCue = new Map();
  for (const s of model.shots || []) {
    for (const cid of s.cues || []) shotByCue.set(cid, s);
  }
  model.cues = (model.cues || []).map((c, idx) => {
    const fallbackShot = shotByCue.get(c.id) || {};
    return {
      id: c.id || `C${String(idx + 1).padStart(2, '0')}`,
      section: c.section || fallbackShot.mode || '',
      text: c.text || '',
      visual: c.visual ?? fallbackShot.visual ?? '',
      fancyText: c.fancyText ?? fallbackShot.keywords ?? '',
      reference: c.reference ?? '',
      refImages: Array.isArray(c.refImages) ? c.refImages : [],
      assets: c.assets ?? fallbackShot.assets ?? '',
      assetImages: Array.isArray(c.assetImages) ? c.assetImages : [],
      owner: c.owner ?? 'Gemini 4 Neon',
      sfx: c.sfx ?? fallbackShot.sfx ?? '',
      status: c.status || 'active',
    };
  });
  return model;
}

function readLocalModel(projDir) {
  const syncPath = path.join(projDir, 'script_sync.json');
  if (fs.existsSync(syncPath)) {
    return normalizeModel(JSON.parse(fs.readFileSync(syncPath, 'utf8')), projDir);
  }
  const txtPath = path.join(projDir, '稿子.txt');
  const lines = fs.existsSync(txtPath)
    ? fs
        .readFileSync(txtPath, 'utf8')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith('#'))
    : ['请在这里填写第 1 句开场钩子口播'];
  return normalizeModel(
    {
      cues: lines.map((text, i) => ({
        id: `C${String(i + 1).padStart(2, '0')}`,
        section: '✅ 一、正文',
        text,
        visual: '待填写画面描述',
        fancyText: '',
        reference: '',
        assets: '',
        owner: 'Gemini 4 Neon',
        status: 'active',
      })),
    },
    projDir,
  );
}

function buildTableRowsFromModel(model) {
  // Returns array of rows: { kind: 'header'|'section'|'cue', cueId?, cells: [c0..c5], boldRow? }
  const rows = [{ kind: 'header', cells: STORYBOARD_HEADERS, boldRow: true }];
  let currentSec = '';
  for (const cue of model.cues) {
    if (cue.status === 'deleted') continue;
    const sec = (cue.section || '').trim();
    if (sec && sec !== currentSec) {
      currentSec = sec;
      rows.push({ kind: 'section', sectionTitle: sec, cells: [sec, '', '', '', '', ''], boldRow: true });
    }
    const assetsCell = [cue.assets, cue.sfx ? `音效: ${cue.sfx}` : ''].filter(Boolean).join('\n');
    rows.push({
      kind: 'cue',
      cueId: cue.id,
      cells: [cue.text, cue.visual || '', cue.fancyText || '', cue.reference || '', assetsCell, cue.owner || ''],
      refImages: cue.refImages || [],
      assetImages: cue.assetImages || [],
      boldRow: false,
    });
  }
  return rows;
}

function writeLocalSyncFiles(projDir, model) {
  fs.writeFileSync(path.join(projDir, 'script_sync.json'), JSON.stringify(model, null, 2), 'utf8');
  const activeCues = model.cues.filter((c) => c.status !== 'deleted');
  fs.writeFileSync(path.join(projDir, '稿子.txt'), activeCues.map((c) => c.text).join('\n') + '\n', 'utf8');

  const md = [
    `# 🎬 ${model.title} · 逐句分镜设计表与口播提词稿`,
    '',
    `> **主力模型**：${model.primaryModel} ｜ **副手审查**：${model.deputyModel} ｜ **分镜路线**：路线 ${model.route} ｜ **阶段**：\`${model.stage}\``,
    '',
    '## 一、分镜设计总表（6 列逐句对齐）',
    '',
    '| 句号 | 口播字幕 | 画面描述 | 花字 | 参考 / 动效说明 | 后期资料提供 | 负责人 / 门禁 |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
  ];
  let curSec = '';
  for (const c of activeCues) {
    if (c.section && c.section !== curSec) {
      curSec = c.section;
      md.push(`| **${curSec}** | | | | | | |`);
    }
    const esc = (s) => String(s || '').replace(/\|/g, '｜').replace(/\n/g, '<br>');
    const assetCol = [c.assets, c.sfx ? `音效：${c.sfx}` : ''].filter(Boolean).join('\n');
    md.push(
      `| \`${c.id}\` | ${esc(c.text)} | ${esc(c.visual)} | ${esc(c.fancyText)} | ${esc(c.reference)} | ${esc(assetCol)} | ${esc(c.owner)} |`,
    );
  }
  md.push('', '## 二、手机录制提词稿（纯净直读版）', '');
  curSec = '';
  for (const c of activeCues) {
    if (c.section && c.section !== curSec) {
      curSec = c.section;
      md.push('', `### ${curSec}`);
    }
    md.push(`- \`[${c.id}]\` ${c.text}`);
  }
  md.push('', '## 三、审片修改意见表', '', '| ID | 状态 | 标签 | 时间码 | 类型 | 问题描述与修复记录 |', '| :--- | :--- | :--- | :--- | :--- | :--- |');
  if (model.feedback.length) {
    for (const f of model.feedback) {
      const desc = f.note ? `${f.issue} 【修复：${f.note}】` : f.issue;
      md.push(`| ${f.id} | ${f.status} | ${f.scope} | ${f.timecode} | ${f.category} | ${desc} |`);
    }
  } else {
    md.push('| - | - | - | - | - | *(暂无待处理审片意见)* |');
  }
  md.push('');
  fs.writeFileSync(path.join(projDir, '口播提词稿.md'), md.join('\n'), 'utf8');
}

function formatBoardLine(model, note = '') {
  const activeCount = model.cues.filter((c) => c.status !== 'deleted').length;
  const openFb = model.feedback.filter((f) => f.status === '待处理').length;
  const bgmLabel = model.bgm?.file ? path.basename(model.bgm.file) : model.bgm?.source || '待浏览器选曲';
  return [
    `[BOARD] 阶段=${model.stage}`,
    `路线=${model.route}`,
    `主力=${model.primaryModel}`,
    `副手=${model.deputyModel}`,
    `口播=${activeCount}句`,
    `待修意见=${openFb}条`,
    `BGM=${bgmLabel}`,
    note ? `备注=${note}` : `同步=${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
  ].join(' | ');
}

function loadState(projDir) {
  const p = path.join(projDir, STATE_FILE);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}

function saveState(projDir, state) {
  fs.writeFileSync(path.join(projDir, STATE_FILE), JSON.stringify(state, null, 2), 'utf8');
}

export async function cmdInit({ episode, dir, title, route = 'A', makePublic = true, replaceOld = false }) {
  const projDir = findAnimProject(episode || dir);
  const model = readLocalModel(projDir);
  if (title) model.title = title;
  if (route) model.route = route.toUpperCase();
  writeLocalSyncFiles(projDir, model);

  const client = new FeishuClient();
  const prevState = loadState(projDir);

  const docTitle = `【分镜设计】${path.basename(projDir)} · ${model.title}`;
  const doc = await client.createDoc(docTitle);
  const docId = doc.document_id;
  if (makePublic) await client.setPublicEditable(docId);

  // Section 0: Board
  const boardBlocks = await client.appendChildren(docId, [
    makeHeading2(SEC_BOARD),
    makeTextBlock(formatBoardLine(model, '原生6列分镜大表格初始化'), true),
    makeTextBlock(
      '协作说明：① 可直接在大表格第 1 列「口播字幕」或下方「手机录制提词稿」改台词，执行 dy:feishu-pull 自动双向同步；② 画面/花字/参考/后期资料可直接在大表格里改；③ 审片意见直接填进文末表格，带「全局」标签自动触发 Opus 5.5 复核。',
    ),
    makeHeading2(SEC_TABLE),
  ]);

  // Section 1: Native 6-Column Storyboard Table
  const tableRows = buildTableRowsFromModel(model);
  const sbTableId = await client.createNativeTable(docId, tableRows.length, STORYBOARD_WIDTHS);

  // Section 2: Mobile Teleprompter (pure clean lines)
  const activeCues = model.cues.filter((c) => c.status !== 'deleted');
  const scriptBlocks = await client.appendChildren(docId, [
    makeHeading2(SEC_SCRIPT),
    ...activeCues.map((c) => makeTextBlock(`[${c.id}] ${c.text}`)),
    makeHeading2(SEC_FEEDBACK),
  ]);

  // Section 3: Native 6-Column Feedback Table (header + existing rows + 4 empty rows for quick human input)
  const fbRowsData = [
    FEEDBACK_HEADERS,
    ...model.feedback.map((f) => [
      f.id,
      f.status,
      f.scope,
      f.timecode,
      f.category,
      f.note ? `${f.issue} || 修复:${f.note}` : f.issue,
    ]),
    ...Array.from({ length: 4 }, () => ['', '', '', '', '', '']),
  ];
  const fbTableId = await client.createNativeTable(docId, fbRowsData.length, FEEDBACK_WIDTHS);

  // Fetch all blocks once to map every cell's inner text block_id & batch populate content
  const allBlocks = await client.listAllBlocks(docId);
  const byId = new Map(allBlocks.map((b) => [b.block_id, b]));

  const sbTable = byId.get(sbTableId);
  const fbTable = byId.get(fbTableId);
  const updates = [];
  const rowCellMap = {}; // cueId -> { colBlockIds: [b0..b5], rowIndex }
  const imageJobs = []; // [{ cellId, filePath }]
  const cols = STORYBOARD_WIDTHS.length;

  tableRows.forEach((r, rIdx) => {
    const colBlockIds = [];
    for (let cIdx = 0; cIdx < cols; cIdx++) {
      const cellId = sbTable.table.cells[rIdx * cols + cIdx];
      const { firstTextBlockId } = readCellText(byId, cellId);
      colBlockIds.push(firstTextBlockId);
      const val = r.cells[cIdx] || '';
      if (firstTextBlockId && val) {
        updates.push({ blockId: firstTextBlockId, text: val, bold: Boolean(r.boldRow) });
      }
      if (r.kind === 'cue' && cIdx === 3 && Array.isArray(r.refImages)) {
        for (const fp of r.refImages) imageJobs.push({ cellId, filePath: fp });
      }
      if (r.kind === 'cue' && cIdx === 4 && Array.isArray(r.assetImages)) {
        for (const fp of r.assetImages) imageJobs.push({ cellId, filePath: fp });
      }
    }
    if (r.kind === 'cue' && r.cueId) {
      rowCellMap[r.cueId] = { rowIndex: rIdx, colBlockIds };
    }
  });

  const fbColCount = FEEDBACK_WIDTHS.length;
  const fbRowMap = [];
  fbRowsData.forEach((cells, rIdx) => {
    const colBlockIds = [];
    for (let cIdx = 0; cIdx < fbColCount; cIdx++) {
      const cellId = fbTable.table.cells[rIdx * fbColCount + cIdx];
      const { firstTextBlockId } = readCellText(byId, cellId);
      colBlockIds.push(firstTextBlockId);
      if (firstTextBlockId && cells[cIdx]) {
        updates.push({ blockId: firstTextBlockId, text: cells[cIdx], bold: rIdx === 0 });
      }
    }
    if (rIdx > 0) fbRowMap.push({ rowIndex: rIdx, colBlockIds });
  });

  await client.batchUpdateTexts(docId, updates);
  let embeddedImages = 0;
  for (const job of imageJobs) {
    const okId = await client.embedImageInCell(docId, job.cellId, job.filePath);
    if (okId) embeddedImages++;
    await sleep(160);
  }
  const meta = await client.getDocMeta(docId);

  const state = {
    schemaVersion: 21,
    docId,
    url: `https://feishu.cn/docx/${docId}`,
    title: docTitle,
    revisionId: meta.revision_id,
    syncedAt: new Date().toISOString(),
    boardBlockId: boardBlocks.find((b) => extractBlockText(b).startsWith('[BOARD]'))?.block_id || null,
    storyboardTableId: sbTableId,
    feedbackTableId: fbTableId,
    cueSnapshots: {},
    fbRowMap,
  };

  for (const blk of scriptBlocks) {
    const txt = extractBlockText(blk);
    const m = /^\[(C[0-9A-Za-z_]+)\]\s*(.*)$/.exec(txt);
    if (m) {
      const cid = m[1];
      const cellInfo = rowCellMap[cid] || { colBlockIds: [] };
      state.cueSnapshots[cid] = {
        scriptBlockId: blk.block_id,
        tableColBlockIds: cellInfo.colBlockIds,
        hash: sha8(m[2]),
        text: m[2],
      };
    }
  }

  saveState(projDir, state);

  const workPath = path.join(projDir, '作品.json');
  if (fs.existsSync(workPath)) {
    const w = JSON.parse(fs.readFileSync(workPath, 'utf8'));
    w.feishuDocId = docId;
    w.feishuUrl = state.url;
    w.storyboardRoute = model.route;
    fs.writeFileSync(workPath, JSON.stringify(w, null, 2), 'utf8');
  }

  let deletedOld = null;
  if (replaceOld && prevState?.docId && prevState.docId !== docId) {
    try {
      await client.deleteDoc(prevState.docId);
      deletedOld = prevState.docId;
    } catch {
      deletedOld = `failed:${prevState.docId}`;
    }
  }

  return {
    ok: true,
    docId,
    url: state.url,
    revisionId: state.revisionId,
    storyboardRows: tableRows.length,
    cuesCount: activeCues.length,
    embeddedImages,
    deletedOld,
  };
}

function nextFeedbackId(used) {
  let maxN = 0;
  for (const id of used) {
    const m = /^F(\d+)$/i.exec(id);
    if (m) maxN = Math.max(maxN, Number(m[1]));
  }
  return `F${String(maxN + 1).padStart(2, '0')}`;
}

export async function cmdPull({ episode, dir, ifChanged = false, forceTable = false, forceScript = false }) {
  const projDir = findAnimProject(episode || dir);
  const state = loadState(projDir);
  if (!state?.docId) throw new Error(`未找到 ${STATE_FILE}，请先运行 npm run dy:feishu-init`);

  const client = new FeishuClient();
  const meta = await client.getDocMeta(state.docId);
  if (ifChanged && meta.revision_id === state.revisionId) {
    return { ok: true, changed: false, revisionId: meta.revision_id, url: state.url };
  }

  const allBlocks = await client.listAllBlocks(state.docId);
  const byId = new Map(allBlocks.map((b) => [b.block_id, b]));
  const model = readLocalModel(projDir);

  const updatesToFeishu = [];
  const changes = { modifiedCues: [], tableVisualEdits: [], newFeedback: [], conflicts: [] };

  // 1. Read both Table Col 1 and Section 2 Teleprompter for each cue -> 3-way sync!
  for (const cue of model.cues) {
    if (cue.status === 'deleted') continue;
    const snap = state.cueSnapshots[cue.id];
    if (!snap) continue;

    const tblText = snap.tableColBlockIds?.[0] ? extractBlockText(byId.get(snap.tableColBlockIds[0]) || {}) : cue.text;
    const scrRaw = snap.scriptBlockId ? extractBlockText(byId.get(snap.scriptBlockId) || {}) : `[${cue.id}] ${cue.text}`;
    const scrMatch = /^\[(C[0-9A-Za-z_]+)\]\s*(.*)$/.exec(scrRaw);
    const scrText = scrMatch ? scrMatch[2].trim() : scrRaw.trim();

    const baseHash = snap.hash;
    const tblChanged = sha8(tblText) !== baseHash;
    const scrChanged = sha8(scrText) !== baseHash;

    let finalText = cue.text;
    if (tblChanged && scrChanged && sha8(tblText) !== sha8(scrText) && !forceTable && !forceScript) {
      changes.conflicts.push({ id: cue.id, base: snap.text, table: tblText, script: scrText });
      continue;
    } else if (forceTable || (tblChanged && !scrChanged)) {
      finalText = tblText;
      if (snap.scriptBlockId && scrText !== finalText) {
        updatesToFeishu.push({ blockId: snap.scriptBlockId, text: `[${cue.id}] ${finalText}` });
      }
      if (finalText !== cue.text) changes.modifiedCues.push({ id: cue.id, source: 'table', from: cue.text, to: finalText });
    } else if (forceScript || (scrChanged && !tblChanged)) {
      finalText = scrText;
      if (snap.tableColBlockIds?.[0] && tblText !== finalText) {
        updatesToFeishu.push({ blockId: snap.tableColBlockIds[0], text: finalText });
      }
      if (finalText !== cue.text) changes.modifiedCues.push({ id: cue.id, source: 'script', from: cue.text, to: finalText });
    } else if (tblChanged && scrChanged && sha8(tblText) === sha8(scrText)) {
      finalText = tblText;
      if (finalText !== cue.text) changes.modifiedCues.push({ id: cue.id, source: 'both_equal', from: cue.text, to: finalText });
    }
    cue.text = finalText;
    snap.hash = sha8(finalText);
    snap.text = finalText;

    // Also pull edits from Table Columns 2..6 (visual, fancyText, reference, assets, owner)
    const cIds = snap.tableColBlockIds || [];
    if (cIds.length >= 6) {
      const v1 = extractBlockText(byId.get(cIds[1]) || {});
      const v2 = extractBlockText(byId.get(cIds[2]) || {});
      const v3 = extractBlockText(byId.get(cIds[3]) || {});
      const v4 = extractBlockText(byId.get(cIds[4]) || {});
      const v5 = extractBlockText(byId.get(cIds[5]) || {});
      if (v1 !== cue.visual || v2 !== cue.fancyText || v3 !== cue.reference || v5 !== cue.owner) {
        changes.tableVisualEdits.push(cue.id);
      }
      cue.visual = v1;
      cue.fancyText = v2;
      cue.reference = v3;
      if (v4) {
        const parts = v4.split(/\n音效:\s*/);
        cue.assets = parts[0].trim();
        if (parts[1] !== undefined) cue.sfx = parts[1].trim();
      }
      cue.owner = v5;
    }
  }

  if (changes.conflicts.length > 0) {
    return {
      ok: false,
      error: 'CONFLICT: 分镜大表格第 1 列与手机提词稿同时修改了同一句，已中止（请加 --force-table 或 --force-script 显式裁决）',
      conflicts: changes.conflicts,
    };
  }

  // 2. Read Native Feedback Table rows
  const fbTable = byId.get(state.feedbackTableId);
  const existingIds = new Set(model.feedback.map((f) => f.id));
  const prevFbMap = new Map(model.feedback.map((f) => [f.id, f]));
  const nextFeedback = [];

  if (fbTable?.table?.cells) {
    const fCols = FEEDBACK_WIDTHS.length;
    const totalRows = Math.floor(fbTable.table.cells.length / fCols);
    state.fbRowMap = [];
    for (let r = 1; r < totalRows; r++) {
      const colIds = [];
      const vals = [];
      for (let c = 0; c < fCols; c++) {
        const { text, firstTextBlockId } = readCellText(byId, fbTable.table.cells[r * fCols + c]);
        colIds.push(firstTextBlockId);
        vals.push(text);
      }
      state.fbRowMap.push({ rowIndex: r, colBlockIds: colIds });
      if (!vals.some(Boolean)) continue;

      let [id, status, scope, timecode, category, rawDesc] = vals;
      if (!rawDesc && (vals[0] || vals[1] || vals[2])) {
        // User typed free-form text in col 0
        rawDesc = vals.filter(Boolean).join(' ');
        id = '';
      }
      if (!/^F\d+$/i.test(id)) {
        id = nextFeedbackId(existingIds);
        existingIds.add(id);
        if (colIds[0]) updatesToFeishu.push({ blockId: colIds[0], text: id });
      } else {
        id = id.toUpperCase();
        existingIds.add(id);
      }
      if (!['待处理', '已修', '已验'].includes(status)) {
        status = '待处理';
        if (colIds[1]) updatesToFeishu.push({ blockId: colIds[1], text: status });
      }
      if (!['单点', '全局'].includes(scope)) {
        scope = /全局/.test(rawDesc) ? '全局' : '单点';
        if (colIds[2]) updatesToFeishu.push({ blockId: colIds[2], text: scope });
      }
      if (!timecode) {
        const tm = /\b(\d{1,2}:\d{2}(?:\.\d+)?|全片)\b/.exec(rawDesc);
        timecode = tm ? tm[1] : '全片';
        if (colIds[3]) updatesToFeishu.push({ blockId: colIds[3], text: timecode });
      }
      if (!category) {
        category = /声音|气口|BGM|配乐|音效/.test(rawDesc) ? '声音' : /调色|肤色/.test(rawDesc) ? '调色' : '画面';
        if (colIds[4]) updatesToFeishu.push({ blockId: colIds[4], text: category });
      }
      const [issuePart, notePart] = rawDesc.split('|| 修复:');
      const fbObj = {
        id,
        status,
        scope,
        timecode,
        category,
        issue: (issuePart || '').trim(),
        note: (notePart || '').trim(),
      };
      if (!prevFbMap.has(id)) changes.newFeedback.push(fbObj);
      nextFeedback.push(fbObj);
    }
  }
  model.feedback = nextFeedback;

  if (state.boardBlockId) {
    updatesToFeishu.push({ blockId: state.boardBlockId, text: formatBoardLine(model), bold: true });
  }
  if (updatesToFeishu.length) {
    await client.batchUpdateTexts(state.docId, updatesToFeishu);
  }

  writeLocalSyncFiles(projDir, model);
  // Capture human Feishu cue rewrites into RSI episodes.jsonl (douyin_script_edit)
  for (const mod of changes.modifiedCues) {
    if (!mod?.from || !mod?.to || mod.from === mod.to) continue;
    try {
      captureEditDiffPreference({
        type: 'douyin_script_edit',
        lane: 'douyin',
        itemId: `${model.episode || path.basename(projDir)}:${mod.id}`,
        beforeText: mod.from,
        afterText: mod.to,
        source: `feishu_${mod.source || 'pull'}`,
      });
    } catch {
      // best-effort telemetry
    }
  }
  const latest = await client.getDocMeta(state.docId);
  state.revisionId = latest.revision_id;
  state.syncedAt = new Date().toISOString();
  saveState(projDir, state);

  return {
    ok: true,
    changed: true,
    revisionId: state.revisionId,
    url: state.url,
    summary: {
      modifiedCues: changes.modifiedCues.length,
      tableVisualEdits: changes.tableVisualEdits.length,
      newFeedback: changes.newFeedback.length,
      openFeedback: model.feedback.filter((f) => f.status === '待处理').length,
      globalFeedbackOpen: model.feedback.filter((f) => f.status === '待处理' && f.scope === '全局').length,
    },
    changes,
  };
}

export async function cmdPush({ episode, dir, stage, note }) {
  const projDir = findAnimProject(episode || dir);
  const state = loadState(projDir);
  if (!state?.docId) throw new Error(`未找到 ${STATE_FILE}`);
  const model = readLocalModel(projDir);
  if (stage) model.stage = stage;
  writeLocalSyncFiles(projDir, model);

  const client = new FeishuClient();
  const updates = [];
  if (state.boardBlockId) {
    updates.push({ blockId: state.boardBlockId, text: formatBoardLine(model, note || ''), bold: true });
  }
  for (const cue of model.cues) {
    if (cue.status === 'deleted') continue;
    const snap = state.cueSnapshots[cue.id];
    if (!snap) continue;
    const h = sha8(cue.text);
    if (snap.hash !== h) {
      if (snap.tableColBlockIds?.[0]) updates.push({ blockId: snap.tableColBlockIds[0], text: cue.text });
      if (snap.scriptBlockId) updates.push({ blockId: snap.scriptBlockId, text: `[${cue.id}] ${cue.text}` });
      snap.hash = h;
      snap.text = cue.text;
    }
  }
  if (updates.length) await client.batchUpdateTexts(state.docId, updates);
  const latest = await client.getDocMeta(state.docId);
  state.revisionId = latest.revision_id;
  state.syncedAt = new Date().toISOString();
  saveState(projDir, state);
  return { ok: true, docId: state.docId, url: state.url, patchedBlocks: updates.length, revisionId: state.revisionId };
}

export async function cmdAck({ episode, dir, id, status = '已修', note = '' }) {
  if (!id) throw new Error('请指定 --id F01');
  if (!['待处理', '已修', '已验'].includes(status)) throw new Error(`非法状态 "${status}"`);
  if (status === '已验' && !note) throw new Error('推进到「已验」必须附带 --note 说明前后对比验收结果（Opus Gate D 门禁）');

  const projDir = findAnimProject(episode || dir);
  const state = loadState(projDir);
  if (!state?.docId) throw new Error(`未找到 ${STATE_FILE}`);
  const model = readLocalModel(projDir);
  const idx = model.feedback.findIndex((f) => f.id.toUpperCase() === id.toUpperCase());
  if (idx < 0) throw new Error(`未找到审片意见 ${id}`);

  const target = model.feedback[idx];
  target.status = status;
  if (note) target.note = note;
  writeLocalSyncFiles(projDir, model);

  const client = new FeishuClient();
  const updates = [];
  const row = state.fbRowMap?.[idx];
  if (row?.colBlockIds) {
    updates.push({ blockId: row.colBlockIds[1], text: target.status });
    updates.push({ blockId: row.colBlockIds[5], text: target.note ? `${target.issue} || 修复:${target.note}` : target.issue });
  }
  if (state.boardBlockId) {
    updates.push({ blockId: state.boardBlockId, text: formatBoardLine(model, `${target.id}→${status}`), bold: true });
  }
  if (updates.length) await client.batchUpdateTexts(state.docId, updates);
  const latest = await client.getDocMeta(state.docId);
  state.revisionId = latest.revision_id;
  state.syncedAt = new Date().toISOString();
  saveState(projDir, state);
  return { ok: true, id: target.id, status: target.status, note: target.note, url: state.url };
}

export async function cmdStatus({ episode, dir }) {
  const projDir = findAnimProject(episode || dir);
  const state = loadState(projDir);
  const model = readLocalModel(projDir);
  let remoteRevision = null;
  if (state?.docId) {
    const client = new FeishuClient();
    remoteRevision = (await client.getDocMeta(state.docId)).revision_id;
  }
  return {
    ok: true,
    projDir,
    feishuLinked: Boolean(state?.docId),
    url: state?.url || null,
    localRevision: state?.revisionId || null,
    remoteRevision,
    hasRemoteUpdate: remoteRevision !== null && remoteRevision !== state?.revisionId,
    activeCues: model.cues.filter((c) => c.status !== 'deleted').length,
    feedbackOpen: model.feedback.filter((f) => f.status === '待处理').length,
  };
}

export async function cmdWatch({ episode, dir, interval = 6 }) {
  const projDir = findAnimProject(episode || dir);
  const pollMs = Math.max(3, Number(interval || 6)) * 1000;
  console.log(`[feishu-watch] 启动双向实时同步监听: ${projDir} (每 ${pollMs / 1000}s 检测一次 revision_id)`);
  while (true) {
    try {
      const res = await cmdPull({ dir: projDir, ifChanged: true });
      if (res.ok && res.changed) {
        console.log(
          `[${new Date().toISOString().slice(11, 19)}] ✅ 已同步 (rev=${res.revisionId}): 口播改=${res.summary.modifiedCues}, 画面改=${res.summary.tableVisualEdits}, 新意见=${res.summary.newFeedback}`,
        );
      } else if (res.ok === false) {
        console.error(`[${new Date().toISOString().slice(11, 19)}] ⚠️ ${res.error}`);
      }
    } catch (err) {
      console.error(`[${new Date().toISOString().slice(11, 19)}] ⚠️ 轮询异常:`, err?.message || err);
    }
    await sleep(pollMs);
  }
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[k] = true;
      else {
        out[k] = next;
        i++;
      }
    } else out._.push(a);
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  (async () => {
    try {
      let res;
      if (cmd === 'init') {
        res = await cmdInit({
          episode: args.episode,
          dir: args.dir,
          title: args.title,
          route: args.route || 'A',
          makePublic: !args['no-public'],
          replaceOld: Boolean(args['replace-old']),
        });
      } else if (cmd === 'pull') {
        res = await cmdPull({
          episode: args.episode,
          dir: args.dir,
          ifChanged: Boolean(args['if-changed']),
          forceTable: Boolean(args['force-table']),
          forceScript: Boolean(args['force-script']),
        });
      } else if (cmd === 'push') {
        res = await cmdPush({ episode: args.episode, dir: args.dir, stage: args.stage, note: args.note });
      } else if (cmd === 'ack') {
        res = await cmdAck({ episode: args.episode, dir: args.dir, id: args.id, status: args.status || '已修', note: args.note || '' });
      } else if (cmd === 'status') {
        res = await cmdStatus({ episode: args.episode, dir: args.dir });
      } else if (cmd === 'watch') {
        await cmdWatch({ episode: args.episode, dir: args.dir, interval: args.interval || 6 });
        return;
      } else {
        console.log('Usage: node scripts/feishu_studio.mjs <init|pull|push|ack|status|watch> --episode EPXX [options]');
        process.exit(0);
      }
      console.log(JSON.stringify(res, null, 2));
      if (res && res.ok === false) process.exit(2);
    } catch (err) {
      console.error('❌', err?.message || err);
      process.exit(1);
    }
  })();
}
