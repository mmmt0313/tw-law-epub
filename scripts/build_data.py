#!/usr/bin/env python3
"""每日資料快照：從全國法規資料庫開放 API 下載法律與命令，切成每部法規一個 JSON。

輸出（--out 目錄，預設 dist）：
    data/catalog.json        全部現行法規的名稱目錄（網頁搜尋用）
    data/laws/<pcode>.json   每部法規的條文

只用 Python 標準函式庫。
"""

import argparse
import json
import re
import shutil
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = {
    "Law": "https://law.moj.gov.tw/api/Ch/Law/json",      # 法律
    "Order": "https://law.moj.gov.tw/api/Ch/Order/json",  # 命令
}
# 數量低於這個值就視為資料異常，不更新網站
MIN_COUNT = {"Law": 1000, "Order": 5000}


def log(*a):
    print(*a, flush=True)


def download(kind, cache_dir):
    """下載法規 zip。伺服器偶爾回「檔案正被另一個處理序使用」，退避重試即可。"""
    path = cache_dir / f"Ch{kind}.json.zip"
    if path.exists():
        log(f"使用既有檔案 {path}")
        return path
    url = SOURCES[kind]
    for attempt in range(1, 7):
        log(f"下載 {url}（第 {attempt} 次）")
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "tw-law-epub (daily snapshot)"})
            with urllib.request.urlopen(req, timeout=600) as r:
                data = r.read()
            if data[:2] == b"PK":
                cache_dir.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
                return path
            log("  伺服器暫時無法提供：", data[:200].decode("utf-8", "replace"))
        except Exception as e:  # noqa: BLE001
            log("  失敗：", e)
        time.sleep(min(30 * attempt, 180))
    sys.exit(f"無法下載 {url}")


def load(path):
    with zipfile.ZipFile(path) as z:
        name = next(n for n in z.namelist() if n.lower().endswith(".json"))
        d = json.loads(z.read(name).decode("utf-8-sig"))
    return d["UpdateDate"].split(" ")[0], d["Laws"]


def pcode_of(law):
    q = urllib.parse.parse_qs(urllib.parse.urlparse(law.get("LawURL", "")).query)
    code = (q.get("pcode") or q.get("PCODE") or [""])[0]
    return code if re.fullmatch(r"[A-Za-z0-9]+", code) else ""


def find_parent(name, by_name):
    """施行細則 → 母法；施行法 → 本法。母法名稱可能帶有「（新 84.08.09 制定）」之類的後綴。"""
    for suffix in ("施行細則", "施行法"):
        if name.endswith(suffix) and len(name) > len(suffix):
            base = name[: -len(suffix)]
            if base in by_name:
                return base, suffix
            for n in by_name:
                if n.startswith(base + "（"):
                    return n, suffix
    return None, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "dist"))
    ap.add_argument("--cache", default=str(ROOT / ".cache"), help="已下載的 zip（存在就不重新下載）")
    args = ap.parse_args()
    out, cache = Path(args.out), Path(args.cache)

    alias_cfg = json.loads((ROOT / "data" / "aliases.json").read_text(encoding="utf-8"))["aliases"]

    laws, dates = [], []
    for kind in SOURCES:
        date, items = load(download(kind, cache))
        if len(items) < MIN_COUNT[kind]:
            sys.exit(f"{kind} 只有 {len(items)} 筆，低於 {MIN_COUNT[kind]}，視為資料異常")
        dates.append(date)
        for it in items:
            it["_level"] = 0 if kind == "Law" else 1
            laws.append(it)
    updated = max(dates)

    current = [l for l in laws if not l.get("LawAbandonNote")]
    by_name = {}
    for l in current:
        by_name.setdefault(l["LawName"], l)
    log(f"共 {len(laws)} 部，現行 {len(current)} 部，資料日期 {updated}")

    missing = [n for n in alias_cfg if n not in by_name]
    if missing:
        log("警告：簡稱表裡這些法規不存在或已廢止：", "、".join(missing))

    data_dir = out / "data"
    laws_dir = data_dir / "laws"
    if data_dir.exists():
        shutil.rmtree(data_dir)
    laws_dir.mkdir(parents=True)

    def short_of(name, depth=0):
        if name in alias_cfg and alias_cfg[name]:
            return alias_cfg[name][0]
        parent, suffix = find_parent(name, by_name)
        if parent and depth < 3:
            return short_of(parent, depth + 1) + ("細" if suffix == "施行細則" else "施")
        return name

    catalog, seen = [], set()
    for l in current:
        code = pcode_of(l)
        if not code or code in seen:
            continue
        seen.add(code)
        name = l["LawName"]
        arts = [[a.get("ArticleType", ""), a.get("ArticleNo", ""), a.get("ArticleContent", "")]
                for a in l.get("LawArticles") or []]
        n_art = sum(1 for a in arts if a[0] == "A")
        parent, _ = find_parent(name, by_name)
        parent_code = pcode_of(by_name[parent]) if parent else ""
        record = {
            "p": code,
            "n": name,
            "lv": l["_level"],
            "m": l.get("LawModifiedDate", ""),
            "note": (l.get("LawEffectiveNote") or "").strip(),
            "parent": parent_code,
            "a": arts,
        }
        (laws_dir / f"{code}.json").write_text(
            json.dumps(record, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        aliases = alias_cfg.get(name, [])
        short = short_of(name)
        # [pcode, 名稱, 位階(0 法律 / 1 命令), 異動日期, 條數, 預設簡稱, 別名, 母法 pcode]
        catalog.append([code, name, l["_level"], record["m"], n_art, short,
                        [a for a in aliases if a != short], parent_code])

    catalog.sort(key=lambda r: (r[2], r[0]))
    meta = {
        "updated": updated,
        "built": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "法務部全國法規資料庫（https://law.moj.gov.tw/）",
        "license": "政府資料開放授權條款－第1版",
        "fields": ["pcode", "name", "level", "modified", "articles", "short", "aliases", "parent"],
        "laws": catalog,
    }
    (data_dir / "catalog.json").write_text(
        json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size = sum(f.stat().st_size for f in laws_dir.iterdir())
    log(f"輸出 {len(catalog)} 部法規，共 {size / 1e6:.1f} MB → {data_dir}")


if __name__ == "__main__":
    main()
