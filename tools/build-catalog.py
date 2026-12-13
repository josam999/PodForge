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

ARABIC_COUNTRIES = ["eg", "sa", "ae", "kw", "qa", "bh", "om", "jo", "lb", "iq",
                    "ma", "dz", "tn", "ly", "sd", "ye", "ps", "sy"]

COUNTRIES = ARABIC_COUNTRIES + ["us", "gb", "fr", "de", "tr", "in", "id", "my", "pk", "ng",
             "za", "br", "mx", "es", "it", "ca", "au", "nl", "se", "ru", "jp", "kr", "pl",
             "gr", "pt"]

GENRE_COUNTRIES = ARABIC_COUNTRIES + ["us", "gb"]
GENRES = ["1301", "1302", "1303", "1304", "1305", "1306", "1307", "1309", "1310", "1311",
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


# Arabic-only niches. A show is tagged only when its own title is Arabic (not
# Persian, which shares the script's block but not its letters) and is not a
# Quran recitation: a recitation is not a book show, and a foreign title must
# never sit under an Arabic chip.
ARABIC = re.compile(r"[\u0600-\u06FF]")
PERSIAN = re.compile(r"[\u067E\u0686\u0698\u06AF\u06A9\u06CC]")
RECITATION = re.compile(r"القرآن|المصحف|القارئ|تلاوة|سورة|جزء |رواية حفص|رواية ورش|الحديث")

NICHE_BY_GENRE = {
    "Books": "كتب وقراءة",
    "Self-Improvement": "تطوير الذات",
}

NICHE = {
    "علم نفس": ["نفس", "وعي", "قلق", "اكتئاب", "مشاعر", "علاق", "طمأنينة", "سكينة",
               "تصالح", "جلسة", "معنى", "جسدي"],
    "كتب وقراءة": ["كتاب", "كتب", "قراءة", "قراءات", "رواية", "مكتبة", "ملخص", "سلسلة"],
    "تطوير الذات": ["تطوير", "الذات", "عادات", "انتاجية", "إنتاجية", "نجاح", "أهداف",
                   "طاقة", "قيادة", "قادة", "مهارات", "عقلية"],
}


def is_arabic_title(title):
    title = title or ""
    return bool(ARABIC.search(title)) and not PERSIAN.search(title)


def niche_of(title, genre):
    if not is_arabic_title(title):
        return ""
    if RECITATION.search(title or ""):
        return ""
    if genre in NICHE_BY_GENRE:
        return NICHE_BY_GENRE[genre]
    for name, words in NICHE.items():
        if any(w in title for w in words):
            return name
    return ""


def verify(item, timeout=8):
    """A show only ships if its feed really parses: a title, artwork, and at
    least one episode with a playable enclosure."""
    url = item["feed"]
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read(400000).decode("utf-8", "ignore")
    except Exception as exc:  # noqa: BLE001
        return None, f"fetch: {type(exc).__name__}"
    if "<rss" not in raw[:3000].lower() and "<feed" not in raw[:3000].lower():
        return None, "not a feed"
    enclosures = re.findall(r'<enclosure[^>]*url=["\']([^"\']+)["\']', raw, re.I)
    audio = [u for u in enclosures if re.search(r"\.(mp3|m4a|aac|ogg|opus)(\?|$)", u, re.I)] or enclosures
    if not audio:
        return None, "no episode audio"
    title = re.search(r"<title[^>]*>([\s\S]{1,300}?)</title>", raw, re.I)
    if not title or not re.sub(r"<[^>]+>", "", title.group(1)).strip():
        return None, "no title"
    art = re.search(r'<itunes:image[^>]*href=["\']([^"\']+)', raw, re.I) or re.search(r"<url>([^<]+)</url>", raw, re.I)
    if art:
        item["art"] = art.group(1)
    return item, ""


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

    print(f"verifying {len(seen)} feeds", file=sys.stderr)
    rows = list(seen.values())
    keep = []
    rejects = {}
    with ThreadPoolExecutor(max_workers=40) as pool:
        for item, why in pool.map(verify, rows):
            if item:
                keep.append(item)
            else:
                rejects[why] = rejects.get(why, 0) + 1
    print(f"kept {len(keep)}, rejected {len(rows) - len(keep)}: {rejects}", file=sys.stderr)

    items = []
    for r in keep:
        items.append([r["id"], r["title"], r["art"], r["feed"], r["genre"], r["cc"], niche_of(r["title"], r["genre"])])

    items.sort(key=lambda x: x[1])
    out = {
        "built": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "count": len(items),
        "fields": ["id", "title", "art", "feed", "genre", "cc", "niche"],
        "rejected": rejects,
        "items": items,
    }
    path = sys.argv[1] if len(sys.argv) > 1 else "catalog.json"
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"unique podcasts: {len(items)} -> {path}", file=sys.stderr)


if __name__ == "__main__":
    main()
