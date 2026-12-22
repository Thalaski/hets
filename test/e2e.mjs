// Spelar över riktig WebRTC i Chromium. Kör: npm run build && npm run e2e
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { autoplay } from './autoplay.mjs';
import { startRelay } from './relay.mjs';

const SHOTS = process.env.SHOTS;
const relay = startRelay(7777);
const html = readFileSync(new URL('../dist/index.html', import.meta.url));
const web = createServer((_, r) => r.setHeader('content-type', 'text/html').end(html)).listen(7778);
const base = 'http://localhost:7778/?relay=ws://localhost:7777';
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  channel: process.env.CHROME ? undefined : 'chrome',
  args: ['--disable-features=WebRtcHideLocalIpsWithMdns', '--no-proxy-server'],
});
const errors = [];
async function player(name, viewport, url) {
  const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  await p.goto(url);
  await p.fill('#name', name);
  return p;
}
const shot = (p, n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}.png` });
try {
  const a = await player('Anna', { width: 390, height: 780 }, base);
  await shot(a, 'home');
  await a.click('[data-go=host]');
  await a.waitForSelector('.invite strong');
  const code = await a.textContent('.invite strong');
  const b = await player('Björn', { width: 360, height: 640 }, `${base}#${code}`);
  await shot(b, 'join');
  await b.click('[data-go=join]');
  const c = await player('Cissi', { width: 1280, height: 800 }, base);
  await c.fill('#code', code.toLowerCase());
  await c.click('.join button');
  for (const p of [a, b, c]) await p.waitForFunction(() => document.querySelectorAll('.who').length === 3, null, { timeout: 40000 });
  console.log('✓ tre spelare hittade varandra med spelkod och länk');
  await shot(a, 'lobby');
  await shot(b, 'lobby-guest');

  await a.click('[data-cmd=start]');
  for (const p of [a, b, c]) await p.waitForSelector('.ask');
  await shot(b, 'setup');
  for (const p of [a, b, c]) await p.click('.ask [data-a=right]');
  for (const p of [a, b, c]) await p.waitForSelector('.screen.count', { state: 'detached', timeout: 8000 });
  await a.click('.slot.stock', { position: { x: 30, y: 30 } });
  await b.tap('.slot.stock', { position: { x: 20, y: 20 } });
  await a.waitForTimeout(400);
  assert.equal(await b.textContent('.slot.stock'), '24');
  console.log('✓ rundan startade och kort vändes');

  // B laddar om mitt i rundan och ska få tillbaka sina kort.
  const cards = (p) => p.$$eval('.card[data-key]:not(.inpile)', (e) => e.map((x) => x.dataset.key).sort());
  const before = await cards(b);
  await b.reload();
  await b.waitForSelector('.slot.stock', { timeout: 40000 });
  await b.waitForTimeout(500);
  assert.deepEqual(await cards(b), before);
  console.log('✓ gäst laddade om och fick tillbaka sina kort');

  // Värden laddar om. De andra ska hitta tillbaka utan att göra något.
  const mine = await cards(a);
  await a.reload();
  await a.waitForSelector('.slot.stock', { timeout: 10000 });
  await a.waitForTimeout(500);
  assert.deepEqual(await cards(a), mine);
  for (const p of [b, c]) await p.waitForFunction(() => !document.querySelector('.screen.over'), null, { timeout: 60000 });
  await a.waitForFunction(() => ![...document.querySelectorAll('.chip small')].some((x) => x.textContent === 'borta'), null, { timeout: 60000 });
  console.log('✓ värden laddade om och spelet fortsatte');

  for (const p of [a, b, c]) await autoplay(p);
  await a.waitForTimeout(6000);
  for (const [p, n] of [[a, 'play-a'], [b, 'play-b'], [c, 'play-c']]) await shot(p, n);
  await a.waitForSelector('.screen.shout', { timeout: 100000 });
  await a.waitForTimeout(400);
  await shot(a, 'shout');
  const tables = [];
  for (const p of [a, b, c]) {
    await p.waitForSelector('.score', { timeout: 10000 });
    tables.push(await p.textContent('.score ol'));
  }
  assert.equal(tables[0], tables[1]);
  assert.equal(tables[0], tables[2]);
  console.log('✓ hel runda spelad, alla ser samma ställning:', tables[0].replace(/\s+/g, ' '));
  await shot(a, 'score');
  assert.deepEqual(errors, []);
  console.log('✓ inga fel i konsolen');
} catch (e) {
  for (const [i, ctx] of browser.contexts().entries()) for (const p of ctx.pages()) await shot(p, `fail-${i}`);
  console.error(e, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  relay.close();
  web.close();
}
