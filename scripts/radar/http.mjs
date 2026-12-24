const UA = 'HushAI-TopicRadar/3.0 (+https://github.com/Xiao0216/x-creator-studio)';
const AIHOT_UA = 'aihot-api/2.0.0 aihot-actor/x-creator-studio';
const hosts = new Map();

export function safeUrl(value, base) {
  if (!value || typeof value !== 'string') return '';
  try {
    const url = new URL(value, base);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  return '';
}

export const isX = (host) => /(^|\.)(x\.com|twitter\.com)\.?$/i.test(host);
export function prohibited(host) {
  return (
    isX(host) ||
    /(^|\.)(weibo\.(com|cn)|reddit\.com|redd\.it|newsnow\.busiyi\.world|newsnow\.busiyi\.world\.cn|newsnow\.dev|t\.co)\.?$/i.test(
      host,
    )
  );
}

async function withSlot(host, signal, task) {
  const pool = hosts.get(host) || { busy: 0, queue: [] };
  hosts.set(host, pool);
  if (pool.busy >= 2) {
    await new Promise((resolve, reject) => {
      const abort = () => {
        pool.queue.splice(pool.queue.indexOf(resume), 1);
        reject(signal.reason);
      };
      const resume = () => {
        signal.removeEventListener('abort', abort);
        resolve();
      };
      pool.queue.push(resume);
      signal.addEventListener('abort', abort, { once: true });
    });
  } else pool.busy++;
  try {
    return await task();
  } finally {
    if (pool.queue.length) pool.queue.shift()();
    else if (!--pool.busy) hosts.delete(host);
  }
}

export async function request(input, options = {}) {
  const {
    heavy,
    rss,
    etag,
    lastModified,
    timeoutMs = heavy ? 9000 : 6000,
    maxBytes = (rss || options.openai || /^(?:https?:\/\/)?(?:www\.)?openai\.com\//i.test(input) ? 4 : 2) * 1024 ** 2,
    fetchImpl = fetch,
    oembed = false,
  } = options;
  const signal = AbortSignal.timeout(timeoutMs);
  let href = safeUrl(input);
  for (let hop = 0; hop < 4 && href; hop++) {
    const { hostname, origin, pathname } = new URL(href);
    if (prohibited(hostname) && !(oembed && origin === 'https://publish.twitter.com' && pathname === '/oembed'))
      throw new Error('禁止直连此站点');
    signal.throwIfAborted();
    const result = await withSlot(hostname, signal, async () => {
      const headers = { 'User-Agent': hostname === 'aihot.news' ? AIHOT_UA : UA };
      if (!hop && etag) headers['If-None-Match'] = etag;
      if (!hop && lastModified) headers['If-Modified-Since'] = lastModified;
      const res = await fetchImpl(href, { headers, signal, redirect: 'manual', credentials: 'omit' });
      if (res.status === 304) return { notModified: true };
      if (!res.ok) {
        await res.body?.cancel();
        if ([301, 302, 303, 307, 308].includes(res.status) && !options.noRedirect && !oembed)
          return { redirect: safeUrl(res.headers.get('location'), href) };
        const retry = res.headers.get('retry-after');
        throw Object.assign(new Error('HTTP ' + res.status), {
          retryMs: [566, 567].includes(res.status)
            ? 3600000
            : Number(retry) * 1000 || Date.parse(retry) - Date.now() || 0,
        });
      }
      let size = 0;
      const chunks = [];
      for await (const chunk of res.body || []) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new Error('响应体超出限制');
        chunks.push(chunk);
      }
      return {
        text: Buffer.concat(chunks).toString(),
        etag: res.headers.get('etag'),
        lastModified: res.headers.get('last-modified'),
        minAgeMs: Number(res.headers.get('cache-control')?.match(/s-maxage=(\d+)/i)?.[1] || 0) * 1000,
      };
    });
    if (!('redirect' in result)) return result;
    href = result.redirect;
  }
  throw new Error('无效 URL 或重定向过多');
}

export function iso(value) {
  if (!value || value === '0') return null;
  const date = new Date(
    /^\d{9,10}$/.test(value) ? Number(value) * 1000 : /^\d{13}$/.test(value) ? Number(value) : value,
  );
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function clean(value) {
  return String(value ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#x[\da-f]+|#\d+);/gi, (_, entity) => {
      const n = Number(entity.slice(1).replace(/^x/i, '0x'));
      return (
        { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[entity] ??
        (n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '')
      );
    })
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function attr(tag, key) {
  return clean(tag.match(new RegExp('\\b' + key + '\\s*=\\s*(["\'])([\\s\\S]*?)\\1', 'i'))?.[2]);
}

export function parseFeed(xml, base) {
  const entries = xml.matchAll(/<(?:[\w-]+:)?(item|entry)\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?\1\s*>/gi);
  return Array.from(entries, ([, , block]) => {
    const field = (name) =>
      clean(
        block.match(
          new RegExp('<(?:[\\w-]+:)?' + name + '\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?' + name + '\\s*>', 'i'),
        )?.[1],
      );
    const links = block.match(/<(?:[\w-]+:)?link\b[^>]*>/gi) || [];
    const alt = links.find((l) => attr(l, 'rel') === 'alternate') || links.find((l) => !attr(l, 'rel'));
    return {
      title: field('title'),
      summary: field('description') || field('summary') || field('encoded') || field('content'),
      url: safeUrl(attr(alt || '', 'href') || field('link') || field('guid'), base),
      externalId: field('id') || field('guid'),
      author: field('creator') || field('author'),
      publishedAt: iso(field('pubDate')) || iso(field('published')) || iso(field('date')) || iso(field('updated')),
    };
  }).filter((x) => x.title && x.url);
}
