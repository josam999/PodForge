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

const VERSION = 'podforge-17';
const UA = 'PodForge/1.0 (+https://josam999.github.io/PodForge/)';
/* The analytics page, served from here because Pages will not serve a private
   repo. Same origin, so it reads /api/searchlog without CORS. */
const ANALYTICS_HTML = "<!doctype html>\n<html lang=\"ar\" dir=\"rtl\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n<meta name=\"robots\" content=\"noindex,nofollow\">\n<title>PodForge \u2014 \u0627\u0644\u0644\u064a \u0627\u0644\u0646\u0627\u0633 \u0628\u062a\u062f\u0648\u0631\u0647</title>\n<style>\n:root{\n  --ink:#0b1b33;--ink2:#3d4f6d;--ink3:#7b8aa5;\n  --blue900:#08203f;--blue800:#0b2f66;--blue700:#0f3f86;--blue600:#1457c0;--blue500:#1e6bef;\n  --blue100:#dbe8ff;--blue50:#eef4ff;--line:#dde6f4;--bg:#f4f7fc;--card:#fff;\n  --shadow:0 10px 26px rgba(12,40,90,.09);--shadow-sm:0 4px 14px rgba(12,40,90,.07);--r:18px;\n}\n*{box-sizing:border-box}\nhtml,body{margin:0}\nbody{\n  font-family:\"Segoe UI\",\"Noto Kufi Arabic\",\"Noto Sans Arabic\",system-ui,-apple-system,\"Helvetica Neue\",Arial,sans-serif;\n  background:var(--bg);color:var(--ink);-webkit-font-smoothing:antialiased;\n  padding:0 0 calc(28px + env(safe-area-inset-bottom,0px));\n}\n.top{position:sticky;top:0;z-index:5;background:rgba(244,247,252,.92);backdrop-filter:blur(14px);\n  border-bottom:1px solid var(--line);padding:12px 16px}\n.top-in{max-width:760px;margin:0 auto;display:flex;align-items:center;gap:12px}\n.brand{display:flex;align-items:center;gap:9px;min-width:0}\n.logo{width:34px;height:34px;border-radius:11px;display:grid;place-items:center;\n  background:linear-gradient(150deg,var(--blue500),var(--blue700));box-shadow:var(--shadow-sm)}\n.logo svg{width:19px;height:19px;color:#fff}\n.brand-name{font-size:17px;font-weight:800;color:var(--blue900)}\n.brand-sub{font-size:11.5px;color:var(--ink3);margin-top:1px}\n.spacer{flex:1}\n.btn{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;font-weight:700;color:var(--blue700);\n  background:#fff;border:1px solid var(--blue100);border-radius:999px;padding:8px 13px;box-shadow:var(--shadow-sm)}\n.btn:active{transform:scale(.97)}\n.btn.warn{color:#a3260f;border-color:#f6d3cb}\n.btn svg{width:15px;height:15px}\nmain{max-width:760px;margin:0 auto;padding:16px}\n.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:16px}\n.stat{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:13px 12px;box-shadow:var(--shadow-sm)}\n.stat b{display:block;font-size:23px;color:var(--blue900);line-height:1.1}\n.stat span{font-size:11.5px;color:var(--ink3);display:block;margin-top:5px}\nh2{font-size:15.5px;color:var(--blue900);margin:22px 0 10px;display:flex;align-items:center;gap:8px}\nh2 .n{font-size:11.5px;font-weight:700;color:var(--blue600);background:var(--blue50);border-radius:999px;padding:3px 9px}\n.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow-sm);overflow:hidden}\n.row{padding:13px 14px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:11px;cursor:pointer}\n.row:last-child{border-bottom:0}\n.row:active{background:var(--blue50)}\n.q{font-size:14px;font-weight:700;color:var(--blue900);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.meta{font-size:11.5px;color:var(--ink3);margin-top:3px}\n.pill{font-size:11px;font-weight:700;border-radius:999px;padding:4px 9px;white-space:nowrap}\n.pill.ok{color:var(--blue700);background:var(--blue50)}\n.pill.zero{color:#a3260f;background:#fdece8}\n.pill.deg{color:#8a5a00;background:#fff4d6}\n.sortbar{display:flex;gap:8px;margin:0 0 10px;flex-wrap:wrap}\n.chip{font-size:12px;font-weight:700;color:var(--blue700);background:#fff;border:1px solid var(--blue100);\n  border-radius:999px;padding:7px 12px;box-shadow:var(--shadow-sm)}\n.chip.on{background:var(--blue600);border-color:var(--blue600);color:#fff}\n.chip span{opacity:.75;margin-inline-start:4px}\n.res{min-width:52px;text-align:center;background:var(--blue50);border-radius:13px;padding:6px 4px}\n.res b{display:block;font-size:17px;font-weight:800;color:var(--blue700);line-height:1.1}\n.res span{display:block;font-size:10px;color:var(--blue600);margin-top:2px;font-weight:700}\n.titles{padding:0 14px 13px;display:none}\n.row.open + .titles{display:block}\n.titles ul{margin:6px 0 0;padding:0;list-style:none}\n.titles li{font-size:12.5px;color:var(--ink2);padding:7px 10px;background:var(--blue50);border-radius:11px;margin-top:6px;\n  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.empty-hint{font-size:12px;color:#a3260f;background:#fdece8;border-radius:11px;padding:9px 11px;margin-top:8px;line-height:1.5}\n.empty{padding:26px 16px;text-align:center;color:var(--ink3);font-size:13px}\n.chev{width:16px;height:16px;color:var(--ink3);transition:transform .2s}\n.row.open .chev{transform:rotate(180deg)}\n.foot{max-width:760px;margin:18px auto 0;padding:0 16px;font-size:11.5px;color:var(--ink3);line-height:1.7}\n.toast{position:fixed;inset-inline:0;bottom:22px;display:flex;justify-content:center;pointer-events:none;z-index:20}\n.toast span{background:var(--blue900);color:#fff;font-size:12.5px;font-weight:700;border-radius:999px;padding:9px 16px;\n  opacity:0;transform:translateY(8px);transition:.25s}\n.toast.show span{opacity:1;transform:none}\n@media (max-width:420px){.stat b{font-size:20px}}\n</style>\n</head>\n<body>\n<div class=\"top\"><div class=\"top-in\">\n  <div class=\"brand\">\n    <div class=\"logo\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><circle cx=\"12\" cy=\"12\" r=\"2.6\" fill=\"currentColor\" stroke=\"none\"/></svg></div>\n    <div><div class=\"brand-name\">PodForge</div><div class=\"brand-sub\">\u0627\u0644\u0644\u064a \u0627\u0644\u0646\u0627\u0633 \u0628\u062a\u062f\u0648\u0631\u0647</div></div>\n  </div>\n  <div class=\"spacer\"></div>\n  <button class=\"btn\" id=\"reload\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><path d=\"M20 11a8 8 0 1 0-2.3 5.7\"/><path d=\"M20 5v6h-6\"/></svg>\u062a\u062d\u062f\u064a\u062b</button>\n</div></div>\n\n<main>\n  <div class=\"stats\">\n    <div class=\"stat\"><b id=\"sTotal\">\u2014</b><span>\u0628\u062d\u062b \u0645\u062a\u0633\u062c\u0644</span></div>\n    <div class=\"stat\"><b id=\"sQueries\">\u2014</b><span>\u0643\u0644\u0645\u0629 \u0645\u062e\u062a\u0644\u0641\u0629</span></div>\n    <div class=\"stat\"><b id=\"sEmpty\">\u2014</b><span>\u0631\u062c\u0639\u062a \u0641\u0627\u0636\u064a</span></div>\n  </div>\n\n  <h2>\u0627\u0644\u0643\u0644\u0645\u0627\u062a <span class=\"n\" id=\"allN\">0</span></h2>\n  <div class=\"sortbar\" id=\"sortbar\">\n    <button class=\"chip on\" data-sort=\"hits\">\u0627\u0644\u0623\u0643\u062a\u0631 \u0628\u062d\u062b\u0627\u064b</button>\n    <button class=\"chip\" data-sort=\"recent\">\u0627\u0644\u0623\u062d\u062f\u062b</button>\n    <button class=\"chip\" data-sort=\"empty\">\u0631\u062c\u0639\u062a \u0641\u0627\u0636\u064a <span id=\"zeroN\">0</span></button>\n  </div>\n  <div class=\"card\" id=\"list\"><div class=\"empty\">\u0628\u064a\u062d\u0645\u0651\u0644\u2026</div></div>\n\n  <div style=\"display:flex;gap:10px;margin-top:18px\">\n    <button class=\"btn warn\" id=\"reset\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><path d=\"M4 7h16\"/><path d=\"M9 7V5h6v2\"/><path d=\"M6 7l1 13h10l1-13\"/></svg>\u062a\u0635\u0641\u064a\u0631 \u0627\u0644\u0633\u062c\u0644</button>\n  </div>\n</main>\n\n<div class=\"foot\">\n  \u0627\u0644\u0633\u062c\u0644 \u0641\u064a\u0647 \u0627\u0644\u0643\u0644\u0645\u0629\u060c \u0639\u062f\u062f \u0627\u0644\u0646\u062a\u0627\u064a\u062c\u060c \u0648\u0627\u0644\u0648\u0642\u062a \u0628\u0633. \u0645\u0641\u064a\u0634 \u0623\u064a \u062d\u0627\u062c\u0629 \u062a\u062f\u0644 \u0639\u0644\u0649 \u0627\u0644\u0644\u064a \u0628\u062d\u062b.\n</div>\n<div class=\"toast\" id=\"toast\"><span></span></div>\n\n<script>\nconst API = '';\nconst $ = (s) => document.querySelector(s);\nconst esc = (s) => String(s == null ? '' : s).replace(/[&<>\"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' }[c]));\n\nfunction when(ts) {\n  if (!ts) return '';\n  const d = new Date(ts);\n  const mins = Math.round((Date.now() - ts) / 60000);\n  if (mins < 1) return '\u062f\u0644\u0648\u0642\u062a\u064a';\n  if (mins < 60) return '\u0645\u0646 ' + mins + ' \u062f\u0642\u064a\u0642\u0629';\n  if (mins < 1440) return '\u0645\u0646 ' + Math.round(mins / 60) + ' \u0633\u0627\u0639\u0629';\n  if (mins < 2880) return '\u0627\u0645\u0628\u0627\u0631\u062d';\n  const day = d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' });\n  const time = d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' });\n  return day + ' \u2014 ' + time;\n}\n\nfunction row(e, showTitles) {\n  const deg = e.d ? '<span class=\"pill deg\">\u0645\u0632\u0648\u0651\u0645</span>' : '';\n  const zero = e.empty ? '<span class=\"pill zero\">\u0631\u062c\u0639\u062a \u0641\u0627\u0636\u064a ' + e.empty + '</span>' : '';\n  const times = '\u0627\u062a\u0628\u062d\u062b\u062a ' + e.searches + (e.searches === 1 ? ' \u0645\u0631\u0629' : ' \u0645\u0631\u0629');\n  const titles = (e.titles || []);\n  const body = showTitles && titles.length\n    ? '<div class=\"titles\"><ul>' + titles.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul></div>'\n    : '';\n  const hint = showTitles && e.empty\n    ? '<div class=\"titles\"><div class=\"empty-hint\">\u0627\u0644\u0643\u0644\u0645\u0629 \u062f\u064a \u0631\u062c\u0639\u062a \u0641\u0627\u0636\u064a ' + e.empty + ' \u0645\u0631\u0629. \u0644\u0648 \u0627\u0644\u0645\u0641\u0631\u0648\u0636 \u064a\u0638\u0647\u0631 \u0639\u0644\u064a\u0647\u0627 \u0628\u0648\u062f\u0643\u0627\u0633\u062a\u060c \u062f\u0648\u0651\u0631 \u0639\u0644\u064a\u0647 \u0648\u0636\u064a\u0641\u0647 \u0628\u0627\u0644\u0644\u064a\u0646\u0643 \u0628\u062a\u0627\u0639\u0647.</div></div>'\n    : '';\n  return '<div class=\"row\" data-q=\"' + esc(e.q) + '\">'\n    + '<div style=\"flex:1;min-width:0\"><div class=\"q\">' + esc(e.q) + '</div>'\n    + '<div class=\"meta\">' + times + ' \u00b7 \u0622\u062e\u0631 \u0628\u062d\u062b ' + when(e.last) + '</div></div>'\n    + zero + deg\n    + '<div class=\"res\"><b>' + e.n + '</b><span>\u0646\u062a\u064a\u062c\u0629</span></div>'\n    + '<svg class=\"chev\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\"><path d=\"M6 9l6 6 6-6\"/></svg>'\n    + '</div>' + body + hint;\n}\n\nfunction aggregate(rows) {\n  const by = new Map();\n  for (const r of rows) {\n    const e = by.get(r.q) || { q: r.q, searches: 0, empty: 0, last: 0, n: 0, d: '', titles: [] };\n    e.searches += 1;\n    if (!r.n) e.empty += 1;\n    if ((r.t || 0) >= e.last) {\n      e.last = r.t || 0;\n      e.n = r.n || 0;\n      e.d = r.d || '';\n      e.titles = r.r || [];\n    }\n    by.set(r.q, e);\n  }\n  return [...by.values()];\n}\n\nconst state = { list: [], sort: 'hits' };\n\n/* one list only: every query appears once, the chips change the order or the\n   filter, they never add a second copy of the same word */\nfunction paint() {\n  const list = state.list || [];\n  let rows = list.slice();\n  if (state.sort === 'empty') rows = rows.filter((e) => e.empty).sort((a, b) => b.empty - a.empty || b.last - a.last);\n  else if (state.sort === 'recent') rows.sort((a, b) => b.last - a.last);\n  else rows.sort((a, b) => b.searches - a.searches || b.last - a.last);\n  const box = $('#list');\n  if (!rows.length) {\n    box.innerHTML = '<div class=\"empty\">' + (state.sort === 'empty' ? '\u0645\u0641\u064a\u0634 \u0643\u0644\u0645\u0629 \u0631\u062c\u0639\u062a \u0641\u0627\u0636\u064a.' : '\u0644\u0633\u0647 \u0645\u0641\u064a\u0634 \u0628\u062d\u062b \u0645\u062a\u0633\u062c\u0644.') + '</div>';\n    return;\n  }\n  box.innerHTML = rows.map((e) => row(e, true)).join('');\n  for (const el of box.querySelectorAll('.row')) el.addEventListener('click', () => el.classList.toggle('open'));\n}\n\nasync function load() {\n  let data = { rows: [] };\n  try {\n    const res = await fetch(API + '/api/searchlog?limit=500', { cache: 'no-store' });\n    data = await res.json();\n  } catch (e) {\n    $('#list').innerHTML = '<div class=\"empty\">\u0645\u0634 \u0642\u0627\u062f\u0631 \u0623\u062c\u064a\u0628 \u0627\u0644\u0633\u062c\u0644 \u062f\u0644\u0648\u0642\u062a\u064a. \u062c\u0631\u0651\u0628 \u062a\u062d\u062f\u064a\u062b.</div>';\n    return;\n  }\n  const rows = data.rows || [];\n  const list = aggregate(rows);\n  $('#sTotal').textContent = rows.length;\n  $('#sQueries').textContent = list.length;\n  $('#sEmpty').textContent = rows.filter((r) => !r.n).length;\n\n  state.list = list;\n  $('#allN').textContent = list.length;\n  $('#zeroN').textContent = list.filter((e) => e.empty).length;\n  paint();\n\n}\n\nfunction toast(msg) {\n  const t = $('#toast');\n  t.querySelector('span').textContent = msg;\n  t.classList.add('show');\n  setTimeout(() => t.classList.remove('show'), 2600);\n}\n\n$('#reload').addEventListener('click', load);\nfor (const b of document.querySelectorAll('.chip')) {\n  b.addEventListener('click', () => {\n    for (const o of document.querySelectorAll('.chip')) o.classList.toggle('on', o === b);\n    state.sort = b.dataset.sort;\n    paint();\n  });\n}\n$('#reset').addEventListener('click', async () => {\n  if (!confirm('\u0647\u062a\u0645\u0633\u062d \u0643\u0644 \u0627\u0644\u0633\u062c\u0644\u061f \u0645\u0641\u064a\u0634 \u0631\u062c\u0648\u0639 \u0628\u0639\u062f \u0643\u062f\u0647.')) return;\n  $('#reset').disabled = true;\n  try {\n    const res = await fetch(API + '/api/searchlog/reset', { method: 'POST', headers: { 'X-PodForge-Analytics': '1' } });\n    const out = await res.json();\n    if (out.ok) {\n      toast('\u0627\u062a\u0645\u0633\u062d ' + out.deleted + ' \u0633\u0637\u0631');\n      await load();\n    } else {\n      toast('\u0645\u0642\u062f\u0631\u062a\u0634 \u0623\u0645\u0633\u062d');\n    }\n  } catch (e) {\n    toast('\u0645\u0642\u062f\u0631\u062a\u0634 \u0623\u0645\u0633\u062d');\n  }\n  $('#reset').disabled = false;\n});\n\nload();\n</script>\n</body>\n</html>\n";

const RB = 'https://de1.api.radio-browser.info';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type, If-None-Match, Authorization, X-PodForge-Gate, X-PodForge-Analytics',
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

/* The analytics page and its API are behind one key that lives only as a worker
   secret. The page hands it over in the URL once, gets a cookie, and never
   carries the key in its own source. */
function cookieKey(request) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === 'pfan') return decodeURIComponent(rest.join('=') || '');
  }
  return '';
}

function analyticsOk(request, env, url) {
  const want = env && env.ANALYTICS_KEY;
  if (!want) return false;
  const given = url.searchParams.get('k') || request.headers.get('X-Analytics-Key') || cookieKey(request);
  return given === want;
}

/* The key screen. Served with 200 when no key was given (so a link whose
   ?k= got cut still lands somewhere useful) and with 403 when a wrong key was
   tried. It never echoes what was typed and never carries the real key. */
function gatePage(wrong) {
  const err = wrong
    ? '<div class="err">المفتاح مش صح. راجع اللينك وجرّب تاني.</div>'
    : '';
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow">
<title>PodForge — المفتاح</title>
<style>
:root{--ink:#0b1b33;--ink3:#7b8aa5;--blue900:#08203f;--blue700:#0f3f86;--blue600:#1457c0;--blue500:#1e6bef;
--blue100:#dbe8ff;--blue50:#eef4ff;--line:#dde6f4;--bg:#f4f7fc}
*{box-sizing:border-box}
html,body{margin:0}
body{min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);padding:24px 18px;
font-family:"Segoe UI","Noto Kufi Arabic","Noto Sans Arabic",system-ui,-apple-system,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{width:100%;max-width:390px}
.brand{display:flex;align-items:center;gap:9px;justify-content:center;margin-bottom:16px}
.logo{width:34px;height:34px;border-radius:11px;display:grid;place-items:center;
background:linear-gradient(150deg,var(--blue500),var(--blue700));box-shadow:0 4px 14px rgba(12,40,90,.07)}
.logo svg{width:19px;height:19px;color:#fff}
.brand-name{font-size:17px;font-weight:800;color:var(--blue900)}
.brand-sub{font-size:11.5px;color:var(--ink3);margin-top:1px}
.card{background:#fff;border:1px solid var(--line);border-radius:18px;padding:20px 18px;
box-shadow:0 10px 26px rgba(12,40,90,.09)}
h1{font-size:15.5px;margin:0 0 6px;color:var(--blue900)}
p{font-size:12.5px;color:var(--ink3);line-height:1.7;margin:0 0 14px}
label{display:block;font-size:12px;font-weight:700;color:var(--blue700);margin-bottom:6px}
input{width:100%;font:inherit;font-size:14px;padding:12px 13px;border:1px solid var(--blue100);border-radius:13px;
background:var(--blue50);color:var(--ink);direction:ltr;text-align:left;outline:none}
input:focus{border-color:var(--blue500);background:#fff}
button{width:100%;margin-top:12px;font:inherit;font-size:13.5px;font-weight:800;color:#fff;
background:var(--blue600);border:0;border-radius:999px;padding:13px;box-shadow:0 6px 16px rgba(20,87,192,.25)}
button:active{transform:scale(.98)}
.err{margin-top:12px;font-size:12.5px;color:#a3260f;background:#fdece8;border-radius:11px;padding:10px 12px;line-height:1.6}
.foot{margin-top:14px;font-size:11.5px;color:var(--ink3);text-align:center;line-height:1.7}
</style></head>
<body><div class="wrap">
  <div class="brand">
    <div class="logo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/></svg></div>
    <div><div class="brand-name">PodForge</div><div class="brand-sub">اللي الناس بتدوره</div></div>
  </div>
  <div class="card">
    <h1>الصفحة دي محتاجة المفتاح</h1>
    <p>لو اللينك اللي معاك اتقطع، الزق المفتاح هنا وهتفتح. بعد كده الصفحة هتفتح عادي من غير مفتاح.</p>
    <form method="post" action="/analytics">
      <label for="k">المفتاح</label>
      <input id="k" name="k" type="text" inputmode="latin" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="الصق المفتاح هنا" autofocus>
      <button type="submit">افتح</button>
    </form>
    ${err}
  </div>
  <div class="foot">السجل فيه الكلمة، عدد النتائج، والوقت بس. مفيش أي حاجة تدل على اللي بحث.</div>
</div></body></html>`;
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
  };
  return new Response(html, { status: wrong ? 403 : 200, headers });
}

function dashHeaders(setCookie) {
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
  };
  if (setCookie) headers['Set-Cookie'] = `pfan=${encodeURIComponent(setCookie)}; Path=/; Max-Age=31536000; SameSite=Lax; Secure; HttpOnly`;
  return headers;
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

/* What may come back through the audio proxy. Only media: with anything else
   allowed, an attacker points the proxy at a page of their own and the worker's
   own domain renders it - an SVG served as image/svg+xml runs its script on this
   origin, next to the analytics cookie. */
const MEDIA_TYPE = /^(audio\/|video\/(mp4|mpeg|webm|ogg|3gpp)|application\/(ogg|octet-stream|vnd\.apple\.mpegurl|x-mpegurl|mpegurl|mp4|vnd\.rn-realmedia|aac))/i;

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

/* The same relevance rule the app uses, applied here so anything calling the
   API gets the same answer: for a multi-word query most of the words must
   match, and at least one of them exactly or as a prefix. Apple happily
   returns a show that shares one word with a person's name. */
function relevantShows(items, q) {
  const terms = normAr(q).split(' ').filter(Boolean);
  if (!terms.length || terms.length === 1) return items;
  const need = Math.max(1, Math.ceil(terms.length * 0.5));
  const scored = [];
  for (const p of items) {
    const sc = scoreTitle(`${p.title || ''} ${p.author || ''}`, terms);
    if (sc.matched >= need && sc.score >= 3) scored.push([sc.matched, sc.score, p]);
  }
  scored.sort((a, b) => b[0] - a[0] || b[1] - a[1] || String(a[2].title).length - String(b[2].title).length);
  return scored.map((r) => r[2]);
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
async function logSearch(env, q, items, degraded, total) {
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
  /* the titles are what he needs to see: what came back for this query, so he
     can tell what is missing. Capped, and nothing about who asked. */
  const titles = (items || []).slice(0, 6).map((p) => String((p && p.title) || '').slice(0, 90)).filter(Boolean);
  const row = { q: String(q).slice(0, 80), n: Number.isFinite(total) ? total : (items || []).length, d: degraded || '', t: now, r: titles };
  try {
    await env.PODFORGE.put(`slog:${stamp}:${Math.random().toString(36).slice(2, 7)}`, JSON.stringify(row), { expirationTtl: 2592000 });
  } catch {
    /* a log that cannot be written must never cost a search */
  }
}

/* Podcast Index first: it indexes episodes by the people in them, which is the
   only reliable way to answer "where was this guest". It needs the key pair,
   so it stays dark until PI_KEY and PI_SECRET exist on the worker. */
async function sha1Hex(str) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function piByPerson(env, q, limit) {
  if (!env || !env.PI_KEY || !env.PI_SECRET) return null;
  const at = Math.floor(Date.now() / 1000);
  const auth = await sha1Hex(String(env.PI_KEY) + String(env.PI_SECRET) + at);
  const res = await fetchWithTimeout(
    `https://api.podcastindex.org/api/1.0/search/byperson?q=${encodeURIComponent(q)}&max=${limit}`,
    { headers: { 'X-Auth-Key': String(env.PI_KEY), 'X-Auth-Date': String(at), Authorization: auth, 'User-Agent': UA } },
    6000
  );
  if (!res.ok) throw new Error('pi ' + res.status);
  const data = await res.json();
  return (data.items || [])
    .map((it) => ({
      id: String(it.id || ''),
      title: String(it.title || '').slice(0, 160),
      show: String(it.feedTitle || '').slice(0, 120),
      showId: '',
      feedUrl: String(it.feedUrl || ''),
      art: String(it.image || it.feedImage || ''),
      date: it.datePublished ? new Date(it.datePublished * 1000).toISOString().slice(0, 10) : '',
    }))
    .filter((e) => e.title && e.show);
}

/* People search for a person, and a person is usually a guest, not a show
   owner. Apple's episode entity is the only free index that carries that, and
   it returns the show name with every episode. */
async function searchEpisodes(q, cc, limit) {
  try {
    const data = await fetchJson(
      `https://itunes.apple.com/search?media=podcast&entity=podcastEpisode&limit=${limit}&country=${cc}&term=${encodeURIComponent(q)}`,
      4500
    );
    return (data.results || [])
      .map((r) => ({
        id: String(r.trackId || ''),
        title: String(r.trackName || '').slice(0, 160),
        show: String(r.collectionName || '').slice(0, 120),
        showId: String(r.collectionId || ''),
        art: String(r.artworkUrl100 || r.artworkUrl60 || ''),
        date: String(r.releaseDate || '').slice(0, 10),
      }))
      .filter((e) => e.title && e.show && e.showId);
  } catch {
    return [];
  }
}

/* Browsing pages through the same catalogue the search reads, so the two
   never disagree. Arabic first, then the rest, each walked in a seeded order
   so a session sees the whole catalogue instead of the same top of the list. */
async function browseRoute(url, req, ctx, env) {
  const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '24', 10) || 24, 1), 60);
  const seed = Math.abs(parseInt(url.searchParams.get('seed') || '1', 10) || 1);
  return cached(req, ctx, 600, async () => {
    let rows = [];
    try {
      const raw = env && env.PODFORGE ? await env.PODFORGE.get('catalog:all') : null;
      if (raw) rows = JSON.parse(raw);
    } catch {
      rows = [];
    }
    rows = (Array.isArray(rows) ? rows : []).filter((r) => r && r.title && /^https?:/i.test(String(r.feed || '')));
    const isAr = (r) => /[\u0600-\u06FF]/.test(String(r.title || ''));
    const ar = [];
    const rest = [];
    for (const r of rows) (isAr(r) ? ar : rest).push(r);
    const shuffle = (arr, salt) => {
      const out = arr.slice();
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = (Math.imul(i + salt + 1, 2654435761) >>> 0) % (i + 1);
        const t = out[i];
        out[i] = out[j];
        out[j] = t;
      }
      return out;
    };
    const ordered = [...shuffle(ar, seed), ...shuffle(rest, seed + 7919)];
    const page = ordered.slice(offset, offset + limit).map((r) => ({
      id: String(r.id || ''),
      title: String(r.title || ''),
      art: String(r.art || ''),
      feed: String(r.feed || ''),
      genre: String(r.genre || ''),
      cc: String(r.cc || ''),
    }));
    return json({ items: page, total: ordered.length, arabic: ar.length, offset, limit }, 600);
  });
}

/* Apple's search endpoint refuses datacenter addresses often enough that the
   app has to have an answer that does not need it. The whole show catalogue
   sits in KV for exactly that: a token match over 2,000 shows costs nothing
   and comes back with a real RSS feed for every hit. */
async function catalogSearch(env, q, limit) {
  if (!env || !env.PODFORGE) return [];
  try {
    const raw = await env.PODFORGE.get('catalog:all');
    if (!raw) return [];
    const rows = JSON.parse(raw);
    const nq = normAr(q).toLowerCase();
    const toks = nq.split(/\s+/).filter((t) => t.length > 1);
    if (!nq) return [];
    const hits = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      const t = normAr(r.title || '').toLowerCase();
      if (!t) continue;
      let score = 0;
      if (t === nq) score = 100;
      else if (t.includes(nq)) score = 60;
      else if (toks.length) {
        const hit = toks.filter((tk) => t.includes(tk)).length;
        if (hit) score = (20 * hit) / toks.length;
      }
      /* A topic is rarely in the show's name. Its genre is the next best signal
         the catalogue carries, so "علم نفس" can reach psychology shows. */
      if (!score) {
        const g = normAr(r.genre || '').toLowerCase();
        if (g && toks.length) {
          const ghit = toks.filter((tk) => g.includes(tk) || tk.includes(g)).length;
          if (ghit) score = (8 * ghit) / toks.length;
        }
      }
      if (score > 0) hits.push({ score, r });
    }
    return hits
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ r }) => ({
        id: String(r.id || ''),
        title: String(r.title || ''),
        author: '',
        art: String(r.art || ''),
        feed: String(r.feed || ''),
        genre: String(r.genre || ''),
        cc: String(r.cc || ''),
        episodes: 0,
      }))
      .filter((x) => x.title && x.feed);
  } catch {
    return [];
  }
}

/* A second free podcast index. fyyd hands over the public RSS feed with every
   hit, so anything it adds here is playable in the same player. No key. */
async function fyydSearch(q, limit) {
  try {
    const data = await fetchJson(
      `https://api.fyyd.de/0.2/search/podcast?title=${encodeURIComponent(q)}&count=${limit}`,
      5000
    );
    return (data.data || [])
      .map((p) => ({
        id: 'fyyd' + String(p.id || ''),
        title: String(p.title || '').slice(0, 160),
        author: String(p.author || p.owner || ''),
        art: String(p.imgURL || p.layoutImageURL || p.thumbImageURL || ''),
        feed: String(p.xmlURL || ''),
        genre: '',
        cc: String(p.language || '').slice(0, 2),
        episodes: 0,
        last: String(p.lastpub || '').slice(0, 10),
      }))
      .filter((p) => p.title && p.feed && /^https?:/i.test(p.feed))
      /* A dead feed is not a source: anything silent for two years is dropped,
         and what is left comes back newest first. */
      .filter((p) => {
        const t = Date.parse(p.last || '');
        return !Number.isFinite(t) || Date.now() - t < 730 * 864e5;
      })
      .sort((a, b) => (Date.parse(b.last || 0) || 0) - (Date.parse(a.last || 0) || 0));
  } catch {
    return [];
  }
}

/* A second free radio directory. TuneIn's search needs no key and its stream
   links are plain HTTP redirects to the station, which the audio proxy follows. */
async function tuneinSearch(q, limit) {
  try {
    const data = await fetchJson(
      `https://opml.radiotime.com/Search.ashx?query=${encodeURIComponent(q)}&render=json&formats=mp3,aac`,
      5000
    );
    const body = (data && data.body) || [];
    return body
      .filter((b) => b && b.guide_id && (b.type === 'audio' || b.item === 'station'))
      .map((b) => ({
        id: 'tunein:' + String(b.guide_id),
        title: String(b.text || '').slice(0, 120),
        url: `https://opml.radiotime.com/Tune.ashx?id=${encodeURIComponent(b.guide_id)}`,
        art: String(b.image || '').replace(/^http:/i, 'https:'),
        tags: String(b.subtext || '')
          .split(/[,،]/)
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 3),
        country: '',
        cc: '',
        bitrate: 0,
        codec: '',
        votes: 0,
        source: 'tunein',
      }))
      .filter((s) => s.title && s.url)
      .slice(0, limit);
  } catch {
    return [];
  }
}

/* The strip at the top of the app says "latest episodes", so it has to be the
   newest episodes anywhere, not the newest from whichever shows happen to be
   first in the catalog. The pool of feeds that publish recently lives in KV;
   a different slice of it is read every ten minutes. */
async function latestRoute(url, req, ctx, env) {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '12', 10) || 12, 1), 24);
  return cached(req, ctx, 600, async () => {
    let pool = [];
    if (env && env.PODFORGE) {
      try {
        const raw = await env.PODFORGE.get('feeds:active');
        if (raw) pool = JSON.parse(raw) || [];
      } catch {
        pool = [];
      }
    }
    pool = (Array.isArray(pool) ? pool : []).filter((s) => s && /^https?:/i.test(String(s.feed || '')));
    if (!pool.length) return json({ items: [], pool: 0 }, 600);
    /* Arabic first: the app is Arabic, so most of the strip is Arabic shows,
       with a few from the rest of the world. Both halves walk the pool with a
       stride, so a slice is spread across the whole list instead of sitting in
       one alphabetical clump. */
    const isAr = (x) => /[\u0600-\u06FF]/.test(String(x.title || ''));
    const arabic = pool.filter(isAr);
    const rest = pool.filter((x) => !isAr(x));
    const bucket = Math.floor(Date.now() / 600000);
    const stride = 37;
    const walk = (arr, n, salt) => {
      const out = [];
      if (!arr.length) return out;
      let at = (bucket * 11 + salt) % arr.length;
      for (let i = 0; i < Math.min(n, arr.length); i += 1) {
        out.push(arr[at % arr.length]);
        at += stride;
      }
      return out;
    };
    const picked = [...walk(arabic, 22, 5), ...walk(rest, 10, 17)];
    const out = [];
    await Promise.all(
      picked.map(async (s) => {
        try {
          const res = await fetchWithTimeout(s.feed, {
            headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' },
            redirect: 'follow',
          }, 6000);
          if (!res.ok) return;
          const text = await readCapped(res);
          if (!/<rss|<feed/i.test(text.slice(0, 2000))) return;
          const feed = parseFeed(text);
          const eps = (feed.episodes || []).filter((e) => e.audio && e.date && safeUrl(e.audio));
          if (!eps.length) return;
          const show = {
            id: s.id || '',
            title: feed.title || s.title || '',
            art: feed.image || s.art || '',
            feed: s.feed,
            cc: s.cc || '',
            genre: s.genre || '',
          };
          eps
            .slice()
            .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0))
            .slice(0, 2)
            .forEach((ep) => {
              out.push({
                ep: {
                  id: ep.id || ep.audio,
                  title: ep.title,
                  audio: ep.audio,
                  type: ep.type,
                  bytes: ep.bytes,
                  duration: Number(ep.duration) || 0,
                  date: ep.date || '',
                  image: ep.image || show.art,
                  link: ep.link || '',
                },
                show,
              });
            });
        } catch {
          /* one dead feed must not empty the strip */
        }
      })
    );
    /* A plain sort by date would fill the strip with whichever language
       publishes most often, and the app is Arabic. So the Arabic episodes get
       a quota and the rest fill what is left; each side is newest first. */
    const byDate = (a, b) => Date.parse(b.ep.date || 0) - Date.parse(a.ep.date || 0);
    const arQuota = Math.max(1, Math.round(limit * 0.6));
    const arItems = out.filter((x) => isAr(x.show)).sort(byDate).slice(0, arQuota);
    const otherItems = out.filter((x) => !isAr(x.show)).sort(byDate).slice(0, Math.max(0, limit - arItems.length));
    const items = [...arItems, ...otherItems].sort(byDate).slice(0, limit);
    return json({ items, pool: pool.length, arabic: arabic.length, sampled: picked.length, arabicItems: arItems.length }, 600);
  });
}

async function searchPodcasts(url, req, ctx, env) {
  const t0 = Date.now();
  const q = (url.searchParams.get('q') || '').trim();
  if (!q) return json({ items: [] }, 0);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '24', 10) || 24, 1), 50);
  const cc = (url.searchParams.get('cc') || 'us').replace(/[^a-z]/gi, '').slice(0, 2) || 'us';
  /* Not cached: the answer depends on whether Apple is throttling right now,
     and a cached failure is exactly what used to hide results for six hours. */
  let episodes = [];
  let degraded = '';
  const sources = [];

  /* Every index is asked at the same time with its own deadline. Asking them
     one after another meant a throttled Apple call could eat the whole search,
     and the second index only ever got a turn when the first found nothing,
     which is how "everything he sees is Apple" happened. */
  const deadline = (p, ms) =>
    Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
  const appleUrl = (c) =>
    `https://itunes.apple.com/search?media=podcast&entity=podcast&limit=${limit}&country=${c}&term=${encodeURIComponent(q)}`;
  const appleFetch = async (c) => {
    try {
      return await fetchJson(appleUrl(c), 2500);
    } catch (err) {
      await new Promise((r) => setTimeout(r, 250));
      return await fetchJson(appleUrl(c), 2500);
    }
  };
  const appleAll = async () => {
    const [own, world] = await Promise.all([
      appleFetch(cc),
      cc === 'us' ? Promise.resolve(null) : appleFetch('us').catch(() => null),
    ]);
    const seenIds = new Set();
    const shows = [];
    for (const r of [...((own && own.results) || []), ...((world && world.results) || [])]) {
      const p = podcastFromItunes(r);
      if (!p.title || !p.art || seenIds.has(p.id)) continue;
      seenIds.add(p.id);
      shows.push(p);
    }
    return shows;
  };

  const [appleShows, localRows, secondRows] = await Promise.all([
    deadline(
      appleAll().catch((err) => {
        degraded = 'apple:' + String((err && err.message) || err).slice(0, 40);
        return null;
      }),
      3600
    ),
    deadline(catalogSearch(env, q, limit).catch(() => []), 1400),
    deadline(fyydSearch(q, 12).catch(() => []), 3600),
  ]);

  const out = [];
  const seenTitles = new Set();
  const take = (list, src, cap) => {
    let n = 0;
    for (const p of list || []) {
      if (n >= cap) break;
      const k = normAr(p.title || '').toLowerCase();
      if (!k || seenTitles.has(k)) continue;
      seenTitles.add(k);
      out.push({ ...p, src });
      n += 1;
    }
    if (n && !sources.includes(src)) sources.push(src);
  };

  /* fyyd answers loosely: for a one-word query it returns shows that share no
     word with it. Those rows have to contain the term to be worth a slot. */
  const strict = (rows) => {
    const terms = normAr(q).split(' ').filter(Boolean);
    if (terms.length > 1) return rows;
    const t = (terms[0] || '').toLowerCase();
    if (!t) return rows;
    return rows.filter((p) => normAr(`${p.title || ''} ${p.author || ''}`).toLowerCase().includes(t));
  };
  take(appleShows ? relevantShows(appleShows, q) : [], 'apple', limit);
  /* Catalogue before the second index: a title match beats a loose one. */
  take(relevantShows(localRows || [], q), 'catalog', Math.max(1, limit - 6));
  /* Then the second index gets slots of its own rather than whatever is left,
     which is the whole point of having a second index. */
  take(strict(relevantShows(secondRows || [], q)), 'fyyd', Math.min(6, limit));

  if (!out.length) {
    /* Apple down and the other two silent: the charts are the last opinion. */
    try {
      /* The charts read several markets and are not fast: they get what is
         left of the budget and no more. */
      const chart = relevantShows(await deadline(chartSearch(q, cc, limit), Math.max(700, 3500 - (Date.now() - t0))), q);
      if (chart.length) take(chart, 'charts', limit);
      else if (degraded) degraded = 'apple-empty';
    } catch {
      if (!degraded) degraded = 'charts';
    }
  }
  const items = out.slice(0, limit);

  /* Episodes are a second Apple call, so they only run when the shows came
     back thin: that is exactly the person-as-guest case, and it is bounded so
     a throttled index cannot stretch the search past four seconds. */
  if (items.length < 3) {
    /* Hard ceiling: whatever is left of the four-second budget is all the
       episode path gets, so a slow index cannot stretch the search. */
    const left = Math.max(600, 4000 - (Date.now() - t0));
    const cacheKey = 'ep:' + normAr(q).slice(0, 60);
    if (env && env.PODFORGE) {
      try {
        const raw = await env.PODFORGE.get(cacheKey);
        if (raw) episodes = JSON.parse(raw) || [];
      } catch {
        /* ignore a damaged cache row */
      }
    }
    if (!episodes.length) {
      try {
        const fromPi = await deadline(piByPerson(env, q, 12), Math.min(left, 1200));
        if (fromPi && fromPi.length) episodes = fromPi;
      } catch {
        /* PI down, refused or unkeyed: fall through to Apple */
      }
    }
    if (!episodes.length) episodes = (await deadline(searchEpisodes(q, cc, 12), left)) || [];
    if (episodes.length && env && env.PODFORGE) {
      try {
        await env.PODFORGE.put(cacheKey, JSON.stringify(episodes), { expirationTtl: 21600 });
      } catch {
        /* a cache that cannot be written must not fail the search */
      }
    }
  }
  return json({ items, episodes, q, cc, sources, ms: Date.now() - t0, ...(degraded ? { degraded } : {}) }, 0);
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
    /* A freshness probe only needs the newest two, not the whole feed. */
    if (url.searchParams.get('newest')) {
      const eps = (feed.episodes || []).filter((e) => e.audio && e.date);
      const newest = eps
        .slice()
        .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0))
        .slice(0, 2);
      return json({ title: feed.title, image: feed.image, link: feed.link, newest }, 1800);
    }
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
    const sources = ['radio-browser'];
    /* TuneIn is the second directory, asked only when there is a query: it is
       the one that carries stations the open directory has never indexed. */
    if (q && items.length < limit) {
      const extra = await tuneinSearch(q, limit);
      if (extra.length) {
        const seen = new Set(items.map((s) => (s.title || '').trim().toLowerCase()));
        for (const st of extra) {
          const k = (st.title || '').trim().toLowerCase();
          if (!k || seen.has(k)) continue;
          seen.add(k);
          items.push(st);
          if (items.length >= limit) break;
        }
        sources.push('tunein');
      }
    }
    return json({ items, q, country, sources }, 3600);
  });
}

async function audioRoute(request, url, depth = 0) {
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
  /* A directory answers with a one-line playlist instead of the stream itself.
     Read it and proxy the address inside, so the player still gets audio. */
  if (depth < 2 && /mpegurl|m3u|scpls|pls|xspf/i.test(type)) {
    let inner = '';
    try {
      const body = (await upstream.text()).slice(0, 4000);
      inner = (body.match(/https?:\/\/[^\s"'<>]+/) || [])[0] || '';
    } catch {
      inner = '';
    }
    const next = inner ? safeUrl(inner) : null;
    if (next) {
      const hop = new URL(url.toString());
      hop.searchParams.set('u', next.toString());
      return audioRoute(request, hop, depth + 1);
    }
    return json({ error: 'playlist' }, 0, 415);
  }
  if (!MEDIA_TYPE.test(type)) return json({ error: 'not audio' }, 0, 415);
  const out = new Response(upstream.body, { status: upstream.status });
  out.headers.set('Content-Type', type);
  /* a browser must not be able to guess its way to markup from here */
  out.headers.set('X-Content-Type-Options', 'nosniff');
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
    /* What people search for, as counts only. No names, no addresses, no
       timestamps: the log row holds a query, a result count and the titles it
       returned, and this hands back just the query and how often it was asked.
       Public on purpose, so the page can show it without carrying a key. */
    if (path === '/api/trending') {
      if (!appAsks(request)) return json({ error: 'origin' }, 0, 403);
      const gate = rateLimit(`trend:${clientIp(request)}`, 60, 6e4);
      if (!gate.ok) return tooMany(gate.retry);
      return cached(request, ctx, 120, async () => {
        const list = await env.PODFORGE.list({ prefix: 'slog:', limit: 1000 });
        const counts = new Map();
        let rows = 0;
        for (const k of list.keys) {
          const raw = await env.PODFORGE.get(k.name);
          if (!raw) continue;
          try {
            const r = JSON.parse(raw);
            const q = String(r.q || '').trim().slice(0, 60);
            if (!q) continue;
            rows += 1;
            counts.set(q, (counts.get(q) || 0) + 1);
          } catch {
            /* skip a damaged row */
          }
        }
        /* Typing "صلاح ابو المجد" leaves rows for "صلاح ا", "صلاح ابو" and so
           on. A fragment that is only the start of a longer query asked at
           least as often is the same person still typing, so it is dropped. */
        const all = [...counts.entries()].map(([q, c]) => ({ q, c })).filter((e) => e.q.length >= 2);
        const kept = all.filter((e) => !all.some((o) => o !== e && o.q.length > e.q.length && o.q.startsWith(e.q) && o.c >= e.c));
        /* One search is noise: a typo, a keyboard mash, a term someone tried
           once. Only a term asked more than once is shown. */
        const shown = kept.filter((e) => e.c >= 2);
        const top = shown.sort((a, b) => b.c - a.c || a.q.localeCompare(b.q)).slice(0, 20);
        return json({ ok: true, searches: rows, min: 2, terms: shown.length, top }, 120);
      });
    }
    if (path === '/api/searchlog') {
      if (!analyticsOk(request, env, url)) return json({ error: 'auth' }, 0, 403);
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
    if (path === '/analytics' || path.startsWith('/analytics/')) {
      /* three ways in: /analytics/<key> (survives tap-to-open best), ?k=<key>,
         or the cookie set by either. No key at all gets the key screen, not a
         dead 403, because a link whose ?k= got cut has to land somewhere. */
      const want = env && env.ANALYTICS_KEY;
      let pathKey = '';
      if (path.startsWith('/analytics/')) {
        try { pathKey = decodeURIComponent(path.slice('/analytics/'.length)); } catch (e) { pathKey = ''; }
      }
      if (request.method === 'POST') {
        const body = await request.text();
        const typed = (new URLSearchParams(body).get('k') || '').trim();
        if (want && typed && typed === want) {
          return new Response(null, { status: 303, headers: { Location: '/analytics', 'Cache-Control': 'no-store', 'Set-Cookie': dashHeaders(typed)['Set-Cookie'] } });
        }
        return gatePage(true);
      }
      if (pathKey) {
        if (want && pathKey.trim() === want) return new Response(ANALYTICS_HTML, { headers: dashHeaders(pathKey.trim()) });
        return gatePage(true);
      }
      const qk = (url.searchParams.get('k') || '').trim();
      if (qk) {
        if (want && qk === want) return new Response(ANALYTICS_HTML, { headers: dashHeaders(qk) });
        return gatePage(true);
      }
      if (want && cookieKey(request) === want) return new Response(ANALYTICS_HTML, { headers: dashHeaders() });
      return gatePage(false);
    }
    if (path === '/api/search/episodes/save' && request.method === 'POST') {
      /* the phone's own Apple call found these, so store them here: the next
         ask for the same words answers from the cache with no provider call */
      const body = await jsonBody(request);
      const key = normAr(body.q || '').slice(0, 60);
      const list = Array.isArray(body.episodes) ? body.episodes.slice(0, 12) : [];
      const clean = list
        .map((e) => ({
          id: String(e.id || '').slice(0, 40),
          title: String(e.title || '').slice(0, 160),
          show: String(e.show || '').slice(0, 120),
          showId: String(e.showId || '').slice(0, 40),
          art: String(e.art || '').slice(0, 300),
          date: String(e.date || '').slice(0, 10),
        }))
        .filter((e) => e.title && e.show);
      if (!key || !clean.length) return json({ ok: false }, 0, 400);
      try {
        await env.PODFORGE.put('ep:' + key, JSON.stringify(clean), { expirationTtl: 21600 });
      } catch {
        return json({ ok: false }, 0, 500);
      }
      return json({ ok: true, saved: clean.length }, 0);
    }
    if (path === '/api/searchlog/report' && request.method === 'POST') {
      /* the app reports what the person actually saw, including its own catalog
         rows, so the log is the real answer and not just Apple's half */
      const body = await jsonBody(request);
      const q = String(body.q || '').slice(0, 80);
      if (!q) return json({ ok: false }, 0, 400);
      const items = Array.isArray(body.r) ? body.r.map((t) => ({ title: String(t).slice(0, 90) })) : [];
      await logSearch(env, q, items, String(body.d || '').slice(0, 20), Number(body.n) || 0);
      return json({ ok: true }, 0);
    }
    if (path === '/api/searchlog/reset' && request.method === 'POST') {
      /* the page sends this header; it keeps a stray form post or a crawler from
         wiping the log by accident, nothing more */
      if (request.headers.get('X-PodForge-Analytics') !== '1') return json({ error: 'nope' }, 0, 403);
      if (!analyticsOk(request, env, url)) return json({ error: 'auth' }, 0, 403);
      let deleted = 0;
      let cursor;
      for (let round = 0; round < 20; round += 1) {
        const page = await env.PODFORGE.list({ prefix: 'slog:', cursor, limit: 1000 });
        for (const k of page.keys) {
          await env.PODFORGE.delete(k.name);
          deleted += 1;
        }
        if (page.list_complete) break;
        cursor = page.cursor;
      }
      return json({ ok: true, deleted }, 0);
    }
    if (path === '/api/top') return topPodcasts(url, request, ctx);
    if (path === '/api/lookup') return lookupPodcast(url, request, ctx);
    if (path === '/api/latest') return latestRoute(url, request, ctx, env);
    if (path === '/api/browse') return browseRoute(url, request, ctx, env);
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
