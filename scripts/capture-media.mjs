// Captures README screenshots and the social preview image from the built game.
// Usage: npm run build && node scripts/capture-media.mjs
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 4176;
const BASE = `http://127.0.0.1:${PORT}/`;

function startServer() {
  const child = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stdout.on('data', () => {});
  child.stderr.on('data', (d) => process.stderr.write(d));
  return child;
}

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(BASE);
      if (res.ok) return;
    } catch {
      // Server is still starting.
    }
    await sleep(250);
  }
  throw new Error('Preview server did not start.');
}

async function main() {
  const { chromium } = await import('playwright');
  mkdirSync('docs', { recursive: true });
  mkdirSync('public', { recursive: true });

  const server = startServer();
  let browser;
  try {
    await waitForServer();
    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--no-sandbox',
      ],
    });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof window.__dg === 'object', null, { timeout: 30000 });
    await page.waitForTimeout(1200);
    if (await page.evaluate(() => window.__dg.briefingOpen)) {
      await page.click('#briefing-start');
      await page.waitForFunction(() => !window.__dg.briefingOpen, null, { timeout: 15000 });
    }
    await page.waitForTimeout(2600);
    await page.screenshot({ path: 'docs/screenshot-overview.png' });
    console.log('saved docs/screenshot-overview.png');

    // First-person pistol capture in action.
    await page.evaluate(() => {
      window.__dg.holdAI = true;
      window.__dg.newGameWithFen('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__dg.debugMove('e4', 'd5'));
    await page.waitForFunction(() => window.__dg.state === 'fps' && window.__dg.fps && window.__dg.fps.phase === 'active', null, { timeout: 30000 });
    await page.evaluate(() => {
      // Keep the timer full while the slow software renderer takes the shot.
      if (window.__dg.fps) window.__dg.fps.activeStart = performance.now();
    });
    await page.waitForTimeout(900);
    await page.evaluate(() => {
      if (window.__dg.fps) window.__dg.fps.activeStart = performance.now();
    });
    await page.screenshot({ path: 'docs/screenshot-fps.png' });
    console.log('saved docs/screenshot-fps.png');
    await ctx.close();

    // Social preview image (1200 x 630).
    const sctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    const sp = await sctx.newPage();
    await sp.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sp.waitForFunction(() => typeof window.__dg === 'object', null, { timeout: 30000 });
    await sp.waitForTimeout(800);
    if (await sp.evaluate(() => window.__dg.briefingOpen)) {
      await sp.click('#briefing-start');
      await sp.waitForFunction(() => !window.__dg.briefingOpen, null, { timeout: 15000 });
    }
    await sp.waitForTimeout(2600);
    await sp.screenshot({ path: 'public/social-preview.png' });
    console.log('saved public/social-preview.png');
    await sctx.close();
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill();
  }
}

main().catch((err) => {
  console.error('MEDIA CAPTURE FAILED:', err && err.message ? err.message : err);
  process.exit(1);
});
