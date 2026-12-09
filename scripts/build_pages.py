#!/usr/bin/env python3
"""SEO 用的靜態頁面：常用法規介紹頁、常用法規一覽、sitemap.xml、robots.txt。

在 build_data.py 與「cp -r site/* dist/」之後執行：
    python scripts/build_pages.py --out dist --site-url https://example.github.io/tw-law-epub/
"""

import argparse
import hashlib
import html
import json
import re
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SITE_URL = "https://mmmt0313.github.io/tw-law-epub/"

HEADING_RE = re.compile(r"^第\s*([一二三四五六七八九十百零〇]+)\s*(編|章|節|款|目)\s*(之\s*[一二三四五六七八九十]+)?\s*(.*)$")
RANK = {"編": 0, "章": 1, "節": 2, "款": 3, "目": 4}
ARTNO_RE = re.compile(r"第\s*(\d+)(?:\s*-\s*(\d+))?\s*條")


def esc(s):
    return html.escape(str(s), quote=True)


def roc(ymd):
    return f"{int(ymd[:4]) - 1911}.{ymd[4:6]}.{ymd[6:]}" if len(ymd or "") == 8 else ""


def iso(ymd):
    return f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:]}" if len(ymd or "") == 8 else None


def outline(law):
    """回傳 [(深度, 標題, 第一條, 最後一條)]。"""
    items, stack = [], []
    for t, no, content in law["a"]:
        if t == "C":
            text = content.strip()
            m = HEADING_RE.match(text)
            if m:
                num, unit, zhi, name = m.groups()
                rank = RANK[unit]
                title = f"第{num}{unit}{(zhi or '').replace(' ', '')} {re.sub(r'\s+', ' ', name.strip())}".strip()
            else:
                rank = stack[-1][0] + 1 if stack else 0
                title = re.sub(r"\s+", " ", text)
            while stack and stack[-1][0] >= rank:
                stack.pop()
            item = [len(stack), title, None, None]
            items.append(item)
            stack.append((rank, item))
            continue
        m = ARTNO_RE.search(no or "")
        if not m:
            continue
        label = f"第{m.group(1)}條" + (f"之{m.group(2)}" if m.group(2) else "")
        for _, item in stack:
            item[2] = item[2] or label
            item[3] = label
    return [i for i in items if i[2]]


def shell(title, description, canonical, body, extra_head="", prefix="../"):
    return f"""<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{esc(canonical)}">
<meta name="theme-color" content="#5a9e2f">
<link rel="icon" href="{prefix}favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="{prefix}apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:locale" content="zh_TW">
<meta property="og:site_name" content="法規電子書產生器">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(description)}">
<meta property="og:url" content="{esc(canonical)}">
<meta property="og:image" content="{esc(SITE_URL)}og.png">
<meta name="twitter:card" content="summary_large_image">
{extra_head}
<link rel="stylesheet" href="{prefix}fonts/fonts.css">
<link rel="stylesheet" href="{prefix}css/app.css">
</head>
<body class="static">
<div id="side-left" aria-hidden="true"><div class="side-container"></div></div>
<div id="main">
  <header id="header">
    <a class="logo-link" href="{prefix}"><h1 class="logo"><span class="logo-mark" aria-hidden="true">§</span><span class="logo-text"><strong>法規</strong>電子書產生器</span></h1></a>
  </header>
  <hr class="divider">
{body}
  <footer class="legal static-legal">
    資料來源：<a href="https://law.moj.gov.tw/" target="_blank" rel="noopener">法務部全國法規資料庫</a>（依政府資料開放授權條款第1版利用），每日更新。
    本站非官方網站，產生之電子書非官方版本，條文以總統府公報、行政院公報刊登者為準。
  </footer>
</div>
</body>
</html>
"""


def breadcrumb_ld(items):
    return ('<script type="application/ld+json">' + json.dumps({
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        "itemListElement": [{"@type": "ListItem", "position": i + 1, "name": n, "item": u}
                            for i, (n, u) in enumerate(items)],
    }, ensure_ascii=False) + "</script>")


def make_link(names_codes, title):
    q = urllib.parse.urlencode({"t": title, "l": ",".join(names_codes)}, safe=",")
    return f"../#{q}"


def law_page(row, law, cat, updated):
    code, name, level, modified, n_art, short, aliases, parent = row
    url = f"{SITE_URL}law/{code}.html"
    kids = [r for r in cat if r[7] == code]
    parent_row = next((r for r in cat if r[0] == parent), None) if parent else None
    names = [short] + [a for a in aliases if a != short] if short != name else aliases
    alias_text = f"（簡稱：{'、'.join(names)}）" if names else ""
    title = f"{name} EPUB 電子書｜Kindle 版免費製作（每日更新）"
    desc = (f"免費把{name}（共 {n_art} 條" + (f"，最後異動 {roc(modified)}" if roc(modified) else "")
            + "）製作成 Kindle 適用的 EPUB 電子書：每條一頁、條號按鈕跳轉、條文互相連結，可離線查閱。資料來自全國法規資料庫，每日更新。")

    btns = [f'<a class="button primary" href="{esc(make_link([code], name))}"><span class="button-content"><span>用{esc(name)}製作 EPUB</span></span></a>']
    if kids:
        btns.append(f'<a class="button" href="{esc(make_link([code] + [k[0] for k in kids], name))}"><span class="button-content">'
                    f'<span>連同{"、".join(esc(k[1]) for k in kids)}一起製作</span></span></a>')

    facts = [("位階", "法律" if level == 0 else "命令"), ("條數", f"{n_art} 條")]
    if roc(modified):
        facts.append(("最後異動", f"民國 {roc(modified)}"))
    facts.append(("資料日期", updated))
    facts_html = "".join(f"<dt>{esc(k)}</dt><dd>{esc(v)}</dd>" for k, v in facts)

    related = []
    if parent_row:
        related.append(f'<li>母法：<a href="{parent_row[0]}.html">{esc(parent_row[1])}</a></li>')
    for k in kids:
        related.append(f'<li><a href="{k[0]}.html">{esc(k[1])}</a></li>')

    ol = outline(law)
    ol_html = ""
    if ol:
        lis = "".join(f'<li class="d{min(d, 4)}">{esc(t)} <span class="rng">{esc(a)}{"～" + esc(b) if b != a else ""}</span></li>'
                      for d, t, a, b in ol)
        ol_html = f'<h2>{esc(name)}的編章結構</h2><ul class="outline">{lis}</ul>'

    body = f"""  <nav class="crumbs" aria-label="導覽路徑"><a href="../">首頁</a> › <a href="./">常用法規</a> › {esc(name)}</nav>
  <article class="law-page">
    <h1 class="page-title">{esc(name)} EPUB 電子書</h1>
    <p class="lead">把<strong>{esc(name)}</strong>{esc(alias_text)}製作成 Kindle 適用的 EPUB 電子書：每條一頁，每頁上方有「上一個／下一個 10 條」與條號區間按鈕，條文中的「第X條」可以點擊跳轉，放進閱讀器後可以離線查閱。</p>
    <dl class="facts">{facts_html}</dl>
    <div class="buttons">{"".join(btns)}</div>
    <p class="help">按下按鈕後會開啟產生器並預先選好法規，可以再加入其他法規、修改書名，然後按「產生 EPUB」。</p>
    {"<h2>相關法規</h2><ul class='related'>" + "".join(related) + "</ul>" if related else ""}
    {ol_html}
    <p class="help">原始條文請見 <a href="https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode={code}" target="_blank" rel="noopener">全國法規資料庫：{esc(name)}</a>。</p>
  </article>"""
    ld = breadcrumb_ld([("首頁", SITE_URL), ("常用法規", SITE_URL + "law/"), (name, url)])
    return shell(f"{title}", desc, url, body, ld)


def index_page(rows, updated):
    url = SITE_URL + "law/"
    lis = "".join(f'<li><a href="{r[0]}.html">{esc(r[1])}</a> <span class="rng">{r[4]} 條</span></li>' for r in rows)
    body = f"""  <nav class="crumbs" aria-label="導覽路徑"><a href="../">首頁</a> › 常用法規</nav>
  <article class="law-page">
    <h1 class="page-title">常用法規 EPUB 電子書一覽</h1>
    <p class="lead">以下常用台灣法規都可以免費製作成 Kindle 適用的 EPUB 電子書（資料日期 {esc(updated)}）。全部 8,000 多部現行法規都能在<a href="../">產生器</a>裡搜尋並自選打包。</p>
    <ul class="law-index">{lis}</ul>
  </article>"""
    ld = breadcrumb_ld([("首頁", SITE_URL), ("常用法規", url)])
    return shell("常用法規 EPUB 電子書一覽｜Kindle 六法全書免費製作",
                 "民法、刑法、民事訴訟法、刑事訴訟法、行政程序法、公司法、勞動基準法、商標法、專利法、著作權法等常用台灣法規，免費製作成 Kindle 適用的 EPUB 電子書。",
                 url, body, ld)


def main():
    global SITE_URL
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "dist"))
    ap.add_argument("--site-url", default=DEFAULT_SITE_URL)
    args = ap.parse_args()
    SITE_URL = args.site_url.rstrip("/") + "/"
    out = Path(args.out)

    meta = json.loads((out / "data" / "catalog.json").read_text(encoding="utf-8"))
    cat, updated = meta["laws"], meta["updated"]
    aliases = json.loads((ROOT / "data" / "aliases.json").read_text(encoding="utf-8"))["aliases"]

    # 常用法規：簡稱表裡的法規，加上它們的施行細則、施行法
    by_name = {r[1]: r for r in cat}
    chosen = [by_name[n] for n in aliases if n in by_name]
    codes = {r[0] for r in chosen}
    chosen += [r for r in cat if r[7] in codes and r[0] not in codes]
    chosen.sort(key=lambda r: (r[2], list(aliases).index(r[1]) if r[1] in aliases else 999, r[1]))

    law_dir = out / "law"
    law_dir.mkdir(exist_ok=True)
    for r in chosen:
        law = json.loads((out / "data" / "laws" / f"{r[0]}.json").read_text(encoding="utf-8"))
        (law_dir / f"{r[0]}.html").write_text(law_page(r, law, cat, updated), encoding="utf-8")
    (law_dir / "index.html").write_text(index_page(chosen, updated), encoding="utf-8")

    for page in (out / "index.html", out / "guide" / "index.html"):
        page.write_text(page.read_text(encoding="utf-8").replace("%SITE_URL%", SITE_URL), encoding="utf-8")

    bust_cache(out)

    day = updated.replace("/", "-")
    urls = [(SITE_URL, day), (SITE_URL + "guide/", day), (SITE_URL + "law/", day)]
    urls += [(f"{SITE_URL}law/{r[0]}.html", iso(r[3]) or day) for r in chosen]
    sitemap = ['<?xml version="1.0" encoding="UTF-8"?>',
               '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    sitemap += [f"<url><loc>{esc(u)}</loc><lastmod>{d}</lastmod></url>" for u, d in urls]
    sitemap.append("</urlset>")
    (out / "sitemap.xml").write_text("\n".join(sitemap) + "\n", encoding="utf-8")
    (out / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {SITE_URL}sitemap.xml\n", encoding="utf-8")
    print(f"產生 {len(chosen)} 個法規介紹頁、sitemap（{len(urls)} 個網址）")


def bust_cache(out):
    """在 CSS、JS 網址後加上內容雜湊（?v=…），避免瀏覽器用舊的快取檔配新的頁面"""
    assets = sorted([*(out / "js").glob("*.js"), *(out / "css").glob("*.css")])
    v = hashlib.sha1(b"".join(f.read_bytes() for f in assets)).hexdigest()[:10]
    for f in (out / "js").glob("*.js"):
        text = re.sub(r'(from "\./[\w-]+\.js)(")', rf"\1?v={v}\2", f.read_text(encoding="utf-8"))
        f.write_text(text, encoding="utf-8")
    for f in [*out.glob("*.html"), *out.glob("*/*.html")]:
        text = re.sub(r'((?:css/app\.css|js/app\.js))(")', rf"\1?v={v}\2", f.read_text(encoding="utf-8"))
        f.write_text(text, encoding="utf-8")


SITE_URL = DEFAULT_SITE_URL

if __name__ == "__main__":
    main()
