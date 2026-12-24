/**
 * Zero-dependency Markdown -> X Article compatible HTML converter + table extractor.
 * Designed specifically for X Article (Draft.js rich-text editor) clipboard paste compatibility.
 */

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderInline(text) {
  let out = escapeHtml(text);
  // Inline code first (protect content inside backticks)
  const codeTokens = [];
  out = out.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${code}</code>`);
    return `%%CODE_${idx}%%`;
  });
  // Links [label](url)
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    return `<a href="${url}" rel="noopener noreferrer">${label}</a>`;
  });
  // Bold **text**
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic *text*
  out = out.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
  // Strikethrough ~~text~~
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  // Restore code tokens
  out = out.replace(/%%CODE_(\d+)%%/g, (_, idx) => codeTokens[Number(idx)]);
  return out;
}

export function parseFrontmatter(md = '') {
  const normalized = md.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { frontmatter: {}, body: normalized };
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { frontmatter: {}, body: normalized };
  }
  const rawYaml = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5).trimStart();
  const frontmatter = {};
  let currentListKey = null;

  for (const line of rawYaml.split('\n')) {
    const listMatch = line.match(/^\s*-\s+(.*)$/);
    if (listMatch && currentListKey) {
      frontmatter[currentListKey].push(stripQuotes(listMatch[1].trim()));
      continue;
    }
    const kvMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1];
      const val = kvMatch[2].trim();
      if (val === '') {
        frontmatter[key] = [];
        currentListKey = key;
      } else {
        frontmatter[key] = stripQuotes(val);
        currentListKey = null;
      }
    }
  }
  return { frontmatter, body };
}

function stripQuotes(s) {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

/**
 * Safely update article title inside YAML frontmatter and/or the first real ATX H1
 * OUTSIDE fenced code blocks (``` / ~~~). Never corrupts `# comment` inside code blocks!
 */
export function syncMarkdownTitle(rawMd = '', nextTitle = '') {
  const cleanTitle = String(nextTitle || '').trim();
  const normalized = String(rawMd || '').replace(/\r\n/g, '\n');
  if (!cleanTitle) return normalized;

  let fmSection = '';
  let body = normalized;
  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---\n', 4);
    if (endIdx !== -1) {
      const rawYaml = normalized.slice(4, endIdx);
      body = normalized.slice(endIdx + 5);
      const escapedYamlTitle = JSON.stringify(cleanTitle);
      const yamlLines = rawYaml.split('\n');
      let updatedTitle = false;
      const nextYamlLines = yamlLines.map((line) => {
        if (!updatedTitle && /^title\s*:/.test(line)) {
          updatedTitle = true;
          return `title: ${escapedYamlTitle}`;
        }
        return line;
      });
      if (!updatedTitle) {
        nextYamlLines.unshift(`title: ${escapedYamlTitle}`);
      }
      fmSection = `---\n${nextYamlLines.join('\n')}\n---\n`;
    }
  }

  // Walk body lines while tracking fenced code blocks (``` or ~~~)
  const lines = body.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let replacedH1 = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (!inFence) {
      const openM = trimmed.match(/^(`{3,}|~{3,})/);
      if (openM) {
        inFence = true;
        fenceChar = openM[1][0];
        fenceLen = openM[1].length;
        continue;
      }
      if (!replacedH1 && /^#[ \t]+\S/.test(line)) {
        lines[i] = `# ${cleanTitle}`;
        replacedH1 = true;
        break;
      }
    } else {
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(trimmed)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }

  return fmSection + lines.join('\n');
}

/**
 * Extract body text ignoring YAML frontmatter title and leading top-level H1
 * so title-only edits do not falsely invalidate body copy state.
 */
export function normalizeMarkdownBodyForDiff(rawMd = '') {
  const { body } = parseFrontmatter(String(rawMd || ''));
  const lines = body.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let strippedFirstH1 = false;
  const out = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (!inFence) {
      const openM = trimmed.match(/^(`{3,}|~{3,})/);
      if (openM) {
        inFence = true;
        fenceChar = openM[1][0];
        fenceLen = openM[1].length;
        out.push(line);
        continue;
      }
      if (!strippedFirstH1 && /^#[ \t]+\S/.test(line)) {
        strippedFirstH1 = true;
        continue;
      }
    } else {
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(trimmed)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
    out.push(line);
  }
  return out.join('\n').trim();
}

/**
 * Extract Markdown tables from body so they can be rendered as high-DPI PNG cards for X Article.
 */
export function extractTables(markdown = '') {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const tables = [];
  let i = 0;
  let tableIndex = 0;

  while (i < lines.length) {
    if (
      i + 1 < lines.length &&
      lines[i].includes('|') &&
      /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const startLine = i;
      const headerCells = splitTableRow(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      tableIndex++;
      tables.push({
        index: tableIndex,
        startLine,
        endLine: i - 1,
        headers: headerCells,
        rows,
        filename: `table_${String(tableIndex).padStart(2, '0')}.png`,
      });
    } else {
      i++;
    }
  }
  return tables;
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((c) => c.trim());
}

/**
 * Convert Markdown body into:
 * - xHtml: clean HTML tailored for X Article rich-text paste (Draft.js friendly)
 * - previewHtml: visual preview HTML for the workbench (with real image thumbnails & styled cards)
 * - plainText: clean plain text fallback
 * - assetsOrder: ordered list of images/tables to drag into X Article
 * - segments: chunks split around images so users can optionally copy section-by-section
 */
export function convertMarkdownForX(markdown = '', options = {}) {
  const { assetBaseUrl = '' } = options;
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');

  const xBlocks = [];
  const previewBlocks = [];
  const plainBlocks = [];
  const assetsOrder = [];
  const segments = [];
  let currentSegX = [];
  let currentSegPlain = [];
  let segIndex = 1;

  const flushSegment = (triggerAsset = null) => {
    if (currentSegX.length > 0) {
      segments.push({
        index: segIndex++,
        xHtml: currentSegX.join('\n'),
        plainText: currentSegPlain.join('\n\n'),
        followedByAsset: triggerAsset,
      });
      currentSegX = [];
      currentSegPlain = [];
    } else if (triggerAsset && segments.length > 0 && !segments[segments.length - 1].followedByAsset) {
      segments[segments.length - 1].followedByAsset = triggerAsset;
    }
  };

  let i = 0;
  let tableCounter = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (line.trim() === '') {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      previewBlocks.push('<hr/>');
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```([A-Za-z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || 'text';
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const rawCode = codeLines.join('\n');
      const codeHtml = `<pre><code>${escapeHtml(rawCode)}</code></pre>`;
      xBlocks.push(codeHtml);
      currentSegX.push(codeHtml);
      previewBlocks.push(`<div class="code-wrap"><div class="code-lang">${escapeHtml(lang)}</div>${codeHtml}</div>`);
      plainBlocks.push(rawCode);
      currentSegPlain.push(rawCode);
      continue;
    }

    // Standalone image ![alt](path)
    const imgMatch = line.trim().match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      const alt = imgMatch[1] || '实测配图';
      const src = imgMatch[2].trim();
      const assetItem = {
        order: assetsOrder.length + 1,
        type: 'image',
        alt,
        src,
        filename: src.split('/').pop(),
      };
      assetsOrder.push(assetItem);
      const markerText = `【在此插入第 ${assetItem.order} 张配图：${assetItem.filename} — ${alt}】`;
      const xMarker = `<p><strong>${escapeHtml(markerText)}</strong></p>`;
      xBlocks.push(xMarker);
      plainBlocks.push(markerText);
      flushSegment(assetItem);

      const resolvedSrc = src.startsWith('http') ? src : assetBaseUrl ? `${assetBaseUrl}/${src.replace(/^\.?\//, '')}` : src;
      previewBlocks.push(
        `<figure class="asset-slot"><div class="asset-badge">配图 #${assetItem.order} · ${escapeHtml(assetItem.filename)}</div><img src="${escapeHtml(resolvedSrc)}" alt="${escapeHtml(alt)}" onerror="this.style.display='none'"/><figcaption>${escapeHtml(alt)}</figcaption></figure>`
      );
      i++;
      continue;
    }

    // Markdown Table
    if (
      i + 1 < lines.length &&
      line.includes('|') &&
      /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[i + 1])
    ) {
      tableCounter++;
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const pngName = `table_${String(tableCounter).padStart(2, '0')}.png`;
      const assetItem = {
        order: assetsOrder.length + 1,
        type: 'table',
        alt: `对比表格 #${tableCounter}`,
        src: `03_assets/${pngName}`,
        filename: pngName,
      };
      assetsOrder.push(assetItem);
      const markerText = `【在此插入表格配图：${pngName}（X 长文不支持原生表格，已转高清图）】`;
      const xMarker = `<p><strong>${escapeHtml(markerText)}</strong></p>`;
      xBlocks.push(xMarker);
      plainBlocks.push(markerText);
      flushSegment(assetItem);

      const ths = headers.map((h) => `<th>${renderInline(h)}</th>`).join('');
      const trs = rows
        .map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join('')}</tr>`)
        .join('');
      previewBlocks.push(
        `<div class="table-slot"><div class="asset-badge">表格卡片 #${assetItem.order} · ${escapeHtml(pngName)}</div><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`
      );
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2].trim();
      // X Article supports H1 (Section Header) and H2 (Subheader). Map # & ## -> h1, ### -> h2.
      const xTag = level <= 2 ? 'h1' : 'h2';
      const html = `<${xTag}>${renderInline(text)}</${xTag}>`;
      xBlocks.push(html);
      currentSegX.push(html);
      previewBlocks.push(`<h${Math.min(level + 1, 4)}>${renderInline(text)}</h${Math.min(level + 1, 4)}>`);
      plainBlocks.push(text);
      currentSegPlain.push(text);
      i++;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const qText = qLines.join(' ').trim();
      const html = `<blockquote><p>${renderInline(qText)}</p></blockquote>`;
      xBlocks.push(html);
      currentSegX.push(html);
      previewBlocks.push(html);
      plainBlocks.push(`「${qText}」`);
      currentSegPlain.push(`「${qText}」`);
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, '').trim());
        i++;
      }
      const html = `<ul>${items.map((it) => `<li>${renderInline(it)}</li>`).join('')}</ul>`;
      const plain = items.map((it) => `• ${it}`).join('\n');
      xBlocks.push(html);
      currentSegX.push(html);
      previewBlocks.push(html);
      plainBlocks.push(plain);
      currentSegPlain.push(plain);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, '').trim());
        i++;
      }
      const html = `<ol>${items.map((it) => `<li>${renderInline(it)}</li>`).join('')}</ol>`;
      const plain = items.map((it, idx) => `${idx + 1}. ${it}`).join('\n');
      xBlocks.push(html);
      currentSegX.push(html);
      previewBlocks.push(html);
      plainBlocks.push(plain);
      currentSegPlain.push(plain);
      continue;
    }

    // Normal paragraph (group contiguous non-special lines)
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3}\s|```|>\s?|\s*[-*•]\s+|\s*\d+\.\s+|\s*!\[|\s*([-*_])\1{2,}\s*$)/.test(lines[i])
    ) {
      if (
        i + 1 < lines.length &&
        lines[i].includes('|') &&
        /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[i + 1])
      ) {
        break;
      }
      pLines.push(lines[i].trim());
      i++;
    }
    const pText = pLines.join('\n');
    const html = `<p>${pLines.map((l) => renderInline(l)).join('<br/>')}</p>`;
    xBlocks.push(html);
    currentSegX.push(html);
    previewBlocks.push(html);
    plainBlocks.push(pText);
    currentSegPlain.push(pText);
  }

  flushSegment(null);

  return {
    xHtml: xBlocks.join('\n'),
    previewHtml: previewBlocks.join('\n'),
    plainText: plainBlocks.join('\n\n'),
    assetsOrder,
    segments,
  };
}
