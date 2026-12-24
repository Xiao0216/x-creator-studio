import { createHash } from 'node:crypto';
import { STRONG_ENTITIES } from './config.mjs';
import { safeUrl, isX } from './http.mjs';

export const sha1 = (text) => createHash('sha1').update(text).digest('hex');
export const HOUR = 3600000;

export function canonicalize(value) {
  const href = safeUrl(value);
  if (!href) return '';
  const u = new URL(href);
  u.hash = '';
  u.hostname = u.hostname.replace(/^(www|m|mobile)\./, '').replace(/\.$/, '');
  if (isX(u.hostname)) u.hostname = 'x.com';
  for (const key of [...u.searchParams.keys()]) {
    if (
      /^(utm_.*|fbclid|gclid|igshid|mc_[ce]id|ref_src|ref_url|log_pb|spm|si)$/i.test(key) ||
      (u.hostname === 'x.com' && /^(s|t|a)$/i.test(key))
    )
      u.searchParams.delete(key);
  }
  u.searchParams.sort();
  u.pathname = u.pathname.replace(/\/+$/, '');
  return u.href;
}

export function identity(value) {
  const canonicalUrl = canonicalize(value);
  if (!canonicalUrl) return { canonicalUrl };
  const { hostname, pathname } = new URL(canonicalUrl);
  const [, owner, project] = pathname.split('/');
  const pair = owner && project && owner + '/' + project;
  const ids = { canonicalUrl };
  if (hostname === 'x.com') ids.statusId = pathname.match(/\/status(?:es)?\/(\d+)/)?.[1];
  if (hostname === 'github.com' && pair && !/^(orgs|topics|features|settings|collections|users)$/i.test(owner))
    ids.repo = pair.replace(/\.git$/i, '').toLowerCase();
  if (hostname === 'huggingface.co' && pair) {
    if (/^(spaces|datasets)$/.test(owner)) ids.hfId = pathname.split('/').slice(1, 4).join('/');
    else if (
      !/^(blog|docs|posts|learn|organizations|collections|settings|api|models|tasks|pricing|join|chat|papers-trending)$/.test(
        owner,
      )
    )
      ids.hfId = pair;
  }
  return ids;
}

const expressions = new Map();
export function hits(text, words) {
  return words.filter((word) => {
    if (/[\u3400-\u9fff]/.test(word)) return text.includes(word);
    if (!expressions.has(word))
      expressions.set(word, new RegExp('\\b' + word.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&') + '\\b', 'i'));
    return expressions.get(word).test(text);
  });
}

export function entities(text) {
  const normalized = text.normalize('NFKC').replaceAll('圓明園', '圆明园');
  const found = hits(normalized, STRONG_ENTITIES);
  for (const m of normalized.matchAll(/\bGPT[- ]?(\d+(?:\.\d+)*)\b/gi)) found.push('GPT-' + m[1]);
  return [...new Set(found)];
}

function anchors(title) {
  const extra = title.match(/复原|还原|重建|复刻|重现|修复|黎曼猜想|《[^》]+》/gi) || [];
  return new Set(extra.map((x) => (/复原|还原|重建|复刻|重现/.test(x) ? '复原' : x)));
}

function keysFor(item) {
  const { canonicalUrl, repo, statusId, hfId } = item;
  const story = item.storyPublicId || item.extra?.storyPublicId;
  return [
    repo && 'repo:' + repo,
    statusId && 'x:' + statusId,
    hfId && 'hf:' + hfId,
    canonicalUrl,
    story && 'story:' + story,
    item.externalId && item.originGroup + ':' + item.externalId,
  ]
    .filter(Boolean)
    .map(sha1);
}

function related(a, b) {
  if (Math.abs(a.time - b.time) > 72 * HOUR) return false;
  if ((a.repo && b.repo && a.repo !== b.repo) || (a.hfId && b.hfId && a.hfId !== b.hfId)) return false;
  if (a.version && b.version && a.version !== b.version) return false;
  const workA = [...a.extra].find((e) => e.startsWith('《'));
  const workB = [...b.extra].find((e) => e.startsWith('《'));
  if (workA && workB && workA !== workB) return false;
  if (a.item.title === b.item.title) return true;
  const shared = a.strong.filter((e) => b.strong.includes(e));
  if (shared.some((e) => ['圆明园', '卡兹克'].includes(e)) && shared.length > 1) return true;
  if (shared.length && [...a.extra].some((e) => b.extra.has(e))) return true;
  // Distinct proper names (e.g. Claude + Conjectures) are stronger than generic actions.
  const names = [...a.names].filter(
    (t) =>
      b.names.has(t) &&
      !shared.some((s) => s.toLowerCase().includes(t)) &&
      !/^(release|released|models|agents|launch|launches|announces|announced|coding|skills|prompt|prompts|update|updates|version|google|openai|anthropic|github|source|opensource|workflow|using|client)$/.test(
        t,
      ),
  );
  if (names.length && shared.length && a.terms.size + b.terms.size < 80) return true;
  const common = [...a.terms].filter((t) => b.terms.has(t)).length;
  return shared.length > 0 && common >= 3 && common / (a.terms.size + b.terms.size - common) >= 0.35;
}

// Exact keys are indexed first. Only compare titles within a shared strong-entity bucket.
export function clusterItems(items, now = Date.now()) {
  const exact = new Map(),
    buckets = new Map(),
    groups = new Map();
  const rows = items.map((raw) => {
    const ids = identity(raw.canonicalUrl || raw.url);
    const originGroup = raw.sourceId.startsWith('aihot-') ? 'aihot' : raw.originGroup || raw.sourceId;
    const item = { ...raw, ...ids, originGroup };
    const title = item.title.normalize('NFKC').replaceAll('圓明園', '圆明园');
    const strong = entities(title).filter((e) => !['GitHub'].includes(e));
    const terms = new Set();
    for (const m of title.toLowerCase().matchAll(/(?=([\u3400-\u9fff]{2}))|[a-z0-9.-]{3,}/g)) terms.add(m[1] || m[0]);
    const names = new Set((title.match(/\b[A-Z][A-Za-z-]{5,}\b/g) || []).map((x) => x.toLowerCase()));
    return {
      item,
      ...ids,
      keys: keysFor(item),
      strong,
      terms,
      names,
      extra: anchors(title),
      version: strong.find((e) => e.startsWith('GPT-')),
      time: Date.parse(item.publishedAt || item.firstSeenAt) || now,
    };
  });
  const root = (row) => (row.parent ? (row.parent = root(row.parent)) : row);
  const join = (a, b) => {
    if (root(a) !== root(b)) root(b).parent = root(a);
  };
  for (const row of rows) {
    for (const key of row.keys) {
      if (exact.has(key)) join(row, exact.get(key));
      exact.set(key, row);
    }
    for (const entity of row.strong) {
      const bucket = buckets.get(entity) || [];
      for (const peer of bucket) if (related(row, peer)) join(row, peer);
      bucket.push(row);
      buckets.set(entity, bucket);
    }
  }
  for (const row of rows) {
    const key = root(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map((group) => {
    group.sort((a, b) => a.time - b.time || String(a.keys[0]).localeCompare(String(b.keys[0])));
    const aliases = [...new Set(group.flatMap((row) => row.keys))];
    const fingerprint = aliases[0] || sha1(group[0].item.title);
    const members = group.map((row) => row.item);
    const clusterEntities = [...new Set(members.flatMap((m) => entities(m.title)))];
    if (!clusterEntities.length) {
      const repoHit = members.find((m) => m.repo)?.repo;
      const hfHit = members.find((m) => m.hfId)?.hfId;
      if (repoHit) clusterEntities.push(repoHit);
      if (hfHit) clusterEntities.push(hfHit);
      if (!clusterEntities.length) {
        const repTitle = (members[0]?.title || '').normalize('NFKC');
        const quoted = repTitle.match(/[《「]([^》」]{2,18})[》」]/);
        const techName = repTitle.match(
          /\b(?:[A-Z][A-Za-z0-9]*(?:\.js|\.py|-[A-Za-z0-9.]+|[A-Z][a-z0-9]+)|[A-Z]{3,12}(?:-\d+(?:\.\d+)?)?|[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\b/,
        );
        const fallback =
          quoted?.[1] ||
          techName?.[0] ||
          repTitle.replace(/^(?:Show HN|Ask HN|Launch HN|Quoting)\s*[:：]?\s*/i, '').trim().slice(0, 18);
        if (fallback) clusterEntities.push(fallback);
      }
    }
    return { fingerprint, aliases, members, entities: [...new Set(clusterEntities)] };
  });
}
