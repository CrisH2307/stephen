// Renders scene.html to PNG frames with the Chrome already on this Mac. Usage: node render.mjs <out-dir> [fps]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const out = process.argv[2], fps = Number(process.argv[3] || 30), length = 24;
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  await page.goto('file://' + fileURLToPath(new URL('scene.html', import.meta.url)) + '?t=0', { waitUntil: 'load' });
  for (let i = 0; i < length * fps; i++) {
    await page.evaluate((t) => renderAt(t), i / fps);
    await page.screenshot({ path: `${out}/f${String(i).padStart(4, '0')}.png`, clip: { x: 0, y: 0, width: 1280, height: 720 } });
  }
} finally { await browser.close(); }
