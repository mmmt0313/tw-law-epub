# 法規電子書產生器

自選台灣法規，打包成適合 Kindle 閱讀的 EPUB 電子書。

- 資料來源：法務部全國法規資料庫開放 API（https://law.moj.gov.tw/api ），依「政府資料開放授權條款－第1版」利用。
- 本專案非官方服務，產生的電子書非官方版本；條文以總統府公報、行政院公報刊登者為準。

## 運作方式

```
GitHub Actions（每天台灣時間 04:23）
  scripts/build_data.py：下載法律、命令全集 → 排除已廢止 → 每部法規一個 JSON + 名稱目錄 catalog.json
  tests/build_sample.mjs：用新資料產生測試 EPUB，並以 epubcheck 驗證（失敗就不部署，網站維持前一天的版本）
  → 部署到 GitHub Pages

瀏覽器
  搜尋 catalog.json → 下載選中的法規 JSON → site/js/epub.js 產生 EPUB → 下載
```

不需要任何金鑰或 token：法規 API 公開免申請，部署使用 GitHub Actions 自動提供的臨時權限。

## 檔案

| 路徑 | 說明 |
|---|---|
| `scripts/build_data.py` | 每日資料快照（只用 Python 標準函式庫） |
| `data/aliases.json` | 法規簡稱表（第一個是導覽列預設簡稱，其餘是搜尋別名） |
| `site/` | 網頁：`index.html`、`js/app.js`（介面）、`js/search.js`（模糊搜尋）、`js/epub.js`（EPUB 產生器）、`js/zip.js` |
| `scripts/build_pages.py` | SEO 用靜態頁：常用法規介紹頁（`law/`）、sitemap.xml、robots.txt |
| `tests/build_sample.mjs` | 用 Node 產生測試 EPUB |
| `.github/workflows/update.yml` | 每日排程與部署 |

## 第一次設定

1. 在 GitHub 建立**公開** repo，把這個資料夾推上去（分支 `main`）。
2. repo 的 **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**。
3. 到 **Actions** 頁面，執行「每日更新法規並部署」（或推一個 commit），完成後網址會顯示在執行結果裡。

## 本機開發

```bash
python3 scripts/build_data.py --out dist   # 下載資料（.cache/ 已有 zip 時沿用）
cp -r site/* dist/
python3 scripts/build_pages.py --out dist
cd dist && python3 -m http.server 8000      # 打開 http://localhost:8000
```

## 新增簡稱

編輯 `data/aliases.json`，鍵是法規全名（需與全國法規資料庫完全相同）。施行細則、施行法沒有列出時，會自動用母法簡稱加「細」「施」。
