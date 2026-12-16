#!/usr/bin/env python3
"""Copy a project's own web files into the APK's asset tree.

The site itself is never modified. This is the copy that ships inside the app,
so it gets two changes: the service worker is neutralised (the files are already
local, and a stale cache must never serve the previous version of the app after
an update) and the visitor counter is dropped (a store rejects tracking, and the
counter belongs to the website, not to the app).

Usage: pack_assets.py <repo-root> <out-dir>
"""
import os
import re
import shutil
import sys

SKIP_DIRS = {
    ".git", ".github", "android", "node_modules", "tests", "checks", "test",
    "worker", "backup", "store", "tools", ".vscode", "__pycache__",
}
SKIP_FILES = {
    ".gitignore", ".nojekyll", "package.json", "package-lock.json",
    "Procfile", "CNAME",
}
SKIP_EXT = {".md", ".mjs", ".apk", ".py", ".zip", ".yml", ".yaml"}
SKIP_NAMES = {
    "robots.txt", "sitemap.xml", "404.html", "og.png", "og-v2.png",
    "preview.html", "styleguide.html", "analytics.html", "gate.mjs",
}

SHIM = """<script>/* Forge app shell: the files are already inside the app, so the service
worker has nothing to fetch and a stale cache must never shadow an app update.
Downloads the page builds in memory (blob: and data: URLs) go to the app's own
saver so they land in Downloads instead of being dropped. */
(function(){try{
if(window.__FORGE_SHELL__)return;window.__FORGE_SHELL__=true;
try{var sw=navigator.serviceWorker;if(sw){sw.register=function(){return Promise.resolve({scope:'',update:function(){return Promise.resolve();},unregister:function(){return Promise.resolve(true);}});};if(sw.getRegistrations){sw.getRegistrations().then(function(rs){rs.forEach(function(r){try{r.unregister();}catch(e){}});}).catch(function(){});}}}catch(e){}
function save(blob,name){try{var fr=new FileReader();fr.onload=function(){var s=String(fr.result);try{window.ForgeSave.save(name||'download',blob.type||'application/octet-stream',s.slice(s.indexOf(',')+1));}catch(e){}};fr.readAsDataURL(blob);}catch(e){}}
function grab(href,name){try{if(href.indexOf('blob:')===0){fetch(href).then(function(r){return r.blob();}).then(function(b){save(b,name);}).catch(function(){});return;}var m=/^data:([^;,]*)(;base64)?,([\\s\\S]*)$/.exec(href);if(m&&window.ForgeSave){var d=m[2]?m[3]:btoa(unescape(encodeURIComponent(decodeURIComponent(m[3]))));window.ForgeSave.save(name||'download',m[1]||'application/octet-stream',d);}}catch(e){}}
var proto=HTMLAnchorElement.prototype,click=proto.click;
proto.click=function(){try{var h=this.href||'';if(window.ForgeSave&&(h.indexOf('blob:')===0||h.indexOf('data:')===0)){grab(h,this.getAttribute('download')||'download');return;}}catch(e){}return click.apply(this,arguments);};
var dispatch=EventTarget.prototype.dispatchEvent;
EventTarget.prototype.dispatchEvent=function(ev){try{if(ev&&ev.type==='click'&&this&&this.tagName==='A'&&window.ForgeSave){var h=this.href||'';if(h.indexOf('blob:')===0||h.indexOf('data:')===0){grab(h,this.getAttribute('download')||'download');return true;}}}catch(e){}return dispatch.apply(this,arguments);};
}catch(e){}})();
</script>
"""

# anything that phones home about the visitor
TRACKER = re.compile(
    r"<script[^>]*(?:goatcounter|gc\.zgo\.at|google-analytics|googletagmanager|"
    r"plausible\.io|umami|matomo|hotjar|clarity\.ms|sentry|cloudflareinsights)[^>]*>.*?</script>",
    re.I | re.S,
)
TRACKER_SELF = re.compile(r"<script[^>]*src=\"[^\"]*(?:goatcounter|gc\.zgo\.at|analytics)[^\"]*\"[^>]*>\s*</script>", re.I)


def wanted(name):
    if name in SKIP_FILES or name in SKIP_NAMES:
        return False
    if os.path.splitext(name)[1].lower() in SKIP_EXT:
        return False
    if name.lower().startswith("license") or name.lower().startswith("copying"):
        return False
    return True


def transform_html(text):
    text = TRACKER.sub("", text)
    text = TRACKER_SELF.sub("", text)
    # drop the counter's inline bootstrap if it survived as loose code
    text = re.sub(r"window\.goatcounter\s*=[^;]*;?", "", text)
    if "window.__FORGE_SHELL__" in text:
        return text
    lower = text.lower()
    at = lower.find("<head>")
    if at != -1:
        cut = at + len("<head>")
        return text[:cut] + "\n" + SHIM + text[cut:]
    at = lower.find("<html")
    if at != -1:
        end = text.find(">", at)
        if end != -1:
            return text[:end + 1] + "\n" + SHIM + text[end + 1:]
    return SHIM + text


def main():
    root, out = sys.argv[1], sys.argv[2]
    if os.path.isdir(out):
        shutil.rmtree(out)
    copied = 0
    total = 0
    for base, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith(".git"))
        rel_dir = os.path.relpath(base, root)
        for name in sorted(files):
            if not wanted(name):
                continue
            src = os.path.join(base, name)
            rel = name if rel_dir == "." else os.path.join(rel_dir, name)
            dst = os.path.join(out, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if name.lower().endswith((".html", ".htm")):
                with open(src, encoding="utf-8", errors="replace") as fh:
                    text = fh.read()
                with open(dst, "w", encoding="utf-8") as fh:
                    fh.write(transform_html(text))
            else:
                shutil.copy2(src, dst)
            copied += 1
            total += os.path.getsize(dst)
    print("packed %d files, %.1f MB" % (copied, total / 1048576.0))


if __name__ == "__main__":
    main()
