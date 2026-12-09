// 用 Node 產生測試用 EPUB：node tests/build_sample.mjs 輸出.epub 書名 法規名稱...
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { buildEpub } from "../site/js/epub.js";
import { makeZip } from "../site/js/zip.js";

const [out, title, ...names] = process.argv.slice(2);
const dir = new URL("../dist/data/", import.meta.url);
const catalog = JSON.parse(readFileSync(new URL("catalog.json", dir)));
const laws = names.map((n) => {
  const row = catalog.laws.find((r) => r[1] === n);
  if (!row) throw new Error("找不到 " + n);
  return { data: JSON.parse(readFileSync(new URL(`laws/${row[0]}.json`, dir))), short: row[5] };
});
const { filename, files, stats } = buildEpub({ title, updated: catalog.updated, laws });
writeFileSync(out, await makeZip(files));
console.log(filename, stats);
