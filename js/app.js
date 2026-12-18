/* A browser in a locked-down private mode throws on every localStorage call.
   That used to take the whole boot with it: two uncaught errors and then a
   player update before the code that owns it had run. If the store cannot be
   written, the app runs on an in-memory copy for this visit - nothing is
   remembered, everything still works. */
(function () {
  try {
    const probe = '__pf_probe';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return;
  } catch (e) { /* storage is not usable, fall through to the shim */ }
  const mem = new Map();
  const shim = {
    getItem: (k) => (mem.has(String(k)) ? mem.get(String(k)) : null),
    setItem: (k, v) => { mem.set(String(k), String(v)); },
    removeItem: (k) => { mem.delete(String(k)); },
    clear: () => { mem.clear(); },
    key: (i) => { const ks = [...mem.keys()]; return i < ks.length ? ks[i] : null; },
    get length() { return mem.size; },
  };
  try { Object.defineProperty(window, 'localStorage', { configurable: true, get: () => shim }); } catch (e) { /* nothing else to try */ }
})();

/* PodForge — one player for every podcast and radio station.
   Arabic RTL UI. Search goes through the PodForge edge worker, which caches
   the open sources at the edge; audio always comes from the publisher. */
window.__podforgeBuild = '2026-12-18T18:50:00Z';

/* The build id, checked against our own Worker instead of the CDN: if the Worker
   says a newer build exists, reload exactly once. Guarded so it cannot loop, and
   it runs on load and whenever the tab comes back to the foreground. */
const BUILD_API = 'https://podforge-api.josami0001.workers.dev/api/version';
let pendingReload = false;
async function checkBuild() {
  /* A reload would cut the audio, so a new build waits until nothing plays. */
  if (audio && audio.src && !audio.paused) {
    pendingReload = true;
    return;
  }
  try {
    const res = await fetch(BUILD_API, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const here = window.__podforgeBuild;
    if (!data || !data.build || !here || here === 'dev' || data.build === here) return;
    // The Worker knows the build the moment it is pushed, but the CDN can take a
    // minute to serve it. So one reload per build per 45s, at most three tries:
    // a phone that comes back too early simply tries again on the next visit.
    let rec = {};
    try { rec = JSON.parse(sessionStorage.getItem('podforge.reloadFor') || '{}') || {}; } catch { rec = {}; }
    const sameBuild = rec.build === data.build;
    if (sameBuild && Date.now() - (rec.at || 0) < 45000) return;
    const tries = sameBuild ? (rec.tries || 0) : 0;
    if (tries >= 3) return;
    sessionStorage.setItem('podforge.reloadFor', JSON.stringify({ build: data.build, at: Date.now(), tries: tries + 1 }));
    sessionStorage.setItem('podforge.reloads', String((Number(sessionStorage.getItem('podforge.reloads')) || 0) + 1));
    location.reload();
  } catch { /* offline: keep running what we have */ }
}
window.__pfCheckBuild = checkBuild;
window.addEventListener('load', checkBuild);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkBuild(); });
'use strict';

const WORKER = 'https://podforge-api.josami0001.workers.dev';
const K = {
  subs: 'podforge.subs',
  removed: 'podforge.removed',
  progress: 'podforge.progress',
  speed: 'podforge.speed',
  last: 'podforge.last',
  repeat: 'podforge.repeat',
  auto: 'podforge.auto',
  latest: 'podforge.latest',
  radio: 'podforge.radio',
  favs: 'podforge.favs',
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const esc = (v) =>
  String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Where the sound comes from, as a plain line of fact: no warning, no colour.
   Radio is not shown at all - a station streaming from its own host is normal -
   and a podcast gets one muted line with the host the audio comes from. */
const sourceUrl = (u) => {
  try {
    const x = new URL(String(u || ''), location.href);
    if (/\/api\/audio$/.test(x.pathname) && x.searchParams.get('u')) return new URL(x.searchParams.get('u'));
    return x;
  } catch (e) { return null; }
};
const hostOf = (u) => { const x = sourceUrl(u); return x ? x.hostname.replace(/^www\./, '') : ''; };
const audioSourceLine = (cur) => {
  if (!cur || cur.live || cur.kind === 'station') return { text: '', diff: false };
  const raw = cur.src || (cur.episode && cur.episode.audio) || '';
  const now = sourceUrl(raw);
  if (!now) return { text: '', diff: false };
  return { text: 'الصوت من ' + now.hostname.replace(/^www\./, ''), diff: false };
};

const safeHttp = (u) => {
  try {
    const url = new URL(String(u || ''), location.href);
    return /^https?:$/.test(url.protocol) ? url.toString() : '';
  } catch {
    return '';
  }
};

/* Arabic-aware normaliser: people type ا for أ, ه for ة, and leave out the
   little marks, so both sides of a search get flattened before comparing. */
const normAr = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/(.)\1+/g, '$1')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const ARABIC_COUNTRIES = ['eg', 'sa', 'ae', 'ma', 'dz', 'tn', 'jo', 'kw', 'qa', 'bh', 'lb', 'iq'];

const fmtTime = (sec) => {
  if (!Number.isFinite(sec) || sec < 0) return '--:--';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};

const fmtDate = (iso) => {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  try {
    return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(t));
  } catch {
    return new Date(t).toISOString().slice(0, 10);
  }
};

const fmtBytes = (n) => {
  if (!Number.isFinite(n) || n <= 0) return '';
  const mb = n / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(mb >= 10 ? 0 : 1)} ميجا` : `${Math.max(1, Math.round(n / 1024))} كيلو`;
};

const readJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked */
  }
};

/* ---------------------------------------------------------------- *
 * IndexedDB — downloaded audio
 * ---------------------------------------------------------------- */
let dbPromise = null;
function db() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open('podforge', 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
async function idbRun(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('audio', mode);
    const store = tx.objectStore('audio');
    let out;
    try {
      out = fn(store);
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
const idbPut = (key, val) => idbRun('readwrite', (s) => s.put(val, key));
const idbGet = (key) => idbRun('readonly', (s) => s.get(key));
const idbDel = (key) => idbRun('readwrite', (s) => s.delete(key));
const idbAll = () =>
  idbRun('readonly', (s) => {
    const out = [];
    const cur = s.openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (c) {
        out.push(c.value);
        c.continue();
      }
    };
    return { get result() { return out; } };
  });

/* ---------------------------------------------------------------- *
 * State
 * ---------------------------------------------------------------- */
const state = {
  view: 'discover',
  podcasts: [],
  show: null,
  episodes: [],
  /* what next/previous walk through: the episode list of the show that is
     playing, which is not always the show whose page is open */
  queue: [],
  queueShow: null,
  epAsc: false,
  radio: [],
  favs: readJson(K.favs, []) || [],
  radioCountry: 'EG',
  subs: readJson(K.subs, []),
  progress: readJson(K.progress, {}),
  speed: Number(readJson(K.speed, 1)) || 1,
  downloads: {},
  current: null,
  sleepUntil: 0,
  sleepEndOfEp: false,
  repeat: readJson(K.repeat, false) === true,
  autoplay: readJson(K.auto, false) === true,
  loading: false,
  lastFiller: [],
};

const audio = $('#audio');
const player = $('#player');

/* ---------------------------------------------------------------- *
 * Toast
 * ---------------------------------------------------------------- */
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ---------------- the one-tap way back into playback ----------------
   A browser only lets a refused play start again from a real tap, so this bar
   is a button, not a message. It replaces every raw "autoplay blocked" string:
   the person never reads the browser's words, he taps تشغيل. */
function showResume(msg) {
  const bar = $('#resumeBar');
  if (!bar) return;
  $('#resumeMsg').textContent = msg || 'المتصفح محتاج دوسة منك عشان يكمّل التشغيل';
  bar.hidden = false;
}
function hideResume() {
  const bar = $('#resumeBar');
  if (bar) bar.hidden = true;
}

/* One place for every play() in the app. It runs the call in the caller's own
   task, so a play started inside a tap is still inside that tap, and it turns a
   refusal into the bar instead of an error the person cannot act on. */
function safePlay(onRefused) {
  let p;
  try {
    p = audio.play();
  } catch (err) {
    showResume();
    if (onRefused) onRefused(err);
    return;
  }
  if (!p || typeof p.then !== 'function') return;
  p.then(() => { hideResume(); }).catch((err) => {
    const refused = !err || err.name === 'NotAllowedError' || err.name === 'AbortError'
      || /gesture|autoplay|allow/i.test(String(err && err.message));
    state.wantPlaying = false;
    if (typeof updatePlayer === 'function') updatePlayer();
    if (typeof syncFullPlayer === 'function') { try { syncFullPlayer(); } catch {} }
    if (refused) showResume();
    else showResume('الصوت مش راضي يشتغل — دوس تشغيل أو جرّب حلقة تانية');
    if (onRefused) onRefused(err);
  });
}

/* ---------------------------------------------------------------- *
 * API
 * ---------------------------------------------------------------- */
async function api(path, params = {}, signal, timeoutMs = 12000) {
  const url = new URL(WORKER + path);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  });
  /* A request that never answers leaves the search on "بندوّر" for ever, which
     looks exactly like a frozen app. Give it a deadline, and keep the deadline
     apart from the caller's own abort: an abort means a newer query is coming,
     a timeout means the answer is not coming at all. */
  const ctrl = new AbortController();
  let timedOut = false;
  const relay = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', relay, { once: true });
  }
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  /* The server answers 429 when one address asks too often, which fast typing
     can do on its own. One short retry, honouring its Retry-After, turns that
     from a visible error into a slightly later answer; a second 429 still
     surfaces, so a real block is never hidden. */
  const run = async () => {
    const res = await fetch(url.toString(), { signal: ctrl.signal });
    if (res.status === 429 && !retried) {
      retried = true;
      const wait = Math.min(2.5, Math.max(0.4, Number(res.headers.get('Retry-After') || 1)));
      await new Promise((r) => setTimeout(r, wait * 1000));
      if (!ctrl.signal.aborted) return fetch(url.toString(), { signal: ctrl.signal });
    }
    return res;
  };
  let retried = false;
  try {
    const res = await run();
    if (!res.ok) throw new Error('api ' + res.status);
    return await res.json();
  } catch (err) {
    if (timedOut) throw new Error('api timeout');
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', relay);
  }
}

/* ---------------------------------------------------------------- *
 * Views
 * ---------------------------------------------------------------- */
/* Every move between screens goes into the browser history, so the phone's back
   gesture steps back through the app instead of closing it, and the browser's
   back button returns to the screen you came from. The entry carries the view
   and, when a show is open, enough to reopen it. */
function rememberView(view, show) {
  try {
    history.pushState({ view, show: show || null }, '');
  } catch (e) { /* a browser that refuses history still works, it just steps out */ }
}

function go(view, opts = {}) {
  const changed = state.view !== view;
  state.view = view;
  if (!opts.silent && changed) rememberView(view, view === 'show' ? state.show : null);
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  if (view === 'library') renderLibrary();
  /* the list can already be here from the boot warm-up or the last visit: then
     it is drawn straight away instead of being fetched again */
  if (view === 'radio') {
    if (!state.radio.length) loadRadio();
    else if (!$('#radioGrid').children.length) renderRadio(state.radio);
  }
  if (view !== 'radio') $('#radioGrid')?.__strip?.stop();
  if (!opts.keepScroll) window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

try { history.replaceState({ view: 'discover' }, ''); } catch (e) { /* no history, no harm */ }
window.addEventListener('popstate', (e) => {
  const st = e.state;
  if (!st) { go('discover', { silent: true }); return; }
  if (st.view === 'show' && st.show && st.show.title) { openShow(st.show, { silent: true }); return; }
  go(st.view || 'discover', { silent: true });
});

/* ---------------------------------------------------------------- *
 * Cards
 * ---------------------------------------------------------------- */
function artFallback() {
  return `<svg class="ph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/></svg>`;
}

function podcastCard(p) {
  const art = safeHttp(p.art);
  const btn = document.createElement('button');
  btn.className = 'card';
  btn.type = 'button';
  if (p.id) btn.dataset.id = String(p.id);
  /* the disc sits under every cover, so a card is never an empty box while its
     artwork is still on the way or if it never arrives */
  btn.innerHTML = `
    <div class="art">${artFallback()}${art ? `<img src="${esc(art)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}</div>
    <div class="ct">${esc(p.title)}</div>
    <div class="ca">${esc(p.author || genreAr(p.genre) || '')}</div>`;
  btn.addEventListener('click', () => openShow(p));
  const im = btn.querySelector('img');
  if (im) {
    im.addEventListener('error', () => im.remove());
    if (im.complete && im.naturalWidth === 0) im.remove();
  }
  return btn;
}

/* The storefront a show was found in says nothing about its language, so the
   title's script is what counts. Persian shares the script's block but not its
   letters, so it does not count as Arabic. */
const AR_RE = /[\u0600-\u06FF]/;
const FA_RE = /[\u067E\u0686\u0698\u06AF\u06A9\u06CC]/;
const isArabicTitle = (t) => AR_RE.test(t || '') && !FA_RE.test(t || '');
const isArabicShow = (p) => isArabicTitle(p.title);

const GENRE_AR = {
  Education: 'تعليم', Comedy: 'كوميدي', News: 'أخبار', 'Society & Culture': 'مجتمع وثقافة',
  'Health & Fitness': 'صحة ورياضة', Business: 'أعمال', Technology: 'تكنولوجيا', Sports: 'رياضة',
  History: 'تاريخ', 'True Crime': 'جرايم', Arts: 'فنون', 'Kids & Family': 'أطفال وأسرة',
  'Religion & Spirituality': 'دين وروحانيات', 'TV & Film': 'تلفزيون وسينما', Music: 'موسيقى',
  Fiction: 'قصص', Government: 'حكومة', Leisure: 'ترفيه', Science: 'علوم', News: 'أخبار',
  'Personal Journals': 'يوميات', 'After Shows': 'ما بعد الحلقة', Entrepreneurship: 'ريادة أعمال',
};
const genreAr = (g) => GENRE_AR[g] || g || '';

function countryNameOf(p) {
  const hit = COUNTRIES.find(([c]) => c === (p.cc || '').toLowerCase());
  return hit ? hit[1] : '';
}

/* One or two hits get a full-width row: cover, title, a one-line description,
   and a subscribe button you can hit with a thumb. */
function podcastRow(p, withSub = true) {
  const art = safeHttp(p.art);
  const row = document.createElement('button');
  row.className = 'row-card';
  row.type = 'button';
  const meta = [genreAr(p.genre), countryNameOf(p)].filter(Boolean).join(' · ');
  const subscribed = isSubscribed(p.id);
  row.innerHTML = `
    <span class="rc-art">${art ? `<img src="${esc(art)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : artFallback()}</span>
    <span class="rc-meta">
      <span class="rc-title">${esc(p.title)}</span>
      <span class="rc-desc">${esc(p.description || meta)}</span>
    </span>
    ${withSub ? `<span class="rc-sub ${subscribed ? 'on' : ''}">${subscribed ? 'مشترك ✓' : 'اشترك'}</span>` : ''}`;
  const im = row.querySelector('img');
  if (im) im.addEventListener('error', () => { im.remove(); });
  row.addEventListener('click', () => openShow(p));
  if (withSub) {
    const sub = row.querySelector('.rc-sub');
    sub.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleSub(p);
      const on = isSubscribed(p.id);
      sub.classList.toggle('on', on);
      sub.textContent = on ? 'مشترك ✓' : 'اشترك';
    });
  }
  return row;
}

function renderPodcastList(list, target, asRows) {
  target.className = asRows ? 'rows' : 'grid';
  target.innerHTML = '';
  list.forEach((p) => target.appendChild(asRows ? podcastRow(p) : podcastCard(p)));
}

/* A row's one-line description comes from the feed, for the few hits that show
   as rows. Filler rows keep genre + country. */
async function fillRowDescriptions(list, target) {
  for (const p of list.slice(0, 2)) {
    if (!p.feed || p.description) continue;
    try {
      const data = await api('/api/feed', { u: p.feed });
      const text = (data.description || '').trim();
      if (!text) continue;
      p.description = text.length > 120 ? text.slice(0, 118) + '…' : text;
      const row = Array.from(target.children).find((el) => el.querySelector('.rc-title') && el.querySelector('.rc-title').textContent === p.title);
      const desc = row && row.querySelector('.rc-desc');
      if (desc) desc.textContent = p.description;
    } catch {
      /* keep genre + country */
    }
  }
}

function renderPodcastGrid(list, target) {
  target.innerHTML = '';
  list.forEach((p) => target.appendChild(podcastCard(p)));
}

function skeletons(target, n = 6) {
  target.innerHTML = '';
  for (let i = 0; i < n; i++) {
    const d = document.createElement('div');
    d.className = 'card';
    d.innerHTML = `<div class="art sk"></div><div class="ct sk" style="height:12px;margin-top:10px"></div><div class="ca sk" style="height:10px;width:60%"></div>`;
    target.appendChild(d);
  }
}

/* ---------------------------------------------------------------- *
 * المزيد من البودكاست - the main page keeps going at both ends
 *
 * One queue feeds both directions: pulling past the bottom appends the next
 * batch, pulling past the top puts the next batch above the first card and
 * shifts the scroll by exactly the height it added, so nothing jumps under the
 * finger. When the queue runs out it says so once and stops, rather than
 * spinning forever.
 * ---------------------------------------------------------------- */
const FEED_BATCH = 12;
const feed = { pool: [], used: new Set(), busy: false, done: false, cooldown: 0, filled: false,
  remote: { offset: 0, seed: 1, done: false, loading: false, total: 0 } };

/* The pool starts from the catalog that is already on the phone, so the first
   batch is instant; the chart's longer list drops in behind it for later
   batches without ever holding the spinner open. */
const FEED_MAX = 3000;
/* A show is the same show whatever section it turned up in, so the guard is
   everything already on the page - both grids - matched by id, by title and by
   feed. Artwork alone is not an identity (dozens of reader feeds share one
   cover), so instead each cover may repeat only twice. */
const feedKey = (p) => normAr(String(p.title || ''));
const feedArt = (p) => String(safeHttp(p.art) || '').replace(/\?.*$/, '');
async function feedFillPool() {
  if (feed.filled) return;
  /* Boot fetches the catalogue in parallel with the first paint, so a pull can
     land before it exists. Reading it here used to throw, and because the pool
     had already marked itself filled the feed then stayed empty for the rest of
     the session. Wait for the catalogue instead, and leave the pool unfilled if
     it still is not there so the next pull tries again. */
  if (!Array.isArray(state.catalog)) {
    if (catalogReady) {
      try { await catalogReady; } catch { /* the fetch already falls back to [] */ }
    }
    if (!Array.isArray(state.catalog)) return;
  }
  feed.filled = true;
  const seen = new Set();
  const artCount = new Map();
  document.querySelectorAll('#view-discover .card').forEach((c) => {
    const id = c.dataset.id;
    const title = feedKey({ title: c.querySelector('.ct')?.textContent || '' });
    const art = (c.querySelector('img')?.getAttribute('src') || '').replace(/\?.*$/, '');
    if (id) { feed.used.add(id); seen.add(id); }
    if (title) { feed.used.add(title); seen.add(title); }
    if (art) artCount.set(art, (artCount.get(art) || 0) + 1);
  });
  const take = (p) => {
    const id = String(p.id || '');
    const title = feedKey(p);
    const art = feedArt(p);
    if (!id && !title) return false;
    if ((id && (seen.has(id) || feed.used.has(id))) || (title && (seen.has(title) || feed.used.has(title)))) return false;
    if (art && (artCount.get(art) || 0) >= 2) return false;
    if (id) seen.add(id);
    if (title) seen.add(title);
    if (art) artCount.set(art, (artCount.get(art) || 0) + 1);
    return true;
  };
  const arabic = state.catalog.filter((p) => ARABIC_COUNTRIES.includes(p.cc));
  /* The phone's own catalogue only paints the first few batches instantly.
     Everything after that comes from the server's catalogue, which is the same
     one the search reads, so browsing and search never disagree. */
  feed.pool = [...arabic, ...state.catalog].filter(take).slice(0, 36);
  feed.remote = { offset: 0, seed: 1 + Math.floor(Math.random() * 1e6), done: false, loading: false, total: 0 };
  api('/api/top', { cc: 'eg', limit: 100 })
    .then((data) => {
      const extra = (data.items || []).map((p) => ({ ...p, cc: 'eg' })).filter(take);
      if (extra.length) feed.pool = [...extra, ...feed.pool].slice(0, FEED_MAX);
    })
    .catch(() => {
      /* the catalog is enough on its own */
    });
}

function feedSetBusy(which, on) {
  const top = $('#feedTop');
  const bottom = $('#feedBottom');
  if (which === 'up' && top) top.hidden = !on;
  if (which === 'down' && bottom) bottom.hidden = !on;
}

function feedFinish() {
  feed.done = true;
  feedSetBusy('up', false);
  feedSetBusy('down', false);
  const end = $('#feedEnd');
  if (end) end.hidden = false;
  /* the loaders are removed, not just hidden, so nothing can animate behind the
     end line even if a stale timer fires */
  ['#feedTop', '#feedBottom'].forEach((sel) => {
    const el = $(sel);
    if (el) el.hidden = true;
  });
}

/* One page of the server catalogue, appended to the pool. Called only when the
   pool is running dry, so the grid keeps going past what the phone holds. */
async function feedRemotePage() {
  if (feed.remote.loading || feed.remote.done) return;
  feed.remote.loading = true;
  try {
    const data = await api('/api/browse', { offset: feed.remote.offset, limit: 36, seed: feed.remote.seed });
    const items = (data.items || []).filter((p) => p && p.title && p.feed);
    feed.remote.offset += items.length;
    feed.remote.total = Number(data.total) || feed.remote.total;
    if (!items.length || (feed.remote.total && feed.remote.offset >= feed.remote.total)) feed.remote.done = true;
    for (const p of items) {
      const id = String(p.id || '');
      const t = feedKey(p);
      if ((id && feed.used.has(id)) || (t && feed.used.has(t))) continue;
      if (id) feed.used.add(id);
      if (t) feed.used.add(t);
      feed.pool.push(p);
    }
  } catch {
    feed.remote.done = true;
  } finally {
    feed.remote.loading = false;
  }
}

async function feedMore(dir) {
  if (feed.busy || feed.done) return;
  if (Date.now() < feed.cooldown) return;
  feed.busy = true;
  feed.cooldown = Date.now() + 700;
  feedSetBusy(dir, true);
  /* if the list ends while this batch is in flight, the end state wins and no
     spinner is left behind */
  const finishIfDone = () => {
    if (feed.done) {
      feedSetBusy('up', false);
      feedSetBusy('down', false);
    }
  };
  const grid = $('#topGrid');
  try {
    /* the batch is usually ready in a few milliseconds; the spinner is held for
       a moment so pulling further reads as "loading", not as nothing happened */
    const [, ] = await Promise.all([feedFillPool(), new Promise((r) => setTimeout(r, 280))]);
    if (feed.done) return;
    if (feed.pool.length < FEED_BATCH && !feed.remote.done) await feedRemotePage();
    const batch = feed.pool.splice(0, FEED_BATCH);
    if (!batch.length) {
      feedFinish();
      return;
    }
    const cards = batch.map((p) => {
      if (p.id) feed.used.add(String(p.id));
      const t = feedKey(p);
      if (t) feed.used.add(t);
      return podcastCard(p);
    });
    if (dir === 'down') {
      const frag = document.createDocumentFragment();
      cards.forEach((c) => frag.appendChild(c));
      grid.appendChild(frag);
    } else {
      const before = document.documentElement.scrollHeight;
      const y = window.scrollY;
      const frag = document.createDocumentFragment();
      cards.forEach((c) => frag.appendChild(c));
      grid.insertBefore(frag, grid.firstChild);
      /* keep the card he is looking at exactly where it was */
      const grew = document.documentElement.scrollHeight - before;
      if (grew > 0) window.scrollTo({ top: y + grew, behavior: 'auto' });
    }
    if (!feed.pool.length && feed.remote.done) feedFinish();
  } finally {
    feed.busy = false;
    feedSetBusy(dir, false);
    finishIfDone();
  }
}

let feedTick = 0;
let feedArmedTop = false;
window.addEventListener(
  'scroll',
  () => {
    if (feedTick || feed.done || feed.busy) return;
    if (state.view !== 'discover') return;
    feedTick = requestAnimationFrame(() => {
      feedTick = 0;
      const doc = document.documentElement;
      /* he has to have gone down the page before pulling back up counts as
         asking for more, so opening the page does not fetch on its own */
      if (window.scrollY > 400) feedArmedTop = true;
      const atBottom = window.scrollY + window.innerHeight >= doc.scrollHeight - 260;
      const atTop = window.scrollY <= 4 && feedArmedTop;
      if (atBottom) feedMore('down');
      else if (atTop) {
        feedArmedTop = false;
        feedMore('up');
      }
    });
  },
  { passive: true }
);

/* ---------------------------------------------------------------- *
 * Discover
 * ---------------------------------------------------------------- */
const SUGGESTIONS = ['علم نفس', 'كتب وقراءة', 'تطوير الذات', 'بودكاست عربي', 'أخبار', 'كوميدي', 'قصص', 'تكنولوجيا', 'رياضة', 'تاريخ', 'جرايم'];

function renderChips() {
  const wrap = $('#chips');
  wrap.innerHTML = '';
  SUGGESTIONS.forEach((s) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = s;
    b.addEventListener('click', () => {
      $('#q').value = s;
      $('#clearQ').hidden = false;
      $('#searchPanel').hidden = true;
      runSearch(s);
    });
    wrap.appendChild(b);
  });

  const add = document.createElement('button');
  add.type = 'button';
  add.textContent = '+ بودكاست بلينك RSS';
  add.addEventListener('click', addByLink);
  wrap.appendChild(add);
}

function addByLink() {
  const raw = window.prompt('حط لينك RSS بتاع البودكاست:', '');
  const feed = safeHttp(raw && raw.trim());
  if (!feed) {
    if (raw) toast('اللينك مش صالح');
    return;
  }
  openShow({ id: '', title: 'بودكاست جديد', author: '', art: '', feed, genre: '', cc: 'us' });
}

/* ---------------------------------------------------------------- *
 * The whole catalogue, under the trending row
 * Paged on scroll from the same server catalogue search reads, so the two
 * never disagree. The order is the browse order with a fixed seed: Arabic
 * first, then everything else, stable for the whole session so pages never
 * repeat or skip a show. It loads after the trending row is on screen, never
 * before, and never blocks it.
 * ---------------------------------------------------------------- */
const allList = { offset: 0, seed: 1 + Math.floor(Math.random() * 1e6), loading: false, done: false, seen: new Set(), started: false };

async function loadAllPage() {
  if (allList.loading || allList.done) return;
  allList.loading = true;
  const more = document.getElementById('allMore');
  if (more) more.hidden = false;
  try {
    const data = await api('/api/browse', { offset: allList.offset, limit: 24, seed: allList.seed });
    const items = (data.items || []).filter((p) => p && p.title && p.feed);
    allList.offset += items.length;
    const topIds = new Set([...document.querySelectorAll('#topGrid .card')].map((c) => String(c.dataset.id || '')));
    const grid = document.getElementById('allGrid');
    const fresh = [];
    for (const p of items) {
      const id = String(p.id || '');
      if (!id || allList.seen.has(id) || topIds.has(id)) continue;
      allList.seen.add(id);
      fresh.push(p);
    }
    if (fresh.length && grid) {
      const frag = document.createElement('div');
      renderPodcastGrid(fresh, frag);
      while (frag.firstChild) grid.appendChild(frag.firstChild);
      const wrap = document.getElementById('allWrap');
      if (wrap) { wrap.dataset.ready = '1'; discoverRows(); }
    }
    const total = Number(data.total) || 0;
    if (!items.length || (total && allList.offset >= total)) {
      allList.done = true;
      if (more) more.hidden = true;
    }
  } catch (e) {
    allList.done = true;
    if (more) more.hidden = true;
  } finally {
    allList.loading = false;
  }
}

function startAllList() {
  if (allList.started) return;
  allList.started = true;
  /* after the first screen is painted, never in competition with it */
  const kick = () => loadAllPage();
  if ('requestIdleCallback' in window) requestIdleCallback(kick, { timeout: 2500 });
  else setTimeout(kick, 600);
  const sentinel = document.getElementById('allMore');
  if (sentinel && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadAllPage();
    }, { rootMargin: '600px 0px' });
    io.observe(sentinel);
  }
}

async function loadTop(force = false) {
  const grid = $('#topGrid');
  startAllList();
  if (!grid.children.length || force) skeletons(grid, 6);
  try {
    const data = await api('/api/top', { cc: 'eg', limit: 24 });
    if (!data.items || !data.items.length) throw new Error('empty');
    renderPodcastGrid(data.items.map((p) => ({ ...p, cc: 'eg' })), grid);
  } catch (err) {
    const fallback = state.catalog.filter((p) => p.cc === 'eg').slice(0, 18);
    if (fallback.length) {
      renderPodcastGrid(fallback, grid);
      if (force) toast('بوريك قايمة محفوظة، أبل مش بيجاوب دلوقتي');
    } else {
      grid.innerHTML = `<p class="empty">مش قادر أجيب القائمة دلوقتي. جرّب البحث.</p>`;
    }
  }
}

function renderArabicRow() {
  const grid = $('#arGrid');
  if (!grid) return;
  const rows = state.catalog.filter((p) => ARABIC_COUNTRIES.includes(p.cc)).slice(0, 18);
  if (!rows.length) {
    delete $('#arWrap').dataset.ready;
    discoverRows();
    return;
  }
  $('#arWrap').dataset.ready = '1';
  renderPodcastGrid(rows, grid);
  discoverRows();
}

function renderContinue() {
  const last = readJson(K.last, null);
  const wrap = $('#continueWrap');
  if (!last || !last.id) {
    delete wrap.dataset.ready;
    wrap.hidden = true;
    return;
  }
  wrap.dataset.ready = '1';
  const prog = state.progress[last.id];
  const at = prog && prog.t > 5 ? prog.t : 0;
  wrap.hidden = !!($('#q') && normAr($('#q').value || ''));
  const card = $('#continueCard');
  card.innerHTML = `
    <button class="ep" type="button" id="continueBtn">
      <span class="epplay">${playIcon()}</span>
      <span class="epmeta">
        <span class="ept">${esc(last.title)}</span>
        <span class="eps">${esc(last.sub || '')}${at ? ' · وقفت عند ' + fmtTime(at) : ''}</span>
      </span>
    </button>`;
  $('#continueBtn').addEventListener('click', () => {
    if (last.kind === 'station') {
      playStation(last.station);
    } else {
      playEpisode(last.episode, last.podcast || null);
    }
  });
}

function playIcon() {
  return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>`;
}
function pauseIcon() {
  return `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.2"/></svg>`;
}

/* ---------------------------------------------------------------- *
 * Search
 * ---------------------------------------------------------------- */
let searchTimer = null;
let searchCtrl = null;
/* Every search bumps a counter; an answer that belongs to an older query is
   dropped instead of painting over the query the person is typing now. */
let searchSeq = 0;
let radioSeq = 0;

/* a heading is not a text field: a 300 character query must not push the page
   sideways, so what is shown is shortened and the rest stays in the input */
const shortQ = (q) => { const t = String(q || ''); return t.length > 42 ? t.slice(0, 42) + '…' : t; };

function onSearch() {
  const q = $('#q').value.trim();
  $('#clearQ').hidden = !q;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (q) $('#searchPanel').hidden = true;
    else if (document.activeElement === $('#q')) $('#searchPanel').hidden = false;
    if (state.view === 'radio') { runRadioSearch(q); return; }
    /* The search field sits on every screen, so a query typed while a show or
       the library is open used to run into the discover view nobody was
       looking at: the heading and the cards changed, the screen did not, and it
       read as a frozen app. Bring the results into view. */
    if (q && state.view !== 'discover') go('discover');
    runSearch(q);
  }, 320);
}

/* One place decides which discover row is visible, because every row that sits
   above the results has to stand down while a search is showing: a row that
   reappears behind them pushes the results thousands of pixels down the page,
   and that is exactly what made search look broken. A row that comes back comes
   back only if it has content, so nothing flashes up empty. */
function discoverRows() {
  const q = ($('#q') && $('#q').value || '').trim();
  const searching = !!normAr(q);
  const set = (id, want) => { const el = document.getElementById(id); if (el) el.hidden = !want; };
  const loaded = (id) => { const el = document.getElementById(id); return !!(el && el.dataset.ready); };
  set('topWrap', !searching);
  set('arWrap', !searching && state.catalog.some((p) => ARABIC_COUNTRIES.includes(p.cc)));
  set('allWrap', !searching && loaded('allWrap'));
  set('latestWrap', !searching && loaded('latestWrap'));
  set('continueWrap', !searching && loaded('continueWrap'));
  set('chipsWrap', !searching);
  set('resultsWrap', searching);
  if (!searching) set('resultsMoreWrap', false);
}

async function runSearch(q) {
  const seq = ++searchSeq;
  if (!q) {
    $('#resultsMoreWrap').hidden = true;
    renderContinue();
    discoverRows();
    return;
  }
  /* A query with no word in it (one letter, or letters that fold to one) has
     nothing to match: say so and do not spend a provider call on it. */
  if (!normAr(q).split(' ').some((t) => t.length >= 2)) {
    discoverRows();
    $('#resultsMoreWrap').hidden = true;
    $('#resultsWrap').hidden = false;
    $('#resultsTitle').textContent = `نتايج «${shortQ(q)}»`;
    $('#resultsGrid').innerHTML = '';
    renderEpisodeHits(q, []);
    renderPersonBlock(q, []);
    const line = $('#resultsEmpty');
    line.hidden = false;
    line.textContent = 'مفيش كلمة ندوّر بيها في ده. اكتب اسم بودكاست أو حرفين على الأقل.';
    return;
  }
  if (searchCtrl) searchCtrl.abort();
  searchCtrl = new AbortController();
  discoverRows();
  $('#resultsMoreWrap').hidden = true;
  $('#resultsWrap').hidden = false;
  $('#resultsEmpty').hidden = true;
  $('#resultsTitle').textContent = `نتايج «${shortQ(q)}»`;
  const grid = $('#resultsGrid');

  // The catalog lives in the app, so the first results are instant and work offline.
  state.searchDegraded = false;
  renderEpisodeHits(q, []);
  renderPersonBlock(q, []);
  const local = searchCatalog(q, 40);
  renderPodcastGrid(local, grid);
  /* While the edge search is still out, an empty grid says "بندوّر" - never
     "مفيش نتايج". The empty line is only allowed once everything has answered. */
  if (!local.length) grid.innerHTML = '<p class="empty">بندوّر في كل البودكاست…</p>';
  finishSearch(q, local, local, seq, 'local');

  // Apple's search answers when it feels like it; merge it in if it does.
  try {
    const data = await api('/api/search', { q, limit: 24 }, searchCtrl.signal);
    if (seq !== searchSeq) return;
    state.searchDegraded = !!data.degraded;
    renderEpisodeHits(q, data.episodes || []);
    renderPersonBlock(q, data.episodes || []);
    /* When the edge has no episodes the phone asks Apple itself, and that
       answer lands a moment later. The log entry waits for it, so a query the
       person did get episodes for is never written down as degraded. */
    let pendingEps = null;
    if (!(data.episodes || []).length) {
      pendingEps = episodesDirect(q).then((eps) => {
        if (seq !== searchSeq) return [];
        if (eps.length) { renderEpisodeHits(q, eps); renderPersonBlock(q, eps); saveEpisodes(q, eps); }
        return eps;
      }).catch(() => []);
    }
    const arabicQuery = /[\u0600-\u06FF]/.test(q);
    const localHasArabic = local.some((p) => isArabicTitle(p.title));
    const remote = (data.items || [])
      .filter((p) => !local.some((l) => (l.feed && l.feed === p.feed) || (l.id && l.id === p.id)))
      .filter((p) => !(arabicQuery && localHasArabic) || isArabicTitle(p.title))
      .filter((p) => relevantRemote(p, q));
    const all = [...local, ...remote];
    if (remote.length) renderPodcastGrid(all, grid);
    else if (!local.length) renderPodcastGrid([], grid);
    finishSearch(q, all, local, seq, 'settled', pendingEps);
  } catch (err) {
    if (err.name === 'AbortError' || seq !== searchSeq) return;
    episodesDirect(q).then((eps) => {
      if (seq !== searchSeq) return;
      if (eps.length) { renderEpisodeHits(q, eps); renderPersonBlock(q, eps); saveEpisodes(q, eps); }
    }).catch(() => {});
    state.searchDegraded = true;
    finishSearch(q, local, local, seq, 'failed', null);
  }
}

/* Apple answers a nonsense query with a full page of popular shows, so a
   remote row is only kept when the words actually appear in it. Without this,
   typing "زززززز" returned 24 unrelated podcasts under a confident count. */
function relevantRemote(p, q) {
  const terms = normAr(q).split(' ').filter((t) => t.length >= 2);
  if (!terms.length) return false;
  const hay = normAr(`${p.title || ''} ${p.author || ''} ${p.artist || ''} ${p.genre || ''}`);
  return terms.some((t) => hay.includes(t));
}

/* A person is usually a guest, not a show owner, so a name has to reach the
   episodes too. Each row is the episode and the show it belongs to, and tapping
   it opens that show. Built here so the section only exists when there is
   something in it. */
function renderEpisodeHits(q, eps) {
  let wrap = document.getElementById('epHitsWrap');
  if (!eps || !eps.length) {
    if (wrap) wrap.hidden = true;
    return;
  }
  if (!wrap) {
    wrap = document.createElement('section');
    wrap.id = 'epHitsWrap';
    wrap.className = 'wrap';
    wrap.innerHTML = '<div class="sect-title" id="epHitsTitle"></div><div class="card" id="epHitsList" style="padding:6px"></div>';
    const anchor = $('#resultsMoreWrap');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(wrap, anchor);
    else $('#resultsWrap').appendChild(wrap);
  }
  $('#epHitsTitle').textContent = `حلقات فيها «${q}» · ${eps.length}`;
  const list = $('#epHitsList');
  list.innerHTML = '';
  eps.forEach((e, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.cssText = 'display:block;width:100%;text-align:start;padding:11px 12px;border-radius:14px;margin:2px 0;background:transparent';
    b.innerHTML = `<div style="font-size:13.5px;font-weight:700;color:var(--blue900);line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(e.title)}</div>`
      + `<div style="font-size:11.5px;color:var(--ink3);margin-top:4px">${esc(e.show)}${e.date ? ' · ' + esc(e.date) : ''}</div>`;
    b.addEventListener('click', () => openShow({ id: e.showId, title: e.show, art: e.art, cc: 'eg' }));
    list.appendChild(b);
  });
  wrap.hidden = false;
}

/* When the worker comes back with no episodes, ask Apple from the phone. The
   worker's egress address is throttled by Apple and the phone's is not, so the
   same query that fails at the edge usually answers here. */
async function episodesDirect(q) {
  const url = 'https://itunes.apple.com/search?media=podcast&entity=podcastEpisode&limit=12&country=eg&term=' + encodeURIComponent(q);
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('itunes ' + res.status);
  const data = await res.json();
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
}

/* A person's name should read as a person, not as a stray episode list: the
   name, how many episodes they appear in, how many shows, then the shows, then
   the episodes. Only for multi-word queries, so "بودكست" never grows a person. */
function arCount(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}

function renderPersonBlock(q, eps) {
  let wrap = document.getElementById('personWrap');
  const terms = String(q || '').trim().split(/\s+/).filter(Boolean);
  if (!eps || !eps.length || terms.length < 2) {
    if (wrap) wrap.hidden = true;
    return;
  }
  if (!wrap) {
    wrap = document.createElement('section');
    wrap.id = 'personWrap';
    wrap.className = 'sect';
    const grid = $('#resultsGrid');
    if (grid && grid.parentNode) grid.parentNode.insertBefore(wrap, grid);
    else $('#resultsWrap').appendChild(wrap);
  }
  const shows = [];
  const seen = new Set();
  for (const e of eps) {
    const key = e.showId || e.show;
    if (seen.has(key)) continue;
    seen.add(key);
    shows.push({ id: e.showId, title: e.show, art: e.art });
  }
  wrap.innerHTML = '';
  const card = document.createElement('div');
  card.style.cssText = 'background:#fff;border:1px solid var(--line);border-radius:18px;box-shadow:var(--shadow);padding:14px;margin-bottom:14px';
  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;gap:11px';
  const av = document.createElement('div');
  av.style.cssText = 'width:44px;height:44px;border-radius:50%;flex:none;display:grid;place-items:center;background:linear-gradient(150deg,var(--blue500),var(--blue700));color:#fff;font-weight:800;font-size:17px';
  av.textContent = (terms[0] || '').replace(/^ال/, '').charAt(0) || '؟';
  const meta = document.createElement('div');
  meta.style.cssText = 'min-width:0';
  meta.innerHTML = `<div style="font-size:16px;font-weight:800;color:var(--blue900)">${esc(q)}</div>`
    + `<div style="font-size:12px;color:var(--ink3);margin-top:3px">ظهر في ${arCount(eps.length, 'حلقة واحدة', 'حلقتين', 'حلقات', 'حلقة')} · في ${arCount(shows.length, 'برنامج واحد', 'برنامجين', 'برامج', 'برنامج')}</div>`;
  head.appendChild(av);
  head.appendChild(meta);
  card.appendChild(head);

  const chips = document.createElement('div');
  chips.style.cssText = 'display:flex;flex-wrap:wrap;gap:7px;margin-top:12px';
  for (const sh of shows) {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.cssText = 'font-size:12px;font-weight:700;color:var(--blue700);background:var(--blue50);border:1px solid var(--blue100);border-radius:999px;padding:7px 11px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    b.textContent = sh.title;
    b.addEventListener('click', () => openShow({ id: sh.id, title: sh.title, art: sh.art, cc: 'eg' }));
    chips.appendChild(b);
  }
  card.appendChild(chips);
  wrap.appendChild(card);
  wrap.hidden = false;
  const emptyLine = $('#resultsEmpty');
  if (emptyLine) emptyLine.hidden = true;
  const empty = $('#resultsEmpty');
  if (empty) empty.hidden = true;
}

/* Whatever the phone found directly is worth keeping: the worker stores it, so
   the next person who types these words gets them from the cache instead of
   spending a call that Apple is likely to throttle. */
function saveEpisodes(q, eps) {
  if (!eps || !eps.length) return;
  try {
    fetch(WORKER + '/api/search/episodes/save', {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q, episodes: eps }),
    }).catch(() => {});
  } catch (_) {}
}

/* A page with one card in the corner reads as unfinished, so a short result
   list becomes full-width rows and gets a real second row under it. */
/* Tell the worker what the person actually saw: its own answer plus the
   catalog rows merged in. The count is the honest one, and the titles are what
   he needs to see when a query comes back empty. No identifier of any kind. */
let reportTok = { t: '', e: 0 };
async function reportToken() {
  if (reportTok.t && reportTok.e > Date.now() + 30000) return reportTok.t + '.' + reportTok.e;
  const res = await fetch(WORKER + '/api/report-token', { cache: 'no-store' });
  const d = await res.json();
  if (!d || !d.t) throw new Error('no token');
  reportTok = { t: d.t, e: d.e };
  return reportTok.t + '.' + reportTok.e;
}

function reportSearch(q, shown, nothingFound) {
  try {
    const body = JSON.stringify({
      q,
      n: shown.length,
      r: shown.slice(0, 6).map((p) => String(p.title || '')).filter(Boolean),
      /* degraded means the whole search came back with nothing and the edge
         could not reach Apple. A query the person still answered - show cards,
         a person card or episode rows - is not degraded, whatever the worker
         said about its own call. */
      d: (state.searchDegraded && nothingFound) ? 'apple' : '',
    });
    reportToken().then((tok) => fetch(WORKER + '/api/searchlog/report', {
      method: 'POST', body, keepalive: true,
      headers: { 'Content-Type': 'application/json', 'X-PodForge-Report': tok },
    })).catch(() => {});
  } catch (_) {}
}

function finishSearch(q, shown, local, seq, mode = 'settled', pendingEps = null) {
  if (seq != null && seq !== searchSeq) return;
  const settled = mode === 'settled' || mode === 'failed';
  const grid = $('#resultsGrid');
  const total = shown.length;
  const asRows = total > 0 && total <= 2;
  $('#resultsTitle').textContent = total ? `نتايج «${shortQ(q)}» · ${total}` : `نتايج «${shortQ(q)}»`;
  const personShown = (() => { const w = document.getElementById('personWrap'); return !!w && !w.hidden; })();
  const episodesShown = (() => { const w = document.getElementById('epHitsWrap'); return !!w && !w.hidden; })();
  /* one log row per query, written once the last answer is in, and only
     "degraded" when the person got nothing at all: no shows, no person card,
     no episode rows. */
  if (settled) {
    const writeReport = () => {
      if (seq != null && seq !== searchSeq) return;
      const p2 = (() => { const w = document.getElementById('personWrap'); return !!w && !w.hidden; })();
      const e2 = (() => { const w = document.getElementById('epHitsWrap'); return !!w && !w.hidden; })();
      reportSearch(q, shown, total === 0 && !p2 && !e2);
    };
    if (pendingEps) pendingEps.then(writeReport); else writeReport();
  }
  const emptyLine = $('#resultsEmpty');
  emptyLine.hidden = !(settled && total === 0 && !personShown);
  emptyLine.textContent = mode === 'failed'
    ? 'مش قادرين نوصل للسيرفر دلوقتي. اللي فوق من الدليل المحفوظ على الجهاز. جرّب تحديث بعد شوية.'
    : state.searchDegraded
      ? 'مفيش نتايج في الدليل، وبحث أبل واقع دلوقتي. جرّب كلمة تانية أو بعد شوية.'
      : 'مفيش نتايج بالاسم ده في الدليل. جرّب كلمة تانية، أو زوّد البودكاست بلينك الـ RSS بتاعه.';
  renderPodcastList(shown, grid, asRows);
  if (asRows) fillRowDescriptions(shown, grid);

  const wrap = $('#resultsMoreWrap');
  const seed = local[0] || shown[0] || null;
  const arabicQuery = /[\u0600-\u06FF]/.test(q) || (seed ? isArabicShow(seed) : false);
  const taken = new Set(shown.map((p) => p.feed || p.id));
  const pick = (fn) => state.catalog.filter((p) => !taken.has(p.feed || p.id) && fn(p));

  let more = [];
  if (seed && seed.genre) more = pick((p) => p.genre === seed.genre && (!arabicQuery || isArabicShow(p)));
  if (more.length < 6 && arabicQuery) more = more.concat(pick(isArabicShow));
  if (more.length < 6) more = more.concat(pick((p) => p.genre === (seed && seed.genre)));
  if (!more.length) {
    wrap.hidden = true;
    state.lastFiller = [];
    return;
  }
  more.sort((a, b) => (isArabicShow(a) ? 0 : 1) - (isArabicShow(b) ? 0 : 1));
  const seen = new Set();
  more = more.filter((p) => {
    const k = p.feed || p.id;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 12);
  state.lastFiller = more;
  wrap.hidden = false;
  $('#resultsMoreTitle').textContent = arabicQuery
    ? (seed && seed.genre ? `بودكاست عربي تاني في «${genreAr(seed.genre)}»` : 'بودكاست عربي تاني ممكن يعجبك')
    : (seed && seed.genre ? `بودكاست تاني في «${genreAr(seed.genre)}»` : 'بودكاست تاني ممكن يعجبك');
  renderPodcastList(more, $('#resultsMoreGrid'), asRows);
  if (!grid.children.length) grid.innerHTML = '';
}

/* ---------------------------------------------------------------- *
 * Show + episodes
 * ---------------------------------------------------------------- */
async function openShow(podcast, opts = {}) {
  state.show = podcast;
  state.episodes = [];
  go('show', { silent: true });
  if (!opts.silent) {
    rememberView('show', { id: podcast.id, title: podcast.title, author: podcast.author, art: podcast.art, feed: podcast.feed, cc: podcast.cc, genre: podcast.genre });
  }
  const hero = $('#showHero');
  const art = safeHttp(podcast.art);
  const subscribed = isSubscribed(podcast.id);
  hero.innerHTML = `
    <div class="cover">${art ? `<img src="${esc(art)}" alt="" referrerpolicy="no-referrer">` : artFallback()}</div>
    <div class="hmeta">
      <h1>${esc(podcast.title)}</h1>
      <div class="ha">${esc(podcast.author || '')}</div>
      ${hostOf(podcast.feed) ? `<div class="hsrc">المصدر: ${esc(hostOf(podcast.feed))}</div>` : ''}
      <div class="show-actions">
        <button class="pill ${subscribed ? 'ghost' : 'solid'}" id="subBtn">${subscribed ? 'مشترك ✓' : 'اشترك'}</button>
      </div>
    </div>`;
  $('#subBtn').addEventListener('click', () => toggleSub(podcast));
  $('#epList').innerHTML = `<div class="ep"><div class="epplay sk"></div><div class="epmeta"><div class="ept sk" style="height:12px"></div><div class="eps sk" style="height:10px;width:50%;margin-top:6px"></div></div></div>`.repeat(4);
  $('#epSort').textContent = state.epAsc ? 'الأقدم أولًا' : 'الأحدث أولًا';

  try {
    let feed = podcast.feed;
    if (!feed && podcast.id) {
      const lk = await api('/api/lookup', { id: podcast.id, cc: podcast.cc || 'us' });
      if (lk.item && lk.item.feed) {
        feed = lk.item.feed;
        podcast.feed = feed;
        if (!podcast.art && lk.item.art) podcast.art = lk.item.art;
        if (!podcast.author && lk.item.author) podcast.author = lk.item.author;
      }
    }
    if (!feed) throw new Error('no feed');
    const data = await api('/api/feed', { u: feed });
    state.episodes = (data.episodes || []).map((e) => ({ ...e, podcastTitle: podcast.title }));
    if (state.current && state.current.kind === 'episode' && state.episodes.some((e) => e.id === state.current.id)) {
      state.queue = state.episodes.slice();
      state.queueShow = String(podcast.id || '');
    }
    if (!podcast.art && data.image) podcast.art = data.image;
    if (data.description && !podcast.description) podcast.description = data.description;
    if (podcast.description) {
      const desc = document.createElement('div');
      desc.className = 'desc';
      desc.textContent = podcast.description;
      hero.querySelector('.hmeta').insertBefore(desc, hero.querySelector('.show-actions'));
    }
    renderEpisodes();
  } catch (err) {
    $('#epList').innerHTML = `<p class="empty">مش قادر أقرأ حلقات البودكاست ده دلوقتي. جرّب تاني بعد شوية.</p>`;
  }
}

function renderEpisodes() {
  const list = state.episodes.slice().sort((a, b) => {
    const da = Date.parse(a.date || 0) || 0;
    const db = Date.parse(b.date || 0) || 0;
    return state.epAsc ? da - db : db - da;
  });
  const wrap = $('#epList');
  wrap.innerHTML = '';
  if (!list.length) {
    wrap.innerHTML = `<p class="empty">البودكاست ده مفيهوش حلقات في الفيد بتاعه.</p>`;
    return;
  }
  list.forEach((ep) => {
    const row = document.createElement('div');
    row.className = 'ep';
    const prog = state.progress[ep.id];
    const pct = prog && prog.d > 0 ? Math.min(100, (prog.t / prog.d) * 100) : 0;
    const dl = state.downloads[ep.id] ? 'done' : '';
    row.innerHTML = `
      <button class="epplay" type="button" aria-label="تشغيل">${playIcon()}</button>
      <div class="epmeta">
        <div class="ept">${esc(ep.title)}</div>
        <div class="eps">${esc(fmtDate(ep.date))}${ep.duration ? ' · ' + fmtTime(ep.duration) : ''}${prog && prog.t > 5 ? ' · وقفت عند ' + fmtTime(prog.t) : ''}</div>
      </div>
      <button class="epdl ${dl}" type="button" aria-label="تحميل الحلقة">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 4v10"/><path d="m8 11 4 4 4-4"/><path d="M5 19h14"/></svg>
      </button>
      ${pct > 0 ? `<div class="prog"><i style="width:${pct.toFixed(1)}%"></i></div>` : ''}`;
    row.querySelector('.epplay').addEventListener('click', () => playEpisode(ep, state.show));
    row.querySelector('.epdl').addEventListener('click', (ev) => {
      ev.stopPropagation();
      downloadEpisode(ep, state.show);
    });
    wrap.appendChild(row);
  });
}

/* ---------------------------------------------------------------- *
 * Subscriptions
 * ---------------------------------------------------------------- */
function isSubscribed(id) {
  return state.subs.some((s) => s.id === id);
}
/* A second tab can subscribe or unsubscribe while this one is open: its write
   goes straight to localStorage, so this tab's copy of the list is stale, and
   the next change here would write that stale list back over it and silently
   drop what the other tab just added. So merge with what is stored before every
   change, and follow the other tab's writes as they happen. */
function unionSubs(lists) {
  const drop = new Set((state.removed || []).map(String));
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const s of list || []) {
      if (!s || !s.id) continue;
      const id = String(s.id);
      if (seen.has(id) || drop.has(id)) continue;
      seen.add(id);
      out.push(s);
    }
  }
  return out.slice(0, 200);
}
function syncSubsFromStore() {
  const storedRemoved = readJson(K.removed, []);
  if (Array.isArray(storedRemoved) && storedRemoved.length) {
    state.removed = [...new Set([...(state.removed || []).map(String), ...storedRemoved.map(String)])].slice(-200);
  }
  const stored = readJson(K.subs, []);
  if (!Array.isArray(stored)) return false;
  const merged = unionSubs([state.subs, stored]);
  const changed = merged.length !== state.subs.length;
  state.subs = merged;
  return changed;
}
function paintSubBtn(podcast) {
  const btn = $('#subBtn');
  if (!btn) return;
  const on = isSubscribed(podcast.id);
  btn.className = 'pill ' + (on ? 'ghost' : 'solid');
  btn.textContent = on ? 'مشترك ✓' : 'اشترك';
}
window.addEventListener('storage', (e) => {
  if (e.key !== K.subs && e.key !== K.removed) return;
  if (!syncSubsFromStore()) return;
  if (state.show) paintSubBtn(state.show);
  if (state.view === 'library') renderLibrary();
});

function toggleSub(podcast) {
  syncSubsFromStore();
  const id = String(podcast.id);
  if (isSubscribed(podcast.id)) {
    state.subs = state.subs.filter((s) => s.id !== podcast.id);
    /* remembered so the other device's copy, and the other tab's, is removed
       too instead of being resurrected by the next merge */
    state.removed = [...(state.removed || []).filter((x) => x !== id), id].slice(-200);
    toast('شيلته من اشتراكاتك');
  } else {
    /* subscribing again takes the id off the drop list, or the merge would
       throw it away */
    state.removed = (state.removed || []).filter((x) => x !== id);
    state.subs = [podcast, ...state.subs.filter((s) => String(s.id) !== id)].slice(0, 200);
    toast('بقى في اشتراكاتك');
  }
  writeJson(K.subs, state.subs);
  writeJson(K.removed, state.removed || []);
  paintSubBtn(podcast);
  if (state.view === 'library') renderLibrary();
  schedulePush();
}

/* ---------------------------------------------------------------- *
 * Radio
 * ---------------------------------------------------------------- */
const COUNTRIES = [
  ['EG', 'مصر'], ['SA', 'السعودية'], ['AE', 'الإمارات'], ['MA', 'المغرب'],
  ['DZ', 'الجزائر'], ['TN', 'تونس'], ['JO', 'الأردن'], ['KW', 'الكويت'], ['US', 'أمريكا'],
];

function renderCountries() {
  const wrap = $('#radioCountries');
  wrap.innerHTML = '';
  COUNTRIES.forEach(([code, name]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.className = state.radioCountry === code ? 'on' : '';
    b.dataset.code = code;
    b.addEventListener('click', () => {
      state.radioCountry = code;
      state.radio = [];
      renderCountries();
      $('#radioTitle').textContent = 'محطات ' + name;
      loadRadio();
    });
    wrap.appendChild(b);
  });
}

const RADIO_TTL = 30 * 60 * 1000;
/* The radio list used to be fetched only after the radio tab was tapped, so the
   first look at it was a screen of grey boxes. It is warmed at boot now: the
   last list is put back immediately and refreshed in the background when it is
   older than half an hour. */
function warmRadio() {
  const cache = readJson(K.radio, null);
  if (cache && Array.isArray(cache.items) && cache.items.length && cache.cc === state.radioCountry) {
    state.radio = cache.items;
  }
  if (cache && Date.now() - (cache.at || 0) < RADIO_TTL) return;
  loadRadio().catch(() => {});
}

async function loadRadio() {
  const grid = $('#radioGrid');
  const name = (COUNTRIES.find(([c]) => c === state.radioCountry) || [, 'مصر'])[1];
  $('#radioTitle').textContent = 'محطات ' + name;
  skeletons(grid, 4);
  $('#radioHeroWrap').hidden = true;
  try {
    const data = await api('/api/radio', { country: state.radioCountry, limit: 40 });
    state.radio = data.items || [];
    if (state.radio.length) writeJson(K.radio, { cc: state.radioCountry, at: Date.now(), items: state.radio });
    renderRadio(state.radio);
  } catch {
    /* The station directory drops out now and then; a list he already had
       beats an empty screen. */
    const cache = readJson(K.radio, null);
    if (cache && cache.cc === state.radioCountry && Array.isArray(cache.items) && cache.items.length) {
      state.radio = cache.items;
      renderRadio(cache.items);
      toast('دليل المحطات مش بيجاوب دلوقتي، دي آخر قايمة كانت معاك');
    } else {
      $('#radioHeroWrap').hidden = true;
      $('#radioCount').textContent = '';
      grid.innerHTML = '';
      $('#radioEmpty').hidden = false;
      $('#radioEmpty').textContent = 'دليل المحطات مش بيجاوب دلوقتي. جرّب تاني بعد شوية.';
    }
  }
}

async function runRadioSearch(q) {
  const seq = ++radioSeq;
  const grid = $('#radioGrid');
  if (!q || q.length < 2) {
    loadRadio();
    return;
  }
  $('#radioTitle').textContent = `محطات «${q}»`;
  skeletons(grid, 4);
  try {
    const data = await api('/api/radio', { q, limit: 40 });
    if (seq !== radioSeq) return;
    const items = data.items || [];
    $('#radioEmpty').hidden = items.length > 0;
    renderRadio(items);
  } catch (err) {
    if (seq !== radioSeq) return;
    $('#radioEmpty').hidden = true;
    grid.innerHTML = `<p class="empty">مش قادرين نوصل لمحطات الراديو دلوقتي. جرّب تاني.</p>`;
  }
}

function countryName(st) {
  const hit = COUNTRIES.find(([c]) => c === (st.cc || '').toUpperCase());
  return hit ? hit[1] : st.country || '';
}

/* A horizontal strip that moves itself: one card per beat, snapping when you
   drag it, holding still while a finger or the pointer is on it, and fading the
   card that is only half in view. Used by the radio stations. */
function wireStrip(el, every = 4500) {
  if (!el || el.dataset.strip) return el && el.__strip;
  el.dataset.strip = '1';
  const st = { i: 0, tick: 0, held: false, hold: 0 };
  const cards = () => Array.from(el.children);
  const stepOf = () => {
    const c = cards();
    if (c.length < 2) return c.length ? c[0].offsetWidth : 0;
    return Math.abs(c[1].getBoundingClientRect().left - c[0].getBoundingClientRect().left) || c[0].offsetWidth;
  };
  const edges = () => {
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    const atEnd = Math.abs(el.scrollLeft) >= max - 2;
    const to = getComputedStyle(el).direction === 'rtl' ? 'to left' : 'to right';
    const mask = atEnd || max < 8 ? '' : `linear-gradient(${to}, #000 calc(100% - 36px), transparent 100%)`;
    if (el.style.maskImage === mask) return;
    el.style.maskImage = mask;
    el.style.webkitMaskImage = mask;
  };
  let edgeTick = 0;
  const queueEdges = () => {
    if (edgeTick) return;
    edgeTick = requestAnimationFrame(() => { edgeTick = 0; edges(); });
  };
  const go = (n, instant) => {
    const count = cards().length;
    if (!count) return;
    st.i = ((n % count) + count) % count;
    const rtl = getComputedStyle(el).direction === 'rtl';
    const left = (rtl ? -1 : 1) * st.i * stepOf();
    const smooth = !instant && !reduceMotion();
    try { el.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' }); } catch { el.scrollLeft = left; }
  };
  const stop = () => { if (st.tick) clearInterval(st.tick); st.tick = 0; };
  const start = () => {
    stop();
    if (reduceMotion() || !cards().length) return;
    st.tick = setInterval(() => { if (!st.held && !document.hidden) go(st.i + 1); }, every);
  };
  const hold = () => { st.held = true; if (st.hold) { clearTimeout(st.hold); st.hold = 0; } };
  const release = () => { st.held = false; if (st.hold) { clearTimeout(st.hold); st.hold = 0; } start(); };

  el.addEventListener('scroll', queueEdges, { passive: true });
  window.addEventListener('resize', queueEdges);
  el.addEventListener('pointerenter', hold);
  el.addEventListener('pointerdown', hold);
  el.addEventListener('pointerleave', () => { if (!el.matches(':focus-within')) release(); });
  el.addEventListener('pointerup', () => { if (!el.matches(':hover') && !el.matches(':focus-within')) release(); });
  el.addEventListener('pointercancel', () => { if (!el.matches(':hover') && !el.matches(':focus-within')) release(); });
  el.addEventListener('focusin', hold);
  el.addEventListener('focusout', () => { if (!el.matches(':hover')) release(); });
  el.addEventListener('touchstart', hold, { passive: true });
  el.addEventListener('touchend', () => { if (!el.matches(':focus-within')) release(); }, { passive: true });

  let dragging = false, startX = 0, startLeft = 0, moved = 0;
  el.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
    dragging = true; moved = 0; startX = ev.clientX; startLeft = el.scrollLeft;
    el.style.scrollBehavior = 'auto'; el.style.scrollSnapType = 'none';
    el.setPointerCapture?.(ev.pointerId);
  });
  el.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    moved = ev.clientX - startX;
    if (Math.abs(moved) > 3) ev.preventDefault();
    el.scrollLeft = startLeft + moved;
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    el.style.scrollBehavior = ''; el.style.scrollSnapType = '';
    if (Math.abs(moved) > 6) {
      const step = stepOf() || 1;
      const away = Math.abs(moved);
      const n = away < step * 0.35 ? 1 : Math.max(1, Math.round(away / step));
      go(st.i + n * (moved > 0 ? -1 : 1));
    }
  };
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);
  el.addEventListener('pointerleave', endDrag);

  const api = { go, start, stop, hold, release, edges, get index() { return st.i; } };
  el.__strip = api;
  return api;
}

const stationCount = (n) => (n === 1 ? 'محطة واحدة' : n === 2 ? 'محطتين' : n <= 10 ? `${n} محطات` : `${n} محطة`);
const RADIO_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" width="30" height="30" aria-hidden="true"><rect x="3" y="8" width="18" height="12" rx="3"/><path d="M7 8 17 4"/><circle cx="8.5" cy="14" r="1.6"/><path d="M14 12.5h4M14 16h4"/></svg>`;
/* Most station favicons in the directory are dead or plain http, which a page
   on https refuses to show - so every station gets a real tile of its own: a
   deep blue in the app's family with the station's initials. A working logo
   still wins when there is one. */
const STATION_HUES = [[20, 87, 192], [15, 63, 134], [16, 105, 160], [28, 96, 178], [12, 82, 150], [22, 120, 172]];
function stationInitials(name) {
  const clean = String(name || '').replace(/^(إذاعة|راديو|محطة)\s+/g, '').trim();
  /* "القرآن الكريم" should read قك, not اا, so the article comes off first. */
  const words = clean
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/^ال/, '').replace(/^وال/, ''))
    .filter(Boolean)
    .slice(0, 2);
  const ini = words.map((w) => Array.from(w)[0]).join('');
  return (ini || clean.replace(/^ال/, '').slice(0, 2) || '؟').toUpperCase();
}
/* A logo that loads but is a 1x1 pixel (the directory is full of them) is as
   empty as a broken one, so it is swapped for the station's own tile too. */
function guardLogo(im, st, cls) {
  if (!im) return;
  const swap = () => {
    const box = im.closest('.' + cls);
    if (box) box.outerHTML = stationTile({ ...st, art: '' }, cls);
  };
  im.addEventListener('error', swap);
  im.addEventListener('load', () => {
    if (im.naturalWidth < 8 || im.naturalHeight < 8) swap();
  });
  if (im.complete && im.naturalWidth < 8) swap();
}

function stationTile(st, cls = 'tlogo') {
  const name = String(st.title || '');
  const raw = String(st.art || '').trim();
  const art = raw ? safeHttp(raw) : '';
  /* safeHttp('') answers with the page itself, so an empty favicon has to be
     rejected before it becomes an <img> that renders as a broken icon. */
  const usable = !!art && art.startsWith('https:') && art !== location.href;
  const h = Array.from(name).reduce((a, c) => a + (c.codePointAt(0) || 0), 0) % STATION_HUES.length;
  const [r, g, b] = STATION_HUES[h];
  const bg = `background:linear-gradient(155deg,rgb(${r},${g},${b}) 0%,rgb(${Math.max(r - 26, 0)},${Math.max(g - 22, 0)},${Math.max(b - 14, 0)}) 100%)`;
  const ini = `<span class="ini">${esc(stationInitials(name))}</span>`;
  const inner = usable
    ? `<img src="${esc(art)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
    : ini;
  return `<span class="${cls}" style="${usable ? '' : bg}">${inner}<span class="dot"></span></span>`;
}

const PLAY_ICON = `<svg viewBox="0 0 24 24" fill="currentColor" width="22" height="22" aria-hidden="true"><path d="M9 6.5v11a1 1 0 0 0 1.5.86l8.2-5.5a1 1 0 0 0 0-1.72l-8.2-5.5A1 1 0 0 0 9 6.5z"/></svg>`;

/* ---------------------------------------------------------------- *
 * Saved stations
 * A station he keeps is his, not the directory's: it lives on the device
 * next to the podcast subscriptions, and it survives the directory dropping
 * the station from its list.
 * ---------------------------------------------------------------- */
const favId = (st) => String((st && (st.id || st.url)) || '').trim();

function isFav(st) {
  const id = favId(st);
  return !!id && (state.favs || []).some((f) => favId(f) === id);
}

function saveFavs() {
  writeJson(K.favs, state.favs || []);
  renderFavs();
  paintFavButtons();
}

function toggleFav(st) {
  const id = favId(st);
  if (!id) return;
  if (isFav(st)) {
    state.favs = (state.favs || []).filter((f) => favId(f) !== id);
    toast('شيلناها من محطاتك');
  } else {
    state.favs = [
      {
        id,
        title: st.title || 'محطة',
        url: st.url || '',
        art: st.art || '',
        tags: (st.tags || []).slice(0, 3),
        country: st.country || '',
        cc: st.cc || '',
      },
      ...(state.favs || []),
    ].slice(0, 60);
    toast('اتحفظت في محطاتك');
  }
  saveFavs();
}

/* Every star on screen reads its state from here, so a save made on a card
   shows up on the player and in the list at once. */
function paintFavButtons() {
  $$('[data-fav]').forEach((el) => {
    const id = el.dataset.fav;
    const on = (state.favs || []).some((f) => favId(f) === id);
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
    const label = el.dataset.favLabel || 'مفضلة';
    el.setAttribute('aria-label', on ? 'شيل من محطاتك' : label);
    el.title = on ? 'شيل من محطاتك' : label;
  });
  const btn = $('#pFav');
  if (btn) {
    const st = state.current && state.current.station;
    const on = !!st && isFav(st);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    $('#pFavLbl').textContent = on ? 'في محطاتك' : 'مفضلة';
    btn.hidden = !st;
  }
}

function renderFavs() {
  const wrap = $('#favWrap');
  const list = $('#favList');
  if (!wrap || !list) return;
  const favs = state.favs || [];
  wrap.hidden = !favs.length;
  $('#favCount').textContent = favs.length ? stationCount(favs.length) : '';
  list.innerHTML = '';
  favs.forEach((st) => {
    const row = document.createElement('div');
    row.className = 'favrow';
    row.innerHTML = `
      <button class="favplay" type="button" aria-label="شغّل ${esc(st.title)}">
        ${stationTile(st, 'flogo')}
        <span class="fbody">
          <span class="fname">${esc(st.title)}</span>
          <span class="ftags">${esc([...(st.tags || []), countryName(st)].filter(Boolean).join(' · ') || 'راديو')}</span>
        </span>
      </button>
      <button class="favrm" type="button" data-rm="${esc(favId(st))}" aria-label="شيل ${esc(st.title)} من محطاتك">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>`;
    guardLogo(row.querySelector('img'), st, 'flogo');
    row.querySelector('.favplay').addEventListener('click', () => playStation(st));
    row.querySelector('.favrm').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFav(st);
    });
    list.appendChild(row);
  });
}

function renderRadio(items) {
  const grid = $('#radioGrid');
  const hero = $('#radioHero');
  const heroWrap = $('#radioHeroWrap');
  /* The directory answers with up to 40 for a country and he knows that list:
     the strip shows all of them, not a first page of them. */
  const list = (items || []).slice(0, 60);
  grid.innerHTML = '';
  $('#radioEmpty').hidden = true;
  $('#radioCount').textContent = list.length ? stationCount(list.length) : '';

  const [first, ...rest] = list;
  if (!first) {
    heroWrap.hidden = true;
    hero.innerHTML = '';
  } else {
    const art = safeHttp(first.art);
    hero.innerHTML = `
      ${stationTile(first, 'rlogo')}
      <span class="rbody">
        <span class="rkicker"><span class="dot"></span>بث مباشر${countryName(first) ? ` · ${esc(countryName(first))}` : ''}</span>
        <span class="rname">${esc(first.title)}</span>
        <span class="rtags">${esc((first.tags || []).join(' · ') || [first.codec, first.bitrate ? first.bitrate + 'k' : ''].filter(Boolean).join(' · ') || 'راديو')}</span>
      </span>
      <span class="hact">
        <span class="sbtn" role="button" tabindex="0" data-fav="${esc(favId(first))}" data-fav-label="حفظ ${esc(first.title)}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M12 4.5l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4L4.2 10.2l5.4-.8z"/></svg>
        </span>
        <button class="rplay" type="button" aria-label="شغّل ${esc(first.title)}">${PLAY_ICON}</button>
      </span>`;
    guardLogo(hero.querySelector('img'), first, 'rlogo');
    hero.querySelector('.sbtn').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFav(first);
    });
    hero.onclick = () => playStation(first);
    heroWrap.hidden = false;
  }

  rest.forEach((st) => {
    const btn = document.createElement('button');
    btn.className = 'scard';
    btn.type = 'button';
    const art = safeHttp(st.art);
    const tags = [...(st.tags || []).slice(0, 2), countryName(st)].filter(Boolean).join(' · ');
    btn.innerHTML = `
      ${stationTile(st)}
      <span class="sbtn" role="button" tabindex="0" data-fav="${esc(favId(st))}" data-fav-label="حفظ ${esc(st.title)}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M12 4.5l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4L4.2 10.2l5.4-.8z"/></svg>
      </span>
      <span class="tname">${esc(st.title)}</span>
      <span class="ttags">${esc(tags)}</span>`;
    guardLogo(btn.querySelector('img'), st, 'tlogo');
    const star = btn.querySelector('.sbtn');
    star.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFav(st);
    });
    btn.addEventListener('click', () => playStation(st));
    grid.appendChild(btn);
  });
  /* the strip only moves itself once there is something in it */
  const strip = wireStrip(grid);
  if (strip) {
    strip.stop();
    strip.go(0, true);
    strip.edges();
    if (rest.length > 1) strip.start();
  }
  paintFavButtons();
  renderFavs();
}

/* ---------------------------------------------------------------- *
 * The circle, and the one place its permission is ever opened from
 * ---------------------------------------------------------------- */
function paintCircleRow() {
  const card = document.getElementById('circleCard');
  const app = window.PodForgeApp;
  if (!card || !app || typeof app.overlayGranted !== 'function') return;
  let on = false;
  try { on = !!app.overlayGranted(); } catch (e) { on = false; }
  card.hidden = false;
  const state = document.getElementById('circleState');
  const btn = document.getElementById('circleBtn');
  if (state) state.textContent = on ? 'شغالة' : 'مقفولة';
  if (btn) btn.textContent = on ? 'إعدادات الإذن' : 'افتح الإذن';
}
document.getElementById('circleBtn') && document.getElementById('circleBtn').addEventListener('click', () => {
  try { window.PodForgeApp && window.PodForgeApp.openOverlaySettings(); } catch (e) { }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) paintCircleRow(); });
paintCircleRow();

/* ---------------------------------------------------------------- *
 * Player
 * ---------------------------------------------------------------- */
function syncPlayerHeight() {
  const h = player.hidden ? 0 : player.offsetHeight;
  document.documentElement.style.setProperty('--player-h', h + 'px');
}

function setPlayerMeta({ title, sub, art }) {
  $('#pTitle').textContent = title || '—';
  $('#pSub').textContent = sub || '';
  const srcEl = $('#pSrc');
  if (srcEl) {
    const line = audioSourceLine(state.current);
    srcEl.textContent = line.text;
    srcEl.hidden = !line.text;
    srcEl.classList.toggle('diff', line.diff);
  }
  const img = $('#pArt');
  const src = safeHttp(art);
  if (src) {
    img.src = src;
    img.style.display = 'block';
    $('#pArtFallback').style.display = 'none';
  } else {
    img.removeAttribute('src');
    img.style.display = 'none';
    $('#pArtFallback').style.display = 'grid';
  }
  player.hidden = false;
  document.body.classList.add('playing');
  requestAnimationFrame(syncPlayerHeight);
}

/* The notification and the lock screen read three things from us: the metadata,
   the playback state, and the position. The type on the artwork has to match the
   real file or some Android builds drop the image, and a live stream must never
   be given a position. */
const artMime = (u) => {
  const path = String(u || '').split('?')[0].toLowerCase();
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.webp')) return 'image/webp';
  if (path.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
};

function syncPositionState() {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
  try {
    const live = !!(state.current && state.current.live);
    const d = audio.duration;
    if (live || !Number.isFinite(d) || d <= 0) {
      navigator.mediaSession.setPositionState();
      return;
    }
    const pos = Math.min(Math.max(audio.currentTime || 0, 0), d);
    navigator.mediaSession.setPositionState({
      duration: d,
      playbackRate: audio.playbackRate || 1,
      position: pos,
    });
  } catch {
    /* a browser that does not take position state must not break playback */
  }
}

/* The Android shell talks to the page through this one function, so the site
   stays the source of truth and the wrapper only sends commands. */
function reportToShell() {
  try {
    if (window.PodForgeApp && window.PodForgeApp.state) {
      window.PodForgeApp.state(JSON.stringify({
        title: state.current ? state.current.title : '',
        sub: state.current ? state.current.sub : '',
        kind: state.current ? state.current.kind : '',
        playing: !!state.current && !audio.paused,
        view: state.view || '',
      }));
    }
  } catch {
    /* no shell: the page runs on its own */
  }
}

/* The sixth button on the floating circle is the mode switch. It takes him to
   that side of the app, and only when nothing is playing does it start
   something at random by itself: a running player is never cut into. */
function switchMode(which) {
  const radio = which === 'radio';
  go(radio ? 'radio' : 'discover');
  if (state.current) return;
  randomPlay(radio);
}

async function randomPlay(radio) {
  try {
    if (radio) {
      if (!Array.isArray(state.radio) || !state.radio.length) await loadRadio();
      const list = (state.radio || []).filter((s) => s && safeHttp(s.url));
      if (!list.length) {
        toast('مفيش محطة شغالة دلوقتي');
        return;
      }
      playStation(list[Math.floor(Math.random() * list.length)]);
      return;
    }
    const data = await api('/api/latest', { limit: 12 });
    const items = (data.items || []).filter((x) => x && x.ep && safeHttp(x.ep.audio));
    if (!items.length) {
      toast('مفيش حلقة تبدأ دلوقتي');
      return;
    }
    const pick = items[Math.floor(Math.random() * items.length)];
    await playEpisode(pick.ep, pick.show || null);
  } catch {
    toast('مش قادر أبدأ حاجة عشوائية دلوقتي');
  }
}

window.__pfBridge = (cmd, arg) => {
  try {
    if (cmd === 'toggle') {
      if (playingNow()) audio.pause();
      else safePlay();
    } else if (cmd === 'play') safePlay();
    else if (cmd === 'pause') audio.pause();
    else if (cmd === 'routepause') {
      /* The output device went away: headphones unplugged, AirPods
         disconnected. The system told the app, the app told us. Carrying on
         through the phone's own speaker is the wrong answer, and a plain pause
         is not enough either: anything that replays what "should" be playing
         would put the sound back on the speaker. So this is a stop. */
      state.wantPlaying = false;
      try { audio.pause(); } catch {}
      updatePlayer();
    }
    else if (cmd === 'next') playNext();
    else if (cmd === 'prev') playPrev();
    else if (cmd === 'radio') go('radio');
    else if (cmd === 'episodes') go('discover');
    else if (cmd === 'mode') switchMode(arg);
    else if (cmd === 'sleep') {
      const min = Number(arg) || 0;
      if (min > 0) startSleep(min);
      else stopSleep();
    }
    reportToShell();
    return true;
  } catch {
    return false;
  }
};

function syncPlaybackState() {
  if (!('mediaSession' in navigator)) return;
  try {
    if (!audio.currentSrc && !audio.src) navigator.mediaSession.playbackState = 'none';
    else navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  } catch {
    /* ignore */
  }
  syncPositionState();
  reportToShell();
}

function mediaSessionFor(meta) {
  if (!('mediaSession' in navigator)) return;
  try {
    const art = safeHttp(meta.art);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title || 'PodForge',
      artist: meta.sub || '',
      album: 'PodForge',
      artwork: art ? [{ src: art, sizes: '512x512', type: artMime(art) }] : [],
    });
    navigator.mediaSession.setActionHandler('play', () => safePlay());
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('nexttrack', () => playNext());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
    navigator.mediaSession.setActionHandler('seekbackward', () => skip(-SKIP_SEC));
    navigator.mediaSession.setActionHandler('seekforward', () => skip(SKIP_SEC));
    navigator.mediaSession.setActionHandler('seekto', (d) => {
      if (!Number.isFinite(d.seekTime)) return;
      if (state.current && state.current.live) return;
      try {
        audio.currentTime = d.seekTime;
      } catch {
        /* a stream that cannot seek must not throw out of the handler */
      }
    });
    /* Dismissing the notification sends stop: actually stop. */
    navigator.mediaSession.setActionHandler('stop', () => {
      try {
        audio.pause();
      } catch {
        /* ignore */
      }
      state.wantPlaying = false;
      updatePlayer();
      syncPlaybackState();
    });
  } catch {
    /* older browsers */
  }
  syncPlaybackState();
}

async function playEpisode(ep, podcast) {
  const id = ep.id;
  const dl = state.downloads[id];
  let src = safeHttp(ep.audio);
  if (dl && dl.blob) {
    if (state.current && state.current.blobUrl) URL.revokeObjectURL(state.current.blobUrl);
    src = URL.createObjectURL(dl.blob);
  }
  if (!src) {
    toast('الحلقة دي مفيهاش ملف صوت');
    return;
  }
  state.current = {
    kind: 'episode',
    id,
    src,
    title: ep.title,
    sub: (podcast && podcast.title) || ep.podcastTitle || '',
    art: (podcast && podcast.art) || ep.image || '',
    episode: ep,
    podcast: podcast || null,
    live: false,
    blobUrl: (dl && dl.blob) ? src : '',
  };
  audio.src = src;
  audio.playbackRate = state.speed;
  const prog = state.progress[id];
  if (prog && prog.t > 5) audio.currentTime = prog.t;
  setPlayerMeta(state.current);
  mediaSessionFor(state.current);
  writeJson(K.last, {
    kind: 'episode',
    id,
    title: ep.title,
    sub: state.current.sub,
    art: state.current.art,
    episode: ep,
    podcast: podcast || null,
  });
  state.wantPlaying = true;
  safePlay();
  updatePlayer();
  queueFor(podcast, ep);
}

/* Next and previous need the whole show, not the one episode that was tapped.
   Playing from the strip, a download or a resume never opens the show page, so
   the list is fetched in the background and kept beside the player. A newer
   episode cancels the older fetch, and a failure leaves the buttons saying
   there is nothing next instead of throwing. */
let queueToken = 0;
async function queueFor(podcast, ep) {
  if (!ep) return;
  const key = String((podcast && podcast.id) || ep.podcastTitle || '');
  if (state.queueShow === key && (state.queue || []).some((e) => e.id === ep.id)) return;
  if ((state.episodes || []).some((e) => e.id === ep.id)) {
    state.queue = state.episodes.slice();
    state.queueShow = key;
    return;
  }
  if (!podcast || (!podcast.feed && !podcast.id)) return;
  const token = ++queueToken;
  try {
    let feed = podcast.feed;
    if (!feed && podcast.id) {
      const lk = await api('/api/lookup', { id: podcast.id, cc: podcast.cc || 'us' });
      if (lk.item && lk.item.feed) {
        feed = lk.item.feed;
        podcast.feed = feed;
      }
    }
    if (!feed) return;
    const data = await api('/api/feed', { u: feed });
    if (token !== queueToken) return;   /* another episode took over meanwhile */
    state.queue = (data.episodes || []).map((e) => ({ ...e, podcastTitle: podcast.title }));
    state.queueShow = key;
  } catch (e) { /* offline: the buttons fall back to saying there is nothing next */ }
}

/* ---- stations that will not open -----------------------------------------
   One bad afternoon is not a verdict. A failure is reported once per visit and
   the server decides: three different installs inside two weeks and the station
   stops being offered, one success and it comes back. This screen only follows
   that answer. */
function stationSid() {
  let v = '';
  try { v = localStorage.getItem('pf-sid') || ''; } catch (e) { v = ''; }
  if (!/^[0-9a-f]{24}$/.test(v)) {
    try {
      v = Array.from(crypto.getRandomValues(new Uint8Array(12))).map((b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('pf-sid', v);
    } catch (e) { v = v || 'anon0000000000000000000'; }
  }
  return v;
}
const stationReported = new Set();
function reportStation(st, ok) {
  const url = st && st.url;
  if (!url) return;
  const tag = (ok ? 'ok:' : 'no:') + url;
  if (stationReported.has(tag)) return;
  stationReported.add(tag);
  try {
    fetch(`${WORKER}/api/station/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ u: url, sid: stationSid(), ok: !!ok }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!d || !d.hidden) return;
        /* the server has stopped offering it: take it out of what is on screen,
           so the next and previous buttons skip it as well. A saved station is
           his to keep, so favourites are left alone. */
        state.radio = (state.radio || []).filter((s) => s.url !== url);
        renderRadio(state.radio);
      })
      .catch(() => {});
  } catch (e) { /* a report that cannot be sent changes nothing */ }
}

function playStation(st) {
  let src = safeHttp(st.url);
  if (!src) {
    toast('المحطة دي مش شغالة');
    return;
  }
  if (src.startsWith('http://')) src = `${WORKER}/api/audio?u=${encodeURIComponent(src)}`;
  state.current = { kind: 'station', id: st.id, src, title: st.title, sub: [st.country, ...(st.tags || [])].join(' · '), art: st.art, station: st, live: true };
  audio.src = src;
  audio.playbackRate = 1;
  setPlayerMeta(state.current);
  mediaSessionFor(state.current);
  writeJson(K.last, { kind: 'station', id: st.id, title: st.title, sub: state.current.sub, art: st.art, station: st });
  state.wantPlaying = true;
  safePlay((err) => {
    const gesture = !err || err.name === 'NotAllowedError' || err.name === 'AbortError'
      || /gesture|autoplay|allow/i.test(String(err && err.message));
    if (!gesture) reportStation(st, false);
    toast('المحطة دي مش بتفتح دلوقتي، جرّب محطة تانية');
  });
  updatePlayer();
  paintFavButtons();
}

function playingNow() {
  return typeof state.wantPlaying === 'boolean' ? state.wantPlaying : (!audio.paused && !audio.ended);
}

/* تكرار and تلقائي: two switches, remembered across reloads, off by default so
   nothing about the old behaviour changes until he turns them on. */
function syncModes() {
  const r = $('#fpRepeat');
  const a = $('#fpAuto');
  if (r) {
    r.classList.toggle('on', !!state.repeat);
    r.setAttribute('aria-pressed', state.repeat ? 'true' : 'false');
    r.title = state.repeat ? 'تكرار: شغال' : 'تكرار: مقفول';
  }
  if (a) {
    a.classList.toggle('on', !!state.autoplay);
    a.setAttribute('aria-pressed', state.autoplay ? 'true' : 'false');
    a.title = state.autoplay ? 'تلقائي: شغال' : 'تلقائي: مقفول';
  }
}

/* The small player's five circles carry icons; their names live in the labels
   underneath, and the speed rate and the sleep countdown live there too. */
function syncSmallLabels() {
  const c = state.current;
  const rate = state.speed || 1;
  $('#pSpeedLbl').textContent = `سرعة ${rate}×`;
  const got = !!(c && state.downloads[c.id]);
  $('#pDownloadLbl').textContent = got ? 'محمّلة ✓' : 'تحميل';
  $('#pDownload').classList.toggle('on', got);
  const subOn = !!(c && c.podcast && isSubscribed(c.podcast.id));
  $('#pSubscribeLbl').textContent = subOn ? 'مشترك ✓' : 'اشترك';
  $('#pSubscribe').classList.toggle('on', subOn);
  const on = !!(state.sleepUntil || state.sleepEndOfEp);
  $('#pTimer').classList.toggle('on', on);
  $('#pTimerLbl').textContent = on
    ? (state.sleepEndOfEp ? 'آخر الحلقة' : fmtTime(Math.max(0, (state.sleepUntil - Date.now()) / 1000)))
    : 'تايمر نوم';
}

function paintPlayState(playing) {
  const a = $('#pPlayIcon');
  if (a) a.outerHTML = (playing ? pauseIcon() : playIcon()).replace('<svg', '<svg id="pPlayIcon"');
  const b = $('#fpPlayIcon');
  if (b) b.outerHTML = (playing ? pauseIcon() : playIcon()).replace('<svg', '<svg id="fpPlayIcon"');
  $('#pPlay').setAttribute('aria-label', playing ? 'إيقاف مؤقت' : 'تشغيل');
  const fp = $('#fpPlay');
  if (fp) fp.setAttribute('aria-label', playing ? 'إيقاف مؤقت' : 'تشغيل');
}

function updatePlayer() {
  const playing = playingNow();
  syncDisc(playing);
  $('#pPlayIcon').outerHTML = (playing ? pauseIcon() : playIcon()).replace('<svg', '<svg id="pPlayIcon"');
  $('#pPlay').setAttribute('aria-label', playing ? 'إيقاف مؤقت' : 'تشغيل');
  syncSmallLabels();
  syncModes();
  const live = state.current && state.current.live;
  $('#seek').disabled = !!live;
  $('#tDur').textContent = live ? 'بث مباشر' : fmtTime(audio.duration);
  if (state.sleepUntil || state.sleepEndOfEp) {
    const left = state.sleepEndOfEp ? 'آخر الحلقة' : fmtTime(Math.max(0, (state.sleepUntil - Date.now()) / 1000));
    $('#pSleep').hidden = false;
    $('#pSleep').textContent = 'تايمر النوم: ' + left;
  } else {
    $('#pSleep').hidden = true;
  }
  syncPlayerHeight();
}

/* The tap paints first: the button, the disc and the bar flip immediately and
   the audio catches up. If the browser refuses to play, the paint rolls back. */
function togglePlay() {
  if (!state.current) return;
  if (audio.paused) {
    state.wantPlaying = true;
    updatePlayer();
    syncFullPlayer();
    safePlay();
  } else {
    state.wantPlaying = false;
    audio.pause();
    updatePlayer();
    syncFullPlayer();
  }
}

/* One number for the skip, drawn into both views, so the two can never disagree. */
const SKIP_SEC = 15;
function renderSkipLabels() {
  /* the visible skip circles are gone; the value lives on in the lock-screen
     handlers, and this keeps any .fp-num that reappears honest */
  document.querySelectorAll('.fp-num[data-skip="back"]').forEach((e) => { e.textContent = '−' + SKIP_SEC; });
  document.querySelectorAll('.fp-num[data-skip="fwd"]').forEach((e) => { e.textContent = '+' + SKIP_SEC; });
}

function skip(sec) {
  if (!state.current || state.current.live) return;
  audio.currentTime = Math.max(0, Math.min((audio.duration || 0) - 0.5, audio.currentTime + sec));
}

/* Paint the played part of a seek bar. The knob is centred at
   thumb/2 + p*(width - thumb), so the fill ends where the knob's centre is;
   a plain percentage would leave it short by half a knob at both ends. */
function paintSeek(input, thumb) {
  if (!input) return;
  const w = input.clientWidth || 0;
  if (!w) return;
  const p = Math.min(1, Math.max(0, (Number(input.value) || 0) / 1000));
  const px = thumb / 2 + p * (w - thumb);
  input.style.setProperty('--fill', (px / w * 100).toFixed(3) + '%');
}
function paintSeeks() {
  paintSeek($('#seek'), 13);
  paintSeek($('#fpSeek'), 16);
}

let lastPosSecond = -1;
audio.addEventListener('timeupdate', () => {
  if (state.scrubbing) return;
  const sec = Math.floor(audio.currentTime || 0);
  if (sec !== lastPosSecond) {
    lastPosSecond = sec;
    syncPositionState();
  }
  if (state.current && !state.current.live) {
    const d = audio.duration || 0;
    const t = audio.currentTime || 0;
    if (d > 0) {
      $('#seek').value = String(Math.round((t / d) * 1000));
      paintSeek($('#seek'), 13);
      $('#tCur').textContent = fmtTime(t);
      if (Math.floor(t) % 5 === 0) {
        state.progress[state.current.id] = { t, d, at: Date.now() };
        writeJson(K.progress, state.progress);
      }
    }
  }
});
audio.addEventListener('loadedmetadata', () => {
  updatePlayer();
  syncPlaybackState();
});
audio.addEventListener('play', () => {
  updatePlayer();
  syncPlaybackState();
});
audio.addEventListener('pause', () => {
  updatePlayer();
  syncPlaybackState();
  if (pendingReload) {
    pendingReload = false;
    checkBuild();
  }
  if (state.current) {
    state.progress[state.current.id] = { t: audio.currentTime || 0, d: audio.duration || 0, at: Date.now() };
    writeJson(K.progress, state.progress);
  }
});
audio.addEventListener('ended', () => {
  syncPlaybackState();
  if (state.current) delete state.progress[state.current.id];
  writeJson(K.progress, state.progress);
  /* The sleep timer set to "end of episode" means stop here. It used to clear
     the flag and then advance to the next episode anyway, which is the opposite
     of what the timer was asked to do. */
  if (state.sleepEndOfEp) {
    stopSleep();
    state.wantPlaying = false;
    try { audio.pause(); } catch {}
    updatePlayer();
    toast('التايمر خلص، وقفت التشغيل');
    return;
  }
  /* تكرار: the same episode starts again, on the same element, so it keeps
     working with the screen off. */
  if (state.repeat) {
    try { audio.currentTime = 0; } catch {}
    state.wantPlaying = true;
    safePlay();
    updatePlayer();
    return;
  }
  /* تلقائي: the next item in the list starts on its own. Off (the default) it
     stops here, which is what the app did before. */
  if (state.autoplay) {
    /* تلقائي on: the next item starts on its own. The only case that cannot
       play is a page that has never had a real tap, so that case gets the bar
       instead of a silent failure. */
    const active = navigator.userActivation ? navigator.userActivation.hasBeenActive !== false : true;
    if (active) playNext();
    else {
      queueNext();
      showResume('خلصت الحلقة — الحلقة الجاية جاهزة، دوس تشغيل');
    }
    updatePlayer();
    return;
  }
  /* off: the list stops here. Pause explicitly so the element is not left in a
     half-playing state after a simulated or interrupted end. */
  state.wantPlaying = false;
  try { audio.pause(); } catch {}
  updatePlayer();
});

/* Set the next episode up without starting it: same metadata, same progress
   handling, nothing that needs a gesture. */
function queueNext() {
  if (!state.current || state.current.kind !== 'episode') return;
  const list = state.episodes || [];
  const i = list.findIndex((e) => e.id === state.current.id);
  if (!(i >= 0 && i + 1 < list.length)) return;
  const ep = list[i + 1];
  const src = safeHttp(ep.audio);
  if (!src) return;
  state.pendingEp = { ep, podcast: state.show };
  state.current = {
    ...state.current,
    id: ep.id,
    src,
    title: ep.title,
    episode: ep,
    art: (state.show && state.show.art) || state.current.art,
  };
  audio.src = src;
  setPlayerMeta(state.current);
}
audio.addEventListener('error', () => {
  if (!state.current) return;
  if (state.current.kind === 'station') reportStation(state.current.station, false);
  toast('الملف ده مش بيفتح. جرّب حلقة تانية أو المحطة.');
});
audio.addEventListener('playing', () => {
  if (state.current && state.current.kind === 'station') reportStation(state.current.station, true);
});

/* The same two buttons move between stations when what is playing is radio.
   The order is the one on the radio screen: saved stations first, then the
   hero, then the strip, and it wraps at both ends so neither button dead-ends. */
function stationList() {
  const seen = new Set();
  const out = [];
  for (const s of [...(state.favs || []), ...(state.radio || []).slice(0, 60)]) {
    const k = String((s && (s.id || s.url)) || '');
    if (!k || !s.url || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

function stationStep(dir) {
  const list = stationList();
  if (list.length < 2) {
    toast('مفيش محطة تانية في الليستة');
    return;
  }
  const id = String((state.current && state.current.id) || '');
  let i = list.findIndex((s) => String(s.id || s.url) === id);
  if (i < 0) i = dir > 0 ? -1 : 0;
  const next = list[(i + dir + list.length) % list.length];
  playStation(next);
  toast(`${next.title} · ${dir > 0 ? 'اللي بعدها' : 'اللي قبلها'}`);
}

function episodeQueue() {
  const q = state.queue && state.queue.length ? state.queue : (state.episodes || []);
  return q.slice().sort((a, b) => {
    const da = Date.parse(a.date || 0) || 0;
    const db = Date.parse(b.date || 0) || 0;
    return state.epAsc ? da - db : db - da;
  });
}
function playNext() {
  if (state.current && state.current.kind === 'station') { stationStep(1); return; }
  if (!state.current || state.current.kind !== 'episode') { toast('مفيش حاجة شغالة'); return; }
  const list = episodeQueue();
  const i = list.findIndex((e) => e.id === state.current.id);
  const show = state.current.podcast || state.show;
  if (i < 0) { queueFor(show, state.current.episode); toast('بجهّز باقي الحلقات، جرّب تاني'); return; }
  /* the list wraps: past the last episode the next button starts it again */
  const j = (i + 1) % list.length;
  if (j === 0) toast('لفينا لأول حلقة في البودكاست');
  playEpisode(list[j], show);
}
function playPrev() {
  if (state.current && state.current.kind === 'station') { stationStep(-1); return; }
  if (!state.current || state.current.kind !== 'episode') { toast('مفيش حاجة شغالة'); return; }
  const list = episodeQueue();
  const i = list.findIndex((e) => e.id === state.current.id);
  const show = state.current.podcast || state.show;
  if (i < 0) { queueFor(show, state.current.episode); toast('بجهّز باقي الحلقات، جرّب تاني'); return; }
  /* on the first item the previous button wraps to the last one in the list */
  const j = (i - 1 + list.length) % list.length;
  if (j === list.length - 1) toast('لفينا لآخر حلقة في البودكاست');
  playEpisode(list[j], show);
}

/* seek input */
let seeking = false;
$('#seek').addEventListener('input', () => { seeking = true; paintSeek($('#seek'), 13); });
$('#seek').addEventListener('change', () => {
  if (!state.current || state.current.live) return;
  const d = audio.duration || 0;
  audio.currentTime = (Number($('#seek').value) / 1000) * d;
  paintSeek($('#seek'), 13);
  seeking = false;
});
/* the mini player's own controls; the row's tap handler is set further down */
function closeMiniPlayer() {
  audio.pause();
  audio.removeAttribute('src');
  state.current = null;
  player.hidden = true;
  document.body.classList.remove('playing');
  document.documentElement.style.setProperty('--player-h', '0px');
}
renderSkipLabels();

/* ---------------------------------------------------------------- *
 * Sheets: speed, sleep timer
 * ---------------------------------------------------------------- */
function openSheet(title, rows) {
  $('#sheetTitle').textContent = title;
  const body = $('#sheetBody');
  body.innerHTML = '';
  rows.forEach(([label, on, fn]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'opt' + (on ? ' on' : '');
    b.innerHTML = `<span>${esc(label)}</span>${on ? '<span>✓</span>' : ''}`;
    b.addEventListener('click', () => { closeSheet(); fn(); });
    body.appendChild(b);
  });
  $('#sheetBackdrop').hidden = false;
  $('#sheet').hidden = false;
}
function closeSheet() {
  $('#sheetBackdrop').hidden = true;
  $('#sheet').hidden = true;
}
$('#sheetBackdrop').addEventListener('click', closeSheet);

$('#pSpeed').addEventListener('click', () => {
  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  openSheet('سرعة التشغيل', speeds.map((s) => [`${s}×`, s === state.speed, () => {
    state.speed = s;
    audio.playbackRate = s;
    writeJson(K.speed, s);
    updatePlayer();
    toast(`السرعة ${s}×`);
  }]));
});

const SLEEP_OPTIONS = [[5, '٥ دقايق'], [10, '١٠ دقايق'], [15, '١٥ دقيقة'], [30, '٣٠ دقيقة'], [45, '٤٥ دقيقة'], [60, 'ساعة']];

$('#pTimer').addEventListener('click', () => {
  const rows = SLEEP_OPTIONS.map(([min, label]) => [label, false, () => startSleep(min)]);
  rows.push(['آخر الحلقة', false, () => {
    state.sleepEndOfEp = true;
    state.sleepUntil = 0;
    updatePlayer();
    toast('هقف في آخر الحلقة');
  }]);
  if (state.sleepUntil || state.sleepEndOfEp) {
    rows.unshift(['إلغاء التايمر', true, () => { stopSleep(); toast('التايمر اتلغى'); }]);
  }
  openSheet('تايمر النوم', rows);
});

function startSleep(min) {
  state.sleepUntil = Date.now() + min * 60000;
  state.sleepEndOfEp = false;
  updatePlayer();
  toast(`هقف بعد ${min} دقيقة`);
}
function stopSleep() {
  state.sleepUntil = 0;
  state.sleepEndOfEp = false;
  updatePlayer();
}
setInterval(() => {
  if (state.sleepUntil && Date.now() >= state.sleepUntil) {
    audio.pause();
    stopSleep();
    toast('التايمر خلص، وقفت التشغيل');
  } else if (state.sleepUntil) {
    updatePlayer();
  }
}, 1000);

/* ---------------------------------------------------------------- *
 * Downloads
 * ---------------------------------------------------------------- */
$('#pDownload').addEventListener('click', () => {
  if (!state.current || state.current.kind !== 'episode') {
    toast('التحميل للبودكاست بس');
    return;
  }
  downloadEpisode(state.current.episode, state.current.podcast);
});

/* Downloads sit in the browser's best-effort storage unless the site asks for
   more, and best-effort storage can be cleared by the browser without a word.
   Ask once, on the first download, and be plain when the answer is no. */
async function askPersist() {
  try {
    if (!navigator.storage || !navigator.storage.persist) return true;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch (e) { return true; /* a browser that cannot answer is not a refusal */ }
}

async function roomForDownload(want) {
  try {
    if (!navigator.storage || !navigator.storage.estimate) return true;
    const est = await navigator.storage.estimate();
    const free = (est.quota || 0) - (est.usage || 0);
    if (!free) return true;
    if (want && want > free) return false;
    return free > 20 * 1024 * 1024;
  } catch (e) { return true; }
}

async function downloadEpisode(ep, podcast) {
  if (!ep || !ep.id) return;
  if (state.downloads[ep.id]) {
    toast('الحلقة دي محمّلة عندك');
    return;
  }
  if (!(await roomForDownload(Number(ep.bytes) || 0))) {
    toast('مفيش مساحة كفاية على الموبايل للحلقة دي');
    return;
  }
  const durable = await askPersist();
  toast('بدأت التحميل…');
  const direct = safeHttp(ep.audio);
  if (!direct) {
    toast('الحلقة دي مفيهاش ملف صوت');
    return;
  }
  try {
    const { blob } = await fetchAudio(ep.audio, (pct) => {
      if (pct >= 0) toast(`بينزّل… ${pct}%`);
    });
    const meta = {
      id: ep.id,
      title: ep.title,
      podcast: (podcast && podcast.title) || '',
      art: (podcast && podcast.art) || ep.image || '',
      date: ep.date || null,
      duration: ep.duration || 0,
      size: blob.size,
      audio: ep.audio,
      episode: ep,
    };
    await idbPut(ep.id, { ...meta, blob });
    /* the blob stays in memory too: without it the row in مكتبتي plays from
       the network in the same session and dies the moment the phone is offline */
    state.downloads[ep.id] = { ...meta, blob };
    /* the promise the browser gave, in the same sentence as the download */
    toast(durable ? 'اتحمّلت، هتلاقيها في مكتبتي' : 'اتحمّلت، بس المتصفح مش ضامن يحفظها لو المساحة قلت');
    renderLibrary();
    updatePlayer();
    if (state.view === 'show') renderEpisodes();
  } catch (err) {
    toast(err && err.tooBig ? 'الحلقة دي أكبر من اللي ينفع يتخزن على الموبايل' : 'التحميل فشل. جرّب تاني.');
  }
}

/* A download is a file this app promises to keep on the phone, so it has a
   ceiling. Without one, a two-gigabyte episode is pulled into memory first and
   the tab dies instead of saying no. */
const MAX_DOWNLOAD = 200 * 1024 * 1024;

async function fetchAudio(url, onProgress) {
  const tryFetch = async (target) => {
    const res = await fetch(target, { mode: 'cors' });
    if (!res.ok) throw new Error('http ' + res.status);
    return res;
  };
  let res;
  try {
    res = await tryFetch(safeHttp(url));
  } catch {
    res = await tryFetch(`${WORKER}/api/audio?u=${encodeURIComponent(url)}`);
  }
  const total = Number(res.headers.get('Content-Length') || 0);
  if (total > MAX_DOWNLOAD) {
    const big = new Error('too big');
    big.tooBig = true;
    throw big;
  }
  if (!res.body || !res.body.getReader) {
    const blob = await res.blob();
    if (blob.size > MAX_DOWNLOAD) {
      const big = new Error('too big');
      big.tooBig = true;
      throw big;
    }
    return { blob };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  let lastPct = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (got > MAX_DOWNLOAD) {
      try { await reader.cancel(); } catch (e) { /* nothing left to cancel */ }
      const big = new Error('too big');
      big.tooBig = true;
      throw big;
    }
    chunks.push(value);
    if (total) {
      const pct = Math.round((got / total) * 100);
      if (pct >= lastPct + 10) {
        lastPct = pct;
        onProgress(pct);
      }
    }
  }
  onProgress(100);
  return { blob: new Blob(chunks, { type: res.headers.get('Content-Type') || 'audio/mpeg' }) };
}

/* ---------------------------------------------------------------- *
 * Library
 * ---------------------------------------------------------------- */
function renderLibrary() {
  const subsGrid = $('#libSubs');
  const dlWrap = $('#libDownloads');
  const seg = ($('#libSeg .seg.active') || {}).dataset ? $('#libSeg .seg.active').dataset.seg : 'subs';
  const empty = $('#libEmpty');
  if (seg === 'subs') {
    subsGrid.hidden = false;
    dlWrap.hidden = true;
    renderPodcastGrid(state.subs, subsGrid);
    empty.hidden = state.subs.length > 0;
    empty.textContent = 'لسه مش مشترك في حاجة. دوّر على بودكاست ودوس اشترك.';
  } else {
    subsGrid.hidden = true;
    dlWrap.hidden = false;
    dlWrap.innerHTML = '';
    const items = Object.values(state.downloads).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    empty.hidden = items.length > 0;
    empty.textContent = 'مفيش حلقات محمّلة. حمّل حلقة من أي بودكاست وهتلاقيها هنا وتشتغل من غير نت.';
    items.forEach((d) => {
      const row = document.createElement('div');
      row.className = 'dl';
      const art = safeHttp(d.art);
      row.innerHTML = `
        <div class="dart">${art ? `<img src="${esc(art)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</div>
        <div class="dmeta"><div class="dt">${esc(d.title)}</div><div class="ds">${esc(d.podcast || '')}${d.size ? ' · ' + fmtBytes(d.size) : ''}</div></div>
        <button class="del" type="button" aria-label="مسح التحميل">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 12h8l1-12"/></svg>
        </button>`;
      row.querySelector('.dmeta').addEventListener('click', () => playEpisode(d.episode || { id: d.id, title: d.title, audio: d.audio }, { title: d.podcast, art: d.art }));
      row.querySelector('.dart').addEventListener('click', () => playEpisode(d.episode || { id: d.id, title: d.title, audio: d.audio }, { title: d.podcast, art: d.art }));
      row.querySelector('.del').addEventListener('click', async (ev) => {
        ev.stopPropagation();
        await idbDel(d.id);
        delete state.downloads[d.id];
        renderLibrary();
        toast('اتمسحت');
      });
      dlWrap.appendChild(row);
    });
  }
}

$$('#libSeg .seg').forEach((b) => {
  b.addEventListener('click', () => {
    $$('#libSeg .seg').forEach((x) => x.classList.toggle('active', x === b));
    renderLibrary();
  });
});

async function loadDownloads() {
  try {
    const all = await idbAll();
    all.forEach((v) => {
      if (v && v.id) state.downloads[v.id] = v;
    });
  } catch {
    /* private mode */
  }
}

/* ---------------------------------------------------------------- *
 * Wiring
 * ---------------------------------------------------------------- */
/* Tapping the field opens the quick searches; typing or leaving closes them. */
const searchPanel = $('#searchPanel');
let panelCloseTimer = 0;
function openSearchPanel() {
  clearTimeout(panelCloseTimer);
  if (searchPanel && !$('#q').value.trim()) searchPanel.hidden = false;
}
function closeSearchPanel() {
  clearTimeout(panelCloseTimer);
  if (searchPanel) searchPanel.hidden = true;
}
$('#q').addEventListener('focus', openSearchPanel);
$('#q').addEventListener('click', openSearchPanel);
$('#q').addEventListener('blur', () => {
  clearTimeout(panelCloseTimer);
  panelCloseTimer = setTimeout(closeSearchPanel, 200);
});
if (searchPanel) {
  /* keep the field focused while a chip is being tapped */
  searchPanel.addEventListener('pointerdown', (ev) => ev.preventDefault());
}
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && searchPanel && !searchPanel.hidden) {
    closeSearchPanel();
    $('#q').blur();
  }
});

/* On Android, closing the keyboard does not take the focus off the field and
   there is no Escape key, so the panel has to notice by itself: the keyboard
   going away shows up as the visual viewport growing back, and a tap anywhere
   outside the field means the search is done. */
let keyboardWasOpen = false;
let viewportBase = 0;
function panelOnViewportHeight(h) {
  if (!viewportBase || h > viewportBase) viewportBase = h;
  const shrunk = h < viewportBase - 120;
  if (shrunk) {
    keyboardWasOpen = true;
    return;
  }
  if (keyboardWasOpen && h >= viewportBase - 60) {
    keyboardWasOpen = false;
    closeSearchPanel();
  }
}
if (window.visualViewport) {
  viewportBase = window.visualViewport.height;
  window.visualViewport.addEventListener('resize', () => panelOnViewportHeight(window.visualViewport.height));
}
document.addEventListener(
  'pointerdown',
  (ev) => {
    if (!searchPanel || searchPanel.hidden) return;
    if (ev.target.closest('.searchwrap')) return;
    closeSearchPanel();
    if (document.activeElement === $('#q')) $('#q').blur();
  },
  true
);
window.addEventListener(
  'scroll',
  () => {
    if (searchPanel && !searchPanel.hidden && window.scrollY > 24) closeSearchPanel();
  },
  { passive: true }
);

$('#q').addEventListener('input', onSearch);
$('#q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    clearTimeout(searchTimer);
    if (state.view === 'radio') runRadioSearch($('#q').value.trim());
    else runSearch($('#q').value.trim());
  }
});
$('#clearQ').addEventListener('click', () => {
  $('#q').value = '';
  $('#clearQ').hidden = true;
  $('#q').focus();
  openSearchPanel();
  if (state.view === 'radio') loadRadio();
  else runSearch('');
});
$('#topRefresh').addEventListener('click', () => loadTop(true));
$('#showBack').addEventListener('click', () => go('discover', { keepScroll: false }));
$('#epSort').addEventListener('click', () => {
  state.epAsc = !state.epAsc;
  $('#epSort').textContent = state.epAsc ? 'الأقدم أولًا' : 'الأحدث أولًا';
  renderEpisodes();
});
$$('.tab').forEach((t) => t.addEventListener('click', () => go(t.dataset.view)));

let installEvent = null;
/* an Android package is no use on an iPhone: there the home-screen install is
   the whole story, so the download pill is not shown at all */
(function () {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const btn = document.getElementById('apkBtn');
  if (ios && btn) btn.remove();
})();

/* the two pills are the same offer on Android, so only one is ever shown: when
   the browser offers its own install prompt, the download link steps aside */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  const apk = document.getElementById('apkBtn'); if (apk) apk.hidden = true;
  $('#installBtn').hidden = false;
});
$('#installBtn').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  try {
    await installEvent.userChoice;
  } catch {
    /* ignore */
  }
  installEvent = null;
  $('#installBtn').hidden = true;
});

window.addEventListener('online', () => toast('رجع النت'));
window.addEventListener('offline', () => toast('النت قطع. التحميلات شغالة'));

/* The service worker is versioned per build and fetches the app network-first,
   so a new release lands by itself. When the new worker takes control we reload
   once, which is what actually moves a phone off the build it cached. */
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  });
}

/* ---------------------------------------------------------------- *
 * Catalog search (offline, instant)
 * ---------------------------------------------------------------- */
const CATALOG_URL = 'data/catalog.json';
/* the feed's pool waits on this instead of reading the catalogue too early */
let catalogReady = null;

async function loadCatalog() {
  try {
    const res = await fetch(CATALOG_URL);
    const data = await res.json();
    state.catalog = (data.items || []).map(([id, title, art, feed, genre, cc, niche]) => ({
      id, title, art, feed, genre, cc, niche: niche || '',
      hay: normAr(`${title} ${genre || ''} ${niche || ''}`),
    }));
  } catch {
    state.catalog = [];
  }
}

/* One letter apart, for the typos people actually make ("بودكست" for
   "بودكاست"). */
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

/* Word-level matching, not "every term must appear somewhere in the title".
   A query with one word the show does not carry used to come back empty even
   when the other word matched exactly - that was the biggest reason people saw
   a blank results page. Every term that matches now counts, and when nothing
   matches outright a second pass allows a single-letter typo. */
function searchCatalog(q, limit = 40) {
  /* normAr folds repeated letters, so "زززززز" comes back as one letter "ز" and
     a one-letter term matches almost every show. A term has to be a word: two
     letters or more, otherwise this query has nothing to match and says so. */
  const base = normAr(q).split(' ').filter((t) => t.length >= 2);
  if (!base.length || !state.catalog.length) return [];
  const terms = base.map((t) => (t.length > 4 && t.startsWith('ال') ? t.slice(2) : t));
  const pass = (fuzzy, all) => {
    const hits = [];
    for (const p of state.catalog) {
      const words = p.words || (p.words = normAr(`${p.title} ${p.genre || ''} ${p.niche || ''}`).split(' ').filter(Boolean));
      let matched = 0;
      let score = 0;
      for (const t of terms) {
        let best = 0;
        for (const w of words) {
          if (w === t) { best = 4; break; }
          if (w.startsWith(t)) best = Math.max(best, 3);
          else if (w.includes(t)) best = Math.max(best, 2);
          else if (fuzzy && t.length >= 4 && near(w, t)) best = Math.max(best, 1);
        }
        if (best) { matched += 1; score += best; }
      }
      if (matched && (!all || matched === terms.length)) hits.push([matched, score, p]);
    }
    return hits;
  };
  /* all the words first (precise), then any word (forgiving), then one-letter
     typos - each only when the pass before it found nothing */
  let hits = pass(false, true);
  if (!hits.length) {
    /* the forgiving pass still has to be about the person: for a multi-word
       name most of the words must match, and at least one of them properly -
       otherwise "صلاح ابو المجد" answered with anything carrying "ابو". */
    const need = terms.length > 1 ? Math.max(1, Math.ceil(terms.length * 0.5)) : 1;
    const strong = pass(false, false).filter((h) => h[1] >= 3 && h[0] >= need);
    if (strong.length) hits = strong;
  }
  if (!hits.length && terms.length === 1) hits = pass(true, false).filter((h) => h[1] >= 1);
  if (!hits.length) return [];
  /* An Arabic query never sits above foreign-language rows while any Arabic
     show matches: the title's script is the only reliable language signal. */
  let list = hits;
  if (/[\u0600-\u06FF]/.test(q)) {
    const arabicHits = hits.filter((h) => isArabicTitle(h[2].title));
    if (arabicHits.length) list = arabicHits;
  }
  list.sort((a, b) => b[0] - a[0] || b[1] - a[1] || a[2].title.length - b[2].title.length);
  return list.slice(0, limit).map((h) => h[2]);
}

/* ---------------------------------------------------------------- *
 * أحدث الحلقات - the home strip that moves itself
 *
 * Source, in order: the shows he subscribes to, else the Egyptian shows in
 * the bundled catalog. For each we read the show's own feed and keep its
 * newest episode, so the strip is real episodes, newest first - never a
 * made-up list. Four feeds, cached for half an hour on the phone.
 * ---------------------------------------------------------------- */
const LATEST_TTL = 30 * 60 * 1000;
const LATEST_SHOWS = 6;   /* feeds we are willing to read on a cold home screen */
const LATEST_PER_SHOW = 2; /* the newest one or two from each */
const LATEST_CARDS = 12;
const LATEST_EVERY = 4500;   /* how long a card holds the stage */
const reduceMotion = () => {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};
const latest = { items: [], i: 0, tick: 0, hold: 0, held: false, busy: false };

/* The first of these that is a real address. safeHttp('') answers with the page
   itself, so an empty candidate has to be skipped before it is resolved. */
function pickArt(...cands) {
  for (const c of cands) {
    if (!c) continue;
    const u = safeHttp(c);
    if (u && u !== location.href) return u;
  }
  return '';
}

function latestShows() {
  const subs = (state.subs || []).filter((s) => s && s.feed && safeHttp(s.feed));
  if (subs.length) return { shows: subs.slice(0, LATEST_SHOWS), from: 'subs' };
  const cat = (state.catalog || []).filter((p) => p.feed && p.cc === 'eg' && safeHttp(p.feed));
  return { shows: cat.slice(0, LATEST_SHOWS), from: 'catalog' };
}

async function latestLoad(force = false) {
  const cache = readJson(K.latest, null);
  if (!force && cache && Array.isArray(cache.items) && cache.items.length && Date.now() - (cache.at || 0) < LATEST_TTL) {
    return cache.items;
  }
  const { shows, from } = latestShows();
  /* The server keeps a pool of feeds that published this week and reads a
     different slice of it every ten minutes, so this strip is the newest
     episodes anywhere. Without it the strip was the newest of whichever six
     shows happened to sit first in the catalogue, which is how a dead 2023
     feed ended up next to a show from this morning. */
  if (from !== 'subs') {
    try {
      const data = await api('/api/latest', { limit: LATEST_CARDS });
      const fresh = (data.items || []).filter((x) => x && x.ep && safeHttp(x.ep.audio));
      if (fresh.length) {
        writeJson(K.latest, { at: Date.now(), items: fresh });
        return fresh;
      }
    } catch {
      /* fall back to the catalogue below */
    }
  }
  if (!shows.length) return [];
  const picked = await Promise.all(
    shows.map(async (s) => {
      try {
        const f = await api('/api/feed', { u: s.feed });
        const eps = (f.episodes || []).filter((e) => e && e.title && safeHttp(e.audio));
        if (!eps.length) return null;
        const show = {
          id: s.id,
          title: f.title || s.title,
          art: pickArt(f.image, s.art),
          feed: s.feed,
          cc: s.cc || '',
          genre: s.genre || '',
        };
        return eps
          .slice()
          .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0))
          .slice(0, LATEST_PER_SHOW)
          .map((ep) => ({
            ep: {
              id: ep.id || ep.audio,
              title: ep.title,
              audio: ep.audio,
              type: ep.type,
              bytes: ep.bytes,
              duration: Number(ep.duration) || 0,
              date: ep.date || '',
              image: pickArt(ep.image) || show.art,
              link: ep.link || '',
            },
            show,
          }));
      } catch {
        return null; /* one dead feed must not sink the strip */
      }
    })
  );
  const items = picked
    .filter((x) => Array.isArray(x) && x.length)
    .flat()
    .sort((a, b) => Date.parse(b.ep.date || 0) - Date.parse(a.ep.date || 0))
    .slice(0, LATEST_CARDS);
  if (items.length) writeJson(K.latest, { at: Date.now(), items });
  return items;
}

/* A card that is only half in view gets cut at the container edge, which reads
   as a broken card. The edge it is cut on is masked so it fades out instead.
   The edge a card starts on is never masked, so a card that is fully in view
   is never touched. At the very end of the strip there is nothing beyond the
   last card, so the mask comes off there too. */
const LATEST_FADE = 36;
function latestEdges() {
  const strip = $('#latestStrip');
  if (!strip) return;
  const max = Math.max(0, strip.scrollWidth - strip.clientWidth);
  const atEnd = Math.abs(strip.scrollLeft) >= max - 2;
  const rtl = getComputedStyle(strip).direction === 'rtl';
  const to = rtl ? 'to left' : 'to right';
  const mask = atEnd || max < 8 ? '' : `linear-gradient(${to}, #000 calc(100% - ${LATEST_FADE}px), transparent 100%)`;
  if (strip.style.maskImage === mask) return;
  strip.style.maskImage = mask;
  strip.style.webkitMaskImage = mask;
}

function latestStep() {
  const cards = $$('.lcard', $('#latestStrip'));
  if (cards.length < 2) return cards.length ? cards[0].offsetWidth : 0;
  return Math.abs(cards[1].getBoundingClientRect().left - cards[0].getBoundingClientRect().left) || cards[0].offsetWidth;
}

function latestGo(n, instant) {
  const strip = $('#latestStrip');
  if (!strip) return;
  const count = latest.items.length;
  if (!count) return;
  latest.i = ((n % count) + count) % count;
  const rtl = getComputedStyle(strip).direction === 'rtl';
  const left = (rtl ? -1 : 1) * latest.i * latestStep();
  const smooth = !instant && !reduceMotion();
  try {
    strip.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
  } catch {
    strip.scrollLeft = left;
  }
}

function latestStop() {
  if (latest.tick) clearInterval(latest.tick);
  latest.tick = 0;
}

function latestStart() {
  latestStop();
  if (reduceMotion() || !latest.items.length) return;
  latest.tick = setInterval(() => {
    if (latest.held || document.hidden) return;
    latestGo(latest.i + 1);
  }, LATEST_EVERY);
}

function latestHold() {
  latest.held = true;
  if (latest.hold) clearTimeout(latest.hold);
  latest.hold = 0;
}

function latestRelease() {
  latest.held = false;
  if (latest.hold) clearTimeout(latest.hold);
  latest.hold = 0;
  latestStart(); /* a fresh beat, so the next move is exactly one beat after the finger left */
}

function renderLatest(items) {
  const wrap = $('#latestWrap');
  const strip = $('#latestStrip');
  if (!wrap || !strip) return;
  latest.items = items;
  latest.i = 0;
  /* a row that has content is remembered, so a search can put it back */
  if (items.length) wrap.dataset.ready = '1';
  if (!items.length) {
    wrap.hidden = true;
    strip.innerHTML = '';
    latestStop();
    return;
  }
  strip.innerHTML = items
    .map(({ ep, show }, n) => {
      const art = pickArt(ep.image, show.art);
      const dur = ep.duration > 0 ? fmtTime(ep.duration) : '';
      const label = `${show.title} - ${ep.title}`;
      return `<button class="lcard" type="button" data-n="${n}" aria-label="${esc(label)}">
  <span class="lart">${
    art
      ? `<img src="${esc(art)}" alt="" loading="lazy" decoding="async" draggable="false">`
      : `<svg class="ph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/></svg>`
  }</span>
  <span class="lt">${esc(ep.title)}</span>
  <span class="lshow">${esc(show.title)}</span>
  <span class="lmeta">${dur ? `<span class="ldur">${esc(dur)}</span>` : ''}<span>${esc(ep.date ? fmtDate(ep.date) : '')}</span></span>
</button>`;
    })
    .join('');
  wrap.hidden = false;
  latestGo(0, true);
  latestEdges();
  latestStart();
}

function latestWire() {
  const strip = $('#latestStrip');
  if (!strip || strip.dataset.wired) return;
  strip.dataset.wired = '1';

  let edgeTick = 0;
  const queueEdges = () => {
    if (edgeTick) return;
    edgeTick = requestAnimationFrame(() => {
      edgeTick = 0;
      latestEdges();
    });
  };
  strip.addEventListener('scroll', queueEdges, { passive: true });
  window.addEventListener('resize', queueEdges);

  strip.addEventListener('click', (ev) => {
    const card = ev.target.closest('.lcard');
    if (!card) return;
    const item = latest.items[Number(card.dataset.n)];
    if (!item) return;
    latestHold();
    playEpisode(item.ep, item.show);
  });

  /* A finger or a mouse on the strip holds it still; it starts again a few
     seconds after the last one leaves. */
  strip.addEventListener('pointerenter', latestHold);
  strip.addEventListener('pointerdown', latestHold);
  strip.addEventListener('pointerleave', () => {
    if (!strip.matches(':focus-within')) latestRelease();
  });
  strip.addEventListener('pointerup', () => {
    if (!strip.matches(':hover') && !strip.matches(':focus-within')) latestRelease();
  });
  strip.addEventListener('pointercancel', () => {
    if (!strip.matches(':hover') && !strip.matches(':focus-within')) latestRelease();
  });
  strip.addEventListener('focusin', latestHold);
  strip.addEventListener('focusout', () => {
    if (!strip.matches(':hover')) latestRelease();
  });
  strip.addEventListener('touchstart', latestHold, { passive: true });
  strip.addEventListener('touchend', () => {
    if (!strip.matches(':focus-within')) latestRelease();
  }, { passive: true });

  /* Mouse drag: touch already swipes natively. */
  let dragging = false;
  let startX = 0;
  let startLeft = 0;
  let moved = 0;
  strip.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
    dragging = true;
    moved = 0;
    startX = ev.clientX;
    startLeft = strip.scrollLeft;
    strip.style.scrollBehavior = 'auto';
    strip.style.scrollSnapType = 'none';
    strip.setPointerCapture?.(ev.pointerId);
  });
  strip.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    moved = ev.clientX - startX;
    if (Math.abs(moved) > 3) ev.preventDefault();
    strip.scrollLeft = startLeft + moved;
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    strip.style.scrollBehavior = '';
    strip.style.scrollSnapType = '';
    if (Math.abs(moved) > 6) {
      const step = latestStep() || 1;
      const away = Math.abs(moved);
      /* a short flick still moves one card; longer drags count the cards crossed */
      const cards = away < step * 0.35 ? 1 : Math.max(1, Math.round(away / step));
      latestGo(latest.i + cards * (moved > 0 ? -1 : 1));
    }
  };
  strip.addEventListener('pointerup', endDrag);
  strip.addEventListener('pointercancel', endDrag);
  strip.addEventListener('pointerleave', endDrag);
}

async function buildLatest() {
  const wrap = $('#latestWrap');
  if (!wrap) return;
  latestWire();
  const strip = $('#latestStrip');
  /* an empty screen is worse than a grey one: the strip is drawn at once and
     filled when the answer arrives */
  if (strip && !strip.children.length) {
    strip.innerHTML = '<div class="sk" style="flex:0 0 46%;height:196px;border-radius:16px"></div>'.repeat(3);
    wrap.hidden = false;
  }
  try {
    const items = await latestLoad();
    renderLatest(items);
  } catch {
    if (strip && !strip.children.length) {
      strip.innerHTML = '<p class="empty" style="margin:0 0 4px">مش قادر أجيب أحدث الحلقات دلوقتي. اسحب لتحت أو جرّب البحث.</p>';
      wrap.hidden = false;
    } else {
      wrap.hidden = true;
    }
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) latestStop();
  else if (!latest.held) latestStart();
});
try {
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => {
    if (reduceMotion()) latestStop();
    else if (!latest.held) latestStart();
  });
} catch {
  /* older browsers: the media query is read at each advance instead */
}

/* ---------------------------------------------------------------- *
 * Boot
 * ---------------------------------------------------------------- */
(async function boot() {
  renderChips();
  renderCountries();
  renderContinue();
  /* the two rows that fill the first screen do not wait for the catalogue */
  const topReady = loadTop();
  const latestReady = buildLatest();
  warmRadio();
  catalogReady = loadCatalog();
  await catalogReady;
  /* If we are running inside the Android shell, say so now rather than on the
     first play: the bubble needs to know the bridge is alive before he taps. */
  reportToShell();
  renderArabicRow();
  await Promise.all([topReady, latestReady]);
  await loadDownloads();
  updatePlayer();
  renderAccount();
  renderProfile();
  if (authToken) pullSubs();
  paintSeeks();
  document.documentElement.dataset.ready = '1';
})();

/* ---------------- the click wheel ----------------
   One thumb target that both clicks and scrolls, the way the original did it:
   the four positions are buttons, the middle is select, and dragging around the
   ring scrubs the episode. Everything it drives is an existing button, so the
   wheel cannot drift out of step with the player. */
(function wireWheel() {
  const wheel = document.getElementById('fpWheel');
  if (!wheel) return;
  const ring = document.getElementById('fpWheelRing');
  const hub = document.getElementById('fpHub');
  const glyph = document.getElementById('fpWheelPlay');
  const playBtn = document.getElementById('fpPlayIcon');

  /* the wheel's play/pause face follows the player's own icon */
  const mirror = () => { const now = document.getElementById('fpPlayIcon'); if (now && glyph) glyph.innerHTML = now.outerHTML; };
  if (playBtn && playBtn.parentNode) {
    new MutationObserver(mirror).observe(playBtn.parentNode, { childList: true });
    mirror();
  }

  const drive = (wheelId, targetId) => {
    const a = document.getElementById(wheelId);
    if (!a) return;
    a.addEventListener('click', (ev) => { ev.stopPropagation(); const t = document.getElementById(targetId); if (t) t.click(); });
  };
  drive('fpWheelMenu', 'fpClose');
  drive('fpWheelPrev', 'fpPrev');
  drive('fpWheelNext', 'fpNext');
  drive('fpWheelPlayBtn', 'fpPlay');

  /* select opens the three things that no longer have a button of their own */
  if (hub) hub.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const pressed = (id) => (document.getElementById(id) || {}).getAttribute && document.getElementById(id).getAttribute('aria-pressed') === 'true';
    openSheet('اختيار', [
      ['تكرار الحلقة', pressed('fpRepeat'), () => document.getElementById('fpRepeat').click()],
      ['التشغيل التلقائي', pressed('fpAuto'), () => document.getElementById('fpAuto').click()],
      ['اشترك في البودكاست', pressed('fpSubscribe'), () => document.getElementById('fpSubscribe').click()],
    ]);
  });

  /* dragging the ring scrubs: a step every ten degrees or so */
  const angleAt = (ev) => {
    const r = wheel.getBoundingClientRect();
    return Math.atan2(ev.clientY - (r.top + r.height / 2), ev.clientX - (r.left + r.width / 2));
  };
  let drag = null;
  ring.addEventListener('pointerdown', (ev) => {
    if (!state.current || state.current.live) return;
    try { ring.setPointerCapture(ev.pointerId); } catch (e) { /* older browser */ }
    drag = { a: angleAt(ev), acc: 0 };
  });
  ring.addEventListener('pointermove', (ev) => {
    if (!drag || !state.current) return;
    let d = angleAt(ev) - drag.a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    drag.a = angleAt(ev);
    drag.acc += d;
    if (Math.abs(drag.acc) < 0.16) return;
    const dir = Math.sign(drag.acc);
    drag.acc = 0;
    const dur = audio.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    audio.currentTime = Math.max(0, Math.min(dur - 0.25, audio.currentTime + dir * 5));
    syncFullPlayer();
    updatePlayer();
  });
  const endDrag = () => { drag = null; };
  ring.addEventListener('pointerup', endDrag);
  ring.addEventListener('pointercancel', endDrag);

  /* the two pills carry the numbers, and follow the player's own labels */
  const speedPill = document.getElementById('fpSpeedPill');
  const speedLbl = document.getElementById('fpSpeedLbl');
  if (speedPill && speedLbl) {
    const paint = () => {
      const m = /([0-9.]+)\s*×/.exec(speedLbl.textContent || '');
      speedPill.textContent = (m ? m[1] : String(state.speed || 1)) + '×';
      /* the pill carries the number, so the label under it is just the word */
      if (speedLbl.textContent !== 'السرعة') speedLbl.textContent = 'السرعة';
    };
    new MutationObserver(paint).observe(speedLbl, { childList: true, characterData: true, subtree: true });
    paint();
  }
  const timerPill = document.getElementById('fpTimerPill');
  const timerBtn = document.getElementById('fpTimer');
  const barSleep = document.getElementById('pSleep');
  const paintTimer = () => {
    if (!timerPill) return;
    const on = !!(state.sleepUntil || state.sleepEndOfEp);
    timerPill.textContent = state.sleepEndOfEp ? 'آخر' : (on ? String(Math.max(1, Math.round((state.sleepUntil - Date.now()) / 60000))) : '٣٠');
    if (timerBtn) timerBtn.classList.toggle('on', on);
  };
  if (barSleep) {
    new MutationObserver(paintTimer).observe(barSleep, { childList: true, characterData: true, subtree: true, attributes: true });
    paintTimer();
  }
})();

/* Test hook: the end-to-end gate drives the app through these. */
window.__podforge = { state, searchCatalog, downloadEpisode, playEpisode, openShow };

/* ================================================================ *
 * Full-screen player
 * ================================================================ */
const fullPlayer = $('#fullPlayer');

const fpDim = $('#fpDim');
function openFullPlayer() {
  if (!state.current) return;
  syncFullPlayer();
  syncVolumeRow();
  fpDim.hidden = false;
  fullPlayer.hidden = false;
  /* the first sync above runs while the panel is still hidden and returns
     early, so the panel is filled once more now that it can be */
  syncFullPlayer();
  fullPlayer.style.transform = '';
  fullPlayer.setAttribute('aria-hidden', 'false');
  document.body.classList.add('drawer-open');
  const fx = fxCtx();
  if (fx && fx.state === 'suspended') fx.resume();
  if (!localStorage.getItem('podforge.dragHint')) {
    localStorage.setItem('podforge.dragHint', '1');

  }
  requestAnimationFrame(() => { fullPlayer.classList.add('open'); fpDim.classList.add('on'); });
}

function closeFullPlayer() {
  fullPlayer.classList.remove('open');
  fullPlayer.style.transform = '';
  fpDim.classList.remove('on');
  fullPlayer.setAttribute('aria-hidden', 'true');
  setTimeout(() => {
    if (!fullPlayer.classList.contains('open')) {
      fullPlayer.hidden = true;
      fpDim.hidden = true;
          document.body.classList.remove('drawer-open');
      fxStop(0.18);
    }
  }, 300);
}
fpDim.addEventListener('click', closeFullPlayer);

/* The drawer's own gesture: drag it down and it goes away. It only answers a
   vertical drag that started outside the disc, so a scrub can never close it. */
let drawerDrag = null;
fullPlayer.addEventListener('pointerdown', (ev) => {
  if (ev.target.closest('#fpDiscWrap, #fpWheel, .iw-pills')) return;
  drawerDrag = { id: ev.pointerId, y0: ev.clientY, axis: null };
});
fullPlayer.addEventListener('pointermove', (ev) => {
  if (!drawerDrag || ev.pointerId !== drawerDrag.id) return;
  const dy = ev.clientY - drawerDrag.y0;
  if (!drawerDrag.axis) {
    if (Math.abs(dy) < 6) return;
    drawerDrag.axis = dy > 0 ? 'y' : 'x';
  }
  if (drawerDrag.axis !== 'y') return;
  ev.preventDefault();
  fullPlayer.style.transform = `translateY(${Math.max(0, dy)}px)`;
});
const endDrawerDrag = (ev) => {
  if (!drawerDrag || (ev && ev.pointerId !== drawerDrag.id)) return;
  const dy = ev ? ev.clientY - drawerDrag.y0 : 0;
  const wasVertical = drawerDrag.axis === 'y';
  drawerDrag = null;
  if (wasVertical && dy > 90) { closeFullPlayer(); return; }
  fullPlayer.style.transform = '';
};
fullPlayer.addEventListener('pointerup', endDrawerDrag);
fullPlayer.addEventListener('pointercancel', endDrawerDrag);

/* ---- the record sound ----
   Synthesised on the fly: filtered noise plus a sparse crackle layer. Nothing is
   downloaded, nothing has a licence. It only sounds while he is actually moving
   the disc, it starts inside the gesture so autoplay policy is happy, and the
   episode audio's own volume is never touched. */
const FX = {
  ctx: null, master: null, noise: null, noiseGain: null, filter: null, crackle: null,
  muted: localStorage.getItem('podforge.fxMuted') === '1',
  running: false,
};
function fxCtx() {
  if (FX.ctx) return FX.ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  FX.ctx = ctx;
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  FX.master = master;
  const len = Math.floor(ctx.sampleRate * 1.4);
  const noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i += 1) nd[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuf;
  noise.loop = true;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.value = 900;
  filt.Q.value = 0.8;
  const ng = ctx.createGain();
  ng.gain.value = 0;
  noise.connect(filt); filt.connect(ng); ng.connect(master);
  const crackBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const cd = crackBuf.getChannelData(0);
  for (let i = 0; i < len; i += 1) cd[i] = Math.random() < 0.0012 ? (Math.random() * 2 - 1) * 0.85 : 0;
  const crack = ctx.createBufferSource();
  crack.buffer = crackBuf;
  crack.loop = true;
  const cg = ctx.createGain();
  cg.gain.value = 0.35;
  crack.connect(cg); cg.connect(master);
  noise.start(); crack.start();
  FX.noise = noise; FX.filter = filt; FX.noiseGain = ng; FX.crackle = crack;
  window.__podforgeFx = FX;
  return ctx;
}
function fxArm() {
  if (FX.muted) return;
  const ctx = fxCtx();
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume();
  FX.running = true;
}
function fxScrub(speed) {
  if (!FX.running || FX.muted || !FX.ctx) return;
  const t = FX.ctx.currentTime;
  const k = Math.max(0, Math.min(1, speed / 1.4));
  FX.noise.playbackRate.setTargetAtTime(0.55 + k * 2.4, t, 0.04);
  FX.filter.frequency.setTargetAtTime(420 + k * 2400, t, 0.06);
  FX.noiseGain.gain.setTargetAtTime(0.03 + k * 0.14, t, 0.06);
  FX.master.gain.setTargetAtTime(0.85, t, 0.05);
}
function fxBrake() {
  if (!FX.running || FX.muted || !FX.ctx) return;
  const t = FX.ctx.currentTime;
  FX.master.gain.setTargetAtTime(0.7, t, 0.12);
  FX.noise.playbackRate.setTargetAtTime(0.06, t, 0.22);
  FX.filter.frequency.setTargetAtTime(180, t, 0.24);
  FX.noiseGain.gain.setTargetAtTime(0.015, t, 0.24);
}
function fxSpinUp() {
  if (!FX.running || FX.muted || !FX.ctx) { fxStop(0.1); return; }
  const t = FX.ctx.currentTime;
  FX.master.gain.setTargetAtTime(0.55, t, 0.06);
  FX.noise.playbackRate.setTargetAtTime(1.35, t, 0.07);
  FX.filter.frequency.setTargetAtTime(1500, t, 0.09);
  FX.noiseGain.gain.setTargetAtTime(0.1, t, 0.07);
  setTimeout(() => fxStop(0.3), 260);
}
function fxStop(fade = 0.14) {
  if (!FX.ctx) { FX.running = false; return; }
  FX.master.gain.setTargetAtTime(0, FX.ctx.currentTime, Math.max(0.01, fade / 3));
  FX.running = false;
}

/* ---- the disc is the control ----
   Horizontal drag scrubs (left is forward, the way the RTL seek line runs),
   press and hold stops playback while the finger is down, a tap toggles. Moves
   are coalesced into one rAF, the geometry is measured once on pointerdown, and
   only transform and the slider's value are written per frame. */
const fpDiscWrap = $('#fpDiscWrap');
const discTurn = $('#discTurn');
let discScrubDeg = 0;
let dg = null;
let dgRaf = 0;
let dgPending = null;

function applyDiscFrame() {
  dgRaf = 0;
  if (!dg || !dgPending) return;
  const { dx, t } = dgPending;
  dgPending = null;
  const delta = (-dx / dg.span) * dg.reach;
  dg.target = Math.min(dg.dur, Math.max(0, dg.base + delta));
  discScrubDeg = dg.deg0 + -dx * 0.9;
  discTurn.style.transform = `rotate(${discScrubDeg}deg)`;
  const ratio = dg.dur ? dg.target / dg.dur : 0;
  $('#fpSeek').value = String(Math.round(ratio * 1000));
  paintSeek($('#fpSeek'), 16);
  if (t - dg.lastLabel >= 80) {
    dg.lastLabel = t;
    $('#fpCur').textContent = fmtTime(dg.target);
  }
  const dt = Math.max(8, t - dg.lastT);
  const speed = Math.abs(dx - dg.lastDx) / dt;
  dg.lastT = t;
  dg.lastDx = dx;
  fxScrub(speed);
}

fpDiscWrap.addEventListener('pointerdown', (ev) => {
  const c = state.current;
  if (!c) return;
  ev.stopPropagation();
  try { fpDiscWrap.setPointerCapture(ev.pointerId); } catch (_) {}
  const rect = fpDiscWrap.getBoundingClientRect();
  dg = {
    id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, axis: null, moved: false,
    live: !!c.live, dur: audio.duration || 0, base: audio.currentTime, target: audio.currentTime,
    span: Math.max(120, rect.width), reach: Math.min(audio.duration || 0, 600),
    deg0: discScrubDeg, lastT: performance.now(), lastDx: 0, lastLabel: 0,
    pausedByHold: false, held: false, timer: 0,
  };
  state.scrubbing = true;
  fpDiscWrap.classList.add('held');
  fxArm();
  dg.timer = setTimeout(() => {
    if (!dg || dg.moved || dg.live) return;
    dg.held = true;
    fpDiscWrap.classList.add('pressed');
    fxBrake();
    if (!audio.paused) { dg.pausedByHold = true; audio.pause(); syncDisc(false); paintPlayState(false); }
  }, 320);
});

fpDiscWrap.addEventListener('pointermove', (ev) => {
  if (!dg || ev.pointerId !== dg.id) return;
  const dx = ev.clientX - dg.x0;
  const dy = ev.clientY - dg.y0;
  if (!dg.axis) {
    if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
    dg.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    if (dg.axis === 'x') { dg.moved = true; clearTimeout(dg.timer); }
  }
  if (dg.axis !== 'x' || dg.live || !dg.dur) return;
  ev.preventDefault();
  dgPending = { dx, t: performance.now() };
  if (!dgRaf) dgRaf = requestAnimationFrame(applyDiscFrame);
}, { passive: false });

const endDisc = (ev) => {
  if (!dg || (ev && ev.pointerId !== dg.id)) return;
  clearTimeout(dg.timer);
  if (dgRaf) { cancelAnimationFrame(dgRaf); dgRaf = 0; }
  if (dgPending) applyDiscFrame();
  const g = dg;
  dg = null;
  state.scrubbing = false;
  try { fpDiscWrap.releasePointerCapture(g.id); } catch (_) {}
  fpDiscWrap.classList.remove('pressed');
  fpDiscWrap.classList.remove('held');
  if (g.held) {
    fxSpinUp();
    if (g.pausedByHold) { safePlay(); syncDisc(true); paintPlayState(true); }
    return;
  }
  if (g.axis === 'x' && g.dur) {
    fxSpinUp();
    audio.currentTime = g.target;
    syncFullPlayer();
    updatePlayer();
    return;
  }
  fxStop(0.08);
  if (!g.moved && !g.axis) togglePlay();
};
fpDiscWrap.addEventListener('pointerup', endDisc);
fpDiscWrap.addEventListener('pointercancel', endDisc);

/* the mute switch: one control, remembered */
function paintMute() {
  const b = $('#fpMute');
  if (!b) return;
  b.classList.toggle('off', FX.muted);
  b.setAttribute('aria-pressed', String(!FX.muted));
  b.innerHTML = FX.muted
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3L12 5v14L7 14.5H4z"/><path d="M16.5 9.5 21 14.5M21 9.5l-4.5 5"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3L12 5v14L7 14.5H4z"/><path d="M16 9.2a4 4 0 0 1 0 5.6"/><path d="M18.6 6.6a7.6 7.6 0 0 1 0 10.8"/></svg>';
}
paintMute();
$('#fpMute').addEventListener('click', (ev) => {
  ev.stopPropagation();
  FX.muted = !FX.muted;
  localStorage.setItem('podforge.fxMuted', FX.muted ? '1' : '0');
  if (FX.muted) fxStop(0.1);
  paintMute();
});

/* The disc turns on the compositor: one Web Animation on transform only, linear,
   so a speed change or a pause never restarts it and nothing repaints per frame.
   One revolution takes 4s at 1x and scales with the playback rate. */
const DISC_TURN_MS = 4000;
var discAnims = [];   /* hoisted: a player update can arrive before this line */
function discAnimation() {
  if (discAnims && discAnims.length) return discAnims[0];
  const els = [$('#discArt'), $('#pDisc')].filter((el) => el && typeof el.animate === 'function');
  discAnims = els.map((el) => el.animate(
    [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
    { duration: DISC_TURN_MS, iterations: Infinity, easing: 'linear' }
  ));
  (discAnims || []).forEach((a) => { a.playbackRate = state.speed || 1; a.pause(); });
  return discAnims[0] || null;
}

/* A speed change eases over ~220ms so the disc never jumps; the angle itself is
   never recomputed, only the rate the animation advances at. */
const discEaseRaf = new WeakMap();
function easeDiscRate(anim, target) {
  const prev = discEaseRaf.get(anim);
  if (prev) cancelAnimationFrame(prev);
  const from = anim.playbackRate || 1;
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 220);
    anim.playbackRate = from + (target - from) * (1 - Math.pow(1 - k, 3));
    if (k < 1) discEaseRaf.set(anim, requestAnimationFrame(step));
    else { anim.playbackRate = target; discEaseRaf.delete(anim); }
  };
  discEaseRaf.set(anim, requestAnimationFrame(step));
}

function syncDisc(playing) {
  const disc = $('#disc');
  if (disc) disc.classList.toggle('spinning', !!playing);
  if (!discAnimation()) return;
  const rate = state.speed || 1;
  (discAnims || []).forEach((anim) => {
    if (anim.playbackRate !== rate) easeDiscRate(anim, rate);
    if (playing && anim.playState !== 'running') anim.play();
    else if (!playing && anim.playState === 'running') anim.pause();
  });
}

function syncFullPlayer() {
  if (!state.current || fullPlayer.hidden) return;
  const c = state.current;
  $('#fpTitle').textContent = c.title || '—';
  $('#fpShow').textContent = c.sub || '—';
  const fsrc = $('#fpSrc');
  if (fsrc) {
    const line = audioSourceLine(c);
    fsrc.textContent = line.text;
    fsrc.hidden = !line.text;
    fsrc.classList.toggle('diff', line.diff);
  }
  $('#fpFrom').textContent = c.live ? 'بث مباشر' : (c.sub ? 'بيتشغل من ' + c.sub : 'PodForge');
  const art = safeHttp(c.art);
  const cover = $('#fpCover');
  if (cover) cover.innerHTML = art
    ? `<img src="${esc(art)}" alt="" referrerpolicy="no-referrer">`
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/></svg>';
  const holder = $('#discArt');
  if (art) {
    if (!holder.querySelector('img') || holder.querySelector('img').getAttribute('src') !== art) {
      holder.innerHTML = `<img src="${esc(art)}" alt="" referrerpolicy="no-referrer">`;
    }
  } else {
    holder.innerHTML = '';
  }
  const playing = playingNow();
  syncDisc(playing);
  $('#fpPlayIcon').outerHTML = (playing ? pauseIcon() : playIcon()).replace('<svg', '<svg id="fpPlayIcon"');
  const live = !!c.live;
  $('#fpSeek').disabled = live;
  if (!state.scrubbing) {
    $('#fpDur').textContent = live ? 'بث مباشر' : fmtTime(audio.duration);
    $('#fpCur').textContent = live ? '' : fmtTime(audio.currentTime);
    if (!live && Number.isFinite(audio.duration) && audio.duration > 0) {
      $('#fpSeek').value = String(Math.round((audio.currentTime / audio.duration) * 1000));
    }
    paintSeek($('#fpSeek'), 16);
  }
  $('#fpSpeedLbl').textContent = `سرعة ${state.speed}×`;
  const got = !!state.downloads[c.id];
  $('#fpDownloadLbl').textContent = got ? 'محمّلة ✓' : 'تحميل';
  $('#fpDownload').classList.toggle('on', got);
  const subOn = c.podcast && isSubscribed(c.podcast.id);
  $('#fpSubscribeLbl').textContent = subOn ? 'مشترك ✓' : 'اشترك';
  $('#fpSubscribe').classList.toggle('on', !!subOn);
  $('#fpTimer').classList.toggle('on', !!(state.sleepUntil || state.sleepEndOfEp));
  if (state.sleepUntil || state.sleepEndOfEp) {
    $('#fpSleep').hidden = false;
    $('#fpSleep').textContent = 'تايمر النوم: ' + (state.sleepEndOfEp ? 'آخر الحلقة' : fmtTime(Math.max(0, (state.sleepUntil - Date.now()) / 1000)));
  } else {
    $('#fpSleep').hidden = true;
  }
}

$('#fpClose').addEventListener('click', closeFullPlayer);
/* The drawer's top-right circle is the close, the same X as the feature row. */
$('#fpHome').addEventListener('click', closeFullPlayer);
$('#fpPlay').addEventListener('click', togglePlay);
$('#fpNext').addEventListener('click', playNext);
$('#fpPrev').addEventListener('click', playPrev);
$('#fpSeek').addEventListener('input', () => paintSeek($('#fpSeek'), 16));
$('#fpSeek').addEventListener('change', () => {
  if (!state.current || state.current.live) return;
  const d = audio.duration || 0;
  audio.currentTime = (Number($('#fpSeek').value) / 1000) * d;
  paintSeek($('#fpSeek'), 16);
  syncFullPlayer();
});
$('#pFav').addEventListener('click', () => {
  const st = state.current && state.current.station;
  if (!st) return;
  toggleFav(st);
});
$('#fpSpeed').addEventListener('click', () => $('#pSpeed').click());
$('#fpTimer').addEventListener('click', () => $('#pTimer').click());
$('#fpDownload').addEventListener('click', () => $('#pDownload').click());
$('#fpSubscribe').addEventListener('click', () => {
  const p = state.current && state.current.podcast;
  if (!p) { toast('افتح صفحة البودكاست الأول'); return; }
  toggleSub(p);
  syncFullPlayer();
});

/* A web page cannot set the volume on iOS: assigning it is a silent no-op there.
   So the row only appears on a wide screen in a browser that really honours it,
   and it is never faked. */
function volumeSettable() {
  try {
    const t = document.createElement('audio');
    t.volume = 0.4;
    return Math.abs(t.volume - 0.4) < 0.02;
  } catch {
    return false;
  }
}

function syncVolumeRow() {
  const row = $('#fpVol');
  if (!row) return;
  const wide = window.matchMedia('(min-width: 720px)').matches;
  const show = wide && volumeSettable();
  row.hidden = !show;
  if (show) {
    $('#fpVolume').value = String(Math.round((audio.muted ? 0 : audio.volume) * 100));
  }
}

if ($('#fpVolume')) {
  $('#fpVolume').addEventListener('input', () => {
    const v = Number($('#fpVolume').value) / 100;
    audio.volume = v;
    audio.muted = v === 0;
  });
  $('#fpVolUp').addEventListener('click', () => { audio.muted = false; audio.volume = Math.min(1, Math.round((audio.volume + 0.1) * 10) / 10); syncVolumeRow(); });
  $('#fpVolDown').addEventListener('click', () => { audio.volume = Math.max(0, Math.round((audio.volume - 0.1) * 10) / 10); syncVolumeRow(); });
}
window.addEventListener('resize', syncVolumeRow);
if (window.matchMedia) {
  const mq = window.matchMedia('(min-width: 720px)');
  if (mq.addEventListener) mq.addEventListener('change', syncVolumeRow);
  else if (mq.addListener) mq.addListener(syncVolumeRow);
}

$('#frSignup') && $('#frSignup').addEventListener('click', () => { localStorage.setItem(PROMPT_KEY, '1'); renderFirstRun(); authSheet('signup'); });
$('#frLater') && $('#frLater').addEventListener('click', () => { localStorage.setItem(PROMPT_KEY, '1'); renderFirstRun(); });

/* tapping anywhere on the mini row opens the sheet; the two controls inside it
   do their own thing and must not also open it */
/* Tapping the panel opens the sheet; every control in it stops that tap. */
$('#pMini').addEventListener('click', openFullPlayer);
document.querySelectorAll('#pMini button, #pMini input').forEach((el) => {
  el.addEventListener('click', (ev) => ev.stopPropagation());
  el.addEventListener('pointerdown', (ev) => ev.stopPropagation());
});
$('#pPlay').addEventListener('click', togglePlay);
$('#pNext').addEventListener('click', playNext);
$('#pPrev').addEventListener('click', playPrev);
$('#pClose').addEventListener('click', closeMiniPlayer);
$('#pSubscribe').addEventListener('click', () => {
  const p = state.current && state.current.podcast;
  if (!p) { toast('افتح صفحة البودكاست الأول'); return; }
  toggleSub(p);
  syncSmallLabels();
});
['timeupdate', 'play', 'pause', 'loadedmetadata', 'ended'].forEach((ev) => {
  audio.addEventListener(ev, () => { if (!fullPlayer.hidden) syncFullPlayer(); });
});

/* ================================================================ *
 * Accounts: email + password, a code by mail, list synced to the edge
 * ================================================================ */
const TOKEN_KEY = 'podforge.token';
const USER_KEY = 'podforge.user';
let authToken = localStorage.getItem(TOKEN_KEY) || '';
let pushTimer = null;

const authHeaders = (extra = {}) => ({
  'Content-Type': 'application/json',
  ...(authToken ? { Authorization: 'Bearer ' + authToken } : {}),
  ...extra,
});

async function authCall(path, { method = 'POST', body } = {}) {
  const res = await fetch(WORKER + path, { method, headers: authHeaders(), body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err = new Error(data.error || 'http ' + res.status);
    err.code = data.error || String(res.status);
    throw err;
  }
  return data;
}

function setSession(token, email) {
  authToken = token || '';
  if (authToken) {
    localStorage.setItem(TOKEN_KEY, authToken);
    localStorage.setItem(USER_KEY, email || '');
  } else {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }
  renderAccount();
  renderProfile();
}

/* The local list is the truth the user built on this device: a sign-in adds
   the account's shows to it and never replaces it. */
function mergeSubs(incoming) {
  const key = (s) => s.feed || s.id;
  const seen = new Map(state.subs.map((s) => [key(s), s]));
  let added = 0;
  (incoming || []).forEach((s) => {
    const k = key(s);
    if (!k) return;
    if (!seen.has(k)) {
      seen.set(k, s);
      added += 1;
    }
  });
  state.subs = Array.from(seen.values()).slice(0, 500);
  writeJson(K.subs, state.subs);
  return added;
}

async function pullSubs() {
  if (!authToken) return 0;
  try {
    const me = await authCall('/api/me', { method: 'GET' });
    const added = mergeSubs(me.subs);
    if (added) {
      await pushSubs(false);
      renderLibrary();
      if (state.view === 'show' && state.show) {
        const btn = $('#subBtn');
        if (btn) { btn.textContent = isSubscribed(state.show.id) ? 'مشترك ✓' : 'اشترك'; }
      }
    }
    if (me.name) localStorage.setItem('podforge.name', me.name);
    renderAccount(me.email);
    renderProfile();
    return added;
  } catch (err) {
    if (err.code === 'auth') setSession('', '');
    return 0;
  }
}

async function pushSubs(merge) {
  if (!authToken) return;
  try {
    /* merge, and say what this device removed, so a second device adds to the
       list instead of overwriting it */
    const drop = Array.isArray(state.removed) ? state.removed.slice(0, 200) : [];
    const build = (typeof window !== 'undefined' && window.__podforgeBuild) || '';
    await authCall('/api/me/subs', { method: 'PUT', body: { subs: state.subs, merge: true, drop, build } });
    state.removed = [];
    writeJson(K.removed, []);
    const stamp = new Date();
    localStorage.setItem('podforge.synced', stamp.toISOString());
    renderAccount();
  } catch {
    /* offline: the next change retries */
  }
}

function schedulePush() {
  if (!authToken) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => pushSubs(false), 800);
}

const PROMPT_KEY = 'podforge.promptDismissed';

function renderFirstRun() {
  const el = $('#firstRun');
  if (!el) return;
  const dismissed = localStorage.getItem(PROMPT_KEY) === '1';
  el.hidden = !!authToken || dismissed;
}

function renderAccount(emailOverride) {
  renderFirstRun();
  const email = emailOverride || localStorage.getItem(USER_KEY) || '';
  const title = $('#accTitle');
  const sub = $('#accSub');
  const actions = $('#accActions');
  if (!title) return;
  if (authToken) {
    title.innerHTML = `<span class="acc-email">${esc(email || 'حسابك')}</span>`;
    const synced = localStorage.getItem('podforge.synced');
    sub.textContent = synced
      ? 'ليستتك محفوظة على حسابك · آخر مزامنة ' + new Intl.DateTimeFormat('ar-EG', { hour: '2-digit', minute: '2-digit' }).format(new Date(synced))
      : 'ليستتك محفوظة على حسابك';
    actions.innerHTML = '<button class="pill ghost" id="accLogout">خروج</button>';
    $('#accLogout').addEventListener('click', async () => {
      try { await authCall('/api/auth/logout'); } catch { /* ignore */ }
      setSession('', '');
      toast('خرجت من حسابك، ليستتك لسه على الجهاز');
    });
  } else {
    title.textContent = 'احفظ ليستتك على حسابك';
    sub.textContent = 'سجّل دخولك، ولو مسحت بيانات الموبايل بالغلط اشتراكاتك ترجع تاني.';
    actions.innerHTML = '<button class="pill solid" id="accSignup">حساب جديد</button><button class="pill" id="accLogin">دخول</button>';
    $('#accSignup').addEventListener('click', () => authSheet('signup'));
    $('#accLogin').addEventListener('click', () => authSheet('login'));
  }
}

/* A real button that flips the input between password and text, keeping the
   value and the caret where he left them. */
function eyeBtn(id) {
  return `<button type="button" class="pw-eye" id="${id}" aria-label="إظهار كلمة السر" aria-pressed="false">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>
  </button>`;
}

function wireEye(btnId, inputId) {
  const btn = document.getElementById(btnId);
  const input = document.getElementById(inputId);
  if (!btn || !input) return;
  btn.addEventListener('click', () => {
    const show = input.type === 'password';
    const start = input.selectionStart;
    const end = input.selectionEnd;
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    btn.setAttribute('aria-label', show ? 'إخفاء كلمة السر' : 'إظهار كلمة السر');
    input.focus();
    try { input.setSelectionRange(start, end); } catch { /* type swap can drop the caret */ }
  });
}

function authSheet(step, ctx = {}) {
  const body = $('#sheetBody');
  $('#sheetTitle').textContent = step === 'signup' ? 'حساب جديد' : 'دخول';
  const render = (html) => {
    body.innerHTML = html;
    $('#sheetBackdrop').hidden = false;
    $('#sheet').hidden = false;
  };

  if (step === 'signup' || step === 'login') {
    render(`
      <label class="field"><span>الإيميل</span><input id="authEmail" type="email" inputmode="email" autocomplete="email" value="${esc(ctx.email || '')}" placeholder="name@example.com"></label>
      <label class="field"><span>كلمة السر ${step === 'signup' ? '(٨ حروف على الأقل)' : ''}</span>
        <span class="pw"><input id="authPass" type="password" autocomplete="${step === 'signup' ? 'new-password' : 'current-password'}" placeholder="••••••••">${eyeBtn('authEye')}</span></label>
      ${step === 'signup' ? `<label class="field"><span>تأكيد كلمة السر</span>
        <span class="pw"><input id="authPass2" type="password" autocomplete="new-password" placeholder="••••••••">${eyeBtn('authEye2')}</span></label>` : ''}
      <button class="primary" id="authGo">${step === 'signup' ? 'اعمل الحساب' : 'دخول'}</button>
      <p class="err" id="authErr" hidden></p>
      <p class="hint">${step === 'signup' ? 'الليستة اللي على الجهاز هتتضاف لحسابك مش العكس. كلمة السر هي اللي بتحمي الحساب، فخليها قوية.' : 'لو نسيت كلمة السر، اعمل حساب جديد بنفس الإيميل مش هينفع — قولي وأنا أظبطها.'}</p>
      <p class="hint"><button class="link" id="authSwap">${step === 'signup' ? 'عندي حساب بالفعل' : 'مفيش حساب؟ اعمل واحد'}</button></p>`);
    wireEye('authEye', 'authPass');
    if (step === 'signup') wireEye('authEye2', 'authPass2');
    $('#authSwap').addEventListener('click', () => authSheet(step === 'signup' ? 'login' : 'signup', { email: $('#authEmail').value }));
    $('#authGo').addEventListener('click', async () => {
      const email = $('#authEmail').value.trim();
      const password = $('#authPass').value;
      const err = $('#authErr');
      const btn = $('#authGo');
      err.hidden = true;
      if (step === 'signup') {
        const again = ($('#authPass2') || {}).value || '';
        if (password !== again) {
          err.textContent = 'كلمتين السر مش زي بعض. اتأكد إنك كتبت نفس الكلمة في الخانتين.';
          err.hidden = false;
          return;
        }
      }
      btn.disabled = true;
      try {
        if (step === 'signup') {
          const out = await authCall('/api/auth/signup', { body: { email, password } });
          setSession(out.token, out.email);
          const added = mergeSubs(out.subs || []);
          await pushSubs(true);
          closeSheet();
          renderLibrary();
          renderAccount(out.email);
          toast(added ? `عملت الحساب، و${added} بودكاست اترفعوا عليه` : 'عملت الحساب وليستتك بقت عليه');
        } else {
          const out = await authCall('/api/auth/login', { body: { email, password } });
          setSession(out.token, out.email);
          const added = mergeSubs(out.subs);
          await pushSubs(true);
          closeSheet();
          renderLibrary();
          renderAccount(out.email);
          toast(added ? `دخلت، و${added} بودكاست من حسابك رجعوا` : 'دخلت، وليستتك محفوظة');
        }
      } catch (e) {
        err.textContent = e.code === 'exists' ? 'الإيميل ده عليه حساب بالفعل، جرّب دخول.'
          : e.code === 'credentials' ? 'الإيميل أو كلمة السر غلط.'
          : e.code === 'password' ? 'كلمة السر غلط.'
          : e.code === 'nouser' ? 'مفيش حساب بالإيميل ده.'
          : e.code === 'mail' ? 'إرسال الإيميلات مش متظبط على السيرفر دلوقتي.'
          : e.code === 'kv' ? 'السيرفر مش قادر يفتح جلسة دلوقتي. جرّب تاني بعد شوية.'
          : 'حصلت مشكلة. جرّب تاني.';
        err.hidden = false;
        btn.disabled = false;
      }
    });
    return;
  }

}

/* ================================================================ *
 * Profile page: the account, the settings that actually do something,
 * and his own links.
 * ================================================================ */
function downloadsSummary() {
  const items = Object.values(state.downloads);
  const bytes = items.reduce((sum, d) => sum + (d.size || 0), 0);
  if (!items.length) return { text: 'مفيش حلقات محمّلة', count: 0, bytes: 0 };
  return { text: `${items.length} حلقة · ${fmtBytes(bytes)}`, count: items.length, bytes };
}

function renderProfile() {
  const email = localStorage.getItem(USER_KEY) || '';
  const signedIn = !!authToken;
  $('#profAccount').hidden = !signedIn;
  $('#profSignedOut').hidden = signedIn;
  $('#profEmail').textContent = email || '—';
  if (signedIn) {
    const stored = localStorage.getItem('podforge.name');
    if (stored && !$('#profName').value) $('#profName').value = stored;
    else if (!stored && email && !$('#profName').value) $('#profName').value = email.split('@')[0];
  }

  const dl = downloadsSummary();
  $('#profDownloads').textContent = dl.text;

  const speeds = [0.75, 1, 1.25, 1.5, 2];
  const wrap = $('#profSpeeds');
  wrap.innerHTML = '';
  speeds.forEach((s) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = s + '×';
    if (Math.abs(state.speed - s) < 0.001) b.classList.add('on');
    b.addEventListener('click', () => {
      state.speed = s;
      writeJson(K.speed, s);
      audio.playbackRate = s;
      renderProfile();
      updatePlayer();
      toast(`السرعة الافتراضية ${s}×`);
    });
    wrap.appendChild(b);
  });
}

async function saveProfileName() {
  const name = ($('#profName').value || '').trim();
  if (!authToken) { authSheet('signup'); return; }
  try {
    const out = await authCall('/api/me/profile', { method: 'PUT', body: { name } });
    localStorage.setItem('podforge.name', out.name);
    $('#profName').value = out.name;
    toast('الاسم اتحفظ');
  } catch {
    toast('مش قادر أحفظ الاسم دلوقتي');
  }
}

async function clearDownloads() {
  const ids = Object.keys(state.downloads);
  for (const id of ids) {
    try { await idbDel(id); } catch { /* already gone */ }
    delete state.downloads[id];
  }
  renderProfile();
  renderLibrary();
  if (state.view === 'show') renderEpisodes();
  updatePlayer();
  toast(ids.length ? `اتمسحت ${ids.length} حلقة، والمساحة اتحررت` : 'مفيش تحميلات تتمسح');
}

$('#profSave').addEventListener('click', saveProfileName);
$('#profSignup').addEventListener('click', () => authSheet('signup'));
$('#profLogout').addEventListener('click', async () => {
  try { await authCall('/api/auth/logout'); } catch { /* ignore */ }
  setSession('', '');
  localStorage.removeItem('podforge.name');
  renderProfile();
  toast('خرجت من حسابك');
});
$('#profClearDownloads').addEventListener('click', clearDownloads);

/* keep the profile in sync when it is the open view */
const _goOriginal = go;
go = function patchedGo(view, opts) {
  _goOriginal(view, opts);
  if (view === 'profile') renderProfile();
};

/* cache proof pass 1797201103 */

/* proof pass 1797201228 */

$('#fpRepeat').addEventListener('click', () => {
  state.repeat = !state.repeat;
  writeJson(K.repeat, state.repeat);
  syncModes();
  toast(state.repeat ? 'التكرار شغال: هيكرر الحلقة دي' : 'التكرار مقفول');
});
$('#fpAuto').addEventListener('click', () => {
  state.autoplay = !state.autoplay;
  writeJson(K.auto, state.autoplay);
  syncModes();
  toast(state.autoplay ? 'التلقائي شغال: هيكمّل اللي بعده' : 'التلقائي مقفول: هيقف بعد الحلقة');
});
$('#resumeBtn').addEventListener('click', () => {
  hideResume();
  if (!state.current) return;
  state.wantPlaying = true;
  safePlay(() => showResume('مش قادر أشغّل الحلقة دي. جرّب حلقة تانية.'));
  updatePlayer();
  syncFullPlayer();
});
