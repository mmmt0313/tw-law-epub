// 法規 EPUB 產生器（瀏覽器與 Node 共用，不依賴 DOM）
//
// buildEpub({ title, updated, laws: [{ data, short }] }) → { filename, files: [[path, string]] }
// data 是 data/laws/<pcode>.json 的內容。

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNITS = { 十: 10, 百: 100, 千: 1000 };

export function cn2int(s) {
  let total = 0, num = 0;
  for (const ch of s) {
    if (ch in CN_DIGITS) num = CN_DIGITS[ch];
    else if (ch in CN_UNITS) { total += (num || 1) * CN_UNITS[ch]; num = 0; }
    else return null;
  }
  return total + num;
}

const HEADING_RE = /^第\s*([一二三四五六七八九十百零〇]+)\s*(編|章|節|款|目)\s*(之\s*[一二三四五六七八九十]+)?\s*(.*)$/;
const HEADING_RANK = { 編: 0, 章: 1, 節: 2, 款: 3, 目: 4 };
const ARTNO_RE = /第\s*(\d+)(?:\s*-\s*(\d+))?\s*條/;
const BARE_ARTNO_RE = /^\s*(\d+)(?:-(\d+))?\s*$/;
// 條文內「第X條」「第X條之Y」的交互參照
const REF_RE = /第([一二三四五六七八九十百千零]+)條(?:之([一二三四五六七八九十]+))?/g;
// 參照前面緊接其他法規名稱（如「民事訴訟法第」）
const OTHER_LAW_RE = /[一-鿿]{1,20}(?:法|條例|通則|規則|辦法|細則|公約)$/;
// 兩個參照之間只有這些字時，後一個參照沿用前一個所指的法規（如「本法第五條、第六條」）
const CONTINUE_RE = new RegExp(
  "^(?:第[一二三四五六七八九十百千零]+(?:項|款|目)(?:之[一二三四五六七八九十]+)?" +
  "|[、及或至與和]|前段|後段|但書|各款|各項|本文|準用|所稱[^，。；：]{0,8}?)*$");
const ITEM_RE = /^\s*([一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|\([一二三四五六七八九十]+\))/;
const ROMAN = "ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ";

export const ATTRIBUTION = "資料來源：法務部全國法規資料庫（依政府資料開放授權條款第1版利用）。";
export const DISCLAIMER = "本電子書非官方版本，由程式自動轉換產生；條文以總統府公報、行政院公報刊登者為準。";

export function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function parseHeading(text) {
  const t = text.trim();
  const m = t.match(HEADING_RE);
  if (!m) return { rank: null, title: t.replace(/\s+/g, " "), short: t };
  const [, num, unit, zhi, rest] = m;
  const name = rest.trim().replace(/\s+/g, " ");
  const label = `第${num}${unit}${(zhi || "").replace(/\s/g, "")}`;
  return { rank: HEADING_RANK[unit], title: `${label} ${name}`.trim(), short: name || label };
}

function parseArtNo(no) {
  const m = (no || "").match(ARTNO_RE) || (no || "").match(BARE_ARTNO_RE);
  return m ? [parseInt(m[1], 10), parseInt(m[2] || "0", 10)] : null;
}

class Law {
  constructor(data, short, prefix) {
    this.data = data;
    this.pcode = data.p;
    this.name = data.n;
    this.short = short || data.n;
    this.prefix = prefix;
    this.articles = [];
    this.headings = [];
    this.top = [];
    this.groups = new Map(); // 十位組 → [Article]
    this.parse();
  }

  parse() {
    let pending = [];
    const stack = [];
    const seen = new Set();
    for (const [type, no, content] of this.data.a) {
      if (type === "C") {
        let { rank, title, short } = parseHeading(content || "");
        if (rank === null) rank = stack.length ? stack[stack.length - 1].rank + 1 : 0;
        const h = { idx: this.headings.length, rank, title, short, id: `h${this.headings.length}`,
                    file: null, first: null, last: null, depth: 0, children: [] };
        while (stack.length && stack[stack.length - 1].rank >= rank) stack.pop();
        h.depth = stack.length;
        (stack.length ? stack[stack.length - 1].children : this.top).push(h);
        stack.push(h);
        this.headings.push(h);
        pending.push(h);
        continue;
      }
      const n = parseArtNo(no);
      if (!n) continue;
      const [base, sub] = n;
      let id = `a${base}` + (sub ? `_${sub}` : "");
      while (seen.has(id)) id += "d";
      seen.add(id);
      const a = {
        base, sub, id, text: content || "",
        label: ARTNO_RE.test(no) ? `第${base}條` + (sub ? `之${sub}` : "") : `${base}` + (sub ? `-${sub}` : ""),
        headings: pending, crumb: [...stack],
      };
      a.deleted = ["（刪除）", "(刪除)", "刪除"].includes(a.text.trim());
      pending = [];
      for (const h of stack) { if (!h.first) h.first = a; h.last = a; }
      this.articles.push(a);
    }
    this.byKey = new Map();
    for (const a of this.articles) {
      const k = `${a.base}-${a.sub}`;
      if (!this.byKey.has(k)) this.byKey.set(k, a);
      const g = Math.floor((a.base - 1) / 10);
      if (!this.groups.has(g)) this.groups.set(g, []);
      this.groups.get(g).push(a);
    }
    this.groupKeys = [...this.groups.keys()].sort((x, y) => x - y);
  }

  fHome() { return `${this.prefix}_home.xhtml`; }
  fOutline() { return `${this.prefix}_outline.xhtml`; }
  fHundred(h) { return `${this.prefix}_c${h}.xhtml`; }
  fArticle(a) { return `${this.prefix}_${a.id}.xhtml`; }
  fGroup(g) { return this.fArticle(this.groups.get(g)[0]); }
  get useHundreds() { return this.groups.size > 20; }
  hundreds() { return [...new Set(this.groupKeys.map((g) => Math.floor(g / 10)))].sort((x, y) => x - y); }

  groupRange(g) {
    const lo = g * 10 + 1, hi = g * 10 + 10;
    const last = Math.max(...this.groups.get(g).map((a) => a.base));
    return `${lo}–${g === this.groupKeys[this.groupKeys.length - 1] ? Math.min(hi, last) : hi}`;
  }

  hundredRange(h) {
    const lo = h * 100 + 1, hi = h * 100 + 100;
    const hs = this.hundreds();
    let last = 0;
    for (const g of this.groupKeys) if (Math.floor(g / 10) === h)
      for (const a of this.groups.get(g)) last = Math.max(last, a.base);
    return `${lo}–${h === hs[hs.length - 1] ? Math.min(hi, last) : hi}`;
  }
}

export const CSS = `
body { margin: 0; padding: 0; line-height: 1.6; }
a { text-decoration: none; color: #000; }
a.ref { text-decoration: underline; }
table.nav { width: 100%; border-collapse: collapse; margin: 0 0 0.3em 0; }
table.nav td { border: 1px solid #000; text-align: center; padding: 0.35em 0.1em; font-size: 0.85em; }
table.nav td.cur { background: #000; }
table.nav td.cur a, table.nav td.cur span { color: #fff; font-weight: bold; }
table.nav td.off { color: #999; border-color: #999; }
table.grid { width: 100%; border-collapse: collapse; margin: 0.4em 0; }
table.grid td { border: 1px solid #000; text-align: center; padding: 0.55em 0.1em; }
table.grid td.empty { border: none; }
table.rows { width: 100%; border-collapse: collapse; margin: 0.4em 0; }
table.rows td { border-bottom: 1px solid #999; padding: 0.4em 0.2em; vertical-align: top; }
table.rows td.btn { border: 1px solid #000; text-align: center; width: 28%; white-space: nowrap; }
table.rows td.note { font-size: 0.8em; color: #333; }
.crumb { font-size: 0.75em; color: #333; margin: 0.2em 0 0.4em 0; }
h1 { font-size: 1.4em; text-align: center; margin: 0.6em 0 0.2em 0; }
h2 { font-size: 1.1em; margin: 0.8em 0 0.3em 0; }
.meta { font-size: 0.75em; text-align: center; color: #333; margin: 0 0 0.6em 0; }
.legal { font-size: 0.7em; color: #333; margin: 1.2em 0 0 0; border-top: 1px solid #999; padding-top: 0.4em; }
.hd { font-weight: bold; margin: 0.9em 0 0.3em 0; }
.hd0 { font-size: 1.15em; text-align: center; }
.hd1 { font-size: 1.05em; text-align: center; }
.hd2, .hd3, .hd4 { font-size: 1em; }
.art { margin: 0.7em 0 0.2em 0; padding-top: 0.3em; border-top: 1px solid #999; }
.no { font-weight: bold; }
.del { color: #777; }
p.p { margin: 0.15em 0; text-indent: 0; }
p.item { margin: 0.1em 0 0.1em 1.5em; text-indent: -1.5em; }
p.sub { margin: 0.1em 0 0.1em 3em; text-indent: -1.5em; }
.pn { font-size: 0.85em; color: #555; }
ul.ol { list-style: none; margin: 0; padding: 0; }
ul.ol li { margin: 0.25em 0; }
ul.ol li.d1 { margin-left: 1em; }
ul.ol li.d2 { margin-left: 2em; font-size: 0.95em; }
ul.ol li.d3 { margin-left: 3em; font-size: 0.9em; }
ul.ol li.d4 { margin-left: 4em; font-size: 0.9em; }
.rng { font-size: 0.75em; color: #555; }
`;

function page(title, body) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-TW" xml:lang="zh-TW">
<head><meta charset="utf-8"/><title>${esc(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>
`;
}

function navRow(cells) {
  return '<table class="nav"><tr>' + cells.map(([text, href, cls]) => {
    const c = cls ? ` class="${cls}"` : "";
    const inner = href ? `<a href="${href}">${esc(text)}</a>` : `<span>${esc(text)}</span>`;
    return `<td${c}>${inner}</td>`;
  }).join("") + "</tr></table>";
}

function grid(cells, cols) {
  let rows = "";
  for (let i = 0; i < cells.length; i += cols) {
    const chunk = cells.slice(i, i + cols);
    rows += "<tr>" + chunk.map(([t, h]) => `<td><a href="${h}">${esc(t)}</a></td>`).join("")
      + '<td class="empty"></td>'.repeat(cols - chunk.length) + "</tr>";
  }
  return `<table class="grid">${rows}</table>`;
}

function fmtDate(ymd) {
  return ymd && ymd.length === 8 ? `${parseInt(ymd.slice(0, 4), 10) - 1911}.${ymd.slice(4, 6)}.${ymd.slice(6)}` : "";
}

class Book {
  constructor({ title, updated, laws }) {
    this.title = title;
    this.updated = updated;
    this.laws = laws.map((l, i) => new Law(l.data, l.short, `L${i}`));
    this.multi = this.laws.length > 1;
    this.byPcode = new Map(this.laws.map((l) => [l.pcode, l]));
    this.byName = new Map(this.laws.map((l) => [l.name, l]));
    this.lawNames = [...this.byName.keys()].sort((a, b) => b.length - a.length);
    this.files = [];
  }

  fBookHome() { return this.multi ? "index.xhtml" : this.laws[0].fHome(); }

  lawRow(cur) {
    if (!this.multi) return "";
    const cells = this.laws.map((l) => [l.short, l.fHome(), l === cur ? "cur" : ""]);
    let out = "";
    for (let i = 0; i < cells.length; i += 6) out += navRow(cells.slice(i, i + 6));
    return out;
  }

  lawTools(law, cur) {
    const cells = [["首頁", law.fHome(), cur === "home" ? "cur" : ""]];
    if (law.headings.length) cells.push(["編章", law.fOutline(), cur === "outline" ? "cur" : ""]);
    return cells;
  }

  groupNav(law, g) {
    const keys = law.groupKeys, i = keys.indexOf(g);
    const prev = i > 0 ? keys[i - 1] : null, next = i + 1 < keys.length ? keys[i + 1] : null;
    const cells = this.lawTools(law);
    if (law.useHundreds) cells.push([law.hundredRange(Math.floor(g / 10)), law.fHundred(Math.floor(g / 10)), ""]);
    cells.push(prev !== null ? ["◀ " + law.groupRange(prev), law.fGroup(prev), ""] : ["◀", null, "off"]);
    cells.push(next !== null ? [law.groupRange(next) + " ▶", law.fGroup(next), ""] : ["▶", null, "off"]);
    return navRow(cells);
  }

  // ---------------------------------------------------------------- 交互參照
  // 命令（施行細則等）裡的「本法」指母法；法律（含施行法）裡的「本法」指自己
  parentOf(law) {
    if (law.data.lv !== 1 || !law.data.parent) return undefined;
    return this.byPcode.get(law.data.parent) || null;
  }

  resolvePrefix(law, before, prevEnd, prevLaw) {
    before = before.trimEnd().replace(/[（(]以下簡稱(本法|本細則)[）)]$/, "$1");
    before = before.replace(/(本法|本細則)[及或]?準用$/, "$1");
    for (const name of this.lawNames) if (before.endsWith(name)) return this.byName.get(name);
    if (/(本細則|本辦法|本規則)$/.test(before)) return law;
    if (before.endsWith("本法")) {
      const p = this.parentOf(law);
      return p === undefined ? law : p; // 施行細則的「本法」是母法；母法不在書裡時不連結
    }
    if (before.endsWith("同法")) return prevLaw;
    if (OTHER_LAW_RE.test(before)) return null;
    if (prevEnd !== null && CONTINUE_RE.test(before.slice(prevEnd))) return prevLaw;
    return law;
  }

  linkRefs(law, s) {
    let out = "", pos = 0, prevEnd = null, prevLaw = law;
    for (const m of s.matchAll(REF_RE)) {
      const base = cn2int(m[1]), sub = m[2] ? cn2int(m[2]) : 0;
      if (base === null || sub === null) continue;
      const refLaw = this.resolvePrefix(law, s.slice(0, m.index), prevEnd, prevLaw);
      prevEnd = m.index + m[0].length;
      prevLaw = refLaw;
      const target = refLaw ? refLaw.byKey.get(`${base}-${sub}`) : null;
      if (!target) continue;
      out += esc(s.slice(pos, m.index)) + `<a class="ref" href="${refLaw.fArticle(target)}">${esc(m[0])}</a>`;
      pos = prevEnd;
    }
    return out + esc(s.slice(pos));
  }

  renderText(law, text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const number = lines.filter((l) => !ITEM_RE.test(l)).length > 1;
    let out = "", pn = 0;
    for (const ln of lines) {
      const m = ln.match(ITEM_RE);
      const body = this.linkRefs(law, ln.trim());
      if (m) out += `<p class="${/^[（(]/.test(m[1]) ? "sub" : "item"}">${body}</p>`;
      else {
        pn += 1;
        const mark = number ? `<span class="pn">${pn <= ROMAN.length ? ROMAN[pn - 1] : pn}</span> ` : "";
        out += `<p class="p">${mark}${body}</p>`;
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- 頁面
  crumbText(law, a) {
    const crumb = a.crumb.filter((h) => !a.headings.includes(h)).map((h) => h.title).join(" › ");
    return `${law.short}　${a.label}` + (crumb ? `　｜　${crumb}` : "");
  }

  buildArticle(law, a) {
    const g = Math.floor((a.base - 1) / 10);
    // 導覽列只放在每條的開頭；條文超過一頁時，後面的頁面自然不會有導覽列
    const parts = [this.lawRow(law), this.groupNav(law, g), `<div class="crumb">${esc(this.crumbText(law, a))}</div>`];
    for (const h of a.headings) {
      parts.push(`<div class="hd hd${Math.min(h.rank, 4)}" id="${h.id}">${esc(h.title)}</div>`);
      h.file = law.fArticle(a);
    }
    parts.push(`<div class="art${a.deleted ? " del" : ""}" id="${a.id}"><span class="no">${esc(a.label)}</span>`
      + `${this.renderText(law, a.text)}</div>`);
    return [law.fArticle(a), page(`${law.name} ${a.label}`, parts.join("\n"))];
  }

  legal() {
    return `<div class="legal">${esc(ATTRIBUTION)}<br/>${esc(DISCLAIMER)}</div>`;
  }

  groupRows(law, keys) {
    const rows = keys.map((g) => {
      const note = law.groups.get(g).flatMap((a) => a.headings.map((h) => h.short)).join("、");
      return `<tr><td class="btn"><a href="${law.fGroup(g)}">${law.groupRange(g)}</a></td><td class="note">${esc(note)}</td></tr>`;
    });
    return `<table class="rows">${rows.join("")}</table>`;
  }

  buildLawHome(law) {
    const parts = [this.lawRow(law), navRow(this.lawTools(law, "home")), `<h1>${esc(law.name)}</h1>`];
    const meta = [];
    if (fmtDate(law.data.m)) meta.push(`最後異動 ${fmtDate(law.data.m)}`);
    meta.push(`資料日期 ${this.updated}`);
    parts.push(`<div class="meta">${meta.join("　")}</div>`);
    const tops = law.top.filter((h) => h.file);
    if (tops.length && tops.length <= 12) {
      const cols = tops.length % 3 === 0 || tops.length > 4 ? 3 : tops.length;
      parts.push("<h2>編章</h2>" + grid(tops.map((h) => [h.short, `${h.file}#${h.id}`]), cols));
    }
    if (law.articles.length) {
      parts.push("<h2>條號</h2>");
      parts.push(law.useHundreds
        ? grid(law.hundreds().map((h) => [law.hundredRange(h), law.fHundred(h)]), 3)
        : this.groupRows(law, law.groupKeys));
    } else {
      parts.push('<div class="meta">本法規沒有條文內容（可能只有附件或表格），請至全國法規資料庫查閱。</div>');
    }
    const note = (law.data.note || "").trim();
    if (note) {
      parts.push('<h2>施行說明</h2><div class="crumb">'
        + note.split(/\r?\n(?=\d+\.)/).map((x) => esc(x.replace(/\s*\r?\n\s*/g, "").trim())).join("<br/>") + "</div>");
    }
    if (!this.multi) parts.push(this.legal());
    return [law.fHome(), page(law.name, parts.join("\n"))];
  }

  buildHundred(law, h) {
    const hs = law.hundreds(), i = hs.indexOf(h);
    const cells = this.lawTools(law);
    cells.push(i > 0 ? ["◀ " + law.hundredRange(hs[i - 1]), law.fHundred(hs[i - 1]), ""] : ["◀", null, "off"]);
    cells.push(i + 1 < hs.length ? [law.hundredRange(hs[i + 1]) + " ▶", law.fHundred(hs[i + 1]), ""] : ["▶", null, "off"]);
    const parts = [this.lawRow(law), navRow(cells), `<h1>${esc(law.short)}　第${law.hundredRange(h)}條</h1>`,
      this.groupRows(law, law.groupKeys.filter((g) => Math.floor(g / 10) === h))];
    return [law.fHundred(h), page(`${law.name} ${law.hundredRange(h)}`, parts.join("\n"))];
  }

  buildOutline(law) {
    const parts = [this.lawRow(law), navRow(this.lawTools(law, "outline")), `<h1>${esc(law.short)}　編章</h1>`, '<ul class="ol">'];
    for (const h of law.headings) {
      if (!h.file) continue;
      const rng = h.first ? (h.first === h.last ? h.first.label : `${h.first.label}～${h.last.label}`) : "";
      parts.push(`<li class="d${Math.min(h.depth, 4)}"><a href="${h.file}#${h.id}">${esc(h.title)}</a> <span class="rng">${esc(rng)}</span></li>`);
    }
    parts.push("</ul>");
    return [law.fOutline(), page(`${law.name} 編章`, parts.join("\n"))];
  }

  buildBookHome() {
    const rows = this.laws.map((l) => `<tr><td class="btn"><a href="${l.fHome()}">${esc(l.short)}</a></td>`
      + `<td class="note">${esc(l.name)}（${l.articles.length} 條）</td></tr>`);
    const parts = [`<h1>${esc(this.title)}</h1>`, `<div class="meta">資料日期 ${this.updated}</div>`,
      `<table class="rows">${rows.join("")}</table>`, this.legal()];
    return ["index.xhtml", page(this.title, parts.join("\n"))];
  }

  build() {
    const files = [];
    if (this.multi) files.push(null); // 書的首頁最後才產生，先佔位
    for (const law of this.laws) {
      // 先產生條文頁（決定每個標題所在的檔案），再產生索引頁
      const articles = law.articles.map((a) => this.buildArticle(law, a));
      files.push(this.buildLawHome(law));
      if (law.headings.length) files.push(this.buildOutline(law));
      if (law.useHundreds) for (const h of law.hundreds()) files.push(this.buildHundred(law, h));
      files.push(...articles);
    }
    if (this.multi) files[0] = this.buildBookHome();
    return files;
  }

  // Kindle「目錄」選單：[標題, href, 子項目]
  tocTree(depth) {
    const headingItems = (hs, d) => hs.filter((h) => h.file).map((h) =>
      [h.title, `${h.file}#${h.id}`, d + 1 < depth ? headingItems(h.children, d + 1) : []]);
    const lawItems = (law, d) => law.top.some((h) => h.file)
      ? headingItems(law.top, d)
      : law.groupKeys.map((g) => [`第${law.groupRange(g)}條`, law.fGroup(g), []]);
    if (!this.multi) {
      const law = this.laws[0];
      return [["首頁", law.fHome(), []], ...lawItems(law, 0)];
    }
    return [["首頁", "index.xhtml", []],
      ...this.laws.map((law) => [law.name, law.fHome(), depth > 1 ? lawItems(law, 1) : []])];
  }
}

function navXhtml(title, tree, start) {
  const ol = (items) => "<ol>" + items.map(([t, h, kids]) =>
    `<li><a href="${h}">${esc(t)}</a>${kids.length ? ol(kids) : ""}</li>`).join("") + "</ol>";
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-TW" xml:lang="zh-TW">
<head><meta charset="utf-8"/><title>${esc(title)}</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>目錄</h1>${ol(tree)}</nav>
<nav epub:type="landmarks" hidden=""><ol>
<li><a epub:type="bodymatter" href="${start}">首頁</a></li>
</ol></nav>
</body>
</html>
`;
}

function ncx(title, uid, tree) {
  let n = 0;
  const points = (items) => items.map(([t, h, kids]) => {
    n += 1;
    const id = n;
    return `<navPoint id="np${id}" playOrder="${id}"><navLabel><text>${esc(t)}</text></navLabel>`
      + `<content src="${h}"/>${points(kids)}</navPoint>`;
  }).join("");
  const body = points(tree);
  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${uid}"/></head>
<docTitle><text>${esc(title)}</text></docTitle>
<navMap>${body}</navMap>
</ncx>
`;
}

// 由內容決定的 UUID（同一個法規包每次產生都相同）
function stableUuid(text) {
  let h1 = 0x811c9dc5, h2 = 0x01000193, h3 = 0x12345678, h4 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822507);
    h3 = Math.imul(h3 ^ c, 3266489909); h4 = Math.imul(h4 ^ c, 668265263);
  }
  const hex = [h1, h2, h3, h4].map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function safeFilename(s) {
  return s.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "") || "法規包";
}

export function buildEpub({ title, updated, laws, tocDepth = 3, now = new Date() }) {
  const book = new Book({ title, updated, laws });
  const pages = book.build();
  const uid = "urn:uuid:" + stableUuid(title + "|" + laws.map((l) => l.data.p).join(","));
  const tree = book.tocTree(tocDepth);
  const start = book.fBookHome();
  const modified = now.toISOString().replace(/\.\d+Z$/, "Z");
  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
    ...pages.map(([name], i) => `<item id="f${i}" href="${name}" media-type="application/xhtml+xml"/>`),
  ];
  const spine = pages.map((_, i) => `<itemref idref="f${i}"/>`);
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="zh-TW">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">${uid}</dc:identifier>
<dc:title>${esc(title)}</dc:title>
<dc:creator>全國法規資料庫（非官方版）</dc:creator>
<dc:language>zh-TW</dc:language>
<dc:date>${updated.replace(/\//g, "-")}</dc:date>
<dc:source>https://law.moj.gov.tw/</dc:source>
<dc:rights>${esc(ATTRIBUTION)}</dc:rights>
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
${manifest.join("\n")}
</manifest>
<spine toc="ncx">
${spine.join("\n")}
</spine>
<guide><reference type="text" title="首頁" href="${start}"/></guide>
</package>
`;
  const container = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`;
  const files = [
    ["mimetype", "application/epub+zip"],
    ["META-INF/container.xml", container],
    ["OEBPS/content.opf", opf],
    ["OEBPS/nav.xhtml", navXhtml(title, tree, start)],
    ["OEBPS/toc.ncx", ncx(title, uid, tree)],
    ["OEBPS/style.css", CSS],
    ...pages.map(([name, content]) => ["OEBPS/" + name, content]),
  ];
  const stamp = updated.replace(/\//g, "");
  return {
    filename: `${safeFilename(title)}_${stamp}.epub`,
    files,
    stats: { laws: book.laws.length, articles: book.laws.reduce((s, l) => s + l.articles.length, 0), pages: pages.length },
  };
}
