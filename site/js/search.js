// 法規名稱模糊搜尋（在瀏覽器內執行）
// catalog 列：[pcode, 名稱, 位階(0 法律 / 1 命令), 異動日期, 條數, 預設簡稱, 別名[], 母法 pcode]

export class LawIndex {
  constructor(rows) {
    this.rows = rows.map((r) => ({
      pcode: r[0], name: r[1], level: r[2], modified: r[3], articles: r[4],
      short: r[5], aliases: r[6] || [], parent: r[7] || "",
    }));
    this.byPcode = new Map(this.rows.map((r) => [r.pcode, r]));
    this.children = new Map();
    for (const r of this.rows) {
      if (!r.parent) continue;
      if (!this.children.has(r.parent)) this.children.set(r.parent, []);
      this.children.get(r.parent).push(r);
    }
  }

  // 跳字比對：q 的每個字依序出現在 name 裡。回傳分數（越緊湊越高），不符合回傳 -1
  static subsequence(name, q) {
    let pos = -1, gaps = 0;
    for (const ch of q) {
      const i = name.indexOf(ch, pos + 1);
      if (i < 0) return -1;
      if (pos >= 0) gaps += i - pos - 1;
      pos = i;
    }
    return Math.max(0, 300 - gaps * 10);
  }

  score(r, q) {
    const keys = [r.short, ...r.aliases];
    let s = -1;
    if (keys.includes(q)) s = 1000;
    else if (r.name === q) s = 950;
    else if (r.name.startsWith(q)) s = 800;
    else if (keys.some((k) => k.startsWith(q))) s = 700;
    else {
      const i = r.name.indexOf(q);
      if (i >= 0) s = 600 - Math.min(i, 50);
      else if (q.length > 1) s = LawIndex.subsequence(r.name, q);
    }
    if (s < 0) return -1;
    // 同分時：法律優先、名稱短的優先
    return s + (r.level === 0 ? 60 : 0) - Math.min(r.name.length, 40);
  }

  search(query, limit = 50) {
    const q = query.replace(/\s+/g, "");
    if (!q) return [];
    const hits = [];
    for (const r of this.rows) {
      const s = this.score(r, q);
      if (s >= 0) hits.push([s, r]);
    }
    hits.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name, "zh-Hant"));
    return hits.slice(0, limit).map((h) => h[1]);
  }
}
