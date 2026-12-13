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

const VERSION = 'podforge-1';
const UA = 'PodForge/1.0 (+https://josam999.github.io/PodForge/)';
const RB = 'https://de1.api.radio-browser.info';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type, If-None-Match',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-PodForge-Cache',
};

function withCors(res) {
  for (const k of Object.keys(CORS)) res.headers.set(k, CORS[k]);
  res.headers.set('X-PodForge-Version', VERSION);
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

async function searchPodcasts(url, req, ctx) {
  const q = (url.searchParams.get('q') || '').trim();
  if (!q) return json({ items: [] }, 0);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '24', 10) || 24, 1), 50);
  const cc = (url.searchParams.get('cc') || 'us').replace(/[^a-z]/gi, '').slice(0, 2) || 'us';
  return cached(req, ctx, 21600, async () => {
    // Apple's search API rate-limits datacenter traffic hard, so this is best
    // effort: the app searches its own catalog first and merges these in when
    // Apple happens to answer.
    const data = await fetchJson(
      `https://itunes.apple.com/search?media=podcast&entity=podcast&limit=${limit}&country=${cc}&term=${encodeURIComponent(q)}`,
      4500
    );
    const items = (data.results || []).map(podcastFromItunes).filter((p) => p.title && p.art);
    return json({ items, q, cc }, 21600);
  });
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
    const text = await res.text();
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
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method' }, 0, 405);

    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/' || path === '/api') {
      return json({ ok: true, service: 'PodForge edge', version: VERSION, routes: ['/api/search', '/api/top', '/api/lookup', '/api/feed', '/api/radio', '/api/audio'] }, 0);
    }
    if (path === '/api/health') return json({ ok: true, version: VERSION, now: new Date().toISOString() }, 0);
    if (path === '/api/search') return searchPodcasts(url, request, ctx);
    if (path === '/api/top') return topPodcasts(url, request, ctx);
    if (path === '/api/lookup') return lookupPodcast(url, request, ctx);
    if (path === '/api/feed') return feedRoute(url, request, ctx);
    if (path === '/api/radio') return radioRoute(url, request, ctx);
    if (path === '/api/audio') return audioRoute(request, url);

    return json({ error: 'not found', path }, 0, 404);
  },
};
