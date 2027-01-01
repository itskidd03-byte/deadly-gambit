// Smoke test for Deadly Gambit. It loads the built game in headless Chromium and
// checks the main flows: briefing, undo, first-person capture, side/difficulty/theme,
// saved game, sound setting, offline play and touch controls.
//
// Usage: npm run build && npm run smoke
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 4173;
const BASE = `http://127.0.0.1:${PORT}/`;

function startServer() {
  const bin = 'node_modules/vite/bin/vite.js';
  const child = spawn(process.execPath, [bin, 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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

function assert(cond, message) {
  if (!cond) throw new Error('Check failed: ' + message);
}

async function main() {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error('Playwright is not installed. Run npm install first.');
  }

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

    // ---------------------------------------------------------------- desktop
    const ctx = await browser.newContext({ viewport: { width: 960, height: 600 } });
    const page = await ctx.newPage();
    globalThis.__dbgPage = page;
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('ERR_INTERNET_DISCONNECTED')) errors.push('console: ' + m.text());
    });

    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 240000 });
    await page.waitForFunction(() => typeof window.__dg === 'object', null, { timeout: 240000, polling: 100 });
    await page.waitForTimeout(1500);

    // 1. First visit shows the briefing.
    const brief = await page.evaluate(() => ({
      open: window.__dg.briefingOpen,
      visible: !document.getElementById('briefing').classList.contains('hidden'),
      title: document.title,
    }));
    assert(brief.open && brief.visible, 'Briefing shows on first visit');
    assert(brief.title.includes('Deadly Gambit'), 'Page title is set');

    await page.click('#briefing-start', { timeout: 240000, polling: 100 });
    await page.waitForFunction(() => !window.__dg.briefingOpen && window.__dg.pieceRoots.size === 32, null, { timeout: 240000, polling: 100 });
    console.log('ok - briefing and new battle');

    // 2. Move, let the CPU reply, then undo both moves.
    await page.evaluate(() => window.__dg.debugMove('e2', 'e4'));
    await page.waitForFunction(
      () => window.__dg.chess.history().length >= 2 && window.__dg.chess.turn() === 'w' && !window.__dg.busy,
      null,
      { timeout: 240000, polling: 100 },
    );
    assert(await page.evaluate(() => window.__dg.canUndo), 'Undo is available after the CPU reply');
    await page.click('#undo-btn', { timeout: 240000, polling: 100 });
    await page.waitForFunction(() => window.__dg.chess.history().length === 0 && !window.__dg.busy, null, { timeout: 240000, polling: 100 });
    const undone = await page.evaluate(() => ({
      fen: window.__dg.chess.fen(),
      pieces: window.__dg.pieceRoots.size,
      canUndo: window.__dg.canUndo,
      disabled: document.getElementById('undo-btn').disabled,
    }));
    assert(undone.fen.startsWith('rnbqkbnr/pppppppp/'), 'Undo puts the pieces back on their start squares');
    assert(undone.pieces === 32 && !undone.canUndo && undone.disabled, 'Undo resets the board and disables itself');
    console.log('ok - undo');

    // 3. First-person pistol capture, then the attacker runs onto d5.
    await page.evaluate(() => {
      window.__dg.holdAI = false;
      window.__dg.newGameWithFen('rnb1kbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
    });
    await page.waitForFunction(() => !window.__dg.busy, null, { timeout: 240000, polling: 100 });
    await page.evaluate(() => window.__dg.debugMove('e4', 'd5'));
    await page.waitForFunction(() => window.__dg.state === 'fps' && window.__dg.fps && window.__dg.fps.phase === 'active', null, { timeout: 240000, polling: 100 });
    const fpsInfo = await page.evaluate(() => {
      window.__dg.fps.readyAt = 0;
      window.__dg.fps.activeStart = performance.now();
      return { mode: window.__dg.fps.mode, weapon: window.__dg.fps.weapon.name, undoDisabled: document.getElementById('undo-btn').disabled };
    });
    assert(fpsInfo.mode === 'player' && fpsInfo.undoDisabled, 'Capture opens in player first-person mode');
    await page.mouse.move(480, 300);
    await page.evaluate(() => {
      const f = window.__dg.fps;
      f.readyAt = 0;
      f.activeStart = performance.now();
      f.nextShotAt = 0;
      f.yaw = 0;
      f.pitch = 0;
      f.aimNdc.set(0, 0);
    });
    console.log('.. fps active, clicking');
    await page.mouse.click(480, 300);
    console.log('.. clicked');
    await page.waitForFunction(() => window.__dg.stats.hits >= 1, null, { timeout: 240000, polling: 100 });
    await page.waitForFunction(
      () => {
        const root = window.__dg.pieceRoots.get('d5');
        return window.__dg.state === 'overview' && !window.__dg.busy && window.__dg.chess.history().includes('exd5') && root && root.visible && !window.__dg.pieceRoots.get('e4');
      },
      null,
      { timeout: 240000, polling: 100 },
    );
    const cap = await page.evaluate(() => {
      const root = window.__dg.pieceRoots.get('d5');
      return { stats: window.__dg.stats, pieces: window.__dg.pieceRoots.size, pos: root ? [Number(root.position.x.toFixed(2)), Number(root.position.z.toFixed(2))] : null };
    });
    assert(cap.stats.shots === 1 && cap.stats.hits === 1 && cap.stats.kills === 1, 'One shot, one hit, one kill');
    assert(cap.pieces === 30 && cap.pos && cap.pos[0] === -0.5 && cap.pos[1] === -0.5, 'Attacker finishes on the captured square');
    console.log('ok - first-person capture and auto-run');
    await page.evaluate(() => { window.__dg.holdAI = false; });

    // 4. Choose Crimson, Easy and Night Ops in the briefing.
    await page.click('#help-btn', { timeout: 240000, polling: 100 });
    await page.waitForFunction(() => window.__dg.briefingOpen, null, { timeout: 240000, polling: 100 });
    await page.click('#opt-side button[data-side="b"]');
    await page.click('#opt-difficulty button[data-difficulty="easy"]');
    await page.click('#opt-theme button[data-theme="night"]');
    await page.click('#briefing-start');
    await page.waitForFunction(
      () => window.__dg.playerColor === 'b' && window.__dg.chess.history().length >= 1 && window.__dg.chess.turn() === 'b' && !window.__dg.busy,
      null,
      { timeout: 240000, polling: 100 },
    );
    const setup = await page.evaluate(() => ({
      settings: window.__dg.settings,
      theme: window.__dg.theme,
      ai: window.__dg.aiColor,
      ivoryTag: document.getElementById('ivory-you-tag').textContent,
      crimsonTag: document.getElementById('crimson-you-tag').textContent,
      undoDisabled: document.getElementById('undo-btn').disabled,
      opening: window.__dg.chess.history()[0],
    }));
    assert(setup.settings.side === 'b' && setup.ai === 'w' && setup.theme === 'night', 'Side, difficulty and theme apply');
    assert(setup.ivoryTag === 'CPU' && setup.crimsonTag === 'YOU', 'Panels swap for Crimson');
    assert(setup.undoDisabled, 'Undo is off before the player has moved');
    assert(setup.opening, 'CPU (Ivory) opens the game');
    console.log('ok - side choice, difficulty and battlefield theme');

    // Player (Crimson) moves, CPU answers, then undo works for Black too.
    const openingLen = await page.evaluate(() => window.__dg.chess.history().length);
    const playerMove = await page.evaluate(() => {
      const moves = window.__dg.chess.moves({ verbose: true });
      const m = moves.find((x) => !x.captured && !x.promotion && x.piece !== 'k') || moves[0];
      window.__dg.debugMove(m.from, m.to);
      return { from: m.from, to: m.to, san: m.san };
    });
    await page.waitForFunction(
      (startLen) => window.__dg.chess.history().length >= startLen + 2 && window.__dg.chess.turn() === 'b' && !window.__dg.busy,
      openingLen,
      { timeout: 240000, polling: 100 },
    );
    const lenBeforeUndo = await page.evaluate(() => window.__dg.chess.history().length);
    assert(lenBeforeUndo >= openingLen + 2 && playerMove.from, 'Black move and reply were played');
    await page.click('#undo-btn', { timeout: 240000, polling: 100 });
    await page.waitForFunction(
      (before) => window.__dg.chess.history().length === before - 2 && window.__dg.chess.turn() === 'b' && !window.__dg.busy,
      lenBeforeUndo,
      { timeout: 240000, polling: 100 },
    );
    const blackUndo = await page.evaluate(() => ({ history: window.__dg.chess.history(), turn: window.__dg.chess.turn(), player: window.__dg.playerColor }));
    assert(blackUndo.history.length === openingLen && blackUndo.turn === 'b', 'Undo works for Crimson: keeps the CPU opening move');
    console.log('ok - Crimson move and undo');

    // 5. Sound setting and saved battle survive a reload.
    await page.click('#sound-btn');
    const muted = await page.evaluate(() => ({
      label: document.getElementById('sound-label').textContent,
      stored: localStorage.getItem('dg-muted'),
      cls: document.getElementById('sound-btn').classList.contains('muted'),
    }));
    assert(muted.label === 'SOUND OFF' && muted.stored === '1' && muted.cls, 'Mute setting is saved');
    const beforeReload = await page.evaluate(() => ({
      history: window.__dg.chess.history(),
      stats: window.__dg.stats,
      settings: window.__dg.settings,
    }));
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 240000 });
    await page.waitForFunction(() => typeof window.__dg === 'object' && window.__dg.chess.history().length > 0, null, { timeout: 240000, polling: 100 });
    const restored = await page.evaluate(() => ({
      history: window.__dg.chess.history(),
      player: window.__dg.playerColor,
      theme: window.__dg.theme,
      briefingOpen: window.__dg.briefingOpen,
      soundLabel: document.getElementById('sound-label').textContent,
      soundMuted: document.getElementById('sound-btn').classList.contains('muted'),
      turns: window.__dg.chess.turn(),
      settings: window.__dg.settings,
    }));
    assert(JSON.stringify(restored.history) === JSON.stringify(beforeReload.history), 'Saved battle is restored after reload');
    assert(restored.player === 'b' && restored.theme === 'night' && !restored.briefingOpen, 'Side and theme are restored');
    assert(restored.soundLabel === 'SOUND OFF' && restored.soundMuted, 'Mute setting is restored');
    assert(beforeReload.settings.difficulty === 'easy' && restored.settings.difficulty === 'easy' && restored.settings.side === 'b' && restored.settings.theme === 'night', 'Difficulty, side and theme settings are kept');
    await page.click('#sound-btn');
    await page.waitForFunction(() => window.__dg.busy === false, null, { timeout: 240000, polling: 100 }).catch(() => {});
    console.log('ok - saved battle and sound settings');

    // 6. Service worker gives offline play after the first visit.
    const swReady = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return { ok: false, why: 'no service worker' };
      const ready = await Promise.race([
        navigator.serviceWorker.ready.then((r) => ({ scope: r.scope, active: !!r.active })),
        new Promise((r) => setTimeout(() => r(null), 20000)),
      ]);
      return { ok: !!ready, ready, controller: !!navigator.serviceWorker.controller };
    });
    assert(swReady.ok, 'Service worker installs');
    if (!swReady.controller) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 240000 });
      await page.waitForFunction(() => typeof window.__dg === 'object', null, { timeout: 240000, polling: 100 });
    }
    await ctx.setOffline(true);
    let offline = null;
    try {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 240000 });
      await page.waitForFunction(() => typeof window.__dg === 'object' && window.__dg.state === 'overview', null, { timeout: 240000, polling: 100 });
      await page.waitForTimeout(1500);
      offline = await page.evaluate(() => ({ title: document.title, pieces: window.__dg.pieceRoots.size, state: window.__dg.state, history: window.__dg.chess.history() }));
    } finally {
      await ctx.setOffline(false);
    }
    assert(offline && offline.pieces === 32 && offline.state === 'overview', 'Game loads offline from cache');
    console.log('ok - offline play');

    const desktopErrors = errors.filter((e) => !e.includes('fonts.googleapis') && !e.includes('fonts.gstatic'));
    assert(desktopErrors.length === 0, 'No console or page errors on desktop: ' + desktopErrors.join(' | '));
    await ctx.close();

    // ----------------------------------------------------------------- mobile
    const mctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });
    const mp = await mctx.newPage();
    globalThis.__dbgPage = mp;
    const merrors = [];
    mp.on('pageerror', (e) => merrors.push('pageerror: ' + e.message));
    mp.on('console', (m) => {
      if (m.type() === 'error') merrors.push('console: ' + m.text());
    });
    await mp.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 240000 });
    await mp.waitForFunction(() => typeof window.__dg === 'object', null, { timeout: 240000, polling: 100 });
    await mp.waitForTimeout(1500);
    const fits = await mp.evaluate(() => ({
      overflow: document.getElementById('topbar').scrollWidth > window.innerWidth + 1,
      right: Math.round(document.querySelector('.top-actions').getBoundingClientRect().right),
      width: window.innerWidth,
      coarse: matchMedia('(pointer: coarse)').matches,
      briefingOpen: window.__dg.briefingOpen,
    }));
    assert(!fits.overflow && fits.right <= fits.width, 'Top bar fits on a phone screen');
    assert(fits.coarse, 'Touch screen is detected');
    if (fits.briefingOpen) {
      await mp.click('#briefing-start', { timeout: 240000, polling: 100 });
      await mp.waitForFunction(() => !window.__dg.briefingOpen, null, { timeout: 240000, polling: 100 });
    }

    await mp.evaluate(() => {
      window.__dg.holdAI = false;
      window.__dg.newGameWithFen('rnb1kbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
    });
    await mp.waitForFunction(() => !window.__dg.busy, null, { timeout: 240000, polling: 100 });
    await mp.evaluate(() => window.__dg.debugMove('e4', 'd5'));
    await mp.waitForFunction(() => window.__dg.state === 'fps' && window.__dg.fps && window.__dg.fps.phase === 'active', null, { timeout: 240000, polling: 100 });
    await mp.waitForTimeout(350);
    const touchUi = await mp.evaluate(() => {
      const box = document.getElementById('touch-fire').getBoundingClientRect();
      return {
        touchMode: document.getElementById('fps-hud').classList.contains('touch-mode'),
        fireDisplay: getComputedStyle(document.getElementById('touch-fire')).display,
        prompt: document.getElementById('fps-prompt').textContent,
        box: { x: box.x, y: box.y, w: box.width, h: box.height },
        center: [window.innerWidth / 2, window.innerHeight / 2],
      };
    });
    assert(touchUi.touchMode && touchUi.fireDisplay !== 'none', 'FIRE button shows in touch mode');
    assert(touchUi.prompt.includes('DRAG TO AIM'), 'Touch prompt explains drag and fire');
    assert(touchUi.box.w >= 70 && touchUi.box.x >= 0 && touchUi.box.x + touchUi.box.w <= fits.width, 'FIRE button is big and inside the screen');

    // Drag to aim: the crosshair follows the finger and no shot is fired.
    const beforeDrag = await mp.evaluate(() => ({ shots: window.__dg.fps.shots, reticle: document.getElementById('reticle').style.left }));
    await mp.evaluate(([cx, cy]) => {
      const c = document.getElementById('scene');
      const mk = (type, x, y) => new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true });
      c.dispatchEvent(mk('pointerdown', cx, cy));
      c.dispatchEvent(mk('pointermove', cx + 14, cy + 8));
      c.dispatchEvent(mk('pointerup', cx + 14, cy + 8));
    }, touchUi.center);
    await mp.waitForTimeout(250);
    const afterDrag = await mp.evaluate(() => ({
      shots: window.__dg.fps.shots,
      reticle: document.getElementById('reticle').style.left,
      touchX: Math.round(window.__dg.fps.touchX),
    }));
    assert(afterDrag.shots === beforeDrag.shots, 'Dragging does not waste a shot');
    assert(afterDrag.reticle !== beforeDrag.reticle && afterDrag.touchX !== Math.round(touchUi.center[0]), 'Crosshair moves with the drag');

    // Tap the FIRE button.
    await mp.evaluate(() => {
      const f = window.__dg.fps;
      f.readyAt = 0;
      f.activeStart = performance.now();
      f.nextShotAt = 0;
      f.yaw = 0;
      f.pitch = 0;
      f.aimNdc.set(0, 0);
    });
    await mp.touchscreen.tap(touchUi.box.x + touchUi.box.w / 2, touchUi.box.y + touchUi.box.h / 2);
    await mp.waitForFunction(() => window.__dg.stats.hits >= 1, null, { timeout: 240000, polling: 100 });
    await mp.waitForFunction(
      () => {
        const root = window.__dg.pieceRoots.get('d5');
        return window.__dg.state === 'overview' && !window.__dg.busy && window.__dg.chess.history().includes('exd5') && root && root.visible && !window.__dg.pieceRoots.get('e4');
      },
      null,
      { timeout: 240000, polling: 100 },
    );
    const mobileEnd = await mp.evaluate(() => ({ stats: window.__dg.stats, pieces: window.__dg.pieceRoots.size, history: window.__dg.chess.history() }));
    assert(mobileEnd.stats.hits === 1 && mobileEnd.pieces === 30, 'Touch FIRE wins the capture');
    assert(merrors.length === 0, 'No console or page errors on mobile: ' + merrors.join(' | '));
    console.log('ok - mobile layout, drag aim and FIRE button');
    await mctx.close();

    console.log('SMOKE TEST PASSED');
  } catch (err) {
    const pg = globalThis.__dbgPage;
    if (pg) {
      try {
        const d = await pg.evaluate(() => {
          const g = window.__dg || {};
          const f = g.fps;
          const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
          return {
            state: g.state,
            busy: g.busy,
            hist: g.chess ? g.chess.history() : null,
            stats: g.stats ? { ...g.stats } : null,
            pieces: g.pieceRoots ? g.pieceRoots.size : null,
            briefingOpen: g.briefingOpen,
            el: el ? el.id || el.tagName : null,
            size: [window.innerWidth, window.innerHeight],
            fps: f ? { phase: f.phase, mode: f.mode, hit: f.hit, shots: f.shots, locked: f.locked, readyAt: f.readyAt, nextShotAt: f.nextShotAt, yaw: f.yaw, pitch: f.pitch, aim: [f.aimNdc.x, f.aimNdc.y] } : null,
          };
        });
        console.error('DEBUG STATE', JSON.stringify(d));
      } catch (e) {
        console.error('DEBUG STATE failed', e.message);
      }
    }
    throw err;
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill();
  }
}

main().catch(async (err) => {
  console.error('SMOKE TEST FAILED:', err && err.message ? err.message : err);
  const pg = globalThis.__dbgPage;
  if (pg) {
    try {
      const d = await pg.evaluate(() => {
        const g = window.__dg || {};
        const f = g.fps;
        return {
          state: g.state,
          busy: g.busy,
          hist: g.chess ? g.chess.history() : null,
          hits: g.stats ? g.stats.hits : null,
          shots: g.stats ? g.stats.shots : null,
          pieces: g.pieceRoots ? g.pieceRoots.size : null,
          briefingOpen: g.briefingOpen,
          fps: f ? { phase: f.phase, mode: f.mode, hit: f.hit, shots: f.shots, locked: f.locked } : null,
        };
      });
      console.error('DEBUG STATE', JSON.stringify(d));
    } catch (e) {
      console.error('DEBUG STATE failed', e.message);
    }
  }
  process.exit(1);
});
