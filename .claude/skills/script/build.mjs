// Builds scripts/<slug>.html from scripts/data/<slug>.json and rebuilds scripts/index.html.
// Usage (from repo root): node .claude/skills/script/build.mjs
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const outDir = join(root, 'scripts');
const dataDir = join(outDir, 'data');
mkdirSync(dataDir, { recursive: true });

const template = readFileSync(join(here, 'template.html'), 'utf8');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeJson = obj => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const items = [];
for (const file of readdirSync(dataDir).filter(f => f.endsWith('.json')).sort()) {
  const d = JSON.parse(readFileSync(join(dataDir, file), 'utf8'));
  const problems = [];
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.slug || '')) problems.push('slug must be lowercase-english-with-dashes');
  if (d.slug && file !== d.slug + '.json') problems.push(`file name should be ${d.slug}.json`);
  for (const k of ['name', 'promo', 'price', 'caption', 'hashtags']) if (!d[k]) problems.push(`missing ${k}`);
  if (!Array.isArray(d.hooks) || d.hooks.length !== 10) problems.push('hooks must have 10 items');
  if (!Array.isArray(d.benefits) || d.benefits.length < 3 || d.benefits.length > 5) problems.push('benefits must have 3-5 items');
  if (!Array.isArray(d.ctas) || d.ctas.length !== 10) problems.push('ctas must have 10 items');
  if (problems.length) { console.error(`${file}: ${problems.join('; ')}`); process.exitCode = 1; continue; }

  const html = template
    .replace('__TITLE__', esc(`${d.name} · สคริปต์ TikTok`))
    .replace('/*__DATA__*/null', safeJson(d));
  writeFileSync(join(outDir, `${d.slug}.html`), html, 'utf8');
  items.push(d);
  console.log(`built scripts/${d.slug}.html`);
}

items.sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')) || a.name.localeCompare(b.name));
const list = items.map(d => `
    <a class="item" href="${esc(d.slug)}.html">
      <span class="n">${esc(d.name)}</span>
      ${d.nameTh ? `<span class="th">${esc(d.nameTh)}</span>` : ''}
      <span class="p"><b>${esc(d.price)} บาท</b> · ${esc(d.promo)}</span>
    </a>`).join('');

const index = `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0f1115">
<title>สคริปต์ TikTok · รวมสินค้า</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #0f1115; color: #f5f6f8; font-family: "Sarabun", "Noto Sans Thai", "Leelawadee UI", system-ui, sans-serif; font-size: 20px; line-height: 1.45; padding: 20px 16px 40px; }
  main { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 30px; margin: 4px 0 6px; }
  .sub { color: #9aa3b2; font-size: 16px; margin: 0 0 18px; }
  .item { display: block; text-decoration: none; color: inherit; background: #1a1d24; border: 1px solid #2a2f3a; border-left: 6px solid #ffd23f; border-radius: 16px; padding: 16px; margin-bottom: 12px; }
  .item:active { background: #222632; }
  .n { display: block; font-size: 22px; font-weight: 800; }
  .th { display: block; color: #9aa3b2; font-size: 16px; }
  .p { display: block; margin-top: 6px; font-size: 17px; color: #d7dbe2; }
  .p b { color: #ffd23f; font-size: 22px; }
  .empty { color: #9aa3b2; }
</style>
</head>
<body>
<main>
  <h1>สคริปต์ TikTok</h1>
  <p class="sub">ฮุก · สรรพคุณ · CTA สำหรับคลิปปักตะกร้า — ${items.length} สินค้า</p>${list || '\n  <p class="empty">ยังไม่มีสินค้า</p>'}
</main>
</body>
</html>
`;
writeFileSync(join(outDir, 'index.html'), index, 'utf8');
console.log(`built scripts/index.html (${items.length} products)`);
