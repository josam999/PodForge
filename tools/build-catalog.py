#!/usr/bin/env python3
"""Build the PodForge catalog from Apple's public podcast charts pages.

Each charts page is server-rendered and carries, for every show, its artwork,
its genre and its public RSS feed URL. We walk a matrix of storefronts and
genres so the app has a real, offline-searchable directory of feeds instead of
depending on a search API that rate-limits datacenter traffic.
"""
import json
import re
import sys
import time
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")

COUNTRIES = ["eg", "sa", "ae", "ma", "dz", "tn", "jo", "kw", "qa", "bh", "lb", "iq",
             "us", "gb", "fr", "de", "tr", "in", "id", "my", "pk", "ng", "za", "br",
             "mx", "es", "it", "ca", "au", "nl", "se", "ru", "jp", "kr", "pl", "gr", "pt"]

GENRE_COUNTRIES = ["eg", "sa", "ae", "us", "gb", "ma"]
GENRES = ["1301", "1303", "1304", "1305", "1306", "1307", "1309", "1310", "1311",
          "1314", "1315", "1316", "1317", "1318", "1320", "1321", "1322"]


def fetch(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})
            with urllib.request.urlopen(req, timeout=40) as r:
                return r.read().decode("utf-8", "ignore")
        except Exception as exc:  # noqa: BLE001
            if i == tries - 1:
                print(f"  ! {url} -> {exc}", file=sys.stderr)
                return ""
            time.sleep(1.5 * (i + 1))
    return ""


def items_from_page(html):
    m = re.search(r'<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)</script>', html)
    if not m:
        return []
    try:
        doc = json.loads(m.group(1))
    except json.JSONDecodeError:
        return []
    out = []
    for page in doc.get("data") or []:
        for shelf in ((page.get("data") or {}).get("shelves") or []):
            for it in shelf.get("items") or []:
                offer = ((it.get("contextAction") or {}).get("podcastOffer") or {})
                feed = offer.get("feedUrl")
                if not feed or not str(feed).startswith("http"):
                    continue
                icon = (it.get("icon") or {}).get("template") or ""
                art = icon.replace("{w}x{h}bb.{f}", "600x600bb.jpg").replace("{w}", "600").replace("{h}", "600").replace("{f}", "jpg")
                genres = it.get("genreNames") or []
                out.append({
                    "id": str(it.get("adamId") or offer.get("adamId") or ""),
                    "title": (it.get("title") or offer.get("title") or "").strip(),
                    "art": art,
                    "feed": feed,
                    "genre": genres[0] if genres else "",
                })
    return out


def main():
    pages = [(cc, None) for cc in COUNTRIES]
    pages += [(cc, g) for cc in GENRE_COUNTRIES for g in GENRES]
    print(f"{len(pages)} chart pages", file=sys.stderr)

    def load(job):
        cc, g = job
        url = f"https://podcasts.apple.com/{cc}/charts" + (f"?genre={g}" if g else "")
        html = fetch(url)
        rows = items_from_page(html)
        for r in rows:
            r["cc"] = cc
            if g:
                r["genre_id"] = g
        print(f"  {cc}{'/' + g if g else ''}: {len(rows)}", file=sys.stderr)
        return rows

    all_rows = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for rows in pool.map(load, pages):
            all_rows.extend(rows)

    seen = {}
    for r in all_rows:
        feed = r["feed"].strip()
        if not r["title"] or not feed:
            continue
        if feed in seen:
            continue
        seen[feed] = r

    items = []
    for r in seen.values():
        items.append([r["id"], r["title"], r["art"], r["feed"], r["genre"], r["cc"]])

    items.sort(key=lambda x: x[1])
    out = {
        "built": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "count": len(items),
        "fields": ["id", "title", "art", "feed", "genre", "cc"],
        "items": items,
    }
    path = sys.argv[1] if len(sys.argv) > 1 else "catalog.json"
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"unique podcasts: {len(items)} -> {path}", file=sys.stderr)


if __name__ == "__main__":
    main()
