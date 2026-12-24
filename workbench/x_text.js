/**
 * Unified X text utilities (shared by both Node backend and Browser frontend).
 * - Single source of truth for X weighted character counting (#23)
 * - Precise URL boundary extraction preserving adjacent CJK punctuation/text (#12)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.XText = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const URL_CANDIDATE_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi;
  const TRAILING_PUNCT_RE = /[.,;:!?'"`~，。！？；：、（）【】《》「」『』“”‘’…]+$/;
  const graphemeSegmenter =
    typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter('en', { granularity: 'grapheme' })
      : null;

  function trimUrlBoundary(rawUrl) {
    let url = String(rawUrl || '');
    while (url.length > 0) {
      const m = url.match(TRAILING_PUNCT_RE);
      if (!m) break;
      const tail = m[0];
      // Preserve balanced closing parens/brackets that belong to Wikipedia/Markdown URLs
      const last = url[url.length - 1];
      if (last === ')') {
        const opens = (url.match(/\(/g) || []).length;
        const closes = (url.match(/\)/g) || []).length;
        if (closes <= opens) break;
        url = url.slice(0, -1);
        continue;
      }
      if (last === ']') {
        const opens = (url.match(/\[/g) || []).length;
        const closes = (url.match(/\]/g) || []).length;
        if (closes <= opens) break;
        url = url.slice(0, -1);
        continue;
      }
      url = url.slice(0, url.length - tail.length);
    }
    return url;
  }

  function extractUrls(text) {
    const s = String(text || '');
    const results = [];
    URL_CANDIDATE_RE.lastIndex = 0;
    let m;
    while ((m = URL_CANDIDATE_RE.exec(s)) !== null) {
      const clean = trimUrlBoundary(m[0]);
      if (clean && /^https?:\/\/[^/\s]+\.[^/\s]+/i.test(clean) || /^https?:\/\/localhost(?::\d+)?/i.test(clean) || /^https?:\/\/127\.0\.0\.1(?::\d+)?/i.test(clean)) {
        results.push({ url: clean, start: m.index, end: m.index + clean.length });
      }
    }
    return results;
  }

  function splitLinksToReply(text) {
    const s = String(text || '');
    const found = extractUrls(s);
    if (!found.length) return { mainText: s, replyText: '', extractedUrls: [] };

    // Remove only the exact URL spans from back to front, preserving trailing CJK punctuation & text
    let cleaned = s;
    for (let i = found.length - 1; i >= 0; i--) {
      const { start, end } = found[i];
      const before = cleaned.slice(0, start);
      const after = cleaned.slice(end);
      // Tidy extra space immediately before URL when followed by punctuation or EOL
      const tidyBefore = /[ \t]+$/.test(before) && /^([,.;:!?，。！？；：、\n]|$)/.test(after)
        ? before.replace(/[ \t]+$/, '')
        : before;
      cleaned = tidyBefore + after;
    }
    cleaned = cleaned
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/ +\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const uniqueUrls = [...new Set(found.map((f) => f.url))];
    const replyText = `项目 / 参考链接放 1 楼防主推降权：\n${uniqueUrls.join('\n')}`;
    return { mainText: cleaned, replyText, extractedUrls: uniqueUrls };
  }

  function graphemeWeight(seg) {
    // Any multi-codepoint grapheme cluster (ZWJ emoji family, skin tone, flags, keycaps) = 2
    const cps = [...seg].map((ch) => ch.codePointAt(0));
    if (cps.length > 1) return 2;
    const cp = cps[0];
    if (cp == null) return 0;
    // Standard X v2 twitter-text single-weight Latin/ASCII/Basic ranges
    const isWeight1 =
      (cp >= 0x0000 && cp <= 0x10ff) ||
      (cp >= 0x2000 && cp <= 0x200d) ||
      (cp >= 0x2010 && cp <= 0x201f) ||
      (cp >= 0x2032 && cp <= 0x2037);
    return isWeight1 ? 1 : 2;
  }

  function xWeightedLength(text) {
    const s = String(text || '');
    const found = extractUrls(s);
    let remainder = s;
    for (let i = found.length - 1; i >= 0; i--) {
      remainder = remainder.slice(0, found[i].start) + remainder.slice(found[i].end);
    }
    let weight = found.length * 23;
    if (graphemeSegmenter) {
      for (const { segment } of graphemeSegmenter.segment(remainder)) {
        weight += graphemeWeight(segment);
      }
    } else {
      for (const ch of remainder) {
        weight += graphemeWeight(ch);
      }
    }
    return weight;
  }

  return {
    extractUrls,
    splitLinksToReply,
    xWeightedLength,
  };
});
