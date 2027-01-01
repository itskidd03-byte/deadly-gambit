import * as THREE from 'three';
import { Chess } from 'chess.js';
import { World, THEMES } from './world.js';
import { createPiece, pieceSeed } from './pieces.js';
import { WEAPON_DEFS, createViewmodels } from './weapons.js';
import { posePiece, setAim, setDead, setGait, triggerRecoil } from './anim.js';
import { sound } from './audio.js';
import { chooseAIMove } from './ai.js';
import {
  FILES,
  TILE_TOP,
  PIECE_NAMES,
  PIECE_VALUES,
  PIECE_GLYPHS,
  SIDE_NAMES,
  squareToWorld,
  clamp,
  easeInOutCubic,
  easeOutCubic,
  easeOutQuart,
} from './config.js';

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

const ui = {
  canvas: $('scene'),
  turnPill: $('turn-pill'),
  turnText: $('turn-text'),
  turnSub: $('turn-sub'),
  soundBtn: $('sound-btn'),
  soundLabel: $('sound-label'),
  helpBtn: $('help-btn'),
  undoBtn: $('undo-btn'),
  newGameBtn: $('new-game-btn'),
  panelIvory: $('panel-ivory'),
  panelCrimson: $('panel-crimson'),
  ivoryYouTag: $('ivory-you-tag'),
  crimsonYouTag: $('crimson-you-tag'),
  ivoryRole: $('ivory-role'),
  crimsonRole: $('crimson-role'),
  ivoryLossLabel: $('ivory-loss-label'),
  crimsonLossLabel: $('crimson-loss-label'),
  touchFire: $('touch-fire'),
  briefing: $('briefing'),
  briefingKicker: $('briefing-kicker'),
  briefingStart: $('briefing-start'),
  briefingClose: $('briefing-close'),
  optSide: $('opt-side'),
  optDifficulty: $('opt-difficulty'),
  optTheme: $('opt-theme'),
  ivoryCaptured: $('ivory-captured'),
  crimsonCaptured: $('crimson-captured'),
  ivoryScore: $('ivory-score'),
  crimsonScore: $('crimson-score'),
  moveLog: $('move-log'),
  hintText: $('hint-text'),
  cursorTip: $('cursor-tip'),
  cursorTipTitle: $('cursor-tip-title'),
  cursorTipSub: $('cursor-tip-sub'),
  announce: $('announce'),
  announceSmall: $('announce-small'),
  announceBig: $('announce-big'),
  toast: $('toast'),
  fpsHud: $('fps-hud'),
  fpsKicker: $('fps-kicker'),
  fpsTitle: $('fps-title'),
  fpsTimerFill: $('fps-timer-fill'),
  reticle: $('reticle'),
  fpsToast: $('fps-toast'),
  ammoLabel: $('ammo-label'),
  ammoPips: $('ammo-pips'),
  fpsPrompt: $('fps-prompt'),
  fpsSide: $('fps-side'),
  damageVignette: $('damage-vignette'),
  screenFlash: $('screen-flash'),
  modal: $('modal'),
  modalCard: document.querySelector('.modal-card'),
  modalKicker: $('modal-kicker'),
  modalTitle: $('modal-title'),
  modalSub: $('modal-sub'),
  statShots: $('stat-shots'),
  statAccuracy: $('stat-accuracy'),
  statKills: $('stat-kills'),
  playAgainBtn: $('play-again-btn'),
  bootError: $('boot-error'),
};

// ---------------------------------------------------------------------------
// Constants and state
// ---------------------------------------------------------------------------
const UP = new THREE.Vector3(0, 1, 0);
const IS_TOUCH = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
const DEFAULT_HINT = IS_TOUCH
  ? 'Tap one of your soldiers, then a green dot to move or a red ring to shoot.'
  : 'Select one of your soldiers, then click a green dot to move or a red ring to shoot.';
const AIM_WINDUP_MS = 430;
const FPS_INTRO_MS = 820;
const FPS_RETURN_MS = 980;
const AI_FIRE_DELAY_MS = 1050;
const PLAYER_READY_DELAY_MS = 260;
const PLAYER_CLOCK_S = 7.5;
const AI_CLOCK_S = 2.9;
const FALL_MS = 760;
const FINISH_AFTER_HIT_MS = 1400;
const PROMPT_LOCKED = 'MOVE MOUSE TO AIM · CLICK TO FIRE';
const PROMPT_FREE = 'PUT THE CROSSHAIR ON THE TARGET · CLICK TO FIRE';
const PROMPT_TOUCH = 'DRAG TO AIM · TAP OR PRESS FIRE TO SHOOT';
const STORE_SETTINGS = 'dg-settings-v1';
const STORE_SAVE = 'dg-save-v1';
const STORE_BRIEFING = 'dg-briefing-seen';
const DIFFICULTIES = ['easy', 'normal', 'hard'];
const settings = { side: 'w', difficulty: 'normal', theme: 'warroom' };

const chess = new Chess();
const canvas = ui.canvas;

let world;
let viewmodels;
try {
  world = new World(canvas);
  viewmodels = createViewmodels();
  for (const vm of viewmodels.values()) {
    world.camera.add(vm.group);
    vm.group.visible = false;
  }
  const cameraFill = new THREE.PointLight(0xcfd8ff, 2.2, 3.5, 2);
  cameraFill.position.set(0.1, 0.25, 0.15);
  world.camera.add(cameraFill);
} catch (err) {
  console.error(err);
  ui.bootError.textContent = 'This battlefield needs WebGL. Please open the game in a browser with hardware acceleration turned on.';
  ui.bootError.classList.remove('hidden');
  throw err;
}

let state = 'overview'; // overview | fps | return
let busy = false;
let gameOver = false;
let gameOverShown = false;
let selectedSquare = null;
let legalTargets = [];
let lastMove = null;
let generation = 0;
let fps = null;
let aimWindup = null;
let cameraAnim = null;
let fallbackTimer = 0;
let playerColor = 'w';
let aiColor = 'b';
let briefingOpen = false;
let touchDrag = null;
let lastTouchFpsTs = -10000;

const pieceRoots = new Map();
const moveAnims = [];
const falls = [];
const particles = [];
const tracers = [];
const stats = { shots: 0, hits: 0, kills: 0, losses: 0 };
const raycaster = new THREE.Raycaster();

let lastMouseX = window.innerWidth / 2;
let lastMouseY = window.innerHeight / 2;
let debugHoldAI = false;
let debugHoldWindup = false;
let debugHoldMove = false;

const tmpQuat = new THREE.Quaternion();
const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const tmpVec = new THREE.Vector3();

function activeVM() {
  if (!fps) return null;
  return viewmodels.get(fps.weaponType) || null;
}

function hideAllViewmodels() {
  for (const vm of viewmodels.values()) {
    vm.group.visible = false;
    vm.flash.visible = false;
    vm.muzzleLight.intensity = 0;
  }
}

// Later() runs fn only if the game has not been restarted since scheduling.
function later(fn, ms) {
  const g = generation;
  return window.setTimeout(() => {
    if (g === generation) fn();
  }, ms);
}

function sideTitle(color) {
  return color === 'w' ? 'Ivory' : 'Crimson';
}

// ---------------------------------------------------------------------------
// Saved settings, saved battle and first-time briefing
// ---------------------------------------------------------------------------
function loadSettings() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORE_SETTINGS) || 'null');
    if (raw && typeof raw === 'object') {
      if (raw.side === 'w' || raw.side === 'b') settings.side = raw.side;
      if (DIFFICULTIES.includes(raw.difficulty)) settings.difficulty = raw.difficulty;
      if (THEMES[raw.theme]) settings.theme = raw.theme;
    }
  } catch {
    // Storage can be blocked. Defaults stay.
  }
}

function saveSettings() {
  try {
    window.localStorage.setItem(STORE_SETTINGS, JSON.stringify(settings));
  } catch {
    // Ignore blocked storage.
  }
}

function briefingSeen() {
  try {
    return window.localStorage.getItem(STORE_BRIEFING) === '1';
  } catch {
    return false;
  }
}

function markBriefingSeen() {
  try {
    window.localStorage.setItem(STORE_BRIEFING, '1');
  } catch {
    // Ignore blocked storage.
  }
}

function saveGame() {
  try {
    if (gameOver || !chess.history().length) {
      window.localStorage.removeItem(STORE_SAVE);
      return;
    }
    window.localStorage.setItem(
      STORE_SAVE,
      JSON.stringify({ pgn: chess.pgn(), stats: { ...stats }, side: playerColor }),
    );
  } catch {
    // Ignore blocked storage.
  }
}

function loadSavedGame() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORE_SAVE) || 'null');
    if (raw && typeof raw.pgn === 'string' && raw.pgn.trim()) return raw;
  } catch {
    // Ignore bad data.
  }
  return null;
}

function clearSavedGame() {
  try {
    window.localStorage.removeItem(STORE_SAVE);
  } catch {
    // Ignore blocked storage.
  }
}

function syncSettingsUI() {
  const mark = (group, attr, value) => {
    if (!group) return;
    for (const btn of group.querySelectorAll('button')) {
      const on = btn.dataset[attr] === value;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  };
  mark(ui.optSide, 'side', settings.side);
  mark(ui.optDifficulty, 'difficulty', settings.difficulty);
  mark(ui.optTheme, 'theme', settings.theme);
}

function syncSoundButton() {
  const muted = sound.muted;
  ui.soundBtn.classList.toggle('muted', muted);
  ui.soundBtn.setAttribute('aria-pressed', String(!muted));
  ui.soundLabel.textContent = muted ? 'SOUND OFF' : 'SOUND ON';
}

function syncSidePanels() {
  const isW = playerColor === 'w';
  ui.ivoryYouTag.textContent = isW ? 'YOU' : 'CPU';
  ui.ivoryYouTag.classList.toggle('cpu-tag', !isW);
  ui.crimsonYouTag.textContent = isW ? 'CPU' : 'YOU';
  ui.crimsonYouTag.classList.toggle('cpu-tag', isW);
  ui.ivoryRole.textContent = isW ? 'White · Human commander' : 'White · Machine commander';
  ui.crimsonRole.textContent = isW ? 'Black · Machine commander' : 'Black · Human commander';
  ui.ivoryLossLabel.textContent = isW ? 'ENEMY LOSSES' : 'YOUR LOSSES';
  ui.crimsonLossLabel.textContent = isW ? 'YOUR LOSSES' : 'ENEMY LOSSES';
  ui.panelIvory.setAttribute('aria-label', isW ? 'Your Ivory forces' : 'Ivory CPU forces');
  ui.panelCrimson.setAttribute('aria-label', isW ? 'Crimson CPU forces' : 'Your Crimson forces');
}

function openBriefing({ firstTime = false, canResume = false } = {}) {
  briefingOpen = true;
  syncSettingsUI();
  ui.briefingKicker.textContent = firstTime ? 'FIRST BATTLE BRIEFING' : 'FIELD BRIEFING';
  ui.briefingStart.textContent = firstTime ? 'START BATTLE' : 'START NEW BATTLE';
  ui.briefingClose.classList.toggle('hidden', !canResume);
  ui.briefing.classList.remove('hidden');
  updateUndoButton();
}

function closeBriefing() {
  briefingOpen = false;
  ui.briefing.classList.add('hidden');
  updateUndoButton();
}

function requestBriefing() {
  if (state !== 'overview' || busy || aimWindup || fps || cameraAnim) {
    showToast('Finish the current turn first.');
    return;
  }
  if (briefingOpen) return;
  openBriefing({ firstTime: false, canResume: chess.history().length > 0 && !gameOver });
}

function applyPlayerSide() {
  playerColor = settings.side === 'b' ? 'b' : 'w';
  aiColor = playerColor === 'w' ? 'b' : 'w';
}

function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

// ---------------------------------------------------------------------------
// Small UI helpers
// ---------------------------------------------------------------------------
function showBootError(message) {
  ui.bootError.textContent = message;
  ui.bootError.classList.remove('hidden');
}

function setHint(text) {
  ui.hintText.textContent = text;
}

function setTurnUI(text, sub, classes = '') {
  ui.turnText.textContent = text;
  ui.turnSub.textContent = sub;
  ui.turnPill.classList.toggle('enemy', classes.includes('enemy'));
  ui.turnPill.classList.toggle('check', classes.includes('check'));
}

function showAnnounce(small, big, kind = '') {
  ui.announceSmall.textContent = small;
  ui.announceBig.textContent = big;
  ui.announce.className = `announce ${kind}`.trim();
  // Force a reflow so the entry animation can replay.
  void ui.announce.offsetWidth;
  ui.announce.classList.add('show');
  window.clearTimeout(showAnnounce.timer);
  showAnnounce.timer = window.setTimeout(() => ui.announce.classList.remove('show'), 1750);
}

function showToast(text, kind = '') {
  ui.toast.textContent = text;
  ui.toast.className = `toast ${kind}`.trim();
  void ui.toast.offsetWidth;
  ui.toast.classList.add('show');
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => ui.toast.classList.remove('show'), 1900);
}

function showTip(title, sub, x, y) {
  ui.cursorTipTitle.textContent = title;
  ui.cursorTipSub.textContent = sub;
  ui.cursorTip.style.left = `${x}px`;
  ui.cursorTip.style.top = `${y}px`;
  ui.cursorTip.classList.add('show');
}

function hideTip() {
  ui.cursorTip.classList.remove('show');
}

function findKingSquare(color) {
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.type === 'k' && p.color === color) return p.square;
    }
  }
  return null;
}

function isCaptureMove(move) {
  return Boolean(move.captured) || (move.flags && move.flags.includes('e'));
}

function getCaptureSquare(move) {
  if (move.flags && move.flags.includes('e')) return `${move.to[0]}${move.from[1]}`;
  return move.to;
}

function movePayload(move) {
  const out = { from: move.from, to: move.to };
  if (move.promotion) out.promotion = move.promotion;
  return out;
}

// ---------------------------------------------------------------------------
// HUD: captured trays, score, move log, turn banner
// ---------------------------------------------------------------------------
function renderTray(el, captured, glyphClass) {
  if (!captured.length) {
    el.innerHTML = '<span class="tray-empty">None yet</span>';
    return;
  }
  const sorted = [...captured].sort((a, b) => PIECE_VALUES[b] - PIECE_VALUES[a]);
  el.innerHTML = sorted
    .map(
      (type) =>
        `<span class="cap-chip ${glyphClass}" title="${PIECE_NAMES[type]}">${PIECE_GLYPHS[type]}</span>`,
    )
    .join('');
}

function updateCaptured() {
  const history = chess.history({ verbose: true });
  const takenByWhite = [];
  const takenByBlack = [];
  for (const m of history) {
    if (!m.captured) continue;
    if (m.color === 'w') takenByWhite.push(m.captured);
    else takenByBlack.push(m.captured);
  }
  const whiteValue = takenByWhite.reduce((sum, t) => sum + PIECE_VALUES[t], 0);
  const blackValue = takenByBlack.reduce((sum, t) => sum + PIECE_VALUES[t], 0);
  renderTray(ui.ivoryCaptured, takenByWhite, 'glyph-b');
  renderTray(ui.crimsonCaptured, takenByBlack, 'glyph-w');
  ui.ivoryScore.textContent = `+${Math.max(0, whiteValue - blackValue)}`;
  ui.crimsonScore.textContent = `+${Math.max(0, blackValue - whiteValue)}`;
}

function updateMoveLog() {
  const history = chess.history();
  if (!history.length) {
    ui.moveLog.innerHTML = '<div class="log-empty">No shots fired yet.</div>';
    return;
  }
  const rows = [];
  for (let i = 0; i < history.length; i += 2) {
    rows.push({ num: i / 2 + 1, white: history[i], black: history[i + 1] || '…' });
  }
  const visible = rows.slice(-5);
  ui.moveLog.innerHTML = visible
    .map(
      (row, i) =>
        `<div class="log-row ${i === visible.length - 1 ? 'latest' : ''}"><span class="log-num">${row.num}.</span><span class="log-white">${row.white}</span><span class="log-black">${row.black}</span></div>`,
    )
    .join('');
  ui.moveLog.scrollTop = ui.moveLog.scrollHeight;
}

function updateAfterPositionChange() {
  gameOver = chess.isGameOver();
  updateCaptured();
  updateMoveLog();
  updateUndoButton();
  saveGame();

  if (gameOver) {
    setTurnUI('BATTLE OVER', 'RESULT');
    setHint('The battle is over. Start a new battle to fight again.');
    return;
  }

  const aiName = SIDE_NAMES[aiColor];
  if (chess.turn() === playerColor) {
    if (chess.inCheck()) {
      setTurnUI('IN CHECK', 'DEFEND', 'check');
      setHint('Your king is under attack. Move him, block the shot, or take the attacker.');
    } else {
      setTurnUI('YOUR MOVE', SIDE_NAMES[playerColor]);
      setHint(DEFAULT_HINT);
    }
  } else if (chess.inCheck()) {
    setTurnUI('CHECK!', `${aiName} HUNTS`, 'enemy check');
    setHint(`${aiName === 'CRIMSON' ? 'Crimson' : 'Ivory'} is in check and looking for a way out…`);
  } else {
    setTurnUI(`${aiName} IS PLANNING`, 'CPU', 'enemy');
    setHint(`${aiName === 'CRIMSON' ? 'Crimson' : 'Ivory'} is taking its turn…`);
  }
}

function canUndo() {
  if (state !== 'overview' || aimWindup || fps || cameraAnim || briefingOpen) return false;
  const history = chess.history({ verbose: true });
  if (!history.length) return false;
  if (!history.some((m) => m.color === playerColor)) return false;
  if (!chess.isGameOver()) {
    if (busy) return false;
    if (chess.turn() !== playerColor) return false;
  }
  return true;
}

function updateUndoButton() {
  if (ui.undoBtn) ui.undoBtn.disabled = !canUndo();
}

function updateHintForSelection() {
  if (IS_TOUCH) {
    setHint(
      legalTargets.some((t) => t.capture)
        ? 'Tap a red ring to aim and shoot that piece, or a green dot to move.'
        : 'Tap a green dot to move your soldier. Tap the soldier again to cancel.',
    );
    return;
  }
  if (legalTargets.some((t) => t.capture)) {
    setHint('Click a red ring to aim and shoot that piece, or a green dot to move.');
  } else {
    setHint('Click a green dot to move your soldier. Click the soldier again to cancel.');
  }
}

// ---------------------------------------------------------------------------
// Game setup and pieces
// ---------------------------------------------------------------------------
function applyOverviewCamera() {
  const pose = world.getOverviewPose(world.camera.aspect, playerColor === 'b');
  world.camera.position.copy(pose.pos);
  const m = new THREE.Matrix4().lookAt(pose.pos, pose.target, UP);
  world.camera.quaternion.setFromRotationMatrix(m);
  world.camera.fov = 36;
  world.camera.updateProjectionMatrix();
  world.camera.updateMatrixWorld(true);
}

function spawnPieces() {
  const board = chess.board();
  let index = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const square = p.square || `${FILES[c]}${8 - r}`;
      const root = createPiece(p.type, p.color, square, index++);
      world.addPiece(root);
      pieceRoots.set(square, root);
    }
  }
}

function clearDynamics() {
  for (const root of [...world.pieces]) world.removePiece(root);
  pieceRoots.clear();
  moveAnims.length = 0;
  falls.length = 0;
  for (const p of particles) world.scene.remove(p.mesh);
  particles.length = 0;
  for (const t of tracers) {
    world.scene.remove(t.line);
    t.line.geometry.dispose();
    t.line.material.dispose();
  }
  tracers.length = 0;
}

// Puts the screen back to a clean overview state without touching the chess position or stats.
function resetRoundState() {
  generation++;
  if (aimWindup) {
    setAim(aimWindup.shooterRoot, false);
    setAim(aimWindup.victimRoot, false);
    aimWindup = null;
  }
  fps = null;
  touchDrag = null;
  exitFpsLock();
  cameraAnim = null;
  busy = false;
  state = 'overview';
  gameOver = false;
  gameOverShown = false;
  selectedSquare = null;
  legalTargets = [];
  lastMove = null;

  window.clearTimeout(fallbackTimer);
  window.clearTimeout(showAnnounce.timer);
  window.clearTimeout(showToast.timer);
  ui.announce.className = 'announce';
  ui.toast.className = 'toast';
  ui.cursorTip.classList.remove('show');
  ui.modal.classList.add('hidden');
  ui.modalCard.className = 'modal-card';

  document.body.classList.remove('fps-active');
  ui.fpsHud.classList.add('hidden');
  ui.fpsHud.classList.remove('crimson-mode');
  ui.fpsHud.classList.remove('scoped');
  ui.fpsHud.classList.remove('touch-mode');
  ui.damageVignette.classList.remove('show');
  ui.screenFlash.className = 'screen-flash';
  ui.fpsToast.className = 'fps-toast';
  ui.reticle.className = 'reticle';
  ui.reticle.style.left = '50%';
  ui.reticle.style.top = '50%';
  ui.fpsTimerFill.style.transform = 'scaleX(1)';
  hideAllViewmodels();
}

// Rebuilds all board meshes and the HUD from the current chess.js position.
function buildBoardFromChess() {
  clearDynamics();
  spawnPieces();
  applyOverviewCamera();
  world.setHighlights({});
  canvas.style.cursor = 'default';
  const history = chess.history({ verbose: true });
  lastMove = history.length ? { from: history[history.length - 1].from, to: history[history.length - 1].to } : null;
  syncSidePanels();
  updateAfterPositionChange();
  refreshHighlights();
  updateUndoButton();
}

function newGame(fen = null) {
  resetRoundState();
  applyPlayerSide();
  stats.shots = 0;
  stats.hits = 0;
  stats.kills = 0;
  stats.losses = 0;
  if (fen) {
    try {
      chess.load(fen);
    } catch (err) {
      console.warn('Invalid FEN, starting a standard game.', err);
      chess.reset();
    }
  } else {
    chess.reset();
  }
  buildBoardFromChess();
  finishTurnFlow();
}

// Checks if a saved battle exists and rebuilds it. Returns true on success.
function restoreSavedGame(saved) {
  let ok = false;
  try {
    chess.loadPgn(saved.pgn);
    ok = chess.history().length > 0;
  } catch (err) {
    console.warn('Could not restore saved battle.', err);
    ok = false;
  }
  if (!ok) {
    clearSavedGame();
    return false;
  }
  resetRoundState();
  if (saved.side === 'w' || saved.side === 'b') {
    settings.side = saved.side;
    saveSettings();
  }
  applyPlayerSide();
  const s = saved.stats || {};
  stats.shots = Number(s.shots) || 0;
  stats.hits = Number(s.hits) || 0;
  stats.kills = Number(s.kills) || 0;
  stats.losses = Number(s.losses) || 0;
  buildBoardFromChess();
  showToast('BATTLE RESTORED');
  finishTurnFlow();
  return true;
}

function undoMove() {
  if (!canUndo()) return;
  hideTip();
  resetRoundState();
  // Take back moves until it is the player's turn again.
  let guard = 0;
  while (chess.history().length > 0 && guard++ < 8) {
    chess.undo();
    if (chess.turn() === playerColor) break;
  }
  sound.play('deselect');
  buildBoardFromChess();
  showToast('MOVE TAKEN BACK');
  finishTurnFlow();
}

// ---------------------------------------------------------------------------
// Highlights and picking
// ---------------------------------------------------------------------------
function refreshHighlights() {
  const turn = chess.turn();
  const inCheck = chess.inCheck();
  const kingSq = inCheck || chess.isCheckmate() ? findKingSquare(turn) : null;
  world.setHighlights({
    selected: selectedSquare,
    targets: legalTargets,
    lastMove,
    checkSquare: !gameOver && inCheck ? kingSq : null,
    checkmateSquare: gameOver && chess.isCheckmate() ? kingSq : null,
  });
}

function getRootFromObject(obj) {
  let node = obj;
  while (node) {
    if (node.userData && node.userData.isPiece) return node;
    node = node.parent;
  }
  return null;
}

function pickAt(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(new THREE.Vector2(nx, ny), world.camera);
  const objs = [...world.tiles.values(), ...world.pieces];
  const hits = raycaster.intersectObjects(objs, true);
  for (const hit of hits) {
    const root = getRootFromObject(hit.object);
    if (root && root.visible) {
      return { square: root.userData.square, piece: root };
    }
    if (hit.object.userData && hit.object.userData.isTile) {
      return { square: hit.object.userData.square, piece: pieceRoots.get(hit.object.userData.square) || null };
    }
  }
  return null;
}

function updateHover(clientX, clientY) {
  if (state !== 'overview' || gameOver || busy) {
    hideTip();
    canvas.style.cursor = 'default';
    return;
  }
  const pick = pickAt(clientX, clientY);
  if (!pick) {
    hideTip();
    canvas.style.cursor = 'default';
    return;
  }
  const playerTurn = chess.turn() === playerColor && !busy;
  const target = legalTargets.find((t) => t.square === pick.square);
  const pieceHere = pieceRoots.get(pick.square);
  let pointer = false;
  let title = '';
  let sub = '';

  if (target) {
    pointer = true;
    if (target.capture) {
      const capturedType = target.move.captured;
      const owner = target.move.color === 'w' ? 'CRIMSON' : 'IVORY';
      const shooterType = selectedSquare ? pieceRoots.get(selectedSquare)?.userData.pieceType : null;
      const gunName = shooterType ? WEAPON_DEFS[shooterType].name : 'weapon';
      title = `SHOOT ${owner} ${capturedType ? PIECE_NAMES[capturedType].toUpperCase() : 'TARGET'}`;
      sub = `Click to take aim with your ${gunName}`;
    } else {
      title = `MOVE TO ${pick.square.toUpperCase()}`;
      sub = 'Click to advance';
    }
  } else if (pieceHere) {
    const gun = WEAPON_DEFS[pieceHere.userData.pieceType].name;
    title = pieceHere.userData.name.toUpperCase();
    if (pieceHere.userData.pieceColor === playerColor) {
      if (playerTurn) {
        pointer = true;
        sub = selectedSquare === pick.square ? `${gun} · click again to cancel` : `${gun} · click to select`;
      } else {
        sub = `${gun} · waiting for orders`;
      }
    } else {
      sub = `${sideTitle(pieceHere.userData.pieceColor)} ${gun}`;
    }
  }

  if (title) showTip(title, sub, clientX, clientY);
  else hideTip();
  canvas.style.cursor = pointer ? 'pointer' : 'default';
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------
function selectSquare(square) {
  selectedSquare = square;
  const moves = chess.moves({ square, verbose: true });
  const byTarget = new Map();
  for (const m of moves) {
    const existing = byTarget.get(m.to);
    if (!existing || m.promotion === 'q') {
      byTarget.set(m.to, { square: m.to, capture: isCaptureMove(m), move: m });
    }
  }
  legalTargets = [...byTarget.values()];
  refreshHighlights();
  updateHintForSelection();
  sound.play('select');
}

function deselect() {
  if (selectedSquare) sound.play('deselect');
  selectedSquare = null;
  legalTargets = [];
  refreshHighlights();
  if (!gameOver && chess.turn() === playerColor && !busy) setHint(DEFAULT_HINT);
}

function handleSquareClick(square) {
  const root = pieceRoots.get(square);
  if (selectedSquare === square) {
    deselect();
    return;
  }
  if (root && root.userData.pieceColor === playerColor && !gameOver) {
    selectSquare(square);
    return;
  }
  if (selectedSquare) {
    const target = legalTargets.find((t) => t.square === square);
    if (target) {
      executePlayerMove(target);
      return;
    }
  }
  deselect();
}

function executePlayerMove(target) {
  const move = target.move;
  selectedSquare = null;
  legalTargets = [];
  world.clearHighlights();
  if (isCaptureMove(move)) {
    beginCapture(move, 'player');
  } else {
    commitNonCaptureMove(move);
  }
}

// ---------------------------------------------------------------------------
// Moving pieces on the board (non-capture moves)
// ---------------------------------------------------------------------------
const PIECE_TURN_MS = 170;
const PIECE_SETTLE_MS = 220;

// Starts an animated move: face the destination, walk or run, then settle back
// to ready facing. Returns the total time until the move is finished.
function startPieceMove(root, square, { run = false, delay = 0 } = {}) {
  const dest = squareToWorld(square);
  const to = new THREE.Vector3(dest.x, TILE_TOP, dest.z);
  const from = root.position.clone();
  from.y = TILE_TOP;
  const defaultYaw = root.userData.baseRotY ?? root.rotation.y;
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  if (dist < 0.01) {
    root.position.copy(to);
    root.rotation.y = defaultYaw;
    return delay;
  }
  const rawYaw = Math.atan2(to.x - from.x, to.z - from.z);
  const fromYaw = root.rotation.y;
  const faceYaw = fromYaw + wrapAngle(rawYaw - fromYaw);
  const moveMs = run ? clamp(dist * 170, 260, 640) : clamp(dist * 240, 340, 920);
  const total = delay + PIECE_TURN_MS + moveMs + PIECE_SETTLE_MS;
  moveAnims.push({
    root,
    from,
    to,
    fromYaw,
    faceYaw,
    defaultYaw,
    start: performance.now() + delay,
    turnMs: PIECE_TURN_MS,
    moveMs,
    settleMs: PIECE_SETTLE_MS,
    total,
    run,
    side: root.userData.pieceColor,
    nextStep: run ? 0.16 : 0.14,
    stepGap: run ? 0.2 : 0.29,
  });
  return total;
}

function updatePieceAnims(now) {
  if (debugHoldMove) return;
  for (let i = moveAnims.length - 1; i >= 0; i--) {
    const a = moveAnims[i];
    if (now < a.start) continue;
    const t = now - a.start;
    const root = a.root;
    if (t < a.turnMs) {
      const u = clamp(t / a.turnMs, 0, 1);
      root.position.copy(a.from);
      root.rotation.y = lerpAngle(a.fromYaw, a.faceYaw, easeInOutCubic(u));
      setGait(root, false);
    } else if (t < a.turnMs + a.moveMs) {
      const u = clamp((t - a.turnMs) / a.moveMs, 0, 1);
      const e = easeInOutCubic(u);
      root.position.x = THREE.MathUtils.lerp(a.from.x, a.to.x, e);
      root.position.z = THREE.MathUtils.lerp(a.from.z, a.to.z, e);
      root.position.y = TILE_TOP;
      root.rotation.y = a.faceYaw;
      setGait(root, true, a.run);
      if (u >= a.nextStep && u < 0.95) {
        sound.play('step', { side: a.side, run: a.run });
        a.nextStep += a.stepGap;
      }
    } else {
      const st = t - a.turnMs - a.moveMs;
      const u = clamp(st / a.settleMs, 0, 1);
      root.position.copy(a.to);
      root.position.y = TILE_TOP;
      root.rotation.y = lerpAngle(a.faceYaw, a.defaultYaw, easeInOutCubic(u));
      setGait(root, false);
      if (st >= a.settleMs) {
        root.position.copy(a.to);
        root.position.y = TILE_TOP;
        root.rotation.y = a.defaultYaw;
        setGait(root, false);
        moveAnims.splice(i, 1);
      }
    }
  }
}

function moveRookMesh(fromSq, toSq, hideMover) {
  const rook = pieceRoots.get(fromSq);
  if (!rook) return 0;
  pieceRoots.delete(fromSq);
  pieceRoots.set(toSq, rook);
  rook.userData.square = toSq;
  if (hideMover) {
    const w = squareToWorld(toSq);
    rook.position.set(w.x, TILE_TOP, w.z);
    rook.visible = false;
    return 0;
  }
  return startPieceMove(rook, toSq, { delay: 110 });
}

// Updates the 3D board to match a move that chess.js has already accepted.
// Captured victims are removed by the FPS flow before this is called.
// Returns the duration of the longest move animation it starts.
function applyMoveMeshes(result, { hideMover = false, captureRun = false } = {}) {
  const from = result.from;
  const to = result.to;
  const mover = pieceRoots.get(from);
  pieceRoots.delete(from);
  let total = 0;

  const occupant = pieceRoots.get(to);
  if (occupant && occupant !== mover) {
    world.removePiece(occupant);
    pieceRoots.delete(to);
  }

  if (mover) {
    if (result.promotion) {
      world.removePiece(mover);
      const newRoot = createPiece(result.promotion, result.color, to, 17 + pieceSeed(to));
      newRoot.userData.square = to;
      world.addPiece(newRoot);
      if (hideMover || captureRun) {
        const w = squareToWorld(to);
        newRoot.position.set(w.x, TILE_TOP, w.z);
        newRoot.visible = false;
      } else {
        newRoot.position.copy(mover.position);
        total = Math.max(total, startPieceMove(newRoot, to, { run: result.promotion === 'n' }));
      }
      pieceRoots.set(to, newRoot);
    } else {
      mover.userData.square = to;
      pieceRoots.set(to, mover);
      if (captureRun) {
        // The attacker runs from its old square onto the captured square.
        setAim(mover, false);
        mover.visible = true;
        mover.userData.inFps = false;
        total = Math.max(total, startPieceMove(mover, to, { run: true }));
      } else if (hideMover) {
        const w = squareToWorld(to);
        mover.position.set(w.x, TILE_TOP, w.z);
        mover.visible = false;
      } else {
        total = Math.max(total, startPieceMove(mover, to, { run: mover.userData.pieceType === 'n' }));
      }
    }
  }

  const flags = result.flags || '';
  const kingside = typeof result.isKingsideCastle === 'function' ? result.isKingsideCastle() : flags.includes('k');
  const queenside = typeof result.isQueensideCastle === 'function' ? result.isQueensideCastle() : flags.includes('q');
  if (kingside || queenside) {
    const rank = result.color === 'w' ? '1' : '8';
    total = Math.max(
      total,
      moveRookMesh(kingside ? `h${rank}` : `a${rank}`, kingside ? `f${rank}` : `d${rank}`, hideMover || captureRun),
    );
  }
  return total;
}

function commitNonCaptureMove(move) {
  busy = true;
  selectedSquare = null;
  legalTargets = [];
  let result = null;
  try {
    result = chess.move(movePayload(move));
  } catch (err) {
    console.error('Move failed', move, err);
    busy = false;
    return;
  }
  const total = applyMoveMeshes(result, { hideMover: false });
  lastMove = { from: result.from, to: result.to };
  sound.play('move');
  if (chess.inCheck()) sound.play('check');
  updateAfterPositionChange();
  refreshHighlights();
  later(() => finishTurnFlow(), total + 110);
}

// ---------------------------------------------------------------------------
// First-person capture: setup, aiming and firing
// ---------------------------------------------------------------------------
function placeReticle(x, y) {
  ui.reticle.style.left = `${x}px`;
  ui.reticle.style.top = `${y}px`;
}

function centerReticle() {
  placeReticle(window.innerWidth / 2, window.innerHeight / 2);
}

function setFreeAimFromPointer(x, y) {
  if (!fps) return;
  fps.mouseX = x;
  fps.mouseY = y;
  placeReticle(x, y);
  fps.aimNdc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
}

function updateFpsPromptLock() {
  if (!fps || fps.mode !== 'player' || fps.phase !== 'active' || fps.hit || fps.resolving) return;
  ui.fpsPrompt.textContent = IS_TOUCH ? PROMPT_TOUCH : fps.locked ? PROMPT_LOCKED : PROMPT_FREE;
}

function requestFpsLock() {
  if (!fps || fps.mode !== 'player') return;
  if (typeof canvas.requestPointerLock !== 'function') return;
  try {
    const result = canvas.requestPointerLock();
    if (result && typeof result.catch === 'function') {
      result.catch(() => {
        if (fps) fps.locked = false;
      });
    }
  } catch {
    // Free-aim fallback stays active.
  }
}

function exitFpsLock() {
  if (document.pointerLockElement === canvas) {
    try {
      document.exitPointerLock();
    } catch {
      // Ignore browsers that block the call.
    }
  }
}

function setupFpsHud(mode, victimRoot) {
  const targetName = PIECE_NAMES[victimRoot.userData.pieceType];
  const targetColor = victimRoot.userData.pieceColor;
  const def = fps.weapon;
  ui.fpsHud.classList.remove('hidden');
  ui.fpsHud.classList.toggle('crimson-mode', mode === 'ai');
  ui.fpsHud.classList.toggle('touch-mode', IS_TOUCH && mode === 'player');
  ui.fpsHud.classList.remove('scoped');
  ui.fpsKicker.textContent = mode === 'ai' ? `INCOMING FIRE · ${def.name.toUpperCase()}` : `CAPTURE IN PROGRESS · ${def.name.toUpperCase()}`;
  ui.fpsTitle.textContent =
    mode === 'ai'
      ? `YOUR ${targetName.toUpperCase()} IS TARGETED`
      : `TARGET: ${SIDE_NAMES[targetColor]} ${targetName.toUpperCase()}`;
  ui.fpsPrompt.textContent = mode === 'ai' ? 'BRACE FOR IMPACT' : IS_TOUCH ? PROMPT_TOUCH : PROMPT_LOCKED;
  ui.fpsSide.textContent = mode === 'ai' ? 'HOLD YOUR POSITION' : def.tagline;
  ui.ammoLabel.textContent = mode === 'ai' ? 'HOSTILE FIRE' : `${def.name.toUpperCase()} · AMMO`;
  ui.ammoPips.innerHTML = '';
  for (let i = 0; i < def.ammo; i++) {
    const pip = document.createElement('span');
    pip.className = 'pip';
    ui.ammoPips.appendChild(pip);
  }
  ui.fpsTimerFill.style.transform = 'scaleX(1)';
  ui.fpsToast.className = 'fps-toast';
  ui.fpsToast.textContent = '';
  ui.damageVignette.classList.remove('show');
  ui.reticle.className = 'reticle';
}

function beginCapture(move, mode) {
  if (state !== 'overview' || aimWindup) return;
  const shooterRoot = pieceRoots.get(move.from);
  const capturedSquare = getCaptureSquare(move);
  const victimRoot = pieceRoots.get(capturedSquare);

  // Safety net: if a mesh ever goes missing, still resolve the chess move.
  if (!shooterRoot || !victimRoot) {
    console.warn('Capture meshes missing, resolving without FPS', move);
    busy = true;
    selectedSquare = null;
    legalTargets = [];
    const stray = pieceRoots.get(capturedSquare);
    if (stray) {
      world.removePiece(stray);
      pieceRoots.delete(capturedSquare);
    }
    let result = null;
    try {
      result = chess.move(movePayload(move));
    } catch (err) {
      console.error('Fallback capture failed', err);
      busy = false;
      return;
    }
    const total = applyMoveMeshes(result, { hideMover: false });
    lastMove = { from: result.from, to: result.to };
    sound.play('move');
    updateAfterPositionChange();
    refreshHighlights();
    later(() => finishTurnFlow(), total + 120);
    return;
  }

  busy = true;
  updateUndoButton();
  selectedSquare = null;
  legalTargets = [];
  world.clearHighlights();
  hideTip();

  // Combat wind-up: both soldiers turn toward each other, then the attacker aims.
  // After the wind-up the player or the AI fires from the first-person view.
  const sPos = shooterRoot.position;
  const vPos = victimRoot.position;
  setGait(shooterRoot, false);
  setAim(shooterRoot, true);
  setAim(victimRoot, true);
  aimWindup = {
    move,
    mode,
    shooterRoot,
    victimRoot,
    capturedSquare,
    start: performance.now(),
    duration: AIM_WINDUP_MS,
    turnMs: 150,
    shooterFromYaw: shooterRoot.rotation.y,
    shooterYaw: Math.atan2(vPos.x - sPos.x, vPos.z - sPos.z),
    victimFromYaw: victimRoot.rotation.y,
    victimYaw: Math.atan2(sPos.x - vPos.x, sPos.z - vPos.z),
  };
}

function updateAimWindup(now) {
  if (!aimWindup) return;
  const w = aimWindup;
  const t = debugHoldWindup ? w.turnMs + 150 : now - w.start;
  const u = clamp(t / w.turnMs, 0, 1);
  const e = easeOutCubic(u);
  let sYaw = lerpAngle(w.shooterFromYaw, w.shooterYaw, e);
  const vYaw = lerpAngle(w.victimFromYaw, w.victimYaw, e);
  if (t > w.turnMs) {
    const k = clamp((t - w.turnMs) / Math.max(1, w.duration - w.turnMs), 0, 1);
    // Small aim sweep while tracking the target.
    sYaw += Math.sin(k * Math.PI * 2) * 0.035 * (1 - k * 0.5);
  }
  w.shooterRoot.rotation.y = sYaw;
  w.victimRoot.rotation.y = vYaw;
  if (!debugHoldWindup && t >= w.duration) {
    aimWindup = null;
    launchFpsCapture(w.move, w.mode, w.shooterRoot, w.victimRoot, w.capturedSquare);
  }
}

function launchFpsCapture(move, mode, shooterRoot, victimRoot, capturedSquare) {
  shooterRoot.visible = false;
  setAim(shooterRoot, false);
  setGait(shooterRoot, false);
  shooterRoot.userData.inFps = true;
  victimRoot.userData.inFps = true;
  shooterRoot.updateMatrixWorld(true);
  victimRoot.updateMatrixWorld(true);

  const sScale = shooterRoot.userData.scale;
  const vScale = victimRoot.userData.scale;
  // Camera sits at the shooter's eye line, facing the victim.
  // The knight rides a horse, so the eye and aim point sit higher.
  const shooterEye = shooterRoot.userData.pieceType === 'n' ? 1.28 : 1.04;
  const victimAimY = victimRoot.userData.pieceType === 'n' ? 1.05 : 0.82;
  const victimAimZ = victimRoot.userData.pieceType === 'n' ? 0.16 : 0.02;
  const eyePos = new THREE.Vector3(0, shooterEye * sScale, 0.14 * sScale).applyMatrix4(shooterRoot.matrixWorld);
  const aimPoint = new THREE.Vector3(0, victimAimY * vScale, victimAimZ * vScale).applyMatrix4(victimRoot.matrixWorld);
  const baseQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(eyePos, aimPoint, UP));
  const def = WEAPON_DEFS[move.piece] || WEAPON_DEFS.p;

  const startX = IS_TOUCH ? window.innerWidth / 2 : lastMouseX;
  const startY = IS_TOUCH ? window.innerHeight / 2 : lastMouseY;
  fps = {
    mode,
    phase: 'intro',
    move: {
      from: move.from,
      to: move.to,
      promotion: move.promotion,
      captured: move.captured,
      piece: move.piece,
      color: move.color,
      flags: move.flags,
      san: move.san,
    },
    from: move.from,
    to: move.to,
    capturedSquare,
    capturedType: victimRoot.userData.pieceType,
    targetName: PIECE_NAMES[victimRoot.userData.pieceType],
    targetColor: victimRoot.userData.pieceColor,
    shooter: shooterRoot,
    victim: victimRoot,
    eyePos,
    aimPoint,
    baseQuat,
    yaw: 0,
    pitch: 0,
    recoil: 0,
    locked: false,
    autoFire: false,
    mouseX: startX,
    mouseY: startY,
    touchX: startX,
    touchY: startY,
    aimNdc: new THREE.Vector2(0, 0),
    weaponType: def.key,
    weapon: def,
    scoped: false,
    nextShotAt: 0,
    shots: def.ammo,
    maxShots: def.ammo,
    hit: false,
    resolving: false,
    finished: false,
    activeStart: 0,
    readyAt: Infinity,
    aiFireAt: 0,
    aiFired: false,
    flashUntil: 0,
    finishAt: 0,
  };
  state = 'fps';
  updateUndoButton();
  canvas.style.cursor = 'none';
  document.body.classList.add('fps-active');
  setupFpsHud(mode, victimRoot);

  if (mode === 'player') {
    setFreeAimFromPointer(startX, startY);
    if (!IS_TOUCH) requestFpsLock();
  } else {
    exitFpsLock();
    centerReticle();
  }

  cameraAnim = {
    mode: 'toFps',
    fromFov: world.camera.fov,
    toFov: def.fov,
    fromPos: world.camera.position.clone(),
    fromQuat: world.camera.quaternion.clone(),
    toPos: eyePos.clone(),
    toQuat: baseQuat.clone(),
    start: performance.now(),
    duration: FPS_INTRO_MS,
    onComplete: () => {
      cameraAnim = null;
      onFpsIntroDone();
    },
  };
}

function onFpsIntroDone() {
  if (!fps || state !== 'fps') return;
  const now = performance.now();
  fps.phase = 'active';
  fps.activeStart = now;
  fps.readyAt = now + PLAYER_READY_DELAY_MS;
  const def = fps.weapon;
  const vm = activeVM();
  hideAllViewmodels();
  fps.scoped = Boolean(def.scope && fps.mode === 'player');
  ui.fpsHud.classList.toggle('scoped', fps.scoped);
  if (vm) {
    vm.group.visible = !fps.scoped;
    vm.flash.visible = false;
    vm.muzzleLight.intensity = 0;
  }

  if (fps.mode === 'player') {
    if (IS_TOUCH) {
      fps.touchX = window.innerWidth / 2;
      fps.touchY = window.innerHeight / 2;
      lastMouseX = fps.touchX;
      lastMouseY = fps.touchY;
      setFreeAimFromPointer(fps.touchX, fps.touchY);
    } else if (fps.locked) {
      centerReticle();
    } else {
      setFreeAimFromPointer(lastMouseX, lastMouseY);
    }
    updateFpsPromptLock();
  } else {
    fps.aiFireAt = now + AI_FIRE_DELAY_MS;
    if (debugHoldAI) {
      fps.activeStart = now + 600000;
      fps.aiFireAt = now + 600000;
    }
    ui.fpsPrompt.textContent = 'BRACE FOR IMPACT';
    centerReticle();
  }
  updateAmmoPips();
}

function updateAmmoPips() {
  if (!fps) return;
  const pips = ui.ammoPips.children;
  for (let i = 0; i < pips.length; i++) {
    pips[i].classList.toggle('spent', i >= fps.shots);
  }
}

function showFpsToast(text, kind = '') {
  ui.fpsToast.textContent = text;
  ui.fpsToast.className = `fps-toast ${kind}`.trim();
  void ui.fpsToast.offsetWidth;
  ui.fpsToast.classList.add('show');
  window.clearTimeout(showFpsToast.timer);
  showFpsToast.timer = window.setTimeout(() => ui.fpsToast.classList.remove('show'), 1380);
}

function showHitmarker() {
  ui.reticle.classList.remove('hitmarker');
  void ui.reticle.offsetWidth;
  ui.reticle.classList.add('hitmarker');
  window.clearTimeout(showHitmarker.timer);
  showHitmarker.timer = window.setTimeout(() => ui.reticle.classList.remove('hitmarker'), 480);
}

function flashScreen(kind = '') {
  ui.screenFlash.className = `screen-flash ${kind}`.trim();
  ui.screenFlash.classList.add('fire');
  window.clearTimeout(flashScreen.timer);
  flashScreen.timer = window.setTimeout(() => ui.screenFlash.classList.remove('fire'), 48);
}

function fireWeaponFx(mode) {
  if (!fps) return;
  const def = fps.weapon;
  const vm = activeVM();
  fps.recoil = 1;
  fps.flashUntil = performance.now() + 78;
  world.camera.updateMatrixWorld(true);
  cameraBasis();
  if (vm) {
    vm.flash.material.rotation = Math.random() * Math.PI * 2;
    vm.flash.scale.setScalar(def.flashScale * (0.9 + Math.random() * 0.4));
    if (!fps.scoped) vm.flash.visible = true;
    vm.muzzleLight.intensity = mode === 'ai' ? def.flashLight * 1.15 : def.flashLight;
    vm.group.updateMatrixWorld(true);
    const muzzlePos = vm.flash.getWorldPosition(new THREE.Vector3());
    spawnMuzzleSmoke(muzzlePos, def.explosion ? 3.2 : 1);
  }
  if (def.explosion) {
    // Bazooka back-blast behind the shooter.
    const backPos = world.camera.position.clone().addScaledVector(tmpFwd, -0.5).addScaledVector(tmpUp, -0.25);
    spawnMuzzleSmoke(backPos, 2.6, true);
  }
  flashScreen(mode === 'ai' ? 'crimson' : '');
}

function spawnTracer(toPoint, spread = 0) {
  if (!toPoint) return;
  const vm = activeVM();
  let from;
  if (vm) {
    world.camera.updateMatrixWorld(true);
    vm.group.updateMatrixWorld(true);
    from = vm.flash.getWorldPosition(new THREE.Vector3());
  } else {
    from = world.camera.position.clone();
  }
  const end = toPoint.clone();
  if (spread) {
    end.x += (Math.random() - 0.5) * spread;
    end.y += (Math.random() - 0.5) * spread * 0.7;
    end.z += (Math.random() - 0.5) * spread;
  }
  const geo = new THREE.BufferGeometry().setFromPoints([from, end]);
  const mat = new THREE.LineBasicMaterial({
    color: 0xffe3ad,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  world.scene.add(line);
  tracers.push({ line, start: performance.now(), life: 0.09 });
}

function firePlayerShot(clientX, clientY) {
  if (!fps || fps.mode !== 'player' || fps.phase !== 'active' || fps.hit || fps.resolving) return;
  const now = performance.now();
  if (now < fps.readyAt) return;
  if (!fps.locked) setFreeAimFromPointer(clientX, clientY);
  if (fps.shots <= 0) {
    forceFinish('OUT OF AMMO — CAPTURE FORCED', 'gold');
    return;
  }
  if (now < fps.nextShotAt) return;
  const def = fps.weapon;

  // The bullet follows the aim before recoil kicks the camera.
  updateFpsCamera(now, now / 1000);
  world.camera.updateMatrixWorld(true);
  const nx = fps.locked ? 0 : fps.aimNdc.x;
  const ny = fps.locked ? 0 : fps.aimNdc.y;
  raycaster.setFromCamera(new THREE.Vector2(nx, ny), world.camera);
  const hits = raycaster.intersectObject(fps.victim, true);

  // Generous screen-space assist so a shot aimed near the target counts.
  let assist = false;
  tmpVec.copy(fps.aimPoint).project(world.camera);
  const sx = (tmpVec.x * 0.5 + 0.5) * window.innerWidth;
  const sy = (-tmpVec.y * 0.5 + 0.5) * window.innerHeight;
  const aimX = fps.locked ? window.innerWidth / 2 : clientX;
  const aimY = fps.locked ? window.innerHeight / 2 : clientY;
  const radius = def.hitRadius * Math.min(window.innerWidth, window.innerHeight) * 1.15 * (IS_TOUCH ? 1.3 : 1);
  if (tmpVec.z < 1 && Math.hypot(sx - aimX, sy - aimY) <= radius) assist = true;

  fps.shots--;
  stats.shots++;
  fps.nextShotAt = now + def.cooldown;
  updateAmmoPips();
  sound.play(def.sound, { side: fps.move.color });
  fireWeaponFx('player');
  if (def.key !== 'r') {
    spawnCasing();
    sound.play('casing');
  }
  const spread = def.spreadShots > 1 ? 0.85 : 0;
  const extraTracers = Math.max(0, def.spreadShots - 1);

  if (hits.length || assist) {
    const point = hits.length
      ? hits[0].point.clone()
      : raycaster.ray.at(world.camera.position.distanceTo(fps.aimPoint), new THREE.Vector3());
    for (let i = 0; i < extraTracers; i++) spawnTracer(point, spread);
    spawnTracer(point);
    onFpsHit(point, 'player');
  } else {
    const endpoint = raycaster.ray.at(16, tmpVec).clone();
    for (let i = 0; i < extraTracers; i++) spawnTracer(endpoint, spread);
    spawnTracer(endpoint);
    if (def.explosion) spawnExplosion(endpoint);
    onFpsMiss();
  }
}

function fireAIShot() {
  if (!fps || fps.mode !== 'ai' || fps.aiFired || fps.hit || fps.resolving) return;
  fps.aiFired = true;
  const now = performance.now();
  const def = fps.weapon;
  updateFpsCamera(now, now / 1000);
  world.camera.updateMatrixWorld(true);
  sound.play(def.sound, { side: fps.move.color });
  fireWeaponFx('ai');
  if (def.key !== 'r') {
    spawnCasing();
    sound.play('casing');
  }
  const point = fps.aimPoint.clone();
  const spread = def.spreadShots > 1 ? 0.85 : 0;
  for (let i = 0; i < Math.max(0, def.spreadShots - 1); i++) spawnTracer(point, spread);
  spawnTracer(point);
  onFpsHit(point, 'ai');
}

function onFpsHit(point, mode) {
  if (!fps || fps.hit) return;
  fps.hit = true;
  fps.resolving = true;
  fps.phase = 'resolving';
  const now = performance.now();

  if (mode === 'player') {
    stats.hits++;
    stats.kills++;
  } else {
    stats.losses++;
  }

  const def = fps.weapon;
  sound.play('impact', { side: fps.victimColor });
  if (def.explosion) sound.play('explosion', { side: fps.move.color });
  startVictimFall(fps.victim);
  spawnImpactBurst(point || fps.aimPoint, fps.victimColor, def);
  showHitmarker();

  if (mode === 'player') {
    showFpsToast(`${fps.targetName.toUpperCase()} ${def.killWord}`, 'gold');
    ui.fpsPrompt.textContent = 'TARGET NEUTRALISED';
    ui.fpsSide.textContent = 'SHOT CONFIRMED';
  } else {
    showFpsToast(`YOUR ${fps.targetName.toUpperCase()} IS DOWN`, 'crimson');
    ui.fpsPrompt.textContent = 'YOU HAVE BEEN HIT';
    ui.fpsSide.textContent = 'SOLDIER DOWN';
    ui.damageVignette.classList.add('show');
    flashScreen('crimson');
  }
  fps.finishAt = now + def.finishDelay;
}

function onFpsMiss() {
  if (!fps) return;
  ui.reticle.classList.add('miss');
  window.clearTimeout(onFpsMiss.reticleTimer);
  onFpsMiss.reticleTimer = window.setTimeout(() => ui.reticle.classList.remove('miss'), 190);
  if (fps.shots <= 0) {
    forceFinish('OUT OF AMMO — CAPTURE FORCED', 'gold');
    return;
  }
  ui.fpsPrompt.textContent = IS_TOUCH ? 'MISS · TAP TO FIRE AGAIN' : 'MISS · CLICK TO FIRE AGAIN';
  window.clearTimeout(onFpsMiss.promptTimer);
  onFpsMiss.promptTimer = window.setTimeout(() => {
    if (fps && fps.phase === 'active' && !fps.hit) updateFpsPromptLock();
  }, 900);
}

function forceFinish(text, kind = 'gold') {
  if (!fps || fps.resolving || fps.hit) return;
  fps.resolving = true;
  fps.phase = 'resolving';
  if (fps.mode === 'ai') {
    // Very unlikely fallback: make sure the soldier still goes down.
    startVictimFall(fps.victim);
  }
  ui.reticle.classList.add('hidden-reticle');
  showFpsToast(text, kind);
  ui.fpsPrompt.textContent = 'CAPTURE RESOLVED';
  sound.play('dry');
  fps.finishAt = performance.now() + 1000;
}

// ---------------------------------------------------------------------------
// Capture resolution, falls, impact effects, tracers, camera motion
// ---------------------------------------------------------------------------
function updateFpsCamera(now, time) {
  if (!fps) return;
  const f = fps;
  const def = f.weapon;
  const t = f.activeStart ? (now - f.activeStart) / 1000 : 0;
  let yaw = f.yaw;
  let pitch = f.pitch;
  if (f.mode === 'player') {
    if (!f.locked) {
      yaw += -f.aimNdc.x * 0.11 * def.aimScale;
      pitch += f.aimNdc.y * 0.075 * def.aimScale;
    }
  } else {
    const calm = f.aiFired ? 0.25 : 1;
    yaw += Math.sin(t * 1.25 + 0.4) * 0.013 * calm;
    pitch += Math.sin(t * 1.8) * 0.008 * calm;
  }
  const swayYaw = Math.sin(time * 0.85) * 0.0024;
  const swayPitch = Math.sin(time * 1.35 + 0.7) * 0.002;
  const rec = f.recoil * def.recoil * (f.scoped ? 0.55 : 1);
  tmpEuler.set(pitch + rec * 0.042 + swayPitch, yaw + swayYaw, Math.sin(time * 0.65) * 0.0022, 'YXZ');
  tmpQuat.setFromEuler(tmpEuler);
  world.camera.quaternion.copy(f.baseQuat).multiply(tmpQuat);
  const sh = def.shake * f.recoil;
  tmpVec.set(
    Math.sin(time * 0.8) * 0.006 + (Math.random() - 0.5) * sh,
    Math.sin(time * 1.1) * 0.004 + (Math.random() - 0.5) * sh,
    0,
  ).applyQuaternion(f.baseQuat);
  world.camera.position.copy(f.eyePos).add(tmpVec);
  // Scope zoom for the sniper, plus the weapon's normal FOV.
  const targetFov = f.scoped ? def.fov * 0.62 : def.fov;
  if (Math.abs(world.camera.fov - targetFov) > 0.05) {
    world.camera.fov += (targetFov - world.camera.fov) * 0.22;
    world.camera.updateProjectionMatrix();
  }
}

function startVictimFall(root) {
  if (!root) return;
  const model = root.userData.model;
  root.userData.falling = true;
  setDead(root, true);
  model.rotation.z = 0;
  model.position.y = 0;
  falls.push({
    root,
    model,
    start: performance.now(),
    duration: FALL_MS,
    startRotX: model.rotation.x,
  });
}

function updateFalls(now) {
  for (let i = falls.length - 1; i >= 0; i--) {
    const f = falls[i];
    const t = clamp((now - f.start) / f.duration, 0, 1);
    const e = Math.pow(t, 1.75);
    f.model.rotation.x = f.startRotX - e * 1.48;
    if (t >= 1) falls.splice(i, 1);
  }
}

let smokeTexture = null;
function getSmokeTexture() {
  if (smokeTexture) return smokeTexture;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(230,226,216,0.85)');
  grad.addColorStop(0.45, 'rgba(190,186,178,0.4)');
  grad.addColorStop(1, 'rgba(160,158,152,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  smokeTexture = new THREE.CanvasTexture(c);
  return smokeTexture;
}

const casingGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.042, 6);
const casingMat = new THREE.MeshStandardMaterial({ color: 0xd9a84c, roughness: 0.35, metalness: 0.85 });
const tmpRight = new THREE.Vector3();
const tmpUp = new THREE.Vector3();
const tmpFwd = new THREE.Vector3();

function cameraBasis() {
  world.camera.updateMatrixWorld(true);
  tmpRight.setFromMatrixColumn(world.camera.matrixWorld, 0);
  tmpUp.setFromMatrixColumn(world.camera.matrixWorld, 1);
  world.camera.getWorldDirection(tmpFwd);
}

// Ejects a spent shell from the right side of the first-person weapon.
function spawnCasing() {
  cameraBasis();
  const mesh = new THREE.Mesh(casingGeo, casingMat);
  mesh.position
    .copy(world.camera.position)
    .addScaledVector(tmpFwd, 0.62)
    .addScaledVector(tmpRight, 0.2)
    .addScaledVector(tmpUp, -0.14);
  mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
  world.scene.add(mesh);
  const vel = new THREE.Vector3()
    .addScaledVector(tmpRight, 1.3 + Math.random() * 0.9)
    .addScaledVector(tmpUp, 0.9 + Math.random() * 0.8)
    .addScaledVector(tmpFwd, -0.2 - Math.random() * 0.3);
  particles.push({
    mesh,
    vel,
    start: performance.now(),
    life: 0.8 + Math.random() * 0.3,
    gravity: -9.5,
    baseScale: 1,
    spin: (Math.random() - 0.5) * 26,
  });
}

// Adds soft muzzle smoke (or a larger back-blast cloud for the bazooka).
function spawnMuzzleSmoke(pos, scale = 1, back = false, dir = null) {
  const now = performance.now();
  const fwd = dir || tmpFwd;
  const puffs = scale > 2 ? 4 : 2;
  for (let i = 0; i < puffs; i++) {
    const mat = new THREE.SpriteMaterial({
      map: getSmokeTexture(),
      color: back ? 0x8d8880 : 0xb9b5ac,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      toneMapped: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(pos).add(
      new THREE.Vector3(
        (Math.random() - 0.5) * 0.06 * scale,
        (Math.random() - 0.5) * 0.06 * scale,
        (Math.random() - 0.5) * 0.06 * scale,
      ),
    );
    const bs = (0.11 + Math.random() * 0.05) * scale;
    sp.scale.setScalar(bs);
    world.scene.add(sp);
    const vel = new THREE.Vector3((Math.random() - 0.5) * 0.35, 0.25 + Math.random() * 0.35, (Math.random() - 0.5) * 0.35);
    if (back) vel.addScaledVector(fwd, -0.8);
    else vel.addScaledVector(fwd, 0.5 + Math.random() * 0.4);
    particles.push({
      mesh: sp,
      vel,
      start: now + i * 20,
      life: 0.35 + Math.random() * 0.25,
      gravity: 0.3,
      isSprite: true,
      disposeMaterial: true,
      spriteScale: bs,
      spriteGrow: 2.8,
      opacity0: 0.42,
    });
  }
}

const impactGeo = new THREE.SphereGeometry(0.03, 6, 5);
const impactMats = new Map();
function impactMaterial(color) {
  if (!impactMats.has(color)) {
    impactMats.set(color, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  }
  return impactMats.get(color);
}

function spawnImpactBurst(point, victimColor, def = {}, shotDir = null, scaleFactor = 1) {
  const now = performance.now();
  const origin = point.clone();
  const dir = shotDir ? shotDir.clone().normalize() : origin.clone().sub(world.camera.position).normalize();
  const palette = victimColor === 'w'
    ? [0x34465c, 0xd8cfba, 0x9c1f1f, 0x7d1717, 0xffd27a, 0x2c2620]
    : [0x6a2026, 0x33191c, 0x9c1f1f, 0x7d1717, 0xffd27a, 0x1c1714];
  const count = def.impactCount || 24;
  const force = def.impactForce || 1;

  for (let i = 0; i < count; i++) {
    const color = palette[i % palette.length];
    const mesh = new THREE.Mesh(impactGeo, impactMaterial(color));
    mesh.position.copy(origin).add(new THREE.Vector3((Math.random() - 0.5) * 0.1 * scaleFactor, (Math.random() - 0.5) * 0.12 * scaleFactor, (Math.random() - 0.5) * 0.1 * scaleFactor));
    const baseScale = (0.55 + Math.random() * 1.15) * scaleFactor;
    mesh.scale.setScalar(baseScale);
    world.scene.add(mesh);
    const vel = dir.clone().multiplyScalar((0.7 + Math.random() * 2.4) * force * scaleFactor);
    vel.x += (Math.random() - 0.5) * 2.4 * force;
    vel.y += (0.4 + Math.random() * 1.8) * force;
    vel.z += (Math.random() - 0.5) * 2.4 * force;
    particles.push({
      mesh,
      vel,
      start: now + Math.random() * 40,
      life: 0.42 + Math.random() * 0.5,
      gravity: -6.6,
      baseScale,
      spin: (Math.random() - 0.5) * 12,
    });
  }

  if (def.explosion) spawnExplosion(origin);

  // Bright impact flash
  if (world.glowTexture) {
    const mat = new THREE.SpriteMaterial({
      map: world.glowTexture,
      color: 0xffd6a0,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(origin);
    sprite.scale.setScalar(0.7 * scaleFactor);
    world.scene.add(sprite);
    particles.push({ mesh: sprite, vel: new THREE.Vector3(), start: now, life: 0.16, gravity: 0, isSprite: true, disposeMaterial: true });
  }
}

function spawnExplosion(point, scale = 1) {
  const now = performance.now();
  if (world.glowTexture) {
    const cols = [0xffd27a, 0xff8a3a, 0xffb055];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.SpriteMaterial({
        map: world.glowTexture,
        color: cols[i],
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const sp = new THREE.Sprite(m);
      sp.position.copy(point).add(new THREE.Vector3((Math.random() - 0.5) * 0.25 * scale, (Math.random() - 0.5) * 0.25 * scale, (Math.random() - 0.5) * 0.25 * scale));
      sp.scale.setScalar(0.9 * scale);
      world.scene.add(sp);
      particles.push({ mesh: sp, vel: new THREE.Vector3(), start: now, life: 0.34 + i * 0.08, gravity: 0, isSprite: true, disposeMaterial: true, spriteScale: 0.9 * scale, spriteGrow: 3.2 });
    }
  }
  for (let i = 0; i < 18; i++) {
    const color = i % 3 === 0 ? 0x2b2622 : i % 3 === 1 ? 0xff9b45 : 0x6b6257;
    const mesh = new THREE.Mesh(impactGeo, impactMaterial(color));
    mesh.position.copy(point).add(new THREE.Vector3((Math.random() - 0.5) * 0.4 * scale, (Math.random() - 0.5) * 0.4 * scale, (Math.random() - 0.5) * 0.4 * scale));
    const bs = 1.2 + Math.random() * 2.2;
    mesh.scale.setScalar(bs);
    world.scene.add(mesh);
    const vel = new THREE.Vector3((Math.random() - 0.5) * 5.5 * scale, (1 + Math.random() * 4) * scale, (Math.random() - 0.5) * 5.5 * scale);
    particles.push({ mesh, vel, start: now + Math.random() * 30, life: 0.5 + Math.random() * 0.5, gravity: -7.5, baseScale: bs, spin: (Math.random() - 0.5) * 14 });
  }
}

function updateParticles(now, dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    if (now < p.start) continue;
    const t = clamp((now - p.start) / p.life, 0, 1);
    if (t >= 1) {
      world.scene.remove(p.mesh);
      if (p.disposeMaterial && p.mesh.material) p.mesh.material.dispose();
      particles.splice(i, 1);
      continue;
    }
    if (p.isSprite) {
      if (p.vel) {
        p.vel.y += p.gravity * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
      }
      const bs = p.spriteScale || 0.7;
      p.mesh.scale.setScalar(bs * (1 + t * (p.spriteGrow || 2.2)));
      p.mesh.material.opacity = (1 - t) * (p.opacity0 ?? 0.95);
    } else {
      p.vel.y += p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.spin * dt;
      p.mesh.rotation.z += p.spin * 0.7 * dt;
      p.mesh.scale.setScalar(p.baseScale * (1 - t * 0.65));
    }
  }
}

function updateTracers(now) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    const tr = tracers[i];
    const t = clamp((now - tr.start) / (tr.life * 1000), 0, 1);
    if (t >= 1) {
      world.scene.remove(tr.line);
      tr.line.geometry.dispose();
      tr.line.material.dispose();
      tracers.splice(i, 1);
    } else {
      tr.line.material.opacity = 0.92 * (1 - t);
    }
  }
}

function updateCameraAnim(now) {
  if (!cameraAnim) return;
  const a = cameraAnim;
  const t = clamp((now - a.start) / a.duration, 0, 1);
  const e = easeInOutCubic(t);
  world.camera.position.lerpVectors(a.fromPos, a.toPos, e);
  world.camera.quaternion.slerpQuaternions(a.fromQuat, a.toQuat, e);
  if (a.fromFov !== undefined && a.toFov !== undefined) {
    world.camera.fov = THREE.MathUtils.lerp(a.fromFov, a.toFov, e);
    world.camera.updateProjectionMatrix();
  }
  if (t >= 1) {
    world.camera.position.copy(a.toPos);
    world.camera.quaternion.copy(a.toQuat);
    if (a.toFov !== undefined) {
      world.camera.fov = a.toFov;
      world.camera.updateProjectionMatrix();
    }
    cameraAnim = null;
    if (a.onComplete) a.onComplete();
  }
}

function finishCapture() {
  if (!fps || fps.finished) return;
  const f = fps;
  f.finished = true;
  fps = null;
  exitFpsLock();

  hideAllViewmodels();
  document.body.classList.remove('fps-active');
  ui.fpsHud.classList.add('hidden');
  ui.fpsHud.classList.remove('crimson-mode');
  ui.fpsHud.classList.remove('scoped');
  ui.damageVignette.classList.remove('show');
  ui.fpsToast.className = 'fps-toast';
  ui.reticle.className = 'reticle';
  ui.reticle.style.left = '50%';
  ui.reticle.style.top = '50%';
  canvas.style.cursor = 'default';

  // The victim has already fallen (or is removed immediately on a forced capture).
  if (f.victim) {
    world.removePiece(f.victim);
    f.victim.userData.inFps = false;
    f.victim.userData.falling = false;
    const fi = falls.findIndex((x) => x.root === f.victim);
    if (fi >= 0) falls.splice(fi, 1);
  }
  pieceRoots.delete(f.capturedSquare);
  if (f.shooter) f.shooter.userData.inFps = false;

  let result = null;
  try {
    result = chess.move(movePayload(f.move));
  } catch (err) {
    console.error('Capture commit failed', f.move, err);
  }

  let runTotal = 0;
  if (result) {
    runTotal = applyMoveMeshes(result, { captureRun: true });
    lastMove = { from: result.from, to: result.to };
    if (result.promotion) sound.play('move');
    if (chess.inCheck()) sound.play('check');
  }

  const revealRoot = pieceRoots.get(f.to) || f.shooter || null;
  if (revealRoot) revealRoot.userData.inFps = false;
  if (runTotal > 0 && revealRoot) revealRoot.visible = true;

  state = 'return';
  updateAfterPositionChange();
  refreshHighlights();

  const pose = world.getOverviewPose(world.camera.aspect, playerColor === 'b');
  const toQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pose.pos, pose.target, UP));
  cameraAnim = {
    mode: 'toOverview',
    fromPos: world.camera.position.clone(),
    fromQuat: world.camera.quaternion.clone(),
    toPos: pose.pos,
    toQuat,
    fromFov: world.camera.fov,
    toFov: 36,
    start: performance.now(),
    duration: FPS_RETURN_MS,
    onComplete: () => {
      cameraAnim = null;
      if (revealRoot) {
        revealRoot.visible = true;
        revealRoot.userData.inFps = false;
      }
      state = 'overview';
      canvas.style.cursor = 'default';
      const remaining = runTotal > FPS_RETURN_MS ? runTotal - FPS_RETURN_MS : 0;
      if (remaining > 30) later(finishTurnFlow, remaining + 40);
      else finishTurnFlow();
    },
  };
}

// ---------------------------------------------------------------------------
// Opponent turn flow and end of battle
// ---------------------------------------------------------------------------
function finishTurnFlow() {
  if (state !== 'overview') return;
  refreshHighlights();

  if (chess.isGameOver()) {
    busy = true;
    gameOver = true;
    updateAfterPositionChange();
    updateUndoButton();
    if (!gameOverShown) {
      gameOverShown = true;
      later(showGameOver, 430);
    }
    return;
  }

  if (chess.turn() === aiColor) {
    busy = true;
    updateUndoButton();
    if (chess.inCheck()) showAnnounce('CHECK', `THE ${SIDE_NAMES[aiColor]} KING IS HUNTED`, '');
    later(runAIMove, 560);
  } else {
    busy = false;
    updateAfterPositionChange();
    refreshHighlights();
    updateUndoButton();
    if (chess.inCheck()) showAnnounce('CHECK', 'YOUR KING IS UNDER FIRE', 'crimson');
  }
}

function runAIMove() {
  const aiName = SIDE_NAMES[aiColor];
  const aiTitle = sideTitle(aiColor);
  if (state !== 'overview' || chess.turn() !== aiColor || chess.isGameOver()) {
    finishTurnFlow();
    return;
  }
  busy = true;
  if (chess.inCheck()) {
    setTurnUI('CHECK!', `${aiName} HUNTS`, 'enemy check');
    setHint(`${aiTitle} is in check and looking for a way out…`);
  } else {
    setTurnUI(`${aiName} IS PLANNING`, 'CPU', 'enemy');
    setHint(`${aiTitle} is calculating its next move…`);
  }

  later(() => {
    if (state !== 'overview' || chess.turn() !== aiColor || chess.isGameOver()) return;
    let choice = null;
    try {
      choice = chooseAIMove(chess, 3, settings.difficulty);
    } catch (err) {
      console.error('AI search failed', err);
    }
    const verboseMoves = chess.moves({ verbose: true });
    if (!verboseMoves.length) {
      finishTurnFlow();
      return;
    }
    if (!choice) {
      const m0 = verboseMoves[0];
      choice = { from: m0.from, to: m0.to, promotion: m0.promotion };
    }
    const v =
      verboseMoves.find(
        (m) => m.from === choice.from && m.to === choice.to && (m.promotion || null) === (choice.promotion || null),
      ) || verboseMoves.find((m) => m.from === choice.from && m.to === choice.to);
    if (!v) {
      finishTurnFlow();
      return;
    }

    if (isCaptureMove(v)) {
      const capSquare = getCaptureSquare(v);
      const victim = pieceRoots.get(capSquare);
      const victimName = victim ? PIECE_NAMES[victim.userData.pieceType] : 'soldier';
      setTurnUI(`${SIDE_NAMES[aiColor]} IS AIMING`, 'DANGER', 'enemy');
      setHint(`${aiTitle} has its sights on your ${victimName.toLowerCase()}…`);
      later(() => {
        if (state === 'overview' && !chess.isGameOver() && fps === null) beginCapture(v, 'ai');
      }, 680);
    } else {
      setTurnUI(`${SIDE_NAMES[aiColor]} MOVES`, 'CPU', 'enemy');
      setHint(`${aiTitle} is on the move…`);
      commitNonCaptureMove(v);
    }
  }, 60);
}

function showGameOver() {
  if (state !== 'overview') return;
  busy = true;
  gameOver = true;

  let kicker = 'BATTLE OVER';
  let title = 'DRAW';
  let sub = 'The battle ends without a winner.';
  let kind = 'draw';
  let musicSide = null;

  if (chess.isCheckmate()) {
    if (chess.turn() === aiColor) {
      kicker = 'VICTORY';
      title = 'CHECKMATE';
      sub = `The ${sideTitle(aiColor)} king has fallen. The board is yours.`;
      kind = 'won';
      musicSide = playerColor;
    } else {
      kicker = 'DEFEAT';
      title = 'CHECKMATE';
      sub = `Your ${sideTitle(playerColor)} king has fallen. ${sideTitle(aiColor)} holds the board.`;
      kind = 'lost';
      musicSide = aiColor;
    }
  } else if (chess.isStalemate()) {
    kicker = 'DRAW';
    title = 'STALEMATE';
    sub = 'No legal moves remain. The battle ends level.';
  } else if (chess.isThreefoldRepetition()) {
    kicker = 'REPETITION';
    sub = 'Both armies repeated their moves too many times.';
  } else if (chess.isInsufficientMaterial()) {
    kicker = 'NO ATTACKERS';
    sub = 'Neither side has enough firepower left to win.';
  } else if (chess.isDrawByFiftyMoves()) {
    kicker = 'FIFTY MOVES';
    sub = 'Fifty moves passed without a capture or a pawn advance.';
  }

  ui.modalKicker.textContent = kicker;
  ui.modalTitle.textContent = title;
  ui.modalSub.textContent = sub;
  ui.modalCard.className = `modal-card ${kind}`;
  ui.statShots.textContent = String(stats.shots);
  ui.statAccuracy.textContent = stats.shots ? `${Math.round((stats.hits / stats.shots) * 100)}%` : '—';
  ui.statKills.textContent = String(stats.kills);
  ui.modal.classList.remove('hidden');

  setTurnUI('BATTLE OVER', 'RESULT');
  setHint('The battle is over. Start a new battle to fight again.');
  refreshHighlights();
  if (musicSide) sound.play('victory', { side: musicSide });
  else sound.play('draw');
}

// ---------------------------------------------------------------------------
// Per-frame FPS updates, viewmodel, idle motion
// ---------------------------------------------------------------------------
function updateFpsState(now, dt) {
  if (fps) fps.recoil = Math.max(0, fps.recoil - dt * 4.6);
  if (!fps || state !== 'fps') return;

  if (fps.phase === 'active') {
    const limitMs = (fps.mode === 'player' ? fps.weapon.timeLimit : AI_CLOCK_S) * 1000;
    const remain = clamp(1 - (now - fps.activeStart) / limitMs, 0, 1);
    ui.fpsTimerFill.style.transform = `scaleX(${remain})`;
    if (fps.mode === 'player') {
      if (remain <= 0) forceFinish('TIME UP — CAPTURE FORCED', 'gold');
      else if (fps.autoFire && !fps.resolving && !fps.hit && now >= fps.nextShotAt && now >= fps.readyAt) {
        firePlayerShot(lastMouseX, lastMouseY);
      }
    } else if (!fps.aiFired && now >= fps.aiFireAt) {
      fireAIShot();
    } else if (!fps.resolving && remain <= 0) {
      forceFinish(`HIT BY ${SIDE_NAMES[aiColor]}`, 'crimson');
    }
  }
  if (fps && fps.finishAt && now >= fps.finishAt) finishCapture();
}

function updateViewmodel(time) {
  const vm = activeVM();
  if (!vm) return;
  const active = fps && state === 'fps' && fps.phase !== 'intro' && !fps.scoped;
  const narrow = world.camera.aspect < 0.85;
  const basePos = narrow ? vm.mobilePos : vm.basePos;
  const baseRot = narrow ? vm.mobileRot : vm.baseRot;
  if (active) {
    const def = fps.weapon;
    const rec = fps.recoil * Math.min(1.4, def.recoil);
    const sx = Math.sin(time * 1.2) * 0.006;
    const sy = Math.cos(time * 1.7) * 0.005;
    vm.group.position.set(basePos.x + sx, basePos.y + sy + rec * 0.018, basePos.z + rec * 0.1);
    vm.group.rotation.set(baseRot.x + rec * 0.09 + sy * 0.3, baseRot.y + sx * 0.5, baseRot.z + Math.sin(time * 0.8) * 0.012);
    if (vm.flash.visible && performance.now() > fps.flashUntil) {
      vm.flash.visible = false;
      vm.muzzleLight.intensity = 0;
    }
  } else {
    vm.group.position.copy(basePos);
    vm.group.rotation.copy(baseRot);
    vm.flash.visible = false;
    vm.muzzleLight.intensity = 0;
  }
}

function updateIdle(time, dt) {
  for (const root of world.pieces) {
    if (!root.visible) continue;
    posePiece(root, time, dt);
  }
}

let lastFrame = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = Math.max(0, (now - lastFrame) / 1000);
  const dt = Math.min(0.05, Math.max(0.001, rawDt));
  lastFrame = now;
  const time = now / 1000;

  updateCameraAnim(now);
  updateAimWindup(now);
  if (state === 'fps' && fps && fps.phase !== 'intro') updateFpsCamera(now, time);
  updateFpsState(now, dt);
  updatePieceAnims(now);
  updateFalls(now);
  updateParticles(now, dt);
  updateTracers(now);
  updateIdle(time, dt);
  updateViewmodel(time);
  world.autoTune(rawDt);
  world.update(time, dt);
  world.render();
}

// ---------------------------------------------------------------------------
// Input events
// ---------------------------------------------------------------------------
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (!fps) return;
  if (fps.mode !== 'player') {
    if (locked) exitFpsLock();
    return;
  }
  fps.locked = locked;
  if (locked) {
    fps.aimNdc.set(0, 0);
    centerReticle();
  } else if (state === 'fps' && fps.phase !== 'resolving') {
    // Escape released the mouse: keep aiming with the free cursor.
    setFreeAimFromPointer(window.innerWidth / 2, window.innerHeight / 2);
    updateFpsPromptLock();
  }
});

document.addEventListener('pointerlockerror', () => {
  if (fps && fps.mode === 'player') {
    fps.locked = false;
    if (fps.phase === 'active') updateFpsPromptLock();
  }
});

window.addEventListener('mousemove', (e) => {
  if (!fps || fps.mode !== 'player' || state !== 'fps') return;
  if (fps.phase !== 'intro' && fps.phase !== 'active') return;
  if (fps.locked) {
    const sens = (fps.weapon ? fps.weapon.lookSens : 1) * 0.0021;
    fps.yaw = clamp(fps.yaw - (e.movementX || 0) * sens, -0.34, 0.34);
    fps.pitch = clamp(fps.pitch - (e.movementY || 0) * sens, -0.22, 0.22);
    fps.aimNdc.set(0, 0);
  } else {
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    setFreeAimFromPointer(e.clientX, e.clientY);
  }
});

window.addEventListener('pointermove', (e) => {
  // Touch aiming is handled by the touch drag handlers on the canvas.
  if (e.pointerType === 'touch') return;
  if (!(fps && fps.locked)) {
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  }
  if (state === 'overview') updateHover(e.clientX, e.clientY);
});

// ---------------------------------------------------------------------------
// Touch controls for the first-person capture
// ---------------------------------------------------------------------------
function endFpsTouch(e, cancelled) {
  if (e.pointerType !== 'touch' || !touchDrag || e.pointerId !== touchDrag.id) return;
  e.preventDefault();
  const drag = touchDrag;
  touchDrag = null;
  if (cancelled) return;
  if (!fps || fps.mode !== 'player' || state !== 'fps' || fps.phase !== 'active') return;
  if (drag.moved) return;
  // A quick tap fires at the tapped point.
  const rect = canvas.getBoundingClientRect();
  const x = clamp(e.clientX - rect.left, 8, window.innerWidth - 8);
  const y = clamp(e.clientY - rect.top, 8, window.innerHeight - 8);
  lastMouseX = x;
  lastMouseY = y;
  fps.touchX = x;
  fps.touchY = y;
  lastTouchFpsTs = performance.now();
  firePlayerShot(x, y);
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch') return;
  if (!fps || fps.mode !== 'player' || state !== 'fps') return;
  if (fps.phase !== 'intro' && fps.phase !== 'active') return;
  e.preventDefault();
  lastTouchFpsTs = performance.now();
  if (fps.phase !== 'active') return;
  const rect = canvas.getBoundingClientRect();
  const retX = clamp(Number.isFinite(fps.touchX) ? fps.touchX : window.innerWidth / 2, 18, window.innerWidth - 18);
  const retY = clamp(Number.isFinite(fps.touchY) ? fps.touchY : window.innerHeight / 2, 18, window.innerHeight - 18);
  touchDrag = {
    id: e.pointerId,
    startX: e.clientX - rect.left,
    startY: e.clientY - rect.top,
    retX,
    retY,
    moved: false,
    time: performance.now(),
  };
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    // Some browsers do not allow capture here.
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'touch' || !touchDrag || e.pointerId !== touchDrag.id) return;
  if (!fps || fps.mode !== 'player' || state !== 'fps' || fps.phase !== 'active') return;
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const dx = e.clientX - rect.left - touchDrag.startX;
  const dy = e.clientY - rect.top - touchDrag.startY;
  if (!touchDrag.moved && Math.hypot(dx, dy) > 10) touchDrag.moved = true;
  if (touchDrag.moved) {
    // Drag moves the crosshair. The finger can be anywhere on the screen.
    const x = clamp(touchDrag.retX + dx, 18, window.innerWidth - 18);
    const y = clamp(touchDrag.retY + dy, 18, window.innerHeight - 18);
    fps.touchX = x;
    fps.touchY = y;
    lastMouseX = x;
    lastMouseY = y;
    setFreeAimFromPointer(x, y);
  }
});

canvas.addEventListener('pointerup', (e) => endFpsTouch(e, false));
canvas.addEventListener('pointercancel', (e) => endFpsTouch(e, true));

// Big FIRE button on phones. It shoots where the crosshair is.
ui.touchFire.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  sound.unlock();
  sound.startAmbient();
  lastTouchFpsTs = performance.now();
  if (!fps || fps.mode !== 'player' || fps.phase !== 'active' || fps.hit || fps.resolving) return;
  firePlayerShot(lastMouseX, lastMouseY);
  if (fps && fps.weapon && fps.weapon.auto) fps.autoFire = true;
});
window.addEventListener('pointerup', () => {
  if (fps) fps.autoFire = false;
});

canvas.addEventListener('click', (e) => {
  sound.unlock();
  sound.startAmbient();
  if (fps && fps.mode === 'player') {
    // A tap on a phone is already handled by the touch handlers above.
    if (performance.now() - lastTouchFpsTs < 900) return;
    if (!fps.locked) {
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    }
    firePlayerShot(e.clientX, e.clientY);
    return;
  }
  if (state !== 'overview' || busy || gameOver) return;
  if (chess.turn() !== playerColor) return;
  if (!fps?.locked) {
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  }
  const pick = pickAt(e.clientX, e.clientY);
  if (!pick) {
    deselect();
    return;
  }
  handleSquareClick(pick.square);
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Hold the mouse button to keep firing the SMG.
canvas.addEventListener('mousedown', (e) => {
  if (e.button === 0 && fps && fps.mode === 'player' && fps.weapon && fps.weapon.auto) fps.autoFire = true;
});

window.addEventListener('mouseup', () => {
  if (fps) fps.autoFire = false;
});

window.addEventListener('pointerdown', () => {
  sound.unlock();
  sound.startAmbient();
});

// Phones need a real user gesture to unlock audio. Listen for a few kinds.
window.addEventListener('touchend', () => sound.unlock(), { passive: true });
window.addEventListener('keydown', () => sound.unlock());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) sound.unlock();
});

ui.soundBtn.addEventListener('click', () => {
  sound.unlock();
  sound.startAmbient();
  const next = !sound.muted;
  sound.setMuted(next);
  syncSoundButton();
  if (!next) sound.play('select');
});

ui.helpBtn.addEventListener('click', () => {
  sound.unlock();
  requestBriefing();
});

ui.undoBtn.addEventListener('click', () => {
  sound.unlock();
  undoMove();
});

ui.newGameBtn.addEventListener('click', () => {
  sound.unlock();
  requestBriefing();
});

ui.playAgainBtn.addEventListener('click', () => {
  sound.unlock();
  newGame();
});

// Briefing options: side, difficulty and battlefield.
ui.optSide.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-side]');
  if (!btn) return;
  settings.side = btn.dataset.side;
  saveSettings();
  syncSettingsUI();
});

ui.optDifficulty.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-difficulty]');
  if (!btn) return;
  settings.difficulty = btn.dataset.difficulty;
  saveSettings();
  syncSettingsUI();
});

ui.optTheme.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-theme]');
  if (!btn || !THEMES[btn.dataset.theme]) return;
  settings.theme = btn.dataset.theme;
  saveSettings();
  world.setTheme(settings.theme);
  syncSettingsUI();
});

ui.briefingStart.addEventListener('click', () => {
  sound.unlock();
  sound.startAmbient();
  saveSettings();
  markBriefingSeen();
  closeBriefing();
  newGame();
});

ui.briefingClose.addEventListener('click', () => {
  closeBriefing();
});

window.addEventListener('resize', () => {
  world.resize();
  if (state === 'overview' && !cameraAnim) applyOverviewCamera();
  else if (fps && fps.locked) centerReticle();
});

// ---------------------------------------------------------------------------
// Debug hooks (read-only state + helpers for automated checks)
// ---------------------------------------------------------------------------
window.__dg = {
  get chess() {
    return chess;
  },
  get state() {
    return state;
  },
  get fps() {
    return fps;
  },
  get pieceRoots() {
    return pieceRoots;
  },
  get legalTargets() {
    return legalTargets;
  },
  get selected() {
    return selectedSquare;
  },
  get playerColor() {
    return playerColor;
  },
  get aiColor() {
    return aiColor;
  },
  get settings() {
    return { ...settings };
  },
  get canUndo() {
    return canUndo();
  },
  get briefingOpen() {
    return briefingOpen;
  },
  get theme() {
    return world.themeName;
  },
  undo() {
    undoMove();
    return true;
  },
  get stats() {
    return stats;
  },
  get busy() {
    return busy;
  },
  get gameOver() {
    return gameOver;
  },
  set holdAI(value) {
    debugHoldAI = Boolean(value);
  },
  set holdWindup(value) {
    debugHoldWindup = Boolean(value);
  },
  set holdMove(value) {
    debugHoldMove = Boolean(value);
  },
  get aimWindup() {
    return aimWindup;
  },
  get capture() {
    return aimWindup;
  },
  get fx() {
    return { particles: particles.length, tracers: tracers.length, falls: falls.length };
  },
  newGame() {
    newGame();
  },
  squareToScreen(square) {
    const w = squareToWorld(square);
    const v = new THREE.Vector3(w.x, 0.62, w.z).project(world.camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
  },
  newGameWithFen(fen) {
    newGame(fen);
  },
  debugMove(from, to, promotion = 'q') {
    if (state !== 'overview' || busy || gameOver) return false;
    const verboseMoves = chess.moves({ verbose: true });
    const v =
      verboseMoves.find((m) => m.from === from && m.to === to && (m.promotion || null) === (promotion || null)) ||
      verboseMoves.find((m) => m.from === from && m.to === to);
    if (!v) return false;
    selectedSquare = null;
    legalTargets = [];
    world.clearHighlights();
    if (isCaptureMove(v)) {
      beginCapture(v, chess.turn() === playerColor ? 'player' : 'ai');
    } else {
      commitNonCaptureMove(v);
    }
    return true;
  },
};

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) return; // The dev server needs live files, so offline mode is only for the built site.
  if (!/^https?:$/.test(window.location.protocol)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Offline support did not start.', err);
    });
  });
}

function boot() {
  loadSettings();
  if (world.themeName !== settings.theme) world.setTheme(settings.theme);
  syncSettingsUI();
  syncSoundButton();
  registerServiceWorker();
  const saved = loadSavedGame();
  if (saved && restoreSavedGame(saved)) {
    // The saved battle is back on the board.
  } else {
    newGame();
    if (!briefingSeen()) openBriefing({ firstTime: true });
  }
  requestAnimationFrame(frame);
}

boot();

