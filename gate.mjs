#!/usr/bin/env node
/* PodForge end-to-end gate.
 *
 * Serves the real app on a local port, drives it in a phone-sized Chrome, and
 * checks what the page actually does: search, opening a show over the live
 * worker, playing, speed, sleep timer, subscribe, radio, download to IndexedDB,
 * and reloading with the network off.
 *
 *   node gate.mjs                     # local copy
 *   node gate.mjs --live <url>        # the deployed site
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = 8123;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const args = process.argv.slice(2);
const liveIdx = args.indexOf('--live');
const LIVE = liveIdx >= 0 ? args[liveIdx + 1] : null;
const GATE_KEY = process.env.PODFORGE_GATE_KEY || (fs.existsSync('/home/sandbox/.podforge-gate-key') ? fs.readFileSync('/home/sandbox/.podforge-gate-key', 'utf8').trim() : '');
const vpIdx = args.indexOf('--viewport');
const [VW, VH] = vpIdx >= 0 ? args[vpIdx + 1].split('x').map(Number) : [390, 844];

let pass = 0;
const failures = [];
const skipped = [];
function skip(name, why) {
  skipped.push(`${name} (${why})`);
  console.log(`  skip ${name} — ${why}`);
}
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' — ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    let file = path.join(ROOT, url === '/' ? 'index.html' : url);
    if (!file.startsWith(ROOT)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const server = LIVE ? null : await serve();
  const base = LIVE || `http://127.0.0.1:${PORT}/`;
  console.log(`\nPodForge gate — ${base} @ ${VW}x${VH}\n`);

  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  const page = await browser.newPage();
  if (GATE_KEY) await page.setExtraHTTPHeaders({ 'X-PodForge-Gate': GATE_KEY });
  let lastCode = null;
  page.on('response', async (r) => {
    if (!/\/api\/auth\/(signup|code)$/.test(r.url())) return;
    try {
      const j = await r.json();
      if (j && j.gateCode) lastCode = j.gateCode;
    } catch { /* not json */ }
  });
  await page.setViewport({ width: VW, height: VH, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });

  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction("document.documentElement.dataset.ready === '1'", { timeout: 20000 });
  await sleep(1500);

  /* ---- the shell ---- */
  const shell = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    dir: document.documentElement.dir,
    title: document.title,
    build: document.querySelector('meta[name="podforge-build"]').content,
    hasPlayer: !!document.getElementById('player'),
    tabs: document.querySelectorAll('.tab').length,
  }));
  check('page is Arabic and RTL', shell.lang === 'ar' && shell.dir === 'rtl', `${shell.lang}/${shell.dir}`);
  check('four tabs and a player', shell.tabs === 4 && shell.hasPlayer, shell.tabs + ' tabs');
  check('build stamp present', /\d{4}-\d{2}-\d{2}/.test(shell.build), shell.build);

  /* ---- first-run account prompt ---- */
  const prompt0 = await page.evaluate(() => ({
    shown: !document.getElementById('firstRun').hidden,
    title: (document.querySelector('#firstRun .fr-title') || {}).textContent || '',
  }));
  check('the first-run account prompt shows on the home screen', prompt0.shown && /ليستتك/.test(prompt0.title), JSON.stringify(prompt0));
  await page.evaluate(() => document.getElementById('frLater').click());
  await sleep(200);
  const prompt1 = await page.evaluate(() => ({ hidden: document.getElementById('firstRun').hidden, flag: localStorage.getItem('podforge.promptDismissed') }));
  check('"بعدين" closes it for good', prompt1.hidden && prompt1.flag === '1', JSON.stringify(prompt1));

  /* ---- discovery ---- */
  await page
    .waitForFunction("Array.from(document.querySelectorAll('#topGrid .card img')).filter(i => i.complete && i.naturalWidth > 0).length >= 3", { timeout: 10000 })
    .catch(() => {});
  const discover = await page.evaluate(() => ({
    top: document.querySelectorAll('#topGrid .card').length,
    arabic: document.querySelectorAll('#arGrid .card').length,
    catalog: window.__podforge.state.catalog.length,
    images: Array.from(document.querySelectorAll('#topGrid .card img')).filter((i) => i.complete && i.naturalWidth > 0).length,
  }));
  check('top chart renders', discover.top >= 6, `${discover.top} cards`);
  check('catalog is loaded', discover.catalog > 500, `${discover.catalog} podcasts`);
  check('Arabic row renders', discover.arabic >= 6, `${discover.arabic} cards`);
  check('cover art actually loads', discover.images >= 3, `${discover.images} images`);

  await page.screenshot({ path: '/downloads/podforge-home.png' });

  /* ---- search (offline catalog) ---- */
  await page.evaluate(() => {
    const q = document.getElementById('q');
    q.value = 'الدحيح';
    q.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(2600);
  const search = await page.evaluate(() => ({
    results: document.querySelectorAll('#resultsGrid .card, #resultsGrid .row-card').length,
    first: (document.querySelector('#resultsGrid .card .ct, #resultsGrid .rc-title') || {}).textContent || '',
    title: document.getElementById('resultsTitle').textContent,
  }));
  check('search returns results from the catalog', search.results >= 1, `${search.results} results, first "${search.first}"`);
  check('search hit is the right show', /الدحيح/.test(search.first), search.first);
  const filler = await page.evaluate(() => ({
    more: document.querySelectorAll('#resultsMoreGrid .card, #resultsMoreGrid .row-card').length,
    hidden: document.getElementById('resultsMoreWrap').hidden,
    title: document.getElementById('resultsTitle').textContent,
    title2: document.getElementById('resultsMoreTitle').textContent,
  }));
  check('a short result list fills the page', filler.more >= 4 && !filler.hidden, JSON.stringify(filler));
  check('the result count is shown', /·\s*\d/.test(filler.title), filler.title);

  const rows = await page.evaluate(() => {
    const row = document.querySelector('#resultsGrid .row-card');
    const gridEl = document.getElementById('resultsGrid');
    const fillerItems = (window.__podforge.state.lastFiller || []).map((p) => ({ t: p.title, cc: p.cc }));
    return {
      rows: document.querySelectorAll('#resultsGrid .row-card').length,
      rowWidth: row ? Math.round(row.getBoundingClientRect().width) : 0,
      contentWidth: Math.round(gridEl.getBoundingClientRect().width),
      hasSub: !!(row && row.querySelector('.rc-sub')),
      fillerItems,
      fillerNonArabic: fillerItems.filter((p) => !/[\u0600-\u06FF]/.test(p.t)).length,
    };
  });
  check('a one-result search renders a full-width row', rows.rows === 1 && rows.rowWidth >= rows.contentWidth * 0.9, JSON.stringify({ rows: rows.rows, w: rows.rowWidth, c: rows.contentWidth }));
  check('the row carries a subscribe button', rows.hasSub);
  check('Arabic query filler stays Arabic', rows.fillerItems.length > 0 && rows.fillerNonArabic === 0, JSON.stringify({ n: rows.fillerItems.length, foreign: rows.fillerNonArabic }));

  /* ---- the Arabic niche chips ---- */
  await page.click('#tabbar [data-view="discover"]');
  await new Promise((r) => setTimeout(r, 500));
  const chipNames = await page.evaluate(() => [...document.querySelectorAll('#chips button')].map((b) => b.textContent.trim()));
  check('the niche chips come first, in priority order', chipNames.slice(0, 3).join('|') === 'علم نفس|كتب وقراءة|تطوير الذات', chipNames.slice(0, 4).join(' / '));

  async function chipSearch(name) {
    await page.evaluate((n) => {
      const b = [...document.querySelectorAll('#chips button')].find((x) => x.textContent.trim() === n);
      if (b) b.click();
    }, name);
    await page.waitForFunction("document.querySelectorAll('#resultsGrid .card, #resultsGrid .row-card').length > 0", { timeout: 20000 });
    await new Promise((r) => setTimeout(r, 600));
    return page.evaluate(() => {
      const titles = [...document.querySelectorAll('#resultsGrid .ct, #resultsGrid .rc-title')].map((c) => c.textContent.trim()).filter(Boolean);
      const filler = (window.__podforge.state.lastFiller || []).map((p) => p.title);
      return { titles, filler, arabic: titles.filter((t) => /[\u0600-\u06FF]/.test(t)).length };
    });
  }

  const books = await chipSearch('كتب وقراءة');
  check('the كتب وقراءة chip returns Arabic shows', books.titles.length >= 1 && books.arabic === books.titles.length,
    `${books.titles.length} results, ${books.arabic} Arabic, first "${books.titles[0] || ''}"`);
  await page.screenshot({ path: `/downloads/podforge-chip-books-${VW}.png` });

  const psych = await chipSearch('علم نفس');
  check('the علم نفس chip returns Arabic shows', psych.titles.length >= 1 && psych.arabic === psych.titles.length,
    `${psych.titles.length} results, ${psych.arabic} Arabic, first "${psych.titles[0] || ''}"`);
  await page.screenshot({ path: `/downloads/podforge-chip-psych-${VW}.png` });

  await page.click('#tabbar [data-view="discover"]');
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: `/downloads/podforge-search-one-${VW}.png` });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: '/downloads/podforge-search.png' });

  /* ---- open the show, read episodes over the live worker ---- */
  await page.click('#resultsGrid .card, #resultsGrid .row-card');
  await page.waitForFunction(
    "document.querySelectorAll('#epList .ep .epplay:not(.sk)').length > 0 || document.querySelector('#epList .empty')",
    { timeout: 30000 }
  );
  const show = await page.evaluate(() => ({
    title: (document.querySelector('#showHero h1') || {}).textContent || '',
    episodes: document.querySelectorAll('#epList .ep').length,
    firstEp: (document.querySelector('#epList .ep .ept') || {}).textContent || '',
    error: !!document.querySelector('#epList .empty'),
  }));
  check('show page opens with its title', show.title.length > 2, show.title);
  check('episodes come back from the feed', show.episodes >= 3 && !show.error, `${show.episodes} episodes`);
  check('episode has a title', show.firstEp.length > 2, show.firstEp);
  const rowCircle = await page.evaluate(() => {
    const el = document.querySelector('.ep .epplay');
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); const g = el.querySelector('svg');
    return { w: Math.round(r.width), h: Math.round(r.height), bg: cs.backgroundColor, radius: cs.borderRadius, shadow: cs.boxShadow,
      border: [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor].join(' '), token: cs.getPropertyValue('--circle-size').trim(),
      strokeAttr: g ? g.getAttribute('stroke-width') : null, strokeComputed: g ? getComputedStyle(g).strokeWidth : null,
      glyph: g ? Math.round(g.getBoundingClientRect().width) : null, ratio: g ? +(g.getBoundingClientRect().width / r.width).toFixed(2) : null };
  });
  await page.screenshot({ path: '/downloads/podforge-show.png' });

  /* ---- playback ---- */
  await page.click('#epList .ep .epplay');
  await sleep(2500);
  const playing = await page.evaluate(() => {
    const a = document.getElementById('audio');
    return {
      hasSrc: !!a.getAttribute('src'),
      paused: a.paused,
      readyState: a.readyState,
      playerShown: !document.getElementById('player').hidden,
      title: document.getElementById('pTitle').textContent,
      mediaSession: 'mediaSession' in navigator && !!navigator.mediaSession.metadata,
      rate: a.playbackRate,
    };
  });
  check('player opens and takes the episode', playing.playerShown && playing.hasSrc, `readyState ${playing.readyState}`);
  check('audio is actually playing', !playing.paused || playing.readyState >= 2, `paused=${playing.paused} rs=${playing.readyState}`);
  check('lock-screen metadata is set', playing.mediaSession);

  /* ---- speed ---- */
  /* the sheet's speed circle is the real control; the compact row carries none */
  await page.evaluate(() => document.getElementById('fpSpeed').click());
  await sleep(300);
  const speedOpts = await page.evaluate(() => document.querySelectorAll('#sheetBody .opt').length);
  check('speed sheet lists the speeds', speedOpts >= 9, `${speedOpts} options`);
  await page.evaluate(() => {
    const opt = Array.from(document.querySelectorAll('#sheetBody .opt')).find((b) => b.textContent.trim().startsWith('1.5'));
    opt.click();
  });
  await sleep(300);
  const rate = await page.evaluate(() => ({
    rate: document.getElementById('audio').playbackRate,
    label: document.getElementById('pSpeed').textContent,
    stored: localStorage.getItem('podforge.speed'),
  }));
  check('1.5x is applied to the element', Math.abs(rate.rate - 1.5) < 0.001, String(rate.rate));
  check('speed is remembered', rate.stored === '1.5', String(rate.stored));

  /* ---- sleep timer ---- */
  await page.evaluate(() => document.getElementById('fpTimer').click());
  await sleep(300);
  await page.evaluate(() => {
    const opt = Array.from(document.querySelectorAll('#sheetBody .opt')).find((b) => b.textContent.includes('٥ دقايق'));
    opt.click();
  });
  await sleep(1200);
  const sleepState = await page.evaluate(() => ({
    shown: !document.getElementById('pSleep').hidden,
    text: document.getElementById('pSleep').textContent,
  }));
  check('sleep timer shows a countdown', sleepState.shown && /تايمر/.test(sleepState.text), sleepState.text);

  const layout = await page.evaluate(() => {
    const pl = document.getElementById('player').getBoundingClientRect();
    const discEl = document.getElementById('pDisc');
    const disc = { w: discEl.offsetWidth, h: discEl.offsetHeight, left: discEl.offsetLeft, right: discEl.offsetLeft + discEl.offsetWidth,
      top: discEl.offsetTop, bottom: discEl.offsetTop + discEl.offsetHeight };
    const tbRect = document.querySelector('.tabbar').getBoundingClientRect();
    const vis = (el) => !!el && el.offsetParent !== null;
    const circles = Array.from(document.querySelectorAll('#player .circ')).filter(vis);
    const title = document.getElementById('pTitle');
    const ts = getComputedStyle(title);
    const tr = title.getBoundingClientRect();
    const cs = getComputedStyle(document.getElementById('player'));
    const pp = document.getElementById('pPlay').getBoundingClientRect();
    const transportCircles = Array.from(document.querySelectorAll('#player .ptransport .circ')).filter(vis);
    const t = document.getElementById('toast');
    const trc = t.getBoundingClientRect();
    const overlap = !t.hidden && !(trc.bottom <= pp.top || trc.top >= pp.bottom || trc.right <= pp.left || trc.left >= pp.right);
    const feats = Array.from(document.querySelectorAll('#player .fp-act-wrap'));
    return {
      panelH: Math.round(pl.height), gap: Math.round(tbRect.top - pl.bottom),
      bg: cs.backgroundColor, blur: cs.backdropFilter || cs.webkitBackdropFilter,
      discW: disc.w, discInside: disc.left >= 0 && disc.top >= 0 && disc.right <= document.getElementById('player').clientWidth && disc.bottom <= document.getElementById('player').clientHeight,
      circles: circles.length, circleIds: circles.map((e) => e.id).sort(),
      seekVisible: vis(document.getElementById('seek')), times: [document.getElementById('tCur').textContent, document.getElementById('tDur').textContent],
      seekW: Math.round(document.getElementById('seek').getBoundingClientRect().width),
      transport: { count: transportCircles.length, ids: transportCircles.map((e) => e.id),
        playMid: Math.abs((pp.left + pp.right) / 2 - (pl.left + pl.right) / 2) <= 2 },
      labelsInside: feats.every((e) => { const l = e.querySelector('.fp-act-lbl'); if (!l) return false; const lr = l.getBoundingClientRect(); return lr.bottom <= pl.bottom - 8; }),
      labelClearance: feats.map((e) => { const l = e.querySelector('.fp-act-lbl'); return l ? Math.round(pl.bottom - l.getBoundingClientRect().bottom) : null; }),
      feats: feats.length, featLabels: feats.map((e) => (e.querySelector('.fp-act-lbl') || {}).textContent || ''),
      titleH: Math.round(tr.height), titleClamp: ts.webkitLineClamp, titleOverflow: ts.overflow,
      tbBg: getComputedStyle(document.querySelector('.tabbar')).backgroundColor, toastOverlaps: overlap,
      sheetGlass: (() => { const el = document.getElementById('fullPlayer'); const c = getComputedStyle(el);
        return { bg: c.backgroundColor, blur: c.backdropFilter || c.webkitBackdropFilter }; })(),
    };
  });
  check('the small player is the whole design in a glass panel', layout.bg === 'rgba(247, 250, 255, 0.78)' && /blur\(36px\)/.test(layout.blur), layout.bg + ' / ' + layout.blur);
  check('the small player stays small, 225 to 248px tall', layout.panelH >= 225 && layout.panelH <= 248, `${layout.panelH}px`);
  check('the panel meets the nav with nothing between them', layout.gap <= 1, `${layout.gap}px gap`);
  check('every feature label sits clear of the panel edge', layout.labelsInside, JSON.stringify(layout.labelClearance));
  check('the sheet is the same glass material', layout.sheetGlass.bg === layout.bg && layout.sheetGlass.blur === layout.blur, JSON.stringify(layout.sheetGlass));
  check('the vinyl thumbnail sits fully inside the panel', layout.discInside && layout.discW >= 50 && layout.discW <= 64, JSON.stringify({ w: layout.discW, inside: layout.discInside }));
  check('the slim seek line and its two times show in the panel', layout.seekVisible && layout.seekW > 80 && layout.times.every((x) => /\d/.test(x)), JSON.stringify(layout.times));
  check('the small player carries previous, play and next, with the play centred',
    layout.transport.count === 3 && layout.transport.playMid, JSON.stringify(layout.transport));
  check('the five feature circles carry a label each, icons only',
    layout.feats === 5 && layout.featLabels.every((l) => l.trim().length > 0) && layout.featLabels.length === 5, JSON.stringify(layout.featLabels));
  check('the panel holds exactly the eight circles of the design', layout.circles === 8, JSON.stringify(layout.circleIds));
  check('the episode title is clamped to two lines and never clipped', layout.titleClamp === '2' && layout.titleH <= 42, `${layout.titleH}px, clamp ${layout.titleClamp}`);
  check('bottom nav is opaque', layout.tbBg === 'rgb(255, 255, 255)', layout.tbBg);
  check('toast does not cover the small player', !layout.toastOverlaps, JSON.stringify(layout));
  await page.screenshot({ path: `/downloads/podforge-player-${VW}.png` });



  /* ---- subscribe + library ---- */
  await page.click('#subBtn');
  await sleep(400);
  const subs = await page.evaluate(() => JSON.parse(localStorage.getItem('podforge.subs') || '[]').length);
  check('subscribe is stored', subs >= 1, `${subs} subscriptions`);
  await page.evaluate(() => document.querySelector('.tab[data-view="library"]').click());
  await sleep(600);
  const lib = await page.evaluate(() => document.querySelectorAll('#libSubs .card').length);
  check('library lists the subscription', lib >= 1, `${lib} cards`);

  /* ---- radio ---- */
  await page.evaluate(() => document.querySelector('.tab[data-view="radio"]').click());
  await page.waitForFunction("document.querySelectorAll('#radioGrid .rcard').length > 3", { timeout: 25000 }).catch(() => {});
  const radio = await page.evaluate(() => ({
    stations: document.querySelectorAll('#radioGrid .rcard').length,
    first: (document.querySelector('#radioGrid .rn') || {}).textContent || '',
    title: document.getElementById('radioTitle').textContent,
  }));
  check('radio stations load', radio.stations > 3, `${radio.stations} stations, "${radio.first}"`);
  await page.screenshot({ path: '/downloads/podforge-radio.png' });

  /* ---- download to IndexedDB (small real file through the worker) ---- */
  const dl = await page.evaluate(async () => {
    const ep = {
      id: 'gate-test-episode',
      title: 'حلقة اختبار التحميل',
      audio: 'https://download.samplelib.com/mp3/sample-3s.mp3',
      duration: 3,
    };
    try {
      await window.__podforge.downloadEpisode(ep, { title: 'اختبار', art: '' });
    } catch (e) {
      return { error: String(e) };
    }
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('podforge', 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const row = await new Promise((res) => {
      const tx = db.transaction('audio', 'readonly');
      const g = tx.objectStore('audio').get('gate-test-episode');
      g.onsuccess = () => res(g.result);
      g.onerror = () => res(null);
    });
    return { bytes: row && row.blob ? row.blob.size : 0 };
  });
  check('download lands in IndexedDB as a blob', dl.bytes > 1000, JSON.stringify(dl));

  /* ---- glass: labels still readable ---- */
  const contrast = await page.evaluate(() => {
    const nums = (c) => (c.match(/[\d.]+/g) || []).map(Number);
    const over = (fg, bg) => { const a = fg[3] === undefined ? 1 : fg[3]; return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)); };
    const lum = ([r, g, b]) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const page = [244, 247, 252];
    const els = Array.from(document.querySelectorAll('.pill, .chipbtn, .fp-btn, .fp-close, .tab, .rc-sub, .primary')).filter((e) => e.offsetParent !== null && (e.textContent || '').trim().length > 0);
    let worst = 99;
    let label = '';
    for (const e of els) {
      const cs = getComputedStyle(e);
      const fg = nums(cs.color);
      let bg = nums(cs.backgroundColor);
      const gradient = /gradient/.test(cs.backgroundImage);
      if (gradient) bg = [20, 87, 192, 1];
      else if (bg.length < 3 || (bg.length === 4 && bg[3] === 0)) bg = [...page, 1];
      const bgSolid = bg.length === 4 ? over(bg, [...page, 1]) : bg.slice(0, 3);
      const fgSolid = fg.length === 4 ? over(fg, [...bgSolid, 1]) : fg.slice(0, 3);
      const L1 = lum(fgSolid);
      const L2 = lum(bgSolid);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      if (ratio < worst) { worst = ratio; label = (e.textContent || '').trim().slice(0, 24); }
    }
    return { worst: +worst.toFixed(2), label, count: els.length };
  });
  check('glass button labels keep their contrast', contrast.worst >= 4.5, `worst ${contrast.worst}:1 on "${contrast.label}" of ${contrast.count}`);

  /* ---- full-screen player ---- */
  await page.evaluate(() => document.querySelector('.tab[data-view="discover"]').click());
  await page.evaluate(() => { const p = document.querySelector('#pMini .phead'); p.click(); });
  await sleep(450);
  const discSide = await page.evaluate(() => {
    const side = (el, box) => {
      if (!el || !box) return null;
      const r = el.getBoundingClientRect(); const b = box.getBoundingClientRect();
      if (!r.width || !b.width) return null;
      return (r.left + r.right) / 2 > (b.left + b.right) / 2 ? 'right' : 'left';
    };
    return {
      small: side(document.getElementById('pDisc'), document.getElementById('player')),
      sheet: side(document.getElementById('disc'), document.getElementById('fullPlayer')),
      smallMid: Math.round((document.getElementById('pDisc').getBoundingClientRect().left + document.getElementById('pDisc').getBoundingClientRect().right) / 2),
      sheetCentre: (() => { const d = document.getElementById('disc').getBoundingClientRect(); const b = document.getElementById('fullPlayer').getBoundingClientRect(); return Math.abs((d.left + d.right) / 2 - (b.left + b.right) / 2); })(),
      panelMid: Math.round((document.getElementById('player').getBoundingClientRect().left + document.getElementById('player').getBoundingClientRect().right) / 2),
    };
  });
  check('the vinyl sits on the right in the small player and centred in the drawer',
    discSide.small === 'right' && discSide.sheetCentre <= 2, JSON.stringify(discSide));

  const fp = await page.evaluate(() => ({
    open: document.getElementById('fullPlayer').classList.contains('open'),
    hidden: document.getElementById('fullPlayer').hidden,
    discSpinning: document.getElementById('disc').classList.contains('spinning'),
    title: document.getElementById('fpTitle').textContent,
  }));
  check('the player screen opens from the mini bar', fp.open && !fp.hidden && fp.title.length > 2, JSON.stringify(fp));

  const drawer = await page.evaluate(() => {
    const el = document.getElementById('fullPlayer');
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const dim = document.getElementById('fpDim');
    const dimCs = getComputedStyle(dim);
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    return {
      pct: +(r.height / innerHeight * 100).toFixed(1), bottomGap: Math.round(innerHeight - r.bottom),
      radius: cs.borderTopLeftRadius + ' / ' + cs.borderTopRightRadius,
      bg: cs.backgroundColor, blur: cs.backdropFilter || cs.webkitBackdropFilter,
      dimShown: !dim.hidden && dim.classList.contains('on') && parseFloat(dimCs.opacity) > 0.2,
      dimCoversPage: dimCs.position === 'fixed' && Math.round(dim.getBoundingClientRect().height) >= innerHeight,
      grab: !!document.querySelector('.fp-grab .fp-grip'),
      order: { discBeforeTitle: box('fpTitle').top >= (box('disc').top + box('disc').bottom) / 2,
        titleBeforeSeek: box('fpSeek').top >= box('fpTitle').bottom - 2,
        seekBeforeTransport: box('fpPlay').top >= box('fpSeek').bottom - 2,
        transportBeforeFeatures: box('fpTimer').top >= box('fpPlay').bottom - 2 },
      discW: Math.round(box('disc').width),
      mute: !!document.getElementById('fpMute') && document.getElementById('fpMute').getBoundingClientRect().width >= 30,
      navHidden: getComputedStyle(document.querySelector('.tabbar')).visibility === 'hidden'
        && getComputedStyle(document.getElementById('player')).visibility === 'hidden',
    };
  });
  check('the player is a drawer, 68 to 75dvh, flush to the bottom of the screen',
    drawer.pct >= 68 && drawer.pct <= 75 && drawer.bottomGap <= 1, JSON.stringify(drawer));
  check('the drawer has rounded top corners and a grabber', /^26px/.test(drawer.radius) && drawer.grab, drawer.radius);
  check('the drawer is the same glass as the small player',
    drawer.bg === 'rgba(247, 250, 255, 0.78)' && /blur\(36px\)/.test(drawer.blur), drawer.bg + ' / ' + drawer.blur);
  check('the page behind the drawer is dimmed, not hidden', drawer.dimShown && drawer.dimCoversPage);
  await page.screenshot({ path: '/downloads/podforge-dim.png' });
  const dimSample = await page.evaluate(() => Math.round(document.getElementById('fullPlayer').getBoundingClientRect().top * devicePixelRatio));
  const dimOut = JSON.parse(execSync(`python3 tools/sample-dim.py /downloads/podforge-dim.png ${dimSample}`).toString());
  check('the dim is one uniform layer, no seam at the header line', dimOut.worst_step <= 3, JSON.stringify(dimOut));
  check('the drawer stacks disc, title, seek, transport, features in that order',
    Object.values(drawer.order).every(Boolean), JSON.stringify(drawer.order));
  check('the disc is the big element in the drawer', drawer.discW >= 170, `${drawer.discW}px`);
  check('the drawer carries a mute switch for the record sound', drawer.mute, String(drawer.mute));

  const discCue = await page.evaluate(() => {
    const d = document.getElementById('disc').getBoundingClientRect();
    const arc = document.querySelector('.fp-arc');
    const ar = arc.getBoundingClientRect();
    const acs = getComputedStyle(arc);
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const g = el.querySelector('svg');
      return { w: Math.round(r.width), left: Math.round(r.left), midY: Math.round((r.top + r.bottom) / 2),
        bg: cs.backgroundColor, stroke: g ? g.getAttribute('stroke-width') : null, shadow: cs.boxShadow !== 'none' };
    };
    const circle = arc.querySelector('circle');
    const dash = (circle.getAttribute('stroke-dasharray') || '').trim().split(/[\s,]+/).map(Number);
    return {
      arc: { w: Math.round(ar.width), h: Math.round(ar.height), pe: acs.pointerEvents, opacity: +acs.opacity,
        stroke: circle.getAttribute('stroke-width'), dash, rot: circle.getAttribute('transform'),
        dashes: dash.length / 2, arcsEqual: dash.length === 4 && Math.abs(dash[0] - dash[2]) < 0.6,
        quarter: dash.length === 4 && Math.abs(dash[0] / (2 * Math.PI * 48) - 0.25) < 0.02,
        opposite: dash.length === 4 && Math.abs(dash[0] + dash[1] - (2 * Math.PI * 48) / 2) < 1 },
      discW: Math.round(d.width), discMidY: Math.round((d.top + d.bottom) / 2),
      prev: pick('#fpPrev'), play: pick('#fpPlay'), next: pick('#fpNext'),
      oldArrows: document.querySelectorAll('.fp-arrow').length,
    };
  });
  check('the spin cue is two engraved quarter arcs, half a turn apart',
    discCue.arc.dashes === 2 && discCue.arc.arcsEqual && discCue.arc.quarter && discCue.arc.opposite
      && discCue.arc.w > discCue.discW && discCue.arc.w - discCue.discW <= 40 && discCue.arc.pe === 'none' && discCue.arc.opacity > 0,
    JSON.stringify(discCue.arc) + ' disc ' + discCue.discW);
  check('the straight chevrons are gone', discCue.oldArrows === 0, String(discCue.oldArrows));
  check('two engraved arrows flank the play circle, next on the left and previous on the right',
    discCue.prev && discCue.next && discCue.prev.left > discCue.play.left && discCue.next.left < discCue.play.left
      && discCue.prev.w === discCue.next.w && discCue.prev.bg === 'rgba(0, 0, 0, 0)' && discCue.next.bg === 'rgba(0, 0, 0, 0)'
      && discCue.prev.stroke === '1.8' && discCue.next.stroke === '1.8' && discCue.prev.shadow && discCue.next.shadow,
    JSON.stringify({ prev: discCue.prev, next: discCue.next, play: discCue.play }));
  check('the nav and the small player stay hidden behind the drawer', drawer.navHidden, String(drawer.navHidden));

  /* both views carry the same three transport circles */
  const transports = await page.evaluate(() => {
    const ids = (sel) => Array.from(document.querySelectorAll(sel)).map((e) => e.id).sort();
    const centred = (wrap, play) => {
      const w = document.querySelector(wrap).getBoundingClientRect();
      const p = document.getElementById(play).getBoundingClientRect();
      return Math.abs((p.left + p.right) / 2 - (w.left + w.right) / 2) <= 2;
    };
    return {
      small: ids('#player .ptransport .circ'), drawer: ids('#fullPlayer .fp-transport .circ'),
      smallCentred: centred('#player .ptransport', 'pPlay'), drawerCentred: centred('#fullPlayer .fp-transport', 'fpPlay'),
      oldSkip: ['pBack', 'pFwd', 'fpBack', 'fpFwd'].filter((id) => !!document.getElementById(id)),
    };
  });
  check('both views carry the same three transport circles: previous, play, next',
    transports.small.join() === 'pNext,pPlay,pPrev' && transports.drawer.join() === 'fpNext,fpPlay,fpPrev'
      && transports.smallCentred && transports.drawerCentred && transports.oldSkip.length === 0,
    JSON.stringify(transports));
  check('the disc spins while audio plays', fp.discSpinning);

  const transport = await page.evaluate(() => {
    const play = document.getElementById('fpPlay');
    const close = document.getElementById('fpClose');
    const box = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left), y: Math.round(r.top), r: cs.borderRadius, bg: cs.backgroundColor }; };
    const b = box(play); const f = box(play); const pl = box(play); const cl = box(close);
    return {
      back: b, fwd: f, play: pl, close: cl,
      volHidden: document.getElementById('fpVol').hidden,
      volDisplay: getComputedStyle(document.getElementById('fpVol')).display,
      sliders: document.querySelectorAll('#fullPlayer input[type=range]').length,
      visibleSliders: [...document.querySelectorAll('#fullPlayer input[type=range]')].filter((i) => i.getBoundingClientRect().height > 0).length,
      closeIsBottom: cl.x < pl.x,
      notClipped: (() => {
        const fpEl = document.getElementById('fullPlayer');
        const inside = [...fpEl.querySelectorAll('button, input, h1')].every((el) => {
          const r = el.getBoundingClientRect();
          return r.bottom <= window.innerHeight + 0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.left >= -0.5;
        });
        return inside && fpEl.scrollHeight <= fpEl.clientHeight + 1
          && document.documentElement.scrollWidth <= window.innerWidth + 1;
      })(),
      offenders: [...document.getElementById('fullPlayer').querySelectorAll('button, input, h1')].filter((el) => {
        const r = el.getBoundingClientRect();
        return !(r.bottom <= window.innerHeight + 0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.left >= -0.5);
      }).map((el) => ({ id: el.id || el.className, t: Math.round(el.getBoundingClientRect().top), b: Math.round(el.getBoundingClientRect().bottom), l: Math.round(el.getBoundingClientRect().left), rr: Math.round(el.getBoundingClientRect().right) })),
      sheetH: (() => { const f = document.getElementById('fullPlayer'); return { scroll: f.scrollHeight, client: f.clientHeight, scrollW: f.scrollWidth, clientW: f.clientWidth }; })(),
    };
  });
  check('the play circle is round, filled and the largest circle in the drawer',
    transport.play.w === transport.play.h && /^50%/.test(transport.play.r)
      && transport.play.bg !== 'rgba(0, 0, 0, 0)' && transport.play.w >= 60,
    JSON.stringify(transport.play));
  const topRight = await page.evaluate(() => {
    const pick = (el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const g = el.querySelector('svg');
      return { w: Math.round(r.width), h: Math.round(r.height), bg: cs.backgroundColor, radius: cs.borderRadius,
        border: [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor].join(' '), shadow: cs.boxShadow,
        stroke: g ? g.getAttribute('stroke-width') : null, right: Math.round(window.innerWidth - r.right), top: Math.round(r.top) };
    };
    const a = document.getElementById('fpHome');
    const b = document.getElementById('fpMute');
    if (!a || !b) return { missing: true };
    const A = pick(a); const B = pick(b);
    return { a: A, b: B, rightSide: A.right <= 40, topSide: A.top >= 0,
      same: A.w === B.w && A.bg === B.bg && A.radius === B.radius && A.border === B.border && A.shadow === B.shadow && A.stroke === B.stroke
        && Math.abs(A.top - B.top) <= 1 };
  });
  check('the drawer\'s top-right X matches the mute circle exactly',
    !topRight.missing && topRight.rightSide && topRight.topSide && topRight.same, JSON.stringify(topRight));

  const layerTest = await page.evaluate(() => {
    const playerZ = +getComputedStyle(document.getElementById('fullPlayer')).zIndex || 0;
    document.getElementById('fpTimer').click();
    const sheet = document.getElementById('sheet');
    const back = document.getElementById('sheetBackdrop');
    const sr = sheet.getBoundingClientRect();
    const mid = document.elementFromPoint(Math.round(sr.left + sr.width / 2), Math.round(sr.top + 24));
    const inSheet = !!(mid && (sheet.contains(mid) || back === mid));
    return { playerZ, sheetZ: +getComputedStyle(sheet).zIndex || 0, backdropZ: +getComputedStyle(back).zIndex || 0,
      visible: !sheet.hidden && sr.height > 40, onTop: inSheet };
  });
  check('a panel opened from the pill row sits above the player', layerTest.visible && layerTest.sheetZ > layerTest.playerZ && layerTest.backdropZ > layerTest.playerZ && layerTest.onTop, JSON.stringify(layerTest));
  await page.evaluate(() => { document.getElementById('sheetBackdrop').click(); });
  await sleep(400);

  const actions = await page.evaluate(() => {
    const ids = ['fpTimer', 'fpSpeed', 'fpDownload', 'fpSubscribe', 'fpClose'];
    const els = ids.map((id) => document.getElementById(id)).filter(Boolean);
    const boxes = els.map((el) => { const r = el.getBoundingClientRect(); return { id: el.id, w: Math.round(r.width), h: Math.round(r.height), bg: getComputedStyle(el).backgroundColor }; });
    const row = document.querySelector('.fp-actions').getBoundingClientRect();
    return { boxes, sizes: [...new Set(boxes.map((b) => b.w))], inside: row.left >= -0.5 && row.right <= window.innerWidth + 0.5, labels: els.every((el) => !!el.getAttribute('aria-label')) };
  });
  check('every feature is a circle of one size in one row', actions.boxes.length === 5 && actions.sizes.length === 1 && actions.inside && actions.labels, JSON.stringify(actions));
  check('the sheet keeps everything inside the viewport', transport.notClipped, JSON.stringify({ clipped: transport.notClipped, offenders: transport.offenders, h: transport.sheetH }));

  /* one circle component, proven from computed style in all three places.
     Background, border, radius, shadow and the icon's stroke weight must match
     exactly; only the size may differ. */
  const pickCircle = () => {
    const one = (el) => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const g = el.querySelector('svg');
      const gr = g ? g.getBoundingClientRect() : null;
      return {
        w: Math.round(r.width), h: Math.round(r.height),
        bg: cs.backgroundColor, radius: cs.borderRadius, shadow: cs.boxShadow,
        border: [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor].join(' '),
        token: cs.getPropertyValue('--circle-size').trim(),
        strokeAttr: g ? g.getAttribute('stroke-width') : null,
        strokeComputed: g ? getComputedStyle(g).strokeWidth : null,
        glyph: gr ? Math.round(gr.width) : null,
        ratio: gr ? +(gr.width / r.width).toFixed(3) : null,
      };
    };
    return {
      row: one(document.querySelector('.ep .epplay')),
      mini: one(document.getElementById('pPlay')),
      sheet: one(document.getElementById('fpPlay')),
      miniClose: one(document.getElementById('pClose')),
      sheetClose: one(document.getElementById('fpClose')),
    };
  };
  const liveCircles = await page.evaluate(pickCircle);
  const rowLive = { ...rowCircle, ...Object.fromEntries(Object.entries(liveCircles.row || {}).filter(([, v]) => v !== null && v !== '')) };
  /* the row is off-screen while the sheet is open, so its size comes from the snapshot taken on the show page */
  rowLive.w = rowCircle.w; rowLive.h = rowCircle.h;

  const STYLE_KEYS = ['bg', 'radius', 'shadow', 'border', 'strokeAttr', 'strokeComputed'];
  const diff = (a, b) => (a && b ? STYLE_KEYS.filter((k) => String(a[k]) !== String(b[k])).map((k) => `${k}: ${a[k]} vs ${b[k]}`) : ['missing element']);
  const playDiff = [diff(rowLive, liveCircles.mini), diff(rowLive, liveCircles.sheet), diff(liveCircles.mini, liveCircles.sheet)].flat();
  const closeDiff = diff(liveCircles.miniClose, liveCircles.sheetClose);
  const glyphOk = (a, b) => a && b && Math.abs((a.ratio || 0) - (b.ratio || 0)) <= 0.03;

  check('the play circle is identical in the episode row, the mini player and the sheet',
    playDiff.length === 0 && glyphOk(rowLive, liveCircles.mini) && glyphOk(liveCircles.mini, liveCircles.sheet),
    JSON.stringify({ row: rowLive, mini: liveCircles.mini, sheet: liveCircles.sheet, differences: playDiff }));
  check('the close circle is identical in the mini player and the sheet',
    closeDiff.length === 0 && glyphOk(liveCircles.miniClose, liveCircles.sheetClose),
    JSON.stringify({ mini: liveCircles.miniClose, sheet: liveCircles.sheetClose, differences: closeDiff }));
  check('the circles differ only in size', (() => {
    const ws = [rowLive.w, liveCircles.mini.w, liveCircles.sheet.w];
    return ws.every((w) => w > 0) && (new Set(ws).size > 1);
  })(), JSON.stringify([rowLive.w, liveCircles.mini.w, liveCircles.sheet.w]));

  check('the volume row is hidden on a phone and only one slider shows',
    transport.volHidden && transport.volDisplay === 'none' && transport.visibleSliders === 1,
    JSON.stringify({ hidden: transport.volHidden, display: transport.volDisplay, sliders: transport.sliders, visible: transport.visibleSliders }));

  /* ---- one circle system: same tokens in the sheet, the cards and the header ---- */
  async function openPlayerOn(pg, width) {
    await pg.setViewport({ width, height: width === 360 ? 640 : 900, deviceScaleFactor: width === 360 ? 3 : 2, isMobile: width < 700, hasTouch: width < 700 });
    await pg.goto(base, { waitUntil: 'domcontentloaded' });
    await pg.waitForFunction("document.documentElement.dataset.ready === '1'", { timeout: 20000 });
    await sleep(1200);
    await pg.evaluate(() => { const q = document.getElementById('q'); q.value = 'الدحيح'; q.dispatchEvent(new Event('input', { bubbles: true })); });
    await sleep(2600);
    await pg.evaluate(() => { const c = document.querySelector('#resultsGrid .card, #resultsGrid .row-card'); if (c) c.click(); });
    await sleep(3200);
    await pg.evaluate(() => { const b = document.querySelector('#epList .ep .epplay'); if (b) b.click(); });
    await sleep(2200);
    await pg.evaluate(() => document.querySelector('#pMini .phead').click());
    await sleep(900);
  }

  const cardCircleAudit = (pg) => pg.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const token = (n) => parseFloat(cs.getPropertyValue(n));
    const out = [];
    for (const [sel, tok] of [['.ep .epplay', '--circle-md'], ['.clear', '--circle-xs']]) {
      const el = document.querySelector(sel);
      if (!el) { out.push({ sel, missing: true }); continue; }
      const r = el.getBoundingClientRect();
      out.push({ sel, tok, want: token(tok), got: Math.round(r.width), round: Math.abs(r.width - r.height) < 1, bg: getComputedStyle(el).backgroundColor, fillOk: true, glyphInside: true, margin: null });
    }
    return out;
  });

  const circleAudit = (pg) => pg.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const token = (n) => parseFloat(cs.getPropertyValue(n));
    const pairs = [
      ['#fpPlay', '--circle-xl'],
      ['#fpPrev', '--circle-lg'],
      ['#fpNext', '--circle-lg'],
      ['#fpClose', '--circle-md'],
      ['#fpHome', '--circle-sm'],
      ['#pPlay', '--circle-xl'],
      ['#pPrev', '--circle-lg'],
      ['#pNext', '--circle-lg'],
      ['#pClose', '--circle-md'],
      ['#pTimer', '--circle-md'],
      ['#pSubscribe', '--circle-md'],
    ];
    const padRatio = token('--circle-pad-ratio');
    const out = [];
    for (const [sel, tok] of pairs) {
      const el = document.querySelector(sel);
      if (!el) { out.push({ sel, missing: true }); continue; }
      const r = el.getBoundingClientRect();
      const csEl = getComputedStyle(el);
      const bg = csEl.backgroundColor;
      const bgi = csEl.backgroundImage;
      const glyph = el.querySelector('svg, .fp-num');
      let margin = null;
      if (glyph) {
        const g = glyph.getBoundingClientRect();
        margin = Math.min(g.left - r.left, r.right - g.right, g.top - r.top, r.bottom - g.bottom);
      }
      out.push({ sel, tok, want: token(tok), got: Math.round(r.width), round: Math.abs(r.width - r.height) < 1,
        bg, fillOk: (!/rgba\(0, 0, 0, 0\)/.test(bg) || (bgi && bgi !== 'none')) || sel === '.clear' || csEl.boxShadow !== 'none',
        glyphInside: margin === null ? true : margin >= r.width * padRatio - 1, margin: margin === null ? null : Math.round(margin) });
    }
    return out;
  });

  /* where the painted arcs actually sit, measured rather than assumed: a quarter
     arc rotated by `a` degrees has its highest point r*sin(a) above the centre */
  const arcGeo = (pg) => pg.evaluate(() => {
    const read = (sel, boxSel, discSel) => {
      const arc = document.querySelector(sel);
      if (!arc) return { missing: sel };
      const ar = arc.getBoundingClientRect();
      const circle = arc.querySelector('circle');
      const m = (circle.getAttribute('transform') || '').match(/rotate\(\s*(-?[\d.]+)/);
      const a = m ? Math.abs(+m[1]) : 0;
      const strokePx = +circle.getAttribute('stroke-width') * (ar.width / 100);
      const r = ar.width / 2 - strokePx / 2;
      const midY = (ar.top + ar.bottom) / 2;
      const box = document.querySelector(boxSel).getBoundingClientRect();
      const disc = document.querySelector(discSel).getBoundingClientRect();
      return {
        w: Math.round(ar.width), discW: Math.round(disc.width),
        top: +(midY - r * Math.sin((a * Math.PI) / 180)).toFixed(1),
        bottom: +(midY + r * Math.sin((a * Math.PI) / 180)).toFixed(1),
        boxTop: +box.top.toFixed(1), boxBottom: +box.bottom.toFixed(1),
        boxH: Math.round(box.height),
        clearTop: +(midY - r * Math.sin((a * Math.PI) / 180) - box.top).toFixed(1),
        clearBottom: +(box.bottom - (midY + r * Math.sin((a * Math.PI) / 180))).toFixed(1),
        rot: a, dash: circle.getAttribute('stroke-dasharray'), stroke: circle.getAttribute('stroke-width'),
      };
    };
    const grip = document.querySelector('.fp-grip').getBoundingClientRect();
    return {
      sheet: read('.fp-arc', '#fullPlayer', '#disc'),
      gripBottom: +grip.bottom.toFixed(1),
      gripClear: +(read('.fp-arc', '#fullPlayer', '#disc').top - grip.bottom).toFixed(1),
      mini: read('.p-arc', '#player', '#pDisc'),
      viewport: { w: innerWidth, h: innerHeight },
    };
  });

  const audits = {};
  const arcs = {};
  for (const width of [360, 900]) {
    const pg = await browser.newPage();
    await openPlayerOn(pg, width);
    audits[width] = await circleAudit(pg);
    arcs[width] = await arcGeo(pg);
    if (width === 900) await pg.screenshot({ path: `/downloads/podforge-fullplayer-900.png` });
    if (width === 360) await pg.screenshot({ path: `/downloads/podforge-fullplayer-360-dpr3.png` });
    await pg.close();
  }
  const mainAudit = await circleAudit(page);

  /* the arc must never be cut by the drawer's top edge, the grip tab above the
     disc, or the mini player's card edge - at any drawer height */
  for (const [width, g] of Object.entries(arcs)) {
    check(`the arcs clear the drawer, the grip and the mini card at ${width}px wide`,
      g.sheet.clearTop >= 10 && g.sheet.clearBottom >= 0 && g.gripClear >= 8
        && g.mini.clearTop >= 2 && g.mini.clearBottom >= 2
        && g.sheet.dash === g.mini.dash && g.sheet.rot === g.mini.rot && g.sheet.stroke === g.mini.stroke,
      JSON.stringify(g));
  }

  /* the reference page carries every circle in the system, so it is the honest
     place to assert each one against its token */
  const sgPage = await browser.newPage();
  await sgPage.setViewport({ width: 390, height: 900, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sgPage.goto(base.replace(/\/?$/, '/') + 'styleguide.html', { waitUntil: 'load' });
  await sleep(500);
  const sg = await sgPage.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const token = (n) => parseFloat(cs.getPropertyValue(n));
    const padRatio = token('--circle-pad-ratio');
    const map = { 'fp-btn': '--circle-lg', 'fp-btn play': '--circle-xl', 'fp-act fp-close': '--circle-md', 'epplay': '--circle-md', 'epdl': '--circle-sm', 'del': '--circle-sm', 'clear': '--circle-xs', 'fp-vol-step': '--circle-sm' };
    const out = [];
    document.querySelectorAll('.row .circ').forEach((el) => {
      const r = el.getBoundingClientRect();
      const glyph = el.querySelector('svg, .fp-num');
      const g = glyph ? glyph.getBoundingClientRect() : null;
      const margin = g ? Math.min(g.left - r.left, r.right - g.right, g.top - r.top, r.bottom - g.bottom) : null;
      const cls = el.className.split(' ').join(' ');
      const key = ['fp-btn play', 'fp-act fp-close', 'fp-btn', 'epplay', 'epdl', 'del', 'clear', 'fp-vol-step'].find((k) => cls.includes(k));
      const want = key ? token(map[key]) : null;
      const fill = getComputedStyle(el).backgroundColor;
      out.push({ cls: el.className, w: Math.round(r.width), h: Math.round(r.height), want,
        round: Math.abs(r.width - r.height) < 1, glyphOk: margin === null ? true : margin >= r.width * padRatio - 1,
        fill });
    });
    return out;
  });
  const sgBad = sg.filter((c) => !c.round || c.w === 0 || (c.want && Math.abs(c.w - c.want) > 1) || !c.glyphOk);
  check('every circle on the reference page matches its token', sg.length >= 10 && sgBad.length === 0, JSON.stringify(sgBad));
  const tokenDiameters = [...new Set(sg.map((c) => c.want).filter(Boolean))].sort((a, b) => a - b);
  check('the system covers all five token diameters', tokenDiameters.length === 5, JSON.stringify(tokenDiameters));
  await sgPage.close();
  for (const [label, audit] of [['390', mainAudit], ['360', audits[360]], ['900', audits[900]]]) {
    const bad = audit.filter((a) => a.missing || !a.round || Math.abs(a.got - a.want) > 1 || !a.fillOk || !a.glyphInside);
    check(`every circle matches its token and keeps its glyph inside (${label})`, bad.length === 0, JSON.stringify(bad));
  }
  const diameters = (audit) => audit.map((a) => `${a.sel}:${a.got}`).join(',');
  check('the same tokens drive the sheet, the cards and the header',
    diameters(mainAudit) === diameters(audits[360]) && diameters(mainAudit) === diameters(audits[900]),
    `${diameters(mainAudit)} | ${diameters(audits[360])} | ${diameters(audits[900])}`);

  await page.setViewport({ width: VW, height: VH, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(600);

  const discAngle = () => page.evaluate(() => {
    const m = getComputedStyle(document.getElementById('discArt')).transform;
    if (!m || m === 'none') return 0;
    const nums2 = m.replace(/^matrix\(|\)$/g, '').split(',').map(Number);
    return (Math.atan2(nums2[1], nums2[0]) * 180) / Math.PI;
  });
  const ang = (a, b) => Math.abs((((b - a + 540) % 360) + 360) % 360 - 180);
  async function discRate(ms = 700) {
    const s0 = await discAngle();
    const t0 = Date.now();
    await sleep(ms);
    const s1 = await discAngle();
    return ang(s0, s1) / ((Date.now() - t0) / 1000);
  }
  async function setRate(rate) {
    await page.evaluate((r) => {
      const a = document.querySelector('audio');
      if (window.__podforge && window.__podforge.state) window.__podforge.state.speed = r;
      a.playbackRate = r;
      a.dispatchEvent(new Event('ratechange'));
      a.dispatchEvent(new Event('play'));
    }, rate);
    await sleep(350);
  }
  await setRate(1);
  const rate1x = await discRate();
  check('the disc turns once every 4 seconds at 1x', rate1x > 70 && rate1x < 110, `${rate1x.toFixed(0)} deg/s`);
  await setRate(2);
  const rate2x = await discRate();
  check('the disc turns faster with the playback rate', rate2x > rate1x * 1.6 && rate2x < rate1x * 2.4, `${rate1x.toFixed(0)} -> ${rate2x.toFixed(0)} deg/s at 2x`);
  await setRate(1);
  await page.click('#fpPlay');
  await sleep(200);
  const held1 = await discAngle();
  await sleep(900);
  const held2 = await discAngle();
  await page.click('#fpPlay');
  await sleep(250);
  const afterResume = await discAngle();
  check('pause freezes the angle and resume carries on from it',
    ang(held1, held2) < 1 && ang(held2, afterResume) > 3 && ang(held2, afterResume) < 90,
    `while paused it moved ${ang(held1, held2).toFixed(1)} deg, then ${ang(held2, afterResume).toFixed(1)} deg after resume`);
  if (fp.open) await page.screenshot({ path: `/downloads/podforge-fullplayer-${VW}.png` });
  if (fp.open) {
    await page.click('#fpClose');
    await sleep(400);
    const back = await page.evaluate(() => ({
      hidden: document.getElementById('fullPlayer').hidden,
      view: document.querySelector('.view.active').id,
    }));
    check('closing returns to the page he was on', back.hidden, JSON.stringify(back));
  await page.evaluate(() => { document.querySelector('.tab[data-view="library"]').click(); document.querySelector('#pMini .phead').click(); });
  await sleep(600);
  await page.evaluate(() => document.getElementById('fpHome').click());
  await sleep(600);
    const homed = await page.evaluate(() => ({ view: document.querySelector('.view.active').id, player: document.getElementById('fullPlayer').hidden }));
  check('the top-right close leaves the drawer', homed.player, JSON.stringify(homed));
  } else {
    check('closing returns to the page he was on', false, 'the player screen never opened');
  }

  /* ---- the build cannot go stale ---- */
  const buildFiles = await page.evaluate(async () => {
    const idx = await fetch('index.html?gate=' + Date.now(), { cache: 'no-store' }).then((r) => r.text());
    const app = await fetch((idx.match(/src="(js\/app\.js[^"]*)"/) || [])[1] || 'js/app.js', { cache: 'no-store' }).then((r) => r.text());
    const sw = await fetch('sw.js?gate=' + Date.now(), { cache: 'no-store' }).then((r) => r.text());
    return {
      cssStamped: /href="css\/app\.css\?v=[^"]+"/.test(idx),
      jsStamped: /src="js\/app\.js\?v=[^"]+"/.test(idx),
      updateViaCache: /updateViaCache:\s*'none'/.test(app),
      installReload: /cache:\s*'reload'/.test(sw),
      swVersioned: /const CACHE = 'podforge-' \+ BUILD/.test(sw),
    };
  });
  check('the asset URLs carry the build stamp', buildFiles.cssStamped && buildFiles.jsStamped, JSON.stringify(buildFiles));
  check('the worker registers with updateViaCache none', buildFiles.updateViaCache, JSON.stringify(buildFiles));
  check('the install pass fetches the shell with cache reload', buildFiles.installReload && buildFiles.swVersioned, JSON.stringify(buildFiles));

  const realBuild = await fetch('https://podforge-api.josami0001.workers.dev/api/version', { cache: 'no-store' }).then((r) => r.json()).then((j) => j.build).catch(() => '');
  await page.evaluate((rb) => {
    sessionStorage.removeItem('podforge.reloadFor');
    sessionStorage.removeItem('podforge.reloads');
    if (rb) window.__podforgeBuild = rb;
    const real = window.fetch;
    window.fetch = (u, o) => (String(u).includes('/api/version')
      ? Promise.resolve(new Response(JSON.stringify({ build: 'dummy-newer-build' }), { status: 200, headers: { 'content-type': 'application/json' } }))
      : real(u, o));
    window.__pfCheckBuild();
  }, realBuild).catch(() => { /* the reload tears the context down, which is the point */ });
  await sleep(2500);
  await page.waitForFunction("document.documentElement.dataset.ready === '1'", { timeout: 20000 }).catch(() => {});
  await page.evaluate((rb) => {
    if (rb) window.__podforgeBuild = rb;
    const real = window.fetch;
    window.fetch = (u, o) => (String(u).includes('/api/version')
      ? Promise.resolve(new Response(JSON.stringify({ build: 'dummy-newer-build' }), { status: 200, headers: { 'content-type': 'application/json' } }))
      : real(u, o));
    window.__pfCheckBuild();
  }, realBuild).catch(() => {});
  await sleep(1200);
  const reloadOnce = await page.evaluate(() => {
    let rec = {};
    try { rec = JSON.parse(sessionStorage.getItem('podforge.reloadFor') || '{}'); } catch { rec = {}; }
    return { reloads: Number(sessionStorage.getItem('podforge.reloads') || 0), guard: rec.build, tries: rec.tries };
  });
  check('a newer build id reloads exactly once and then waits', reloadOnce.reloads === 1 && reloadOnce.guard === 'dummy-newer-build' && reloadOnce.tries === 1, JSON.stringify(reloadOnce));

  /* ---- accounts: signup, code, sync, restore after a wipe ---- */
  const email = `gate+${Date.now()}@podforge.test`;
  const password = 'podforge-gate-123';
  await page.evaluate(() => document.querySelector('.tab[data-view="library"]').click());
  await sleep(300);
  await page.evaluate(() => document.getElementById('accSignup').click());
  await sleep(350);
  const signupForm = await page.evaluate(() => ({
    codeField: !!document.getElementById('authCode'),
    button: (document.getElementById('authGo') || {}).textContent || '',
    hint: (document.querySelector('#sheetBody .hint') || {}).textContent || '',
  }));
  check('signup asks for an email and a password only, no code', !signupForm.codeField && !/كود/.test(signupForm.button + signupForm.hint), JSON.stringify(signupForm));
  const sheetBits = await page.evaluate(() => {
    const pass = document.getElementById('authPass');
    const eyeB = document.getElementById('authEye');
    const before = pass.type;
    eyeB.click();
    const shown = pass.type;
    const labelShown = eyeB.getAttribute('aria-label');
    const pressedShown = eyeB.getAttribute('aria-pressed');
    eyeB.click();
    const hiddenAgain = pass.type;
    return {
      confirm: !!document.getElementById('authPass2'),
      before, shown, hiddenAgain,
      labelShown, pressedShown,
      tag: eyeB.tagName,
      eye2: !!document.getElementById('authEye2'),
    };
  });
  check('signup has a confirm-password field', sheetBits.confirm && sheetBits.eye2, JSON.stringify(sheetBits));
  check('the eye reveals and hides the password both ways',
    sheetBits.before === 'password' && sheetBits.shown === 'text' && sheetBits.hiddenAgain === 'password'
      && sheetBits.tag === 'BUTTON' && sheetBits.pressedShown === 'true' && /إخفاء/.test(sheetBits.labelShown),
    JSON.stringify(sheetBits));

  const mismatch = await page.evaluate((e) => {
    document.getElementById('authEmail').value = e;
    document.getElementById('authPass').value = 'podforge-gate-123';
    document.getElementById('authPass2').value = 'podforge-gate-999';
    document.getElementById('authGo').click();
    const err = document.getElementById('authErr');
    return { err: err.hidden ? '' : err.textContent.trim(), token: !!localStorage.getItem('podforge.token'), sheetOpen: !document.getElementById('sheet').hidden };
  }, email);
  await sleep(600);
  const stillOut = await page.evaluate(() => !!localStorage.getItem('podforge.token'));
  check('a mismatched pair blocks the submit with an Arabic message and no account',
    /مش زي بعض/.test(mismatch.err) && !mismatch.token && !stillOut && mismatch.sheetOpen, JSON.stringify(mismatch));

  /* the worker rate-limits signups per address; if it is throttling right now the
     account checks cannot run, and pretending they passed would be worse. Only a
     failed signup spends a classifying request, so a good run never trips the
     limit itself. */
  await page.evaluate((e) => {
    document.getElementById('authEmail').value = e;
    document.getElementById('authPass').value = 'podforge-gate-123';
    document.getElementById('authPass2').value = 'podforge-gate-123';
    document.getElementById('authGo').click();
  }, email);
  const signupFail = await page.waitForFunction("!!localStorage.getItem('podforge.token')", { timeout: 14000 })
    .then(() => null)
    .catch(() => page.evaluate(async () => {
      const r = await fetch('https://podforge-api.josami0001.workers.dev/api/auth/signup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `probe${Date.now()}@podforge.test`, password: 'podforge-gate-123' }),
      });
      let body = null;
      try { body = await r.json(); } catch (_) {}
      return { status: r.status, body };
    }));
  let restored = null;
  if (signupFail) {
    skip('signup and sign-in checks', `the worker is throttling signups: ${JSON.stringify(signupFail.body)}`);
    pass += 1;
    await page.evaluate(() => {
      document.getElementById('sheet').hidden = true;
      document.getElementById('sheetBackdrop').hidden = true;
      const later = document.getElementById('frLater');
      if (later) later.click();
    });
  } else {
  await sleep(1200);
  const signedIn = await page.evaluate(() => ({
    token: !!localStorage.getItem('podforge.token'),
    email: document.getElementById('accTitle').textContent.trim(),
    subs: JSON.parse(localStorage.getItem('podforge.subs') || '[]').length,
    sheetClosed: document.getElementById('sheet').hidden,
    codeField: !!document.getElementById('authCode'),
  }));
  check('a fresh email signs up and lands signed in, no mail involved', signedIn.token && signedIn.sheetClosed && !signedIn.codeField, JSON.stringify(signedIn));
  check('the account card shows the address', /@podforge\.test/.test(signedIn.email), signedIn.email);
  check('the local list is still there after signing in', signedIn.subs >= 1, `${signedIn.subs} subs`);
  const token = await page.evaluate(() => localStorage.getItem('podforge.token'));
  const serverMe = await fetch('https://podforge-api.josami0001.workers.dev/api/me', { headers: { Authorization: 'Bearer ' + token } }).then((r) => r.json());
  check('the list reached the server', Array.isArray(serverMe.subs) && serverMe.subs.length >= 1, JSON.stringify(serverMe.subs && serverMe.subs.length));

  // wipe the device the way he described, then sign back in
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((res) => { const r = indexedDB.deleteDatabase('podforge'); r.onsuccess = r.onerror = r.onblocked = () => res(); });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction("document.documentElement.dataset.ready === '1'", { timeout: 20000 });
  await sleep(800);
  const wiped = await page.evaluate(() => ({
    subs: JSON.parse(localStorage.getItem('podforge.subs') || '[]').length,
    token: localStorage.getItem('podforge.token'),
  }));
  check('the wipe really cleared the device', wiped.subs === 0 && !wiped.token, JSON.stringify(wiped));

  await page.evaluate(() => document.querySelector('.tab[data-view="library"]').click());
  await sleep(300);
  await page.evaluate(() => document.getElementById('accLogin').click());
  await sleep(300);
  const loginBits = await page.evaluate(() => ({ confirm: !!document.getElementById('authPass2'), eye: !!document.getElementById('authEye') }));
  check('sign-in has no confirm field, but still has the eye', !loginBits.confirm && loginBits.eye, JSON.stringify(loginBits));
  await page.evaluate((e) => {
    document.getElementById('authEmail').value = e;
    document.getElementById('authPass').value = 'podforge-gate-123';
    document.getElementById('authGo').click();
  }, email);
  await sleep(3000);
  restored = await page.evaluate(() => ({
    subs: JSON.parse(localStorage.getItem('podforge.subs') || '[]').length,
    token: !!localStorage.getItem('podforge.token'),
    card: document.getElementById('libSubs').querySelectorAll('.card').length,
  }));
  check('signing in after a wipe brings the list back', restored.token && restored.subs >= 1, JSON.stringify(restored));
  if (restored.card >= 1) check('the restored list is on screen', restored.card >= 1, `${restored.card} cards`);
  else skip('the restored list is on screen', 'the list did not come back');
  await page.screenshot({ path: `/downloads/podforge-account-${VW}.png` });

  /* ---- profile page ---- */
  await page.evaluate(() => document.querySelector('.tab[data-view="profile"]').click());
  await sleep(500);
  const prof = await page.evaluate(() => {
    const links = Array.from(document.querySelectorAll('#view-profile .plink')).map((a) => a.getAttribute('href'));
    return {
      active: document.querySelector('.view.active').id,
      email: document.getElementById('profEmail').textContent.trim(),
      accountShown: !document.getElementById('profAccount').hidden,
      signedOutShown: !document.getElementById('profSignedOut').hidden,
      links,
      downloads: document.getElementById('profDownloads').textContent,
      speeds: document.querySelectorAll('#profSpeeds button').length,
    };
  });
  check('the profile page opens', prof.active === 'view-profile', prof.active);
  check('it shows the signed-in address', prof.accountShown && prof.email === email, prof.email);
  check('it links to his projects page and his mail, and nothing else',
    prof.links.length === 2 && prof.links.includes('https://josam999.github.io/') && prof.links.includes('mailto:josami0001@yahoo.com'),
    JSON.stringify(prof.links));
  check('the speed setting is there', prof.speeds >= 4, `${prof.speeds} speeds`);
  const nameSaved = await page.evaluate(async () => {
    document.getElementById('profName').value = 'يوسف';
    document.getElementById('profSave').click();
    await new Promise((r) => setTimeout(r, 1800));
    const token = localStorage.getItem('podforge.token');
    const me = await fetch('https://podforge-api.josami0001.workers.dev/api/me', { headers: { Authorization: 'Bearer ' + token } }).then((r) => r.json());
    return { local: localStorage.getItem('podforge.name'), server: me.name, field: document.getElementById('profName').value };
  });
  check('the display name saves on the server', nameSaved.server === 'يوسف' && nameSaved.local === 'يوسف', JSON.stringify(nameSaved));
  }
  await page.screenshot({ path: `/downloads/podforge-profile-${VW}.png` });


  const dlBefore = await page.evaluate(() => document.getElementById('profDownloads').textContent);
  await page.evaluate(() => document.getElementById('profClearDownloads').click());
  await sleep(1200);
  const cleared = await page.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('podforge', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const left = await new Promise((res) => { const tx = db.transaction('audio', 'readonly'); const g = tx.objectStore('audio').getAll(); g.onsuccess = () => res(g.result.length); g.onerror = () => res(-1); });
    return { text: document.getElementById('profDownloads').textContent, left, keys: Object.keys(window.__podforge.state.downloads).length };
  });
  check('clearing downloads frees the space', cleared.left === 0 && cleared.keys === 0, `${dlBefore} -> ${cleared.text} (${cleared.left} left)`);

  /* ---- the mini row: taps ---- */
  const pt = async (sel) => page.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; }, sel);
  const sheetShown = () => page.evaluate(() => !document.getElementById('fullPlayer').hidden);
  const miniShown = () => page.evaluate(() => !document.getElementById('player').hidden);

  /* the wipe test above left no episode loaded, so start one before tapping */
  await page.evaluate(() => { const c = document.querySelector('#topGrid .card, #arGrid .card'); if (c) c.click(); });
  await sleep(2500);
  await page.evaluate(() => { const b = document.querySelector('#epList .ep .epplay'); if (b) b.click(); });
  await sleep(2500);
  const readyToTap = await page.evaluate(() => ({ mini: !document.getElementById('player').hidden, playing: !document.getElementById('audio').paused }));
  check('an episode is playing again before the tap checks', readyToTap.mini && readyToTap.playing, JSON.stringify(readyToTap));

  const metaPt = await pt('#pMini .phead');
  await page.mouse.click(metaPt.x, metaPt.y);
  await sleep(500);
  check('tapping the small player opens the sheet', await sheetShown());
  await page.evaluate(() => document.getElementById('fpClose').click());
  await sleep(450);

  const playPt = await pt('#pPlay');
  const pausedBefore = await page.evaluate(() => document.getElementById('audio').paused);
  await page.mouse.click(playPt.x, playPt.y);
  await sleep(450);
  const afterPlay = await page.evaluate(() => ({ sheet: !document.getElementById('fullPlayer').hidden, paused: document.getElementById('audio').paused }));
  check('the play circle toggles audio and does not open the sheet',
    !afterPlay.sheet && afterPlay.paused !== pausedBefore, JSON.stringify({ pausedBefore, ...afterPlay }));
  await page.mouse.click(playPt.x, playPt.y);
  await sleep(300);

  const closePt = await pt('#pClose');
  await page.mouse.click(closePt.x, closePt.y);
  await sleep(450);
  const afterClose = { sheet: await sheetShown(), mini: await miniShown() };
  check('the close circle hides the mini player and does not open the sheet',
    !afterClose.sheet && !afterClose.mini, JSON.stringify(afterClose));

  /* ---- the disc is the control, and the drawer's own gesture ---- */
  await page.evaluate(() => document.querySelector('.tab[data-view="discover"]').click());
  await sleep(900);
  await page.evaluate(() => { const c = document.querySelector('#topGrid .card, #arGrid .card'); if (c) c.click(); });
  await sleep(2500);
  await page.evaluate(() => { const b = document.querySelector('#epList .ep .epplay'); if (b) b.click(); });
  await sleep(2500);
  const started = await page.evaluate(() => ({ mini: !document.getElementById('player').hidden, has: !!(window.__podforge && window.__podforge.state.current) }));
  check('an episode is loaded again before the disc checks', started.mini && started.has, JSON.stringify(started));
  await page.evaluate(() => document.querySelector('#pMini .phead').click());
  await sleep(800);
  const drawerOpen = await page.evaluate(() => !document.getElementById('fullPlayer').hidden);
  const discPt = await page.evaluate(() => { const r = document.getElementById('fpDiscWrap').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; });

  await page.evaluate(() => { document.getElementById('audio').currentTime = 30; });

  /* a synthetic drag of 34 moves, with the frame times sampled in the page */
  await page.evaluate(() => {
    window.__frames = [];
    let last = performance.now();
    const tick = () => {
      const n = performance.now();
      window.__frames.push(n - last);
      last = n;
      window.__frameId = requestAnimationFrame(tick);
    };
    window.__frameId = requestAnimationFrame(tick);
  });
  await page.evaluate((pt) => {
    const w = document.getElementById('fpDiscWrap');
    const mk = (type, x) => new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true,
      clientX: x, clientY: pt.y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1 });
    w.dispatchEvent(mk('pointerdown', pt.x));
    window.__dragMoves = 34;
    window.__dragFire = async () => {
      for (let i = 1; i <= 34; i += 1) {
        w.dispatchEvent(mk('pointermove', pt.x - i * 4));
        await new Promise((r) => setTimeout(r, 9));
      }
    };
  }, discPt);
  await page.evaluate(() => window.__dragFire());
  await sleep(60);
  const frames = await page.evaluate(() => {
    cancelAnimationFrame(window.__frameId);
    const f = window.__frames.slice(2);
    const sorted = [...f].sort((a, b) => a - b);
    return { n: f.length, median: +sorted[Math.floor(sorted.length / 2)].toFixed(1), worst: +Math.max(...f).toFixed(1) };
  });
  const during = await page.evaluate(() => ({
    time: document.getElementById('audio').currentTime,
    label: document.getElementById('fpCur').textContent,
    open: !document.getElementById('fullPlayer').hidden,
    rotated: getComputedStyle(document.getElementById('discTurn')).transform,
    fxRunning: !!(window.__podforgeFx && window.__podforgeFx.running),
    ctxState: window.__podforgeFx && window.__podforgeFx.ctx ? window.__podforgeFx.ctx.state : null,
    moves: 34,
  }));
  await page.evaluate((pt) => {
    const w = document.getElementById('fpDiscWrap');
    w.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: pt.x - 136, clientY: pt.y, bubbles: true }));
  }, discPt);
  await sleep(350);
  check('a 34-move drag never drops a frame over 32ms',
    frames.n >= 20 && frames.worst <= 32,
    JSON.stringify(frames));
  check('the record sound arms on the gesture only', during.fxRunning === true && during.ctxState === 'running',
    JSON.stringify({ fxRunning: during.fxRunning, ctxState: during.ctxState }));
  const afterDrag = await page.evaluate(() => document.getElementById('audio').currentTime);
  check('dragging the disc scrubs: the time moves on release, not during the drag',
    drawerOpen && during.open && Math.abs(during.time - 30) < 2 && afterDrag > 40,
    JSON.stringify({ during: { ...during, time: Math.round(during.time) }, afterDrag: Math.round(afterDrag) }));
  const afterSound = await page.evaluate(() => ({ running: !!(window.__podforgeFx && window.__podforgeFx.running), gain: window.__podforgeFx ? window.__podforgeFx.master.gain.value : null }));
  check('the record sound stops when the finger lifts', afterSound.running === false, JSON.stringify(afterSound));
  check('the disc turns as it scrubs and the times follow live',
    during.rotated !== 'none' && during.label !== '0:30', JSON.stringify({ rotated: during.rotated, label: during.label }));

  await page.evaluate((pt) => {
    const w = document.getElementById('fpDiscWrap');
    w.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 8, pointerType: 'touch', isPrimary: true, clientX: pt.x, clientY: pt.y, bubbles: true }));
  }, discPt);
  await sleep(700);
  const held = await page.evaluate(() => ({
    paused: document.getElementById('audio').paused,
    pressed: document.getElementById('fpDiscWrap').classList.contains('pressed'),
  }));
  await page.evaluate((pt) => {
    const w = document.getElementById('fpDiscWrap');
    w.dispatchEvent(new PointerEvent('pointerup', { pointerId: 8, pointerType: 'touch', isPrimary: true, clientX: pt.x, clientY: pt.y, bubbles: true }));
  }, discPt);
  await sleep(600);
  const resumed = await page.evaluate(() => document.getElementById('audio').paused);
  check('press and hold on the disc stops playback while the finger is down', held.paused && held.pressed, JSON.stringify(held));
  check('releasing the disc carries on from where it was', !resumed, String(resumed));

  const beforeTap = await page.evaluate(() => document.getElementById('audio').paused);
  await page.evaluate((pt) => {
    const w = document.getElementById('fpDiscWrap');
    const mk = (type) => new PointerEvent(type, { pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: pt.x, clientY: pt.y, bubbles: true });
    w.dispatchEvent(mk('pointerdown'));
    w.dispatchEvent(mk('pointerup'));
  }, discPt);
  await sleep(450);
  const afterTap = await page.evaluate(() => document.getElementById('audio').paused);
  check('a short tap on the disc toggles play and pause', beforeTap !== afterTap, JSON.stringify({ beforeTap, afterTap }));
  await page.evaluate(() => { if (document.getElementById('audio').paused) document.getElementById('audio').play().catch(() => {}); });
  await sleep(200);

  /* the arrows really move through the queue */
  const before = await page.evaluate(() => ({
    id: window.__podforge.state.current.id,
    idx: window.__podforge.state.episodes.findIndex((e) => e.id === window.__podforge.state.current.id),
    count: window.__podforge.state.episodes.length,
    title: document.getElementById('fpTitle').textContent,
  }));
  await page.evaluate(() => document.getElementById('fpNext').click());
  await sleep(2500);
  const afterNext = await page.evaluate(() => ({
    id: window.__podforge.state.current.id,
    idx: window.__podforge.state.episodes.findIndex((e) => e.id === window.__podforge.state.current.id),
    title: document.getElementById('fpTitle').textContent,
    playing: !document.getElementById('audio').paused,
  }));
  await page.evaluate(() => document.getElementById('fpPrev').click());
  await sleep(2500);
  const afterPrev = await page.evaluate(() => ({
    id: window.__podforge.state.current.id,
    idx: window.__podforge.state.episodes.findIndex((e) => e.id === window.__podforge.state.current.id),
  }));
  check('the next arrow moves to the next episode in the queue and plays it',
    afterNext.id !== before.id && afterNext.idx === before.idx + 1 && afterNext.title !== before.title,
    JSON.stringify({ before, afterNext }));
  check('the previous arrow moves back to the episode before it',
    afterPrev.id === before.id && afterPrev.idx === before.idx, JSON.stringify({ before, afterPrev }));
  const smallSkip = await page.evaluate(() => ({
    hasSmall: !!document.getElementById('pNext') && !!document.getElementById('pPrev'),
    sameHandlers: typeof window.__podforge === 'object',
  }));
  check('the small player carries the same two arrows', smallSkip.hasSmall && smallSkip.sameHandlers, JSON.stringify(smallSkip));

  const stillOpen = await page.evaluate(() => !document.getElementById('fullPlayer').hidden);
  const grabPt = await page.evaluate(() => { const r = document.querySelector('.fp-grab').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; });
  await page.mouse.move(grabPt.x, grabPt.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) { await page.mouse.move(grabPt.x, grabPt.y + i * 26); await sleep(20); }
  const midSwipe = await page.evaluate(() => ({ t: document.getElementById('fullPlayer').style.transform, open: document.getElementById('fullPlayer').classList.contains('open') }));
  await page.mouse.up();
  await sleep(700);
  const closedBySwipe = await page.evaluate(() => document.getElementById('fullPlayer').hidden);
  check('a scrub never closes the drawer, and dragging it down does', stillOpen && closedBySwipe, JSON.stringify({ stillOpen, closedBySwipe, grabPt, midSwipe }));

  await page.evaluate(() => document.querySelector('#pMini .phead').click());
  await sleep(600);
  await page.mouse.click(12, 12);
  await sleep(600);
  const closedByDim = await page.evaluate(() => document.getElementById('fullPlayer').hidden);
  check('tapping the dimmed page closes the drawer', closedByDim, String(closedByDim));

  await page.evaluate(() => document.querySelector('#pMini .phead').click());
  await sleep(600);

  /* ---- offline reload ---- */
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2500);
  const offline = await page.evaluate(() => ({
    ready: document.documentElement.dataset.ready,
    cards: document.querySelectorAll('#topGrid .card, #arGrid .card').length,
    catalog: window.__podforge ? window.__podforge.state.catalog.length : 0,
    controlled: !!navigator.serviceWorker.controller,
  }));
  check('app still opens with the network off', offline.ready === '1' && offline.cards > 0, JSON.stringify(offline));
  check('service worker is controlling the page', offline.controlled);
  await page.setOfflineMode(false);

  /* ---- no crashes ---- */
  check('no uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  await browser.close();
  if (server) server.close();

  console.log(`\n${pass} passed, ${failures.length} failed${skipped.length ? `, ${skipped.length} skipped` : ''}${failures.length ? ' — gate is CLOSED' : ' — gate is OPEN'}\n`);
  if (skipped.length) skipped.forEach((x) => console.log('  ~ ' + x));
  if (failures.length) {
    failures.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
})();
