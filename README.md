# PodForge — بودكاست وراديو في مكان واحد

**One site for every podcast and every open radio station. Arabic first, RTL, one player, one subscription list, works offline.**

PodForge is a single-page web app (installable PWA) that replaces the pile of podcast apps: it searches one directory of podcasts, plays any show from its public RSS feed, streams open radio stations from Radio Browser, and keeps everything you follow in one place. A small Cloudflare Worker sits in front of the sources so the phone gets one fast, cached, CORS-friendly API instead of talking to three providers.

## What it does

- **One search** across a bundled catalog of podcasts (built from Apple's public chart pages, with each show's real RSS feed URL) plus a live lookup that merges in Apple's search results whenever Apple answers.
- **One player** for podcasts and radio: play/pause, ±15/30 s, seek, **speed 0.5×–3×**, **sleep timer** (5–60 min or end of episode), lock-screen and background playback through the Media Session API, resume where you stopped.
- **Subscriptions** in one list, stored on the device.
- **Offline downloads**: an episode is fetched (directly, or through the edge proxy when the host has no CORS) and stored as a blob in IndexedDB, so it plays with the network off.
- **Radio**: stations by country (مصر، السعودية، الإمارات، المغرب، الجزائر، تونس، الأردن، الكويت، أمريكا) plus station search, live streams.
- **Arabic RTL** interface, white/off-white and blue, built for a phone first; installable to the home screen; the app shell and the catalog are cached by a service worker, so it opens offline.
- **Add any podcast by RSS link** when it is not in the catalog.

## How it is built

| Piece | What it is |
| --- | --- |
| `index.html`, `css/app.css`, `js/app.js` | the app: one page, three tabs (بحث / راديو / مكتبتي), one `<audio>` element |
| `data/catalog.json` | the podcast directory: id, title, artwork, **RSS feed URL**, genre, storefront — built by `tools/build-catalog.py` |
| `worker/` | Cloudflare Worker `podforge-api`: edge cache + RSS parser + Radio Browser proxy + audio proxy (`https://podforge-api.josami0001.workers.dev`) |
| `sw.js`, `manifest.json` | offline shell, installable PWA |
| `gate.mjs` | end-to-end gate: serves the real app, drives it in a phone-sized Chrome, and checks search, opening a show over the live worker, playback, speed, sleep timer, subscribe, radio, download to IndexedDB and an offline reload |

### The edge worker

```
GET /api/top?cc=eg          Apple's public podcast charts (server-rendered, cached 6h)
GET /api/lookup?id=&cc=     chart entry -> the show's real RSS URL (cached 7d)
GET /api/feed?u=            podcast RSS -> JSON episodes (cached 30m)
GET /api/radio?country=EG   Radio Browser stations (cached 1h)
GET /api/search?q=          Apple search, best effort (Apple rate-limits datacenter IPs)
GET /api/audio?u=           audio passthrough with Range support, for hosts that block CORS
```

Deploy it with `cd worker && npx wrangler deploy`.

### Run the app locally

```bash
python3 -m http.server 8000     # then open http://localhost:8000
node gate.mjs                   # the end-to-end gate against the local copy
node gate.mjs --live https://josam999.github.io/PodForge/   # and against the deployed site
```

## Why the search is a catalog and not just an API call

Apple's iTunes Search API answers `429` to datacenter traffic, so a server-side search on it is not dependable, and Apple does not send CORS headers, so the browser cannot call it either. PodForge therefore ships a real directory of feeds (built from Apple's public chart pages, which do include each show's RSS URL) and searches it locally — instant, offline, no rate limit — while still merging in live results when Apple's API cooperates. Anything not in the directory can be added by its RSS link.

## Topics

`podcast` `podcast-player` `radio` `radio-browser` `rss` `pwa` `offline` `arabic` `rtl` `cloudflare-workers` `edge-cache` `vanilla-js` `web-app` `podcast-app` `radio-app` `بودكاست` `راديو`

---

صنع لـ يوسف — بحث واحد في كل البودكاست والراديو، مشغّل واحد، واشتراكاتك في ليستة واحدة.
