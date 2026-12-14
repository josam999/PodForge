/**
 * PodForge edge worker
 * One small server in front of the open podcast and radio sources so the app
 * gets one fast, cached, CORS-friendly API instead of talking to three
 * different providers from the phone.
 *
 * Routes:
 *   GET /api/health
 *   GET /api/search?q=..&limit=20&cc=us      podcasts (iTunes search)
 *   GET /api/top?cc=us&limit=24              top podcasts (Apple charts)
 *   GET /api/lookup?id=..                    podcast feed url by collection id
 *   GET /api/feed?u=..                       podcast RSS -> JSON episodes
 *   GET /api/radio?q=..&country=..&limit=30  radio stations (Radio Browser)
 *   GET /api/audio?u=..                      audio proxy (Range passthrough)
 */

const VERSION = 'podforge-3';
const UA = 'PodForge/1.0 (+https://josam999.github.io/PodForge/)';
const RB = 'https://de1.api.radio-browser.info';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type, If-None-Match, Authorization, X-PodForge-Gate',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-PodForge-Cache',
};

function withCors(res) {
  for (const k of Object.keys(CORS)) res.headers.set(k, CORS[k]);
  res.headers.set('X-PodForge-Version', VERSION);
  return res;
}

/* ---- the shared guards -------------------------------------------------
   Cloudflare reuses one isolate across requests in a colo, so a module-level
   Map carries the short windows. The long ones (signups per address, failed
   logins per address) live in KV so they survive a cold start. */
const RL = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  if (RL.size > 4000) for (const [k, v] of RL) if (now - v.t > windowMs) RL.delete(k);
  const rec = RL.get(key);
  if (!rec || now - rec.t > windowMs) {
    RL.set(key, { n: 1, t: now });
    return { ok: true, retry: 0 };
  }
  rec.n += 1;
  if (rec.n > limit) return { ok: false, retry: Math.ceil((rec.t + windowMs - now) / 1000) };
  return { ok: true, retry: 0 };
}

const clientIp = (request) =>
  request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';

/* the feed and audio proxies only answer requests that come from the app */
const APP_HOSTS = new Set(['josam999.github.io', 'localhost', '127.0.0.1', '[::1]']);
function appAsks(request) {
  const raw = request.headers.get('Origin') || request.headers.get('Referer') || '';
  if (!raw) return true;
  try {
    return APP_HOSTS.has(new URL(raw).hostname);
  } catch {
    return false;
  }
}

function tooMany(retry) {
  const res = json({ error: 'slow', retry }, 0, 429);
  res.headers.set('Retry-After', String(retry || 60));
  return res;
}

function json(data, ttl = 0, status = 200) {
  const res = new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': ttl ? `public, max-age=${ttl}` : 'no-store' },
  });
  return withCors(res);
}

async function fetchWithTimeout(url, opts = {}, ms = 9000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, ms) {
  const res = await fetchWithTimeout(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } }, ms);
  if (!res.ok) throw new Error('upstream ' + res.status);
  return res.json();
}

/* a feed that streams forever is not a feed: refuse anything past 8 MB */
const MAX_TEXT = 8 * 1024 * 1024;
async function readCapped(res, max = MAX_TEXT) {
  const len = Number(res.headers.get('Content-Length') || 0);
  if (len > max) throw new Error('upstream too large');
  const text = await res.text();
  if (text.length > max) throw new Error('upstream too large');
  return text;
}

/** Serve from the edge cache, otherwise run producer() and store the result. */
async function cached(req, ctx, ttl, producer) {
  const cache = caches.default;
  // the version is part of the key, so a deploy never serves entries built by
  // the previous code
  const keyUrl = new URL(req.url);
  keyUrl.searchParams.set('__v', VERSION);
  const key = new Request(keyUrl.toString(), { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) {
    const res = new Response(hit.body, hit);
    res.headers.set('X-PodForge-Cache', 'HIT');
    return withCors(res);
  }
  let res;
  try {
    res = await producer();
  } catch (err) {
    return json({ error: 'upstream', detail: String((err && err.message) || err) }, 0, 502);
  }
  if (!res || !res.ok) return res || json({ error: 'upstream' }, 0, 502);
  if (ttl > 0) {
    const store = res.clone();
    store.headers.set('Cache-Control', `public, max-age=${ttl}`);
    ctx.waitUntil(cache.put(key, store));
  }
  const out = new Response(res.body, res);
  out.headers.set('X-PodForge-Cache', 'MISS');
  return withCors(out);
}

/* ------------------------------------------------------------------ *
 * XML helpers (no DOMParser in workers)
 * ------------------------------------------------------------------ */

function decodeXml(input) {
  return String(input == null ? '' : input)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function safeChar(code) {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

function stripTags(input) {
  return decodeXml(String(input == null ? '' : input).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function tagText(xml, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
  const m = xml.match(re);
  return m ? m[1] : '';
}

function tagAttr(xml, name, attr) {
  const re = new RegExp(`<${name}\\b[^>]*?\\b${attr}\\s*=\\s*["']([^"']*)["'][^>]*>`, 'i');
  const m = xml.match(re);
  return m ? decodeXml(m[1]).trim() : '';
}

function parseDuration(raw) {
  const text = String(raw || '').trim();
  if (!text) return 0;
  if (/^\d+$/.test(text)) return parseInt(text, 10);
  const parts = text.split(':').map((p) => parseInt(p, 10) || 0);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function isoDate(raw) {
  const t = Date.parse(String(raw || '').trim());
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Parse a podcast RSS document into the shape the app renders. */
function parseFeed(xml) {
  const channel = (xml.match(/<channel(?:\s[^>]*)?>([\s\S]*)<\/channel>/i) || [, xml])[1];
  const head = channel.split(/<item(?:\s[^>]*)?>/i)[0];
  const image =
    tagAttr(head, 'itunes:image', 'href') ||
    tagText(head, 'image') && decodeXml((tagText(head, 'image').match(/<url>([\s\S]*?)<\/url>/i) || [, ''])[1]) ||
    '';
  const episodes = [];
  const chunks = channel.split(/<item(?:\s[^>]*)?>/i).slice(1);
  for (const chunk of chunks) {
    const item = chunk.split(/<\/item>/i)[0];
    const audio = tagAttr(item, 'enclosure', 'url');
    if (!audio) continue;
    const id = stripTags(tagText(item, 'guid')) || audio;
    episodes.push({
      id,
      title: stripTags(tagText(item, 'title')) || 'حلقة',
      audio,
      type: tagAttr(item, 'enclosure', 'type') || '',
      bytes: parseInt(tagAttr(item, 'enclosure', 'length'), 10) || 0,
      date: isoDate(tagText(item, 'pubDate')),
      duration: parseDuration(tagText(item, 'itunes:duration')),
      image: tagAttr(item, 'itunes:image', 'href') || '',
      summary: stripTags(tagText(item, 'itunes:summary') || tagText(item, 'description') || tagText(item, 'content:encoded')).slice(0, 400),
      link: stripTags(tagText(item, 'link')),
    });
  }
  episodes.sort((a, b) => (Date.parse(b.date || 0) || 0) - (Date.parse(a.date || 0) || 0));
  return {
    title: stripTags(tagText(head, 'title')),
    author: stripTags(tagText(head, 'itunes:author')) || stripTags(tagText(head, 'managingEditor')),
    description: stripTags(tagText(head, 'description') || tagText(head, 'itunes:summary')).slice(0, 600),
    image,
    link: stripTags(tagText(head, 'link')),
    episodes,
  };
}

/* ------------------------------------------------------------------ *
 * Normalisers
 * ------------------------------------------------------------------ */

function podcastFromItunes(r) {
  return {
    id: String(r.collectionId || r.trackId || ''),
    title: r.collectionName || r.trackName || '',
    author: r.artistName || '',
    art: r.artworkUrl600 || r.artworkUrl100 || '',
    feed: r.feedUrl || '',
    genre: r.primaryGenreName || '',
    episodes: r.trackCount || 0,
  };
}

function podcastFromChart(r) {
  return {
    id: String(r.id || ''),
    title: r.name || '',
    author: r.artistName || '',
    art: (r.artworkUrl100 || '').replace('100x100', '600x600'),
    feed: '',
    genre: (r.genres && r.genres[0] && r.genres[0].name) || '',
    episodes: 0,
  };
}

function stationFromRadio(r) {
  return {
    id: r.stationuuid,
    title: (r.name || '').trim(),
    url: r.url_resolved || r.url,
    art: r.favicon || '',
    tags: (r.tags || '').split(',').filter(Boolean).slice(0, 3),
    country: r.country || '',
    cc: (r.countrycode || '').toUpperCase(),
    bitrate: r.bitrate || 0,
    codec: r.codec || '',
    votes: r.votes || 0,
  };
}

/* ------------------------------------------------------------------ *
 * Guards
 * ------------------------------------------------------------------ */

function blockedHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  if (h.startsWith('[') || h.includes(':')) return true; // no raw IPv6
  return false;
}

function safeUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (blockedHost(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

/* ---- search that survives a provider outage ----------------------------
   Apple's search API throttles datacenter addresses without warning. Its
   chart lists are a different host and stay up, so when search fails the
   query is matched against the charts instead of returning nothing. */
const AR_MAP = /[\u064B-\u0652\u0670\u0640]/g;
function normAr(v) {
  return String(v || '')
    .toLowerCase()
    .replace(AR_MAP, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064A')
    .replace(/(.)\1+/g, '$1')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* one edit apart, for the typos people actually make */
function near(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (la > lb) i += 1;
    else if (lb > la) j += 1;
    else { i += 1; j += 1; }
  }
  return true;
}

function scoreTitle(title, terms) {
  const words = normAr(title).split(' ').filter(Boolean);
  let matched = 0;
  let score = 0;
  for (const t of terms) {
    let best = 0;
    for (const w of words) {
      if (w === t) { best = 4; break; }
      if (w.startsWith(t)) best = Math.max(best, 3);
      else if (w.includes(t)) best = Math.max(best, 2);
      else if (t.length >= 4 && near(w, t)) best = Math.max(best, 1);
    }
    if (best) { matched += 1; score += best; }
  }
  return { matched, score };
}

const CHART_MEMO = new Map();
async function chartCorpus(cc) {
  const now = Date.now();
  const hit = CHART_MEMO.get(cc);
  if (hit && now - hit.at < 2160000) return hit.items;
  const data = await fetchJson(`https://rss.applemarketingtools.com/api/v2/${cc}/podcasts/top/100/podcasts.json`, 6000);
  const items = ((data.feed && data.feed.results) || []).map(podcastFromChart).filter((p) => p.title);
  CHART_MEMO.set(cc, { at: now, items });
  return items;
}

async function chartSearch(q, cc, limit) {
  const terms = normAr(q).split(' ').filter(Boolean);
  if (!terms.length) return [];
  const markets = ['eg', 'sa', 'ae', cc].filter((v, i, a) => a.indexOf(v) === i);
  const seen = new Set();
  const scored = [];
  for (const m of markets) {
    let items = [];
    try {
      items = await chartCorpus(m);
    } catch {
      continue;
    }
    for (const p of items) {
      const key = p.feed || p.id;
      if (seen.has(key)) continue;
      seen.add(key);
      const sc = scoreTitle(p.title, terms);
      if (sc.matched) scored.push([sc.matched, sc.score, p]);
    }
  }
  scored.sort((a, b) => b[0] - a[0] || b[1] - a[1] || String(a[2].title).length - String(b[2].title).length);
  return scored.slice(0, limit).map((r) => r[2]);
}

/* ---- what people actually type -----------------------------------------
   The query text, whether anything came back, and how many. No address, no
   session, nothing that points at a person. One write per query per half
   hour per isolate keeps the KV write count small. */
const LOG_MEMO = new Map();
let LOG_BUDGET = 400;
async function logSearch(env, q, n, degraded) {
  if (!env || !env.PODFORGE) return;
  const key = normAr(q).slice(0, 80);
  if (!key) return;
  const now = Date.now();
  const last = LOG_MEMO.get(key);
  if (last && now - last < 1800000) return;
  if (LOG_BUDGET <= 0) return;
  LOG_MEMO.set(key, now);
  LOG_BUDGET -= 1;
  const stamp = String(now).padStart(14, '0');
  const row = { q: String(q).slice(0, 80), n, d: degraded || '', t: now };
  try {
    await env.PODFORGE.put(`slog:${stamp}:${Math.random().toString(36).slice(2, 7)}`, JSON.stringify(row), { expirationTtl: 2592000 });
  } catch {
    /* a log that cannot be written must never cost a search */
  }
}

async function searchPodcasts(url, req, ctx, env) {
  const q = (url.searchParams.get('q') || '').trim();
  if (!q) return json({ items: [] }, 0);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '24', 10) || 24, 1), 50);
  const cc = (url.searchParams.get('cc') || 'us').replace(/[^a-z]/gi, '').slice(0, 2) || 'us';
  /* Not cached: the answer depends on whether Apple is throttling right now,
     and a cached failure is exactly what used to hide results for six hours. */
  let items = [];
  let degraded = '';
  try {
    const data = await fetchJson(
      `https://itunes.apple.com/search?media=podcast&entity=podcast&limit=${limit}&country=${cc}&term=${encodeURIComponent(q)}`,
      4500
    );
    items = (data.results || []).map(podcastFromItunes).filter((p) => p.title && p.art);
  } catch (err) {
    degraded = 'apple';
  }
  if (!items.length) {
    /* either Apple is down or it genuinely had nothing: the charts are the
       second opinion, and they are cached per isolate so this stays cheap */
    try {
      const chart = await chartSearch(q, cc, limit);
      if (chart.length) items = chart;
      else if (degraded) degraded = 'apple-empty';
    } catch {
      if (!degraded) degraded = 'charts';
    }
  }
  if (env) ctx.waitUntil(logSearch(env, q, items.length, degraded));
  return json({ items, q, cc, ...(degraded ? { degraded } : {}) }, 0);
}

async function topPodcasts(url, req, ctx) {
  const cc = (url.searchParams.get('cc') || 'us').replace(/[^a-z]/gi, '').slice(0, 2) || 'us';
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '24', 10) || 24, 1), 100);
  return cached(req, ctx, 21600, async () => {
    const data = await fetchJson(`https://rss.applemarketingtools.com/api/v2/${cc}/podcasts/top/${limit}/podcasts.json`);
    const items = ((data.feed && data.feed.results) || []).map(podcastFromChart).filter((p) => p.title);
    return json({ items, cc }, 21600);
  });
}

async function lookupPodcast(url, req, ctx) {
  const id = (url.searchParams.get('id') || '').replace(/[^0-9]/g, '');
  if (!id) return json({ error: 'id required' }, 0, 400);
  const cc = (url.searchParams.get('cc') || 'us').replace(/[^a-z]/gi, '').slice(0, 2) || 'us';
  return cached(req, ctx, 604800, async () => {
    // The podcast page is server-rendered and carries the show's public RSS URL,
    // so a chart entry can be turned into a real feed without any API key.
    const res = await fetchWithTimeout(`https://podcasts.apple.com/${cc}/podcast/id${id}`, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      redirect: 'follow',
    }, 12000);
    if (!res.ok) throw new Error('apple page ' + res.status);
    const html = await res.text();
    const feed = (html.match(/"feedUrl"\s*:\s*"(https?:\/\/[^"]+)"/) || [])[1] || '';
    const title = (html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
    if (!feed) throw new Error('no feed on page');
    return json({ item: { id, feed: feed.replace(/\\u002F/g, '/'), title: stripTags(title).replace(/\s*[—-]\s*Podcast.*$/i, '') } }, 604800);
  });
}

async function feedRoute(url, req, ctx) {
  const target = safeUrl(url.searchParams.get('u') || '');
  if (!target) return json({ error: 'bad feed url' }, 0, 400);
  return cached(req, ctx, 1800, async () => {
    const res = await fetchWithTimeout(target.toString(), {
      headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' },
      redirect: 'follow',
    }, 12000);
    if (!res.ok) throw new Error('feed ' + res.status);
    const text = await readCapped(res);
    if (!/<rss|<feed/i.test(text.slice(0, 2000))) throw new Error('not a feed');
    const feed = parseFeed(text);
    return json(feed, 1800);
  });
}

async function radioRoute(url, req, ctx) {
  const q = (url.searchParams.get('q') || '').trim();
  const country = (url.searchParams.get('country') || '').replace(/[^a-z]/gi, '').slice(0, 2);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '30', 10) || 30, 1), 100);
  const params = new URLSearchParams({
    limit: String(limit),
    hidebroken: 'true',
    order: 'clickcount',
    reverse: 'true',
  });
  if (q) params.set('name', q);
  if (country) params.set('countrycode', country.toUpperCase());
  return cached(req, ctx, 3600, async () => {
    const data = await fetchJson(`${RB}/json/stations/search?${params.toString()}`);
    const items = (Array.isArray(data) ? data : []).map(stationFromRadio).filter((s) => s.title && s.url);
    return json({ items, q, country }, 3600);
  });
}

async function audioRoute(request, url) {
  const target = safeUrl(url.searchParams.get('u') || '');
  if (!target) return json({ error: 'bad audio url' }, 0, 400);
  const range = request.headers.get('Range');
  const headers = { 'User-Agent': UA, Accept: '*/*' };
  if (range) headers.Range = range;
  let upstream;
  try {
    upstream = await fetchWithTimeout(target.toString(), { headers, redirect: 'follow' }, 20000);
  } catch (err) {
    return json({ error: 'upstream', detail: String((err && err.message) || err) }, 0, 502);
  }
  if (!upstream.ok && upstream.status !== 206) return json({ error: 'audio ' + upstream.status }, 0, 502);
  const type = upstream.headers.get('Content-Type') || 'application/octet-stream';
  if (/^text\/html/i.test(type)) return json({ error: 'not audio' }, 0, 415);
  const out = new Response(upstream.body, { status: upstream.status });
  out.headers.set('Content-Type', type);
  for (const h of ['Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
    const v = upstream.headers.get(h);
    if (v) out.headers.set(h, v);
  }
  if (!out.headers.get('Accept-Ranges')) out.headers.set('Accept-Ranges', 'bytes');
  out.headers.set('Cache-Control', 'public, max-age=3600');
  return withCors(out);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }));
    const mutating = request.method === 'POST' || request.method === 'PUT' || request.method === 'DELETE';
    if (request.method !== 'GET' && request.method !== 'HEAD' && !mutating) return json({ error: 'method' }, 0, 405);

    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/' || path === '/api') {
      return json({ ok: true, service: 'PodForge edge', version: VERSION, routes: ['/api/search', '/api/top', '/api/lookup', '/api/feed', '/api/radio', '/api/audio'] }, 0);
    }
    if (path === '/api/health') return json({ ok: true, version: VERSION, now: new Date().toISOString() }, 0);
    if (path === '/api/feed' || path === '/api/audio') {
      if (!appAsks(request)) return json({ error: 'origin' }, 0, 403);
      const gate = rateLimit(`proxy:${clientIp(request)}`, 120, 6e4);
      if (!gate.ok) return tooMany(gate.retry);
    }
    if (path === '/api/search') return searchPodcasts(url, request, ctx, env);
    if (path === '/api/searchlog') {
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '200', 10) || 200, 1), 500);
      const list = await env.PODFORGE.list({ prefix: 'slog:', limit: 1000 });
      const keys = list.keys.map((k) => k.name).sort().slice(-limit);
      const rows = [];
      for (const k of keys) {
        const raw = await env.PODFORGE.get(k);
        if (!raw) continue;
        try {
          rows.push(JSON.parse(raw));
        } catch {
          /* skip a damaged row rather than fail the view */
        }
      }
      const by = new Map();
      for (const r of rows) {
        const e = by.get(r.q) || { q: r.q, searches: 0, empty: 0, last: 0 };
        e.searches += 1;
        if (!r.n) e.empty += 1;
        e.last = Math.max(e.last, r.t || 0);
        by.set(r.q, e);
      }
      const all = [...by.values()];
      return json({
        total: rows.length,
        emptySearches: rows.filter((r) => !r.n).length,
        top: all.sort((a, b) => b.searches - a.searches).slice(0, 40),
        zero: all.filter((e) => e.empty).sort((a, b) => b.empty - a.empty).slice(0, 40),
        rows,
      }, 0);
    }
    if (path === '/api/top') return topPodcasts(url, request, ctx);
    if (path === '/api/lookup') return lookupPodcast(url, request, ctx);
    if (path === '/api/feed') return feedRoute(url, request, ctx);
    if (path === '/api/radio') return radioRoute(url, request, ctx);
    if (path === '/api/audio') return audioRoute(request, url);
    if (path === '/api/version') {
    const build = (await env.PODFORGE.get('build')) || '';
    return json({ build }, 0, 200, { 'Cache-Control': 'no-store, max-age=0' });
  }
  if (path === '/api/build' && request.method === 'POST') {
    const gate = env.GATE_KEY && request.headers.get('X-PodForge-Gate') === env.GATE_KEY;
    if (!gate) return json({ error: 'gate' }, 0, 403);
    const { build } = await jsonBody(request);
    const clean = String(build || '').slice(0, 40);
    if (!clean) return json({ error: 'build' }, 0, 400);
    await env.PODFORGE.put('build', clean);
    return json({ ok: true, build: clean });
  }
  if (path.startsWith('/api/auth/') || path.startsWith('/api/me')) return authRoute(request, env, url);

    return json({ error: 'not found', path }, 0, 404);
  },
};

/* ------------------------------------------------------------------ *
 * Accounts: email + password, a six digit code by mail, KV storage.
 * Nothing personal is stored beyond the address and the list of shows
 * he follows, and passwords are only ever kept as a PBKDF2 hash.
 * ------------------------------------------------------------------ */

const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function randHex(bytes = 32) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function sha256(text) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: Uint8Array.from(saltHex.match(/.{2}/g).map((h) => parseInt(h, 16))), iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  return hex(bits);
}

const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length < 200;

function jsonBody(request) {
  return request.json().catch(() => ({}));
}

async function sendCode(env, to, code) {
  if (!env.BREVO_API_KEY) return { sent: false, reason: 'no mail key' };
  const html = `<div dir="rtl" style="font-family:system-ui,Segoe UI,Arial;background:#f4f7fc;padding:28px">
    <div style="max-width:480px;margin:auto;background:#fff;border-radius:18px;padding:26px;border:1px solid #dde6f4">
      <h2 style="margin:0 0 6px;color:#0b2f66;font-size:20px">PodForge</h2>
      <p style="margin:0 0 18px;color:#3d4f6d;font-size:14px">كود تأكيد الإيميل بتاعك:</p>
      <div style="font-size:34px;letter-spacing:10px;font-weight:800;color:#1457c0;text-align:center;padding:14px 0">${code}</div>
      <p style="margin:18px 0 0;color:#7b8aa5;font-size:12px">الكود صالح ١٠ دقايق. لو مش انت اللي طلبه، اتجاهله.</p>
    </div>
  </div>`;
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: 'PodForge', email: env.MAIL_FROM || 'josami0001@yahoo.com' },
      to: [{ email: to }],
      subject: 'كود الدخول على PodForge',
      htmlContent: html,
      textContent: `كود الدخول على PodForge: ${code} (صالح ١٠ دقايق)`,
    }),
  });
  if (!res.ok) return { sent: false, reason: 'brevo ' + res.status, detail: (await res.text()).slice(0, 200) };
  return { sent: true };
}

async function sessionFor(env, uid, email) {
  const token = randHex(32);
  await env.PODFORGE.put(`session:${token}`, JSON.stringify({ uid, email, at: Date.now() }), { expirationTtl: 60 * 60 * 24 * 90 });
  return token;
}

async function whoIsIt(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const raw = await env.PODFORGE.get(`session:${token}`);
  if (!raw) return null;
  try {
    return { ...JSON.parse(raw), token };
  } catch {
    return null;
  }
}

const publicSub = (s) => ({
  id: String(s.id || '').slice(0, 80),
  title: String(s.title || '').slice(0, 300),
  author: String(s.author || '').slice(0, 200),
  art: String(s.art || '').slice(0, 600),
  feed: String(s.feed || '').slice(0, 600),
  genre: String(s.genre || '').slice(0, 80),
  cc: String(s.cc || '').slice(0, 4),
});

async function readSubs(env, uid) {
  const raw = await env.PODFORGE.get(`subs:${uid}`);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

/* accounts that end in a test domain can be handed their own code back when
   the gate key is present, so the sign-in path stays testable without mail */
const TEST_MAIL = /@(example\.(com|org|net)|podforge\.test)$/i;

async function authRoute(request, env, url) {
  const path = url.pathname;
  const ip = clientIp(request);

  /* two windows: a burst limit for every auth call, and a slow one for the
     calls that write something new */
  if (path === '/api/auth/login' || path === '/api/auth/signup') {
    const gate = rateLimit(`auth:${ip}`, 20, 6e4);
    if (!gate.ok) return tooMany(gate.retry);
  }
  if (path === '/api/auth/code' || path === '/api/auth/verify') {
    const gate = rateLimit(`code:${ip}`, 10, 6e4);
    if (!gate.ok) return tooMany(gate.retry);
  }

  if (path === '/api/auth/signup' && request.method === 'POST') {
    /* five accounts an hour from one address; a script cannot fill the store */
    const signupKey = `signup:${ip}`;
    let made = 0;
    try {
      made = Number(await env.PODFORGE.get(signupKey)) || 0;
    } catch {
      made = 0;
    }
    if (made >= 5) return tooMany(3600);
    const { email, password } = await jsonBody(request);
    const mail = String(email || '').trim().toLowerCase();
    if (!validEmail(mail)) return json({ error: 'email' }, 0, 400);
    if (typeof password !== 'string' || password.length < 8) return json({ error: 'password' }, 0, 400);

    const existing = await env.PODFORGE.get(`user:${mail}`);
    if (existing) return json({ error: 'exists' }, 0, 409);
    const salt = randHex(16);
    const pass = await hashPassword(password, salt);
    const user = { email: mail, name: mail.split('@')[0], salt, pass, verified: true, at: Date.now() };
    await env.PODFORGE.put(`user:${mail}`, JSON.stringify(user));
    try {
      await env.PODFORGE.put(signupKey, String(made + 1), { expirationTtl: 3600 });
    } catch {
      /* a counter that cannot be written must not block a real signup */
    }
    const token = await sessionFor(env, mail, mail);
    // Signing up does not wait on a mail provider. /api/auth/code and
    // /api/auth/verify stay wired for the day one exists, so it becomes a
    // config change rather than a rewrite.
    return json({ token, email: mail, name: user.name, subs: [] });
  }

  if (path === '/api/auth/code' && request.method === 'POST') {
    const { email } = await jsonBody(request);
    const mail = String(email || '').trim().toLowerCase();
    if (!validEmail(mail)) return json({ error: 'email' }, 0, 400);
    const user = await env.PODFORGE.get(`user:${mail}`);
    if (!user) return json({ error: 'nouser' }, 0, 404);
    const last = await env.PODFORGE.get(`codelast:${mail}`);
    if (last && Date.now() - Number(last) < 45000) return json({ error: 'slow' }, 0, 429);
    await env.PODFORGE.put(`codelast:${mail}`, String(Date.now()), { expirationTtl: 300 });
    const code = String(Math.floor(100000 + Math.random() * 900000));
    await env.PODFORGE.put(`code:${mail}`, JSON.stringify({ hash: await sha256(code + mail), exp: Date.now() + 600000, tries: 0 }), { expirationTtl: 900 });
    const sent = await sendCode(env, mail, code);
    const gate = env.GATE_KEY && request.headers.get('X-PodForge-Gate') === env.GATE_KEY;
    const testMail = TEST_MAIL.test(mail);
    return json({ ok: true, sent: sent.sent, reason: sent.reason || null, ...(gate && testMail ? { gateCode: code } : {}) });
  }

  if (path === '/api/auth/verify' && request.method === 'POST') {
    const { email, code } = await jsonBody(request);
    const mail = String(email || '').trim().toLowerCase();
    const raw = await env.PODFORGE.get(`code:${mail}`);
    if (!raw) return json({ error: 'expired' }, 0, 400);
    const entry = JSON.parse(raw);
    if (entry.exp < Date.now()) return json({ error: 'expired' }, 0, 400);
    if (entry.tries >= 6) return json({ error: 'toomany' }, 0, 429);
    const ok = (await sha256(String(code || '') + mail)) === entry.hash;
    if (!ok) {
      entry.tries += 1;
      await env.PODFORGE.put(`code:${mail}`, JSON.stringify(entry), { expirationTtl: 900 });
      return json({ error: 'code' }, 0, 400);
    }
    const userRaw = await env.PODFORGE.get(`user:${mail}`);
    if (!userRaw) return json({ error: 'nouser' }, 0, 404);
    const user = JSON.parse(userRaw);
    user.verified = true;
    await env.PODFORGE.put(`user:${mail}`, JSON.stringify(user));
    await env.PODFORGE.delete(`code:${mail}`);
    const token = await sessionFor(env, mail, mail);
    return json({ token, email: mail, name: user.name || mail.split('@')[0], subs: await readSubs(env, mail) });
  }

  if (path === '/api/auth/login' && request.method === 'POST') {
    const { email, password } = await jsonBody(request);
    const mail = String(email || '').trim().toLowerCase();
    /* eight wrong passwords in a quarter of an hour and the address waits */
    const failKey = `fail:${mail}`;
    let fails = 0;
    try {
      fails = Number(await env.PODFORGE.get(failKey)) || 0;
    } catch {
      fails = 0;
    }
    if (fails >= 8) return tooMany(900);
    const raw = await env.PODFORGE.get(`user:${mail}`);
    if (!raw) return json({ error: 'nouser' }, 0, 404);
    const user = JSON.parse(raw);
    if (!user.verified) return json({ error: 'unverified' }, 0, 403);
    const pass = await hashPassword(String(password || ''), user.salt);
    if (pass !== user.pass) {
      try {
        await env.PODFORGE.put(failKey, String(fails + 1), { expirationTtl: 900 });
      } catch {
        /* same: never turn a counter failure into a login failure */
      }
      return json({ error: 'password' }, 0, 401);
    }
    try {
      await env.PODFORGE.delete(failKey);
    } catch {
    }
    const token = await sessionFor(env, mail, mail);
    return json({ token, email: mail, name: user.name || mail.split('@')[0], subs: await readSubs(env, mail) });
  }

  if (path === '/api/auth/logout' && request.method === 'POST') {
    const me = await whoIsIt(request, env);
    if (me) await env.PODFORGE.delete(`session:${me.token}`);
    return json({ ok: true });
  }

  if (path === '/api/me' && request.method === 'GET') {
    const me = await whoIsIt(request, env);
    if (!me) return json({ error: 'auth' }, 0, 401);
    const userRaw = await env.PODFORGE.get(`user:${me.uid}`);
    const name = userRaw ? JSON.parse(userRaw).name || '' : '';
    return json({ email: me.email, name, subs: await readSubs(env, me.uid) });
  }

  if (path === '/api/me/profile' && request.method === 'PUT') {
    const me = await whoIsIt(request, env);
    if (!me) return json({ error: 'auth' }, 0, 401);
    const { name } = await jsonBody(request);
    const clean = String(name || '').trim().slice(0, 60);
    const userRaw = await env.PODFORGE.get(`user:${me.uid}`);
    if (!userRaw) return json({ error: 'nouser' }, 0, 404);
    const user = JSON.parse(userRaw);
    user.name = clean || user.email.split('@')[0];
    await env.PODFORGE.put(`user:${me.uid}`, JSON.stringify(user));
    return json({ ok: true, name: user.name });
  }

  if (path === '/api/me/subs' && request.method === 'PUT') {
    const me = await whoIsIt(request, env);
    if (!me) return json({ error: 'auth' }, 0, 401);
    const body = await jsonBody(request);
    const incoming = Array.isArray(body.subs) ? body.subs : [];
    const merge = body.merge === true;
    let subs = merge ? await readSubs(env, me.uid) : [];
    const byKey = new Map(subs.map((s) => [s.feed || s.id, s]));
    for (const s of incoming.slice(0, 500)) {
      const clean = publicSub(s);
      const key = clean.feed || clean.id;
      if (key) byKey.set(key, clean);
    }
    subs = Array.from(byKey.values()).slice(0, 500);
    await env.PODFORGE.put(`subs:${me.uid}`, JSON.stringify(subs));
    return json({ ok: true, count: subs.length, subs });
  }

  return json({ error: 'not found' }, 0, 404);
}
