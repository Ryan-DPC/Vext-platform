const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
// Usage: python3 generate_svgs.py (in an empty work dir), then node render_pngs.js <work dir>
// Outputs <id>.png (384px, transparent) and sheet.png (preview) into the work dir.
const DIR = path.resolve(process.argv[2] || '.');
const ids = JSON.parse(fs.readFileSync(path.join(DIR, 'ids.json')));
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 384, height: 384 }, deviceScaleFactor: 1 });
  for (const id of ids) {
    const svg = fs.readFileSync(path.join(DIR, `${id}.svg`), 'utf8').replace("width='256' height='256'", "width='384' height='384'");
    await p.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
    await p.locator('svg').screenshot({ path: path.join(DIR, `${id}.png`), omitBackground: true });
  }
  const sheet = await b.newPage({ viewport: { width: 1000, height: 800 } });
  await sheet.setContent(`<body style="background:#1e1928;display:grid;grid-template-columns:repeat(4,1fr);gap:16px;padding:16px">${ids.map(i=>`<img src="data:image/png;base64,${fs.readFileSync(path.join(DIR, `${i}.png`)).toString('base64')}" width=200>`).join('')}</body>`);
  await sheet.screenshot({ path: path.join(DIR, 'sheet.png'), fullPage: true });
  await b.close();
})();
