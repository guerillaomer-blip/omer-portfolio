#!/usr/bin/env python3
"""Adobe Portfolio -> site senkronizasyonu.

Yayındaki Adobe Portfolio sitesini (tools/categories.json içindeki "site")
okur; her kategorinin videolarını ve fotoğraflarını sayfadaki sırayla alır,
yeni kapak karelerini / fotoğrafları indirir ve data.js'i yeniden yazar.

Kullanım (omer-portfolio klasöründe):
    python3 tools/sync.py            # senkronize et
    python3 tools/sync.py --dry-run  # sadece neyin değişeceğini göster

Yalnızca Python standart kütüphanesi ve macOS'taki `sips` kullanılır.
"""
import glob
import html
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG_PATH = os.path.join(ROOT, "tools", "categories.json")
DATA_PATH = os.path.join(ROOT, "data.js")
INDEX_PATH = os.path.join(ROOT, "index.html")
UA = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
}
CCV_EMBED = "https://www-ccv.adobe.io/v1/player/ccv/{}/embed?bgcolor=%23191919&api_key=BehancePro2View"
DRY = "--dry-run" in sys.argv


def get(url, binary=False, tries=3):
    for n in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                body = r.read()
                return body if binary else body.decode("utf-8", "ignore")
        except Exception as e:  # network hiccup: retry
            if n == tries - 1:
                raise
            time.sleep(1.5 * (n + 1))


import shutil

HAS_SIPS = shutil.which("sips") is not None   # macOS; on Linux (GitHub Actions) Pillow is used


def dims(path):
    if HAS_SIPS:
        out = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", path],
                             capture_output=True, text=True).stdout
        return (int(re.search(r"pixelWidth: (\d+)", out).group(1)),
                int(re.search(r"pixelHeight: (\d+)", out).group(1)))
    from PIL import Image
    with Image.open(path) as im:
        return im.size


def shrink(path, max_side, quality):
    """Only ever scale DOWN (sips -Z would also upscale small images)."""
    if max(dims(path)) <= max_side:
        return
    if HAS_SIPS:
        subprocess.run(["sips", "-Z", str(max_side), "-s", "formatOptions", str(quality), path],
                       capture_output=True)
        return
    from PIL import Image
    with Image.open(path) as im:
        im = im.convert("RGB")
        im.thumbnail((max_side, max_side), Image.LANCZOS)
        im.save(path, "JPEG", quality=quality, optimize=True, progressive=True)


SRC_LOG = os.path.join(ROOT, "tools", ".photo_sources.json")
try:
    SOURCES = json.load(open(SRC_LOG))
except Exception:
    SOURCES = {}


def rw_size(url):
    m = re.search(r"_rw_(\d+)", url)
    return int(m.group(1)) if m else 0


def list_projects(site):
    """Adobe'daki /work sayfasından proje adreslerini ve başlıklarını sırayla al."""
    page = get(site.rstrip("/") + "/work")
    hrefs = re.findall(r'class="project-cover[^"]*"[^>]*href="/([^"/]+)"', page)
    titles = [html.unescape(t).strip().rstrip(".") for t in
              re.findall(r'<div class="title preserve-whitespace">([^<]*)', page)]
    out = []
    for i, h in enumerate(hrefs):
        out.append((h, titles[i] if i < len(titles) else h))
    return out


def parse_project(site, slug):
    """Proje sayfasındaki videoları ve görselleri sayfa sırasıyla döndür."""
    page = get(f"{site.rstrip('/')}/{slug}")
    start = page.find('project-modules')
    end = page.find("back-to-top", start) if start >= 0 else -1
    body = page[start:end if end > 0 else None] if start >= 0 else ""
    items, seen = [], set()
    token = re.compile(r'ccv/([A-Za-z0-9_-]{11})/embed|(<img\b[^>]*>)')
    for m in token.finditer(body):
        if m.group(1):
            vid = m.group(1)
            if ("v", vid) not in seen:
                seen.add(("v", vid)); items.append({"type": "video", "id": vid})
        else:
            tag = m.group(2)
            sm = re.search(r'\b(?:data-src|src)="(https://cdn\.myportfolio\.com/[^"]+)"', tag)
            if not sm:
                continue
            src = html.unescape(sm.group(1))
            if "_carw_" in src:          # kapak/küçük resim, içerik değil
                continue
            best = src
            ss = re.search(r'\b(?:data-srcset|srcset)="([^"]+)"', tag)
            if ss:                       # srcset içindeki en büyük (<=1920) sürümü seç
                cands = []
                for part in html.unescape(ss.group(1)).split(","):
                    bits = part.strip().split(" ")
                    if len(bits) == 2 and bits[1].endswith("w"):
                        cands.append((int(bits[1][:-1]), bits[0]))
                cands = [c for c in cands if c[0] <= 1920] or cands
                if cands:
                    best = max(cands)[1]
            uid = re.search(r"/([0-9a-f-]{36})_", best)
            key = uid.group(1) if uid else best
            if ("i", key) not in seen:
                seen.add(("i", key)); items.append({"type": "image", "uuid": key, "url": best})
    return items


def ensure_poster(vid):
    rel = f"assets/posters/{vid}.jpg"; path = os.path.join(ROOT, rel)
    if not os.path.exists(path):
        if DRY:
            return rel, None
        emb = get(CCV_EMBED.format(vid))
        m = re.search(r'"posterframe":\s*"([^"]+)"', emb)
        if not m:
            raise RuntimeError(f"{vid}: kapak karesi bulunamadı")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "wb").write(get(m.group(1), binary=True))
        shrink(path, 900, 78)
    return rel, dims(path)


def ensure_photo(uuid, url):
    rel = f"assets/photos/{uuid}.jpg"; path = os.path.join(ROOT, rel)
    # indir: dosya yoksa ya da Adobe artık daha büyük bir sürüm sunuyorsa
    need = not os.path.exists(path) or rw_size(url) > SOURCES.get(uuid, 0)
    if need and not DRY:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "wb").write(get(url, binary=True))
        shrink(path, 1600, 80)
        SOURCES[uuid] = rw_size(url)
    return rel, (dims(path) if os.path.exists(path) else None)


def main():
    cfg = json.load(open(CFG_PATH, encoding="utf-8"))
    site = cfg["site"]
    old = {}
    if os.path.exists(DATA_PATH):
        s = open(DATA_PATH, encoding="utf-8").read()
        old = json.loads(s[s.index("=") + 1:].rstrip().rstrip(";"))

    print(f"→ {site} okunuyor…")
    projects = list_projects(site)
    if not projects:
        sys.exit("HATA: Adobe sitesinde hiç proje bulunamadı; data.js değiştirilmedi.")
    adobe_titles = dict(projects)

    by_adobe = {c["adobe"]: c for c in cfg["categories"]}
    new_cfg = False
    for slug, title in projects:            # Adobe'da yeni açılmış kategori
        if slug not in by_adobe:
            entry = {"slug": slug, "adobe": slug, "title": title, "sub": title, "line": "", "clients": ""}
            cfg["categories"].append(entry); by_adobe[slug] = entry; new_cfg = True
            print(f"  + yeni kategori: {title} ({slug}) — Türkçe başlığını tools/categories.json'dan düzenleyebilirsin")

    data, report = {}, []
    for c in cfg["categories"]:
        if c["adobe"] not in adobe_titles:
            print(f"  - '{c['title']}' Adobe'da artık yok ({c['adobe']}), siteden çıkarıldı")
            continue
        raw = parse_project(site, c["adobe"])
        if c["slug"] == "showreel" and not any(i["type"] == "video" for i in raw):
            raw = [{"type": "video", "id": v} for v in c.get("fallback_videos", [])]
        had = len(old.get(c["slug"], {}).get("items", []))
        if not raw and had and c["slug"] != "showreel" and "--allow-empty" not in sys.argv:
            sys.exit(f"HATA: '{c['title']}' Adobe'da var ama içi boş okundu (önceden {had} iş vardı). "
                     "Sayfa yapısı değişmiş olabilir; site korunmak için data.js değiştirilmedi. "
                     "Gerçekten boşalttıysan: python3 tools/sync.py --allow-empty")
        items = []
        for pat in [c.get("extra_images_first")] if c.get("extra_images_first") else []:
            for p in sorted(glob.glob(os.path.join(ROOT, pat))):
                w, h = dims(p); items.append({"type": "image", "src": os.path.relpath(p, ROOT), "w": w, "h": h})
        for it in raw:
            if it["type"] == "video":
                rel, wh = ensure_poster(it["id"])
                entry = {"type": "video", "id": it["id"], "src": rel}
            else:
                rel, wh = ensure_photo(it["uuid"], it["url"])
                entry = {"type": "image", "src": rel}
            if wh:
                entry["w"], entry["h"] = wh
            else:  # dry-run, henüz indirilmemiş
                entry["w"], entry["h"] = 16, 9
            items.append(entry)
        data[c["slug"]] = {"title": c["title"], "sub": c["sub"], "line": c.get("line", ""),
                           "clients": c.get("clients", ""), "items": items}

        before = {(i["type"], i.get("id") or i["src"]) for i in old.get(c["slug"], {}).get("items", [])}
        after = {(i["type"], i.get("id") or i["src"]) for i in items}
        added, removed = len(after - before), len(before - after)
        vids = sum(1 for i in items if i["type"] == "video")
        mark = "" if not (added or removed) else f"  (+{added} / -{removed})"
        report.append(f"  {c['title']:<24} {vids:>3} video · {len(items) - vids:>3} fotoğraf{mark}")

    if not any(v["items"] for v in data.values()):
        sys.exit("HATA: hiç içerik okunamadı; data.js değiştirilmedi.")

    print("\n".join(report))
    total = sum(len(v["items"]) for v in data.values())
    print(f"Toplam {total} iş.")
    if DRY:
        print("(--dry-run: hiçbir dosya yazılmadı)")
        return
    if new_cfg:
        json.dump(cfg, open(CFG_PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    json.dump(SOURCES, open(SRC_LOG, "w"), indent=0)
    if data == old:
        print("✓ Değişiklik yok, site zaten güncel.")
        return
    open(DATA_PATH, "w", encoding="utf-8").write("window.PORTFOLIO=" + json.dumps(data, ensure_ascii=False) + ";")
    # tarayıcı önbelleği eski veriyi göstermesin
    idx = open(INDEX_PATH, encoding="utf-8").read()
    idx = re.sub(r'data\.js\?v=[^"]+', f"data.js?v={int(time.time())}", idx)
    open(INDEX_PATH, "w", encoding="utf-8").write(idx)
    print("✓ data.js güncellendi.")


if __name__ == "__main__":
    main()
