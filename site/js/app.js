import { LawIndex } from "./search.js";
import { buildEpub, safeFilename, CSS } from "./epub.js";
import { makeZip } from "./zip.js";

const $ = (id) => document.getElementById(id);
const STORE_KEY = "tw-law-epub:v1";

const state = { title: "", toc: 3, laws: [] }; // laws: [{ pcode, short }]
let index = null, catalog = null;
const lawCache = new Map();

// ---------------------------------------------------------------- 狀態保存與分享
function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

function encodeHash() {
  const laws = state.laws.map((l) => {
    const def = index.byPcode.get(l.pcode)?.short;
    return l.short && l.short !== def ? `${l.pcode}~${l.short}` : l.pcode;
  });
  const p = new URLSearchParams();
  if (state.title) p.set("t", state.title);
  if (state.toc !== 3) p.set("d", state.toc);
  if (laws.length) p.set("l", laws.join(","));
  return p.toString();
}

function loadInitial() {
  const hash = location.hash.slice(1);
  if (hash) {
    const p = new URLSearchParams(hash);
    state.title = p.get("t") || "";
    state.toc = [2, 3, 4].includes(+p.get("d")) ? +p.get("d") : 3;
    state.laws = (p.get("l") || "").split(",").filter(Boolean).map((s) => {
      const [pcode, short] = s.split("~");
      return { pcode, short: short || "" };
    });
    history.replaceState(null, "", location.pathname + location.search);
    return "shared";
  }
  try {
    Object.assign(state, JSON.parse(localStorage.getItem(STORE_KEY)) || {});
  } catch { /* 忽略損壞的資料 */ }
  return "local";
}

// ---------------------------------------------------------------- 畫面
function setStatus(text, error = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", error);
}

function filename() {
  return `${safeFilename(state.title || "法規包")}_${catalog.updated.replace(/\//g, "")}.epub`;
}

function fmtDate(ymd) {
  return ymd && ymd.length === 8 ? `${ymd.slice(0, 4)}.${ymd.slice(4, 6)}.${ymd.slice(6)}` : "";
}

function render() {
  $("title").value = state.title;
  for (const r of document.querySelectorAll("#tocDepth .radio")) {
    const on = +r.dataset.value === state.toc;
    r.classList.toggle("checked", on);
    r.setAttribute("aria-checked", on);
  }
  $("filename").textContent = filename();

  const ul = $("selected");
  ul.innerHTML = "";
  const chosen = new Set(state.laws.map((l) => l.pcode));
  state.laws.forEach((l, i) => {
    const row = index.byPcode.get(l.pcode);
    const li = document.createElement("li");
    const kids = (index.children.get(l.pcode) || []).filter((k) => !chosen.has(k.pcode));
    li.innerHTML = `
      <div><strong></strong><span class="group"></span></div>
      <span class="dep-desc"></span>
      <label class="dep-short">導覽列簡稱 <input class="input" type="text" maxlength="8"></label>
      <div class="dep-suggest"></div>
      <div class="dep-tools">
        <button class="tool" data-act="up" title="上移" aria-label="上移" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="tool" data-act="down" title="下移" aria-label="下移" ${i === state.laws.length - 1 ? "disabled" : ""}>↓</button>
        <button class="tool remove" data-act="remove" title="移除" aria-label="移除">✕</button>
      </div>`;
    li.querySelector("strong").textContent = row.name;
    const g = li.querySelector(".group");
    g.textContent = row.level === 0 ? "法律" : "命令";
    if (row.level !== 0) g.classList.add("order");
    li.querySelector(".dep-desc").textContent = `${row.articles} 條　最後異動 ${fmtDate(row.modified)}`;
    const input = li.querySelector(".dep-short input");
    input.value = l.short || row.short;
    input.addEventListener("input", () => { l.short = input.value.trim(); save(); });
    const sug = li.querySelector(".dep-suggest");
    for (const k of kids) {
      const b = document.createElement("button");
      b.className = "link-btn";
      b.type = "button";
      b.textContent = `＋ 加入${k.name}`;
      b.addEventListener("click", () => addLaw(k.pcode, i + 1));
      sug.appendChild(b);
    }
    if (!kids.length) sug.remove();
    li.querySelector(".dep-tools").addEventListener("click", (e) => {
      const act = e.target.closest("button")?.dataset.act;
      if (act === "up") [state.laws[i - 1], state.laws[i]] = [state.laws[i], state.laws[i - 1]];
      else if (act === "down") [state.laws[i + 1], state.laws[i]] = [state.laws[i], state.laws[i + 1]];
      else if (act === "remove") state.laws.splice(i, 1);
      else return;
      save(); render();
    });
    ul.appendChild(li);
  });
  const total = state.laws.reduce((s, l) => s + (index.byPcode.get(l.pcode)?.articles || 0), 0);
  $("lawCount").textContent = state.laws.length ? `${state.laws.length} 部・${total} 條` : "";
  $("emptyHint").hidden = state.laws.length > 0;
  $("genBtn").disabled = state.laws.length === 0;
  $("shareBtn").disabled = state.laws.length === 0;
  $("previewBtn").disabled = state.laws.length === 0;
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

function addLaw(pcode, at = state.laws.length) {
  if (state.laws.some((l) => l.pcode === pcode)) return false;
  state.laws.splice(at, 0, { pcode, short: "" });
  save(); render();
  return true;
}

// ---------------------------------------------------------------- 搜尋視窗
let results = [], active = 0;

function openModal() {
  if (!index) return;
  $("modal").hidden = false;
  $("overlay").hidden = false;
  $("searchInput").value = "";
  updateResults();
  $("searchInput").focus();
}

function closeModal() {
  $("modal").hidden = true;
  $("overlay").hidden = true;
  $("addBtn").focus();
}

function highlight(name, q) {
  const i = q ? name.indexOf(q) : -1;
  if (i < 0) return escapeHtml(name);
  return escapeHtml(name.slice(0, i)) + "<mark>" + escapeHtml(q) + "</mark>" + escapeHtml(name.slice(i + q.length));
}

function updateResults() {
  const q = $("searchInput").value.replace(/\s+/g, "");
  results = index.search(q);
  active = 0;
  const chosen = new Set(state.laws.map((l) => l.pcode));
  const ul = $("results");
  ul.innerHTML = "";
  if (!q) {
    ul.innerHTML = '<li class="results-empty">輸入法規名稱或簡稱，例如：民法、民訴、商標細、個資法</li>';
    return;
  }
  if (!results.length) {
    ul.innerHTML = '<li class="results-empty">找不到符合的現行法規</li>';
    return;
  }
  results.forEach((r, i) => {
    const li = document.createElement("li");
    const added = chosen.has(r.pcode);
    const alias = [r.short !== r.name ? r.short : "", ...r.aliases].filter(Boolean).join("、");
    li.innerHTML = `<div class="dependency${added ? " added" : ""}" role="option">`
      + `<strong>${highlight(r.name, q)}</strong><span class="group">${r.level === 0 ? "法律" : "命令"}</span>`
      + `<span class="desc">${added ? "已加入　" : ""}${alias ? "簡稱 " + escapeHtml(alias) + "　" : ""}${r.articles} 條</span>`
      + `<span class="enter" aria-hidden="true">⏎</span></div>`;
    li.addEventListener("mousemove", () => setActive(i));
    li.addEventListener("click", () => pick(i));
    ul.appendChild(li);
  });
  setActive(0);
}

function setActive(i) {
  const items = $("results").querySelectorAll(".dependency");
  if (!items.length) return;
  active = (i + items.length) % items.length;
  items.forEach((el, j) => el.classList.toggle("selected", j === active));
  items[active].scrollIntoView({ block: "nearest" });
}

function pick(i) {
  const r = results[i];
  if (!r) return;
  addLaw(r.pcode);
  setStatus(`已加入「${r.name}」`);
  updateResults();
  $("searchInput").select();
}

// ---------------------------------------------------------------- 產生 EPUB
async function fetchLaw(pcode) {
  if (lawCache.has(pcode)) return lawCache.get(pcode);
  const res = await fetch(`data/laws/${pcode}.json`);
  if (!res.ok) throw new Error(`無法下載法規 ${pcode}（${res.status}）`);
  const data = await res.json();
  lawCache.set(pcode, data);
  return data;
}

async function buildBook() {
  const laws = [];
  for (const [i, l] of state.laws.entries()) {
    setStatus(`下載法規 ${i + 1}/${state.laws.length}…`);
    const row = index.byPcode.get(l.pcode);
    laws.push({ data: await fetchLaw(l.pcode), short: l.short || row.short });
  }
  setStatus("產生 EPUB…");
  await new Promise((r) => setTimeout(r, 20)); // 讓狀態文字先顯示
  const title = state.title.trim() || "法規包";
  return buildEpub({ title, updated: catalog.updated, laws, tocDepth: state.toc });
}

async function generate() {
  if (!state.laws.length) return;
  const btn = $("genBtn");
  btn.disabled = true;
  try {
    const { filename: name, files, stats } = await buildBook();
    const bytes = await makeZip(files);
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/epub+zip" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setStatus(`完成：${name}（${stats.laws} 部、${stats.articles} 條、${(bytes.length / 1024).toFixed(0)} KB）`);
  } catch (e) {
    console.error(e);
    setStatus("產生失敗：" + e.message, true);
  } finally {
    btn.disabled = state.laws.length === 0;
  }
}

// ---------------------------------------------------------------- 預覽
const PREVIEW_PAGES = 3;
// 只在預覽中使用：模擬電子紙畫面，並停用連結（預覽只有前幾頁）
const PREVIEW_CSS = `html { background: #fff; }
body { padding: 14px 16px; font-family: serif; font-size: 15px; color: #000; }
a { pointer-events: none; }`;

function previewDoc(xhtml) {
  return xhtml
    .replace(/^<\?xml[^>]*\?>\s*/, "")
    .replace(/<link rel="stylesheet"[^>]*\/>/, `<style>${CSS}\n${PREVIEW_CSS}</style>`);
}

async function preview() {
  if (!state.laws.length) return;
  const btn = $("previewBtn");
  btn.disabled = true;
  try {
    const { files, stats } = await buildBook();
    const opf = files.find(([p]) => p === "OEBPS/content.opf")[1];
    const hrefs = Object.fromEntries([...opf.matchAll(/<item id="(f\d+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]));
    const spine = [...opf.matchAll(/<itemref idref="([^"]+)"/g)].map((m) => hrefs[m[1]]);
    const byPath = new Map(files);
    const pages = $("previewPages");
    pages.replaceChildren();
    spine.slice(0, PREVIEW_PAGES).forEach((href, i) => {
      const fig = document.createElement("figure");
      fig.className = "preview-page";
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "");
      frame.title = `第 ${i + 1} 頁`;
      frame.srcdoc = previewDoc(byPath.get("OEBPS/" + href));
      const cap = document.createElement("figcaption");
      cap.textContent = `第 ${i + 1} 頁`;
      fig.append(frame, cap);
      pages.append(fig);
    });
    $("previewInfo").textContent = `共 ${stats.pages.toLocaleString()} 頁（${stats.laws} 部、${stats.articles.toLocaleString()} 條），這裡顯示前 ${Math.min(PREVIEW_PAGES, spine.length)} 頁；實際字型與換頁依閱讀器而定。`;
    $("preview").hidden = false;
    $("overlay").hidden = false;
    $("previewClose").focus();
    setStatus("");
  } catch (e) {
    console.error(e);
    setStatus("預覽失敗：" + e.message, true);
  } finally {
    btn.disabled = state.laws.length === 0;
  }
}

function closePreview() {
  $("preview").hidden = true;
  $("overlay").hidden = true;
  $("previewPages").replaceChildren();
  $("previewBtn").focus();
}

async function share() {
  const url = `${location.origin}${location.pathname}#${encodeHash()}`;
  try {
    await navigator.clipboard.writeText(url);
    setStatus("已複製分享連結");
  } catch {
    prompt("複製這個連結：", url);
  }
}

// ---------------------------------------------------------------- 初始化
async function init() {
  const source = loadInitial();
  try {
    const res = await fetch("data/catalog.json");
    if (!res.ok) throw new Error(res.status);
    catalog = await res.json();
  } catch (e) {
    $("dataDate").textContent = "法規目錄載入失敗，請重新整理";
    $("dataDate").classList.add("error");
    return;
  }
  index = new LawIndex(catalog.laws);
  $("dataDate").textContent = `法規資料日期 ${catalog.updated}`;
  $("totalLaws").textContent = index.rows.length.toLocaleString();
  for (const el of document.querySelectorAll(".law-total")) el.textContent = index.rows.length.toLocaleString() + " ";

  const missing = state.laws.filter((l) => !index.byPcode.has(l.pcode));
  state.laws = state.laws.filter((l) => index.byPcode.has(l.pcode));
  if (missing.length) setStatus(`有 ${missing.length} 部法規已廢止或不存在，已自動移除`, true);
  else if (source === "shared") setStatus("已載入分享的法規包");
  save();
  render();
  $("addBtn").disabled = false;

  $("title").addEventListener("input", () => { state.title = $("title").value; $("filename").textContent = filename(); save(); });
  $("tocDepth").addEventListener("click", (e) => {
    const r = e.target.closest(".radio");
    if (!r) return;
    state.toc = +r.dataset.value; save(); render();
  });
  $("addBtn").addEventListener("click", openModal);
  $("overlay").addEventListener("click", () => { $("preview").hidden ? closeModal() : closePreview(); });
  $("searchInput").addEventListener("input", updateResults);
  $("searchInput").addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(active - 1); }
    else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); pick(active); }
  });
  $("genBtn").addEventListener("click", generate);
  $("shareBtn").addEventListener("click", share);
  $("previewBtn").addEventListener("click", preview);
  $("previewClose").addEventListener("click", closePreview);
  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Escape" && !$("preview").hidden) closePreview();
    else if (e.key === "Escape" && !$("modal").hidden) closeModal();
    else if (mod && (e.key === "b" || e.key === "B")) { e.preventDefault(); $("modal").hidden ? openModal() : closeModal(); }
    else if (mod && e.key === "Enter" && $("modal").hidden) { e.preventDefault(); generate(); }
  });
}

init();
