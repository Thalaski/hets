// För ett helt protokoll i Chromium. Kör: npm run test:protokoll
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const SHOTS = process.env.SHOTS;
const root = new URL('../public/protokoll/', import.meta.url);
const web = createServer((q, r) => {
  const f = q.url === '/' ? 'index.html' : q.url.slice(1);
  try { r.setHeader('content-type', f.endsWith('html') ? 'text/html' : 'font/woff2').end(readFileSync(new URL(f, root))); }
  catch { r.writeHead(404).end(); }
}).listen(7779);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  channel: process.env.CHROME ? undefined : 'chrome',
  args: ['--no-proxy-server'],
});
const errors = [];
const p = await (await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, deviceScaleFactor: 2 })).newPage();
p.on('pageerror', (e) => errors.push(e.message));
const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}.png` });
const a = (x) => p.click(`[data-a=${x}]`);
const h1 = () => p.textContent('h1');
const totalt = () => p.$$eval('thead .n', (e) => e.map((x) => x.textContent));
const ryms = async () => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sidan är för bred');
/** kort och tiokort per spelare i ordning, hets = spelarens plats eller null för död omgång. */
async function omgang(hets, tal) {
  await a('ny');
  if (hets === null) await a('dod');
  else {
    await p.click(`.sp:nth-child(${hets + 1}) .h`);
    for (const [i, [k, t]] of tal.entries()) {
      await p.fill(`.sp:nth-child(${i + 1}) input[id^=k]`, String(k));
      if (i !== hets) await p.fill(`.sp:nth-child(${i + 1}) input[id^=t]`, String(t));
    }
  }
  await a('spara');
}
async function starta(namn) {
  for (const [i, n] of namn.entries()) {
    if (i > 1) await a('till');
    await p.fill(`.lag:nth-child(${i + 1}) input`, n);
  }
  await a('klar');
}
try {
  await p.goto('http://localhost:7779/');
  await shot('p-start');
  await a('klar');
  assert.match(await p.textContent('#fel'), /minst två/);
  await starta(['Anna', 'Björn', '<b>Cissi']);
  assert.equal(await h1(), 'Dags att spela');

  // Ofullständig omgång sparas inte, och ett utkast klarar omladdning.
  await a('ny');
  await a('spara');
  assert.match(await p.textContent('#fel'), /hetsade/);
  await p.click('.sp:nth-child(1) .h');
  await p.fill('.sp:nth-child(1) input[id^=k]', '18');
  await a('spara');
  assert.match(await p.textContent('#fel'), /Björn/);
  await p.reload();
  assert.equal(await p.inputValue('.sp:nth-child(1) input[id^=k]'), '18');
  await p.fill('.sp:nth-child(2) input[id^=k]', '5');
  await p.fill('.sp:nth-child(2) input[id^=t]', '6');
  await p.click('.sp:nth-child(2) .tva > div:last-child [data-d="1"]');
  assert.equal(await p.textContent('.sp:nth-child(2) .n'), '−9');
  await p.fill('.sp:nth-child(3) input[id^=k]', '11');
  await p.fill('.sp:nth-child(3) input[id^=t]', '3');
  await shot('p-omgang');
  await ryms();
  await a('spara');
  assert.deepEqual(await totalt(), ['18', '−9', '5']);
  assert.equal(await p.textContent('td.hets small'), 'Hets, 18');

  await omgang(null);
  assert.deepEqual(await totalt(), ['18', '−9', '5']);
  await omgang(2, [[12, 2], [14, 1], [21, 0]]);
  assert.deepEqual(await totalt(), ['26', '3', '26']);
  assert.equal(await h1(), 'Lika mellan Anna och <b>Cissi');
  await shot('p-protokoll');
  await ryms();

  // Ändra, ta bort och ångra.
  await p.click('tbody tr:nth-child(3) button');
  await p.fill('.sp:nth-child(2) input[id^=k]', '20');
  await a('spara');
  assert.deepEqual(await totalt(), ['26', '9', '26']);
  await p.click('tbody tr:nth-child(1) button');
  await a('radera');
  assert.deepEqual(await totalt(), ['8', '18', '21']);
  await a('angra');
  assert.deepEqual(await totalt(), ['26', '9', '26']);

  // Lika poäng och lika många hets över målet ger omspel mellan just dem.
  await a('installningar');
  await p.click('[data-n="50"]');
  await a('klar');
  await omgang(1, [[24, 0], [10, 0], [24, 0]]);
  assert.equal(await h1(), 'Omspel mellan Anna och <b>Cissi');
  await a('ny');
  assert.equal(await p.locator('.sp').count(), 2);
  await a('avbryt');
  await omgang(0, [[10, 0], [15, 2]]);
  assert.deepEqual(await totalt(), ['60', '19', '61']);
  assert.equal(await h1(), '<b>Cissi vinner!');
  await shot('p-vinst');

  // Flest hets avgör när poängen är lika.
  await a('igen');
  await omgang(0, [[50, 0], [1, 0], [50, 0]]);
  assert.equal(await h1(), 'Anna vinner!');

  // Åtta spelare: tabellen rullar i sidled, inte sidan.
  await a('matcher');
  await a('nymatch');
  await starta(['Alexandra', 'Bo', 'Cecilia', 'David', 'Eva', 'Fredrik', 'Gun', 'Hans']);
  await omgang(3, Array.from({ length: 8 }, (_, i) => [10 + i, 2]));
  await ryms();
  await shot('p-atta');
  await a('matcher');
  assert.equal(await p.locator('.matcher li').count(), 3);
  await shot('p-matcher');
  await a('visa');
  await p.setViewportSize({ width: 1100, height: 760 });
  await shot('p-bred');
  assert.deepEqual(errors, []);
  console.log('✓ protokollet räknar, sparar, ändrar, ångrar och avgör rätt');
} catch (e) {
  await shot('p-fel');
  console.error(e, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  web.close();
}
