// The start page of every game: ?seed=7, ?level=low|medium|high. With ?tool it does nothing by itself, and `orc see`
// steps and draws the game through `window.orc`.
import { Game, STEPS } from './game.js';
import { Host } from './host.js';
import { LEVELS, Player } from './play.js';
import { Sounds, decoded } from './sound.js';
import { Words } from './words.js';

const canvas = document.querySelector('canvas'), stopped = document.querySelector('#stop');
const params = new URLSearchParams(location.search), tool = params.has('tool');
const problems = [];
let running = true, workers = [], sound = null, maker = null;
// A page that holds the whole game in one file (orc publish --one-file) hands out its files and workers itself.
const { get, worker } = globalThis.orcInside ?? { get: (name) => fetch(name), worker: (name) => new Worker(`${name}.js`, { type: 'module' }) };

const store = {
  get(k, fb) { try { return localStorage.getItem(k) ?? fb; } catch { return fb; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch { /* private WebView */ } },
};

function note(p) { if (problems.length < 50 && !problems.some((q) => q.kind === p.kind && q.text === p.text && q.line === p.line)) { problems.push(p); if (!tool) console.error(p.text); } }
/** Ends the game with a sentence for whoever plays. */
function stop(title, text, showReload = !tool) {
  if (!running) return;
  running = false;
  document.querySelector('#loading')?.remove();
  for (const w of workers) w.terminate();
  maker?.terminate();
  sound?.close();
  try { if (document.pointerLockElement) document.exitPointerLock(); } catch { /* WebView */ }
  stopped.hidden = false;
  stopped.querySelector('h1').textContent = title;
  stopped.querySelector('p').textContent = text;
  const reloadBtn = document.querySelector('#btn-reload');
  if (reloadBtn) {
    reloadBtn.hidden = !showReload;
    reloadBtn.onclick = () => location.reload();
  }
}

async function open() {
  const no = (text) => Object.assign(new Error(text), { kind: 'card' });
  if (!navigator.gpu) {
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const android = /Android/.test(navigator.userAgent);
    const hint = ios
      ? 'This game requires WebGPU, which is available in iOS 26 / Safari 26+ (or WKWebView with WebGPU enabled).'
      : android
        ? 'This game requires WebGPU. Update Android System WebView / Chrome (v121+) and ensure hardware graphics are enabled.'
        : 'This browser cannot draw the game because WebGPU is unavailable. Open it in a current Chrome, Edge, or Safari 26+.';
    throw no(!isSecureContext ? `${hint} Also ensure the page is served over HTTPS or localhost.` : hint);
  }
  const isWin = /Windows/.test(navigator.userAgent);
  const tryAdapter = async (opts) => {
    try { return await navigator.gpu.requestAdapter(opts); } catch { return null; }
  };
  let adapter = null;
  let usedCompat = false;
  if (tool) {
    adapter = await tryAdapter({ forceFallbackAdapter: true });
  } else {
    const attempts = isWin
      ? [undefined, { powerPreference: 'low-power' }, { featureLevel: 'compatibility' }, { forceFallbackAdapter: true }, { featureLevel: 'compatibility', forceFallbackAdapter: true }]
      : [
          { powerPreference: 'high-performance' },
          undefined,
          { powerPreference: 'low-power' },
          { featureLevel: 'compatibility' },
          { featureLevel: 'compatibility', powerPreference: 'low-power' },
          { forceFallbackAdapter: true },
          { featureLevel: 'compatibility', forceFallbackAdapter: true },
        ];
    for (const opts of attempts) {
      adapter = await tryAdapter(opts);
      if (adapter) {
        usedCompat = Boolean(opts?.featureLevel === 'compatibility' || adapter.isCompatibilityMode);
        break;
      }
    }
  }
  if (!adapter) {
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const android = /Android/.test(navigator.userAgent);
    const tip = ios
      ? 'If you are inside an app WebView, open this link in Safari (iOS 26+) or enable WebGPU in Safari Feature Flags.'
      : android
        ? 'Your Android WebView or GPU driver currently blocks WebGPU. Try opening in Chrome (v130+), updating Android System WebView, or enabling Hardware Acceleration.'
        : `Ensure hardware acceleration is enabled.${/Linux/.test(navigator.userAgent) ? ' On Linux, enable Unsafe WebGPU Support and Vulkan in chrome://flags.' : ''}`;
    throw no(`Your device or WebView found no usable WebGPU adapter. ${tip}`);
  }
  let device;
  try {
    device = await adapter.requestDevice();
  } catch (e) {
    throw no(`WebGPU device creation failed on this device: ${e.message}`);
  }
  const answer = await get('game.wasm'), code = answer.ok ? await pieces('game.wasm', answer) : null;
  coming.done.add('game.wasm');
  if (!code) throw Object.assign(new Error('The game itself could not be loaded.'), { kind: 'file' });
  const module = await WebAssembly.compile(code);
  const isFallback = Boolean(adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter);
  const defaultLevel = (usedCompat || isFallback) ? 'low' : 'medium';
  const savedLevel = store.get('jetrail_level', defaultLevel);
  const levelName = LEVELS[params.get('level')] !== undefined ? params.get('level') : (LEVELS[savedLevel] !== undefined ? savedLevel : defaultLevel);
  const level = LEVELS[levelName] ?? 1, seed = /^\d+$/.test(params.get('seed') ?? '') ? BigInt(params.get('seed')) : 1n;
  const game = new Game(module, { seed, level });
  document.title = game.about.name;
  const host = new Host(device, canvas, note, { compatibility: usedCompat });
  device.lost.then(({ message, reason }) => { if (reason !== 'destroyed') { note({ kind: 'card', text: `the graphics card was lost: ${message}` }); stop('The graphics card stopped responding', 'Reload the page to go on.'); } });
  return { game, host, module, levelName, seed, words: new Words(document.querySelector('#words')) };
}

const coming = {
  sizes: JSON.parse(document.querySelector('#orc-files')?.textContent || 'null'),
  got: new Map(), done: new Set(), wanted: null, news: performance.now(), most: 0,
  heard(name, bytes = 0) { this.news = performance.now(); this.got.set(name, (this.got.get(name) ?? 0) + bytes); },
  part() {
    const all = this.wanted ? ['game.wasm', ...this.wanted] : this.sizes ? Object.keys(this.sizes).filter((n) => !n.startsWith('assets/engine/')) : ['game.wasm'], known = (n) => this.sizes?.[n] > 0;
    let there = 0, whole = 0;
    for (const n of all) { const size = known(n) ? this.sizes[n] : 1; whole += size; there += this.done.has(n) ? size : known(n) ? Math.min(this.got.get(n) ?? 0, size * 0.99) : 0; }
    return (this.most = Math.max(this.most, (this.wanted || this.sizes ? 1 : 0.1) * there / whole));
  },
};

async function pieces(name, answer) {
  try {
    if (!answer.body) return new Uint8Array(await answer.arrayBuffer());
    const parts = [], from = answer.body.getReader();
    for (let r; !(r = await from.read()).done;) { parts.push(r.value); coming.heard(name, r.value.length); }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  } catch { return null; }
}
const address = (path) => `assets/${path.split('/').map(encodeURIComponent).join('/')}`;
async function file(path) {
  const name = `assets/${path}`, answer = await get(address(path)).catch(() => null), bytes = answer?.ok ? await pieces(name, answer) : null;
  coming.done.add(name);
  coming.heard(name);
  if (bytes) return bytes;
  if (!(globalThis.orcInside && path.startsWith('engine/'))) note({ kind: 'file', text: `assets/${path} didn't come` });
  return null;
}

function sounds({ game, module }) {
  if (!game.sounds.length) return null;
  const made = new Map(), order = [], files = game.sounds.filter((s) => s.file).map((s) => s.file), bytes = new Map(), unread = [...files];
  const fetched = (f) => bytes.get(f) ?? bytes.set(f, get(address(f)).then((a) => (a.ok ? a.arrayBuffer() : null)).catch(() => null).then((b) => { if (!b) note({ kind: 'file', text: `assets/${f} didn't come` }); return b; })).get(f);
  const read = async ({ file: f, loops }) => {
    const b = await fetched(f);
    unread.splice(unread.indexOf(f), 1);
    if (!unread.includes(f)) bytes.delete(f);
    if (!b || !(globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext)) return null;
    try { return { buffer: await decoded(new Uint8Array(b.slice(0)), !loops) }; } catch { note({ kind: 'file', text: `assets/${f} can't be read as a sound` }); return null; }
  };
  const make = (i) => (game.sounds[i].file ? read(game.sounds[i]) : new Promise((done) => {
    made.set(i, done);
    order.push(i);
    if (order.length < game.sounds.length - files.length) return;
    const w = maker = worker('sound-worker');
    w.onmessage = ({ data }) => { if (data.done) w.terminate(); else made.get(data.i)(data.samples && { samples: data.samples }); };
    w.onerror = (e) => { e.preventDefault(); w.terminate(); };
    w.postMessage({ module, order });
  }));
  const own = game.about.actions.some((a) => a.keys.includes('KeyM')), sign = document.querySelector('#sound');
  let gone = 0;
  const show = () => { sign.textContent = s.off ? 'Sound off (M)' : 'Sound on (M)'; sign.hidden = false; clearTimeout(gone); gone = setTimeout(() => { sign.hidden = true; }, 1500); };
  const s = new Sounds(game.sounds, make, { keep: !own, used: () => { if (s.off) show(); } });
  s.fetch = () => files.forEach(fetched);
  for (const e of ['keydown', 'pointerdown', 'click', 'touchend']) {
    addEventListener(e, (ev) => { if (ev.key !== 'Escape') s.wake(e !== 'keydown'); }, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => s.sleep(document.hidden));
  if (!own) addEventListener('keydown', (e) => { if (s.used && e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) { s.mute(); show(); } });
  s.showToast = show;
  return s;
}

const PAUSE = 1500;
function curtain(name) {
  const page = document.createElement('div'), title = page.appendChild(document.createElement('div')), track = page.appendChild(document.createElement('div')), line = track.appendChild(document.createElement('div'));
  page.id = 'loading';
  page.setAttribute('role', 'status');
  title.textContent = name;
  page.style.cssText = 'position:fixed;inset:0;display:grid;place-content:center;justify-items:center;gap:18px;padding:16px;text-align:center;background:#06152C;color:#FFF8E8;font:600 24px Letters,system-ui,sans-serif;letter-spacing:.08em;z-index:80';
  track.style.cssText = 'width:min(240px,60vw);height:3px;background:#ffffff1c;border-radius:99px;overflow:hidden';
  line.style.cssText = 'height:100%;width:0;background:#FFC95C';
  stopped.before(page);
  return { name: (text) => { title.textContent = text; }, show: (part) => { line.style.width = `${Math.round(part * 100)}%`; }, end: () => page.remove() };
}
const PATIENCE = 20000;

/** For whoever plays: the game's steps follow the clock here, and only here. */
function live({ game, host, module, levelName, seed, words }, cover) {
  const keys = new Set(), taps = new Set();
  const { actions, mouse } = game.about;
  const known = new Set(actions.flatMap((a) => a.keys));
  const actionIndex = Object.fromEntries(actions.map((a, i) => [a.name, i]));
  const bitOf = (name) => (actionIndex[name] !== undefined ? 1 << actionIndex[name] : 0);

  const look = [0, 0], point = [0, 0];
  let wheel = 0, pulseBits = 0, joyBits = 0, btnBits = 0;

  // Settings & preferences
  let sensitivity = Math.max(0.4, Math.min(2.2, parseFloat(store.get('jetrail_sens', '1.0')) || 1.0));
  let touchMode = store.get('jetrail_touch', 'auto');
  let currentLevel = levelName;
  let seenTouch = matchMedia('(any-pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0;
  let paused = false;
  let curState = 'menu';
  let endTimer = 0;
  let bestSteps = Math.max(0, parseInt(store.get('jetrail_best', '0'), 10) || 0);

  // DOM refs
  const wordsEl = document.querySelector('#words');
  const menuOverlay = document.querySelector('#menu-overlay');
  const hudActions = document.querySelector('#hud-actions');
  const touchHud = document.querySelector('#touch-hud');
  const endActions = document.querySelector('#end-actions');
  const pauseOverlay = document.querySelector('#pause-overlay');
  const bestPill = document.querySelector('#menu-best');
  const modeNote = document.querySelector('#menu-mode-note');
  const boostBtn = document.querySelector('#btn-boost');
  const boostPips = document.querySelectorAll('#boost-pips .pip');
  const fireBtn = document.querySelector('#btn-fire');

  const isTouchActive = () => touchMode === 'on' || (touchMode === 'auto' && seenTouch);
  const lockSupported = typeof canvas.requestPointerLock === 'function';

  const down = (code) => { keys.add(code); taps.add(code); }, up = (code) => keys.delete(code), none = () => { keys.clear(); taps.clear(); joyBits = 0; btnBits = 0; };
  const releaseLock = () => { try { if (document.pointerLockElement) document.exitPointerLock(); } catch { /* WebView */ } };
  const tryLock = () => {
    if (mouse !== 'look' || isTouchActive() || !lockSupported || paused || curState !== 'playing') return;
    if (document.pointerLockElement === canvas) return;
    try { Promise.resolve(canvas.requestPointerLock()).catch(refused); } catch { refused(); }
  };

  sound = sounds({ game, module });

  // Sync UI state helpers
  const formatTime = (steps) => `${Math.floor(steps / 60)}.${Math.floor((steps % 60) / 6)}s`;
  const syncSettingsUI = () => {
    const off = !!sound?.off;
    const sndLabel = off ? 'SOUND: OFF' : 'SOUND: ON';
    document.querySelector('#btn-menu-sound').textContent = sndLabel;
    document.querySelector('#set-sound').textContent = off ? 'OFF' : 'ON';
    document.querySelector('#btn-pause-sound').textContent = sndLabel;
    document.querySelector('#btn-top-sound').textContent = off ? 'MUTE' : 'SND';
    document.querySelector('#btn-menu-quality').textContent = `QUALITY: ${currentLevel === 'medium' ? 'MED' : currentLevel.toUpperCase()}`;
    document.querySelectorAll('#set-quality .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === currentLevel));
    document.querySelectorAll('#set-touch .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === touchMode));
    document.querySelector('#set-sens').value = String(sensitivity);
    document.querySelector('#pause-sens').value = String(sensitivity);
    if (bestSteps > 0) {
      bestPill.textContent = `BEST ${formatTime(bestSteps)}`;
      bestPill.hidden = false;
    } else {
      bestPill.hidden = true;
    }
    modeNote.textContent = isTouchActive() ? 'Touch controls active' : 'Mouse & keyboard ready';
  };

  // Menu tabs
  document.querySelectorAll('.menu-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      document.querySelectorAll('.menu-tab').forEach((t) => {
        const active = t.dataset.tab === target;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.tab-pane').forEach((p) => { p.hidden = p.dataset.pane !== target; });
    });
  });

  const toggleSound = () => {
    if (!sound) return;
    sound.wake(true);
    sound.mute();
    sound.showToast?.();
    syncSettingsUI();
  };

  const switchQuality = (lvl) => {
    if (!Object.hasOwn(LEVELS, lvl) || lvl === currentLevel) return;
    currentLevel = lvl;
    store.set('jetrail_level', lvl);
    host.reset();
    game.free();
    game = new Game(module, { seed, level: LEVELS[lvl] });
    words.shown = '';
    syncSettingsUI();
  };

  document.querySelector('#btn-menu-sound').addEventListener('click', toggleSound);
  document.querySelector('#set-sound').addEventListener('click', toggleSound);
  document.querySelector('#btn-pause-sound').addEventListener('click', toggleSound);
  document.querySelector('#btn-top-sound').addEventListener('click', toggleSound);
  document.querySelector('#btn-menu-quality').addEventListener('click', () => {
    const order = ['low', 'medium', 'high'];
    switchQuality(order[(order.indexOf(currentLevel) + 1) % order.length]);
  });
  document.querySelectorAll('#set-quality .seg-btn').forEach((b) => b.addEventListener('click', () => switchQuality(b.dataset.val)));
  document.querySelectorAll('#set-touch .seg-btn').forEach((b) => b.addEventListener('click', () => {
    touchMode = b.dataset.val;
    store.set('jetrail_touch', touchMode);
    syncSettingsUI();
  }));
  const onSens = (e) => {
    sensitivity = parseFloat(e.target.value) || 1.0;
    store.set('jetrail_sens', sensitivity);
    syncSettingsUI();
  };
  document.querySelector('#set-sens').addEventListener('input', onSens);
  document.querySelector('#pause-sens').addEventListener('input', onSens);

  const launchGame = () => {
    sound?.wake(true);
    paused = false;
    pauseOverlay.hidden = true;
    menuOverlay.hidden = true;
    wordsEl.classList.remove('menu-hidden');
    pulseBits |= bitOf('begin');
    if (!isTouchActive()) tryLock();
  };

  const restartRun = () => {
    sound?.wake(true);
    paused = false;
    pauseOverlay.hidden = true;
    endActions.hidden = true;
    pulseBits |= bitOf('restart');
    if (!isTouchActive()) tryLock();
  };

  const returnToMenu = () => {
    paused = false;
    pauseOverlay.hidden = true;
    endActions.hidden = true;
    none();
    releaseLock();
    pulseBits |= bitOf('menu');
  };

  document.querySelector('#btn-play').addEventListener('click', launchGame);
  document.querySelector('#btn-top-restart').addEventListener('click', restartRun);
  document.querySelector('#btn-end-restart').addEventListener('click', restartRun);
  document.querySelector('#btn-pause-restart').addEventListener('click', restartRun);
  document.querySelector('#btn-top-menu').addEventListener('click', () => {
    if (curState === 'playing') {
      paused = true;
      none();
      releaseLock();
      pauseOverlay.hidden = false;
    } else {
      returnToMenu();
    }
  });
  document.querySelector('#btn-end-menu').addEventListener('click', returnToMenu);
  document.querySelector('#btn-pause-menu').addEventListener('click', returnToMenu);
  document.querySelector('#btn-pause-resume').addEventListener('click', () => {
    paused = false;
    pauseOverlay.hidden = true;
    if (!isTouchActive()) tryLock();
  });

  // Keyboard handling
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Escape' && curState === 'playing' && !isTouchActive()) {
      paused = !paused;
      pauseOverlay.hidden = !paused;
      if (paused) { none(); releaseLock(); }
      return;
    }
    if (!known.has(e.code)) return;
    if (curState === 'menu') {
      // On menu, Space/Enter or movement keys take off cleanly; keep tab focus accessible otherwise
      if (['Space', 'Enter', 'NumpadEnter', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) {
        e.preventDefault();
        launchGame();
      }
      return;
    }
    if (paused) return;
    e.preventDefault();
    if (!e.repeat) down(e.code);
  });
  addEventListener('keyup', (e) => up(e.code));
  addEventListener('blur', () => { none(); });
  addEventListener('pointerup', (e) => { if (e.pointerType !== 'touch') up(`Mouse${e.button}`); });

  // Desktop mouse + pointer lock
  let had = false, loose = false, near = false;
  const refused = () => { loose = !had; };
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) { had = true; loose = false; }
    else if (had && curState === 'playing' && !isTouchActive() && !paused) {
      paused = true;
      none();
      pauseOverlay.hidden = false;
    }
  });
  document.addEventListener('pointerlockerror', refused);
  document.documentElement.addEventListener('mouseleave', () => { near = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      if (!seenTouch) { seenTouch = true; syncSettingsUI(); }
      return;
    }
    if (curState === 'menu') {
      // Clicking the 3D scene behind the menu also starts takeoff smoothly
      launchGame();
      return;
    }
    if (curState !== 'playing' || paused) return;
    if (mouse === 'look' && lockSupported && document.pointerLockElement !== canvas) {
      tryLock();
      if (!loose) return;
    }
    down(`Mouse${e.button}`);
  });
  addEventListener('mousemove', (e) => {
    if (e.pointerType === 'touch') return;
    if (curState === 'menu') {
      look[0] += e.movementX * 0.0014;
      look[1] -= e.movementY * 0.0014;
    } else if (!paused && (document.pointerLockElement === canvas || (loose && near))) {
      look[0] += e.movementX * 0.0022 * sensitivity;
      look[1] -= e.movementY * 0.0022 * sensitivity;
    }
    near = true;
    point[0] = e.clientX / innerWidth * 2 - 1;
    point[1] = 1 - e.clientY / innerHeight * 2;
  });
  addEventListener('wheel', (e) => {
    if (curState === 'playing' && !paused) wheel -= Math.max(-1, Math.min(1, e.deltaY / [100, 3, 1][e.deltaMode]));
  }, { passive: true });

  // ---------- Multi-Touch Controls (Android & iOS WebView) ----------
  const joyZone = document.querySelector('#joy-zone');
  const joyBase = document.querySelector('#joy-base');
  const joyKnob = document.querySelector('#joy-knob');
  const lookZone = document.querySelector('#look-zone');

  let joyId = null, joyOrigin = [0, 0];
  let lookId = null, lookPrev = [0, 0];
  let fireId = null, firePrev = [0, 0];
  let boostId = null;
  const JOY_MAX = 46, JOY_DEAD = 10;

  const resetJoy = () => {
    joyId = null;
    joyBits = 0;
    joyBase.classList.remove('active');
    joyKnob.style.transform = 'translate(0px, 0px)';
  };
  const updateJoy = (cx, cy) => {
    let dx = cx - joyOrigin[0], dy = cy - joyOrigin[1];
    const dist = Math.hypot(dx, dy);
    if (dist > JOY_MAX) { dx = dx / dist * JOY_MAX; dy = dy / dist * JOY_MAX; }
    joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    let bits = 0;
    if (dist > JOY_DEAD) {
      if (dx < -JOY_DEAD) bits |= bitOf('left');
      if (dx > JOY_DEAD) bits |= bitOf('right');
      if (dy < -JOY_DEAD) bits |= bitOf('ahead');
      if (dy > JOY_DEAD) bits |= bitOf('back');
    }
    joyBits = bits;
  };

  joyZone.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    seenTouch = true;
    sound?.wake(true);
    if (joyId !== null) return;
    joyId = e.pointerId;
    joyZone.setPointerCapture?.(e.pointerId);
    const rect = joyBase.getBoundingClientRect();
    joyOrigin = [rect.left + rect.width / 2, rect.top + rect.height / 2];
    joyBase.classList.add('active');
    updateJoy(e.clientX, e.clientY);
  });
  joyZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joyId) return;
    e.preventDefault();
    updateJoy(e.clientX, e.clientY);
  });
  const endJoy = (e) => { if (e.pointerId === joyId) resetJoy(); };
  joyZone.addEventListener('pointerup', endJoy);
  joyZone.addEventListener('pointercancel', endJoy);

  const touchLookSensitivity = () => 0.0058 * sensitivity * (720 / Math.max(360, Math.min(innerWidth, innerHeight) * 1.4));
  lookZone.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    seenTouch = true;
    sound?.wake(true);
    if (lookId !== null) return;
    lookId = e.pointerId;
    lookZone.setPointerCapture?.(e.pointerId);
    lookPrev = [e.clientX, e.clientY];
  });
  lookZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookId) return;
    e.preventDefault();
    const s = touchLookSensitivity();
    look[0] += (e.clientX - lookPrev[0]) * s;
    look[1] -= (e.clientY - lookPrev[1]) * s;
    lookPrev = [e.clientX, e.clientY];
  });
  const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
  lookZone.addEventListener('pointerup', endLook);
  lookZone.addEventListener('pointercancel', endLook);

  // Fire button: hold to shoot AND drag to track moving orbs!
  fireBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    seenTouch = true;
    sound?.wake(true);
    if (fireId !== null) return;
    fireId = e.pointerId;
    fireBtn.setPointerCapture?.(e.pointerId);
    firePrev = [e.clientX, e.clientY];
    fireBtn.classList.add('pressed');
    btnBits |= bitOf('fire');
  });
  fireBtn.addEventListener('pointermove', (e) => {
    if (e.pointerId !== fireId) return;
    e.preventDefault();
    const s = touchLookSensitivity();
    look[0] += (e.clientX - firePrev[0]) * s;
    look[1] -= (e.clientY - firePrev[1]) * s;
    firePrev = [e.clientX, e.clientY];
  });
  const endFire = (e) => {
    if (e.pointerId !== fireId) return;
    fireId = null;
    fireBtn.classList.remove('pressed');
    btnBits &= ~bitOf('fire');
  };
  fireBtn.addEventListener('pointerup', endFire);
  fireBtn.addEventListener('pointercancel', endFire);

  // Boost button
  boostBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    seenTouch = true;
    sound?.wake(true);
    if (boostId !== null) return;
    boostId = e.pointerId;
    boostBtn.setPointerCapture?.(e.pointerId);
    boostBtn.classList.add('pressed');
    btnBits |= bitOf('boost');
    pulseBits |= bitOf('boost');
  });
  const endBoost = (e) => {
    if (e.pointerId !== boostId) return;
    boostId = null;
    boostBtn.classList.remove('pressed');
    btnBits &= ~bitOf('boost');
  };
  boostBtn.addEventListener('pointerup', endBoost);
  boostBtn.addEventListener('pointercancel', endBoost);

  // Menu subtle touch parallax when dragging on canvas behind menu
  menuOverlay.addEventListener('pointermove', (e) => {
    if (curState === 'menu' && e.pointerType === 'touch') {
      look[0] += (e.movementX || 0) * 0.002;
      look[1] -= (e.movementY || 0) * 0.002;
    }
  });

  const wrong = (e) => { console.error(e); note({ kind: 'game', text: e.message }); stop('The game stopped', `${e.message} Reload the page to start again.`); };
  if (game.i.has('orc_job')) workers = Array.from({ length: Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) }, () => {
    const w = worker('worker');
    w.postMessage({ module });
    w.busy = 0;
    w.onmessage = ({ data }) => { w.busy -= 1; coming.news = performance.now(); if (data.error) wrong(Error(data.error)); else if (running) game.jobDone(data.result); };
    w.onerror = (e) => wrong(Error(e.message || 'a background worker failed'));
    return w;
  });
  let asked = 0, answered = 0;
  coming.wanted = [];
  const background = () => {
    const before = asked;
    let jobs = 0;
    for (const { i, path } of game.wants()) { asked += 1; coming.wanted.push(`assets/${path}`); file(path).then((b) => { if (running) game.give(i, b); }).catch(wrong).then(() => { answered += 1; }); }
    for (;;) {
      const free = workers.filter((w) => w.busy < 2).sort((a, b) => a.busy - b.busy)[0], job = free && game.job();
      if (!job) return jobs > 0 || asked > before;
      jobs += 1;
      free.busy += 1;
      free.postMessage({ job }, [job.buffer]);
    }
  };
  let last = null, owed = 0;
  const tells = game.i.has('orc_took') && !Object.hasOwn(LEVELS, params.get('level') ?? '');
  let work = 0, waiting = false, framePaused = false, pauses = 0;
  document.addEventListener('visibilitychange', () => {
    framePaused = true; pauses += 1; work = 0;
    if (document.hidden) { none(); resetJoy(); lookId = null; fireId = null; boostId = null; }
  });
  const measure = (between) => {
    if (between >= PAUSE) { pauses += 1; work = 0; }
    if (!waiting) {
      const from = performance.now(), before = pauses, done = () => { waiting = false; };
      waiting = true;
      host.device.queue.onSubmittedWorkDone().then(() => { if (before === pauses) work = performance.now() - from; }, () => {}).then(done);
    }
    if (between > 0 && between < PAUSE && !framePaused && !document.hidden) { window.orcTook = { between, work }; if (tells) game.took(between, work); }
    if (!document.hidden) framePaused = false;
  };
  const fit = () => {
    const cap = isTouchActive() ? 1.75 : 2;
    const scale = Math.min(devicePixelRatio || 1, cap);
    const width = Math.max(1, Math.round(innerWidth * scale)), height = Math.max(1, Math.round(innerHeight * scale));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    return [width, height];
  };
  const paint = (between) => {
    host.run(game.draw(...fit(), between));
    if (curState === 'menu') {
      words.show('', innerWidth, innerHeight);
      return;
    }
    let wText = game.words();
    if (curState === 'playing') {
      const lines = wText.split('\n');
      const menuEnd = lines.findIndex((l) => l.includes('M: sound on or off'));
      const trimmed = menuEnd >= 0 ? lines.slice(menuEnd + 1) : lines;
      wText = (isTouchActive()
        ? trimmed.filter((l) => !l.includes('WASD drift') && !l.includes('Every hit refills your jets') && !/^box b 0\.000 3\.000 90\.000 11\.200 /.test(l))
        : trimmed
      ).join('\n');
    }
    words.show(wText, innerWidth, innerHeight);
  };

  const syncStateUI = () => {
    const nums = game.numbers();
    const st = nums.state;
    const b = Number(nums.best || 0);
    if (b > 0 && (bestSteps === 0 || b < bestSteps)) {
      bestSteps = b;
      store.set('jetrail_best', bestSteps);
    }
    if (st !== curState) {
      curState = st;
      clearTimeout(endTimer);
      if (st === 'menu') {
        paused = false;
        pauseOverlay.hidden = true;
        endActions.hidden = true;
        hudActions.hidden = true;
        touchHud.hidden = true;
        menuOverlay.hidden = false;
        wordsEl.classList.add('menu-hidden');
        releaseLock();
        syncSettingsUI();
      } else if (st === 'playing') {
        menuOverlay.hidden = true;
        endActions.hidden = true;
        wordsEl.classList.remove('menu-hidden');
        hudActions.hidden = false;
        touchHud.hidden = !isTouchActive();
      } else {
        // Won or Lost
        menuOverlay.hidden = true;
        hudActions.hidden = true;
        touchHud.hidden = true;
        pauseOverlay.hidden = true;
        wordsEl.classList.remove('menu-hidden');
        releaseLock();
        none();
        syncSettingsUI();
        endTimer = setTimeout(() => {
          if (curState === 'won' || curState === 'lost') endActions.hidden = false;
        }, 650);
      }
      // Optional native WebView bridge event
      try { window.dispatchEvent(new CustomEvent('jetrail:state', { detail: nums })); } catch { /* noop */ }
    } else if (st === 'playing') {
      touchHud.hidden = !isTouchActive() || paused;
      const charge = Number(nums.charge ?? 0);
      boostBtn.classList.toggle('empty', charge <= 0);
      boostPips.forEach((p, idx) => p.classList.toggle('on', idx < charge));
    }
  };

  const frame = (now) => {
    if (!running) return;
    try {
      owed = Math.min(owed + (last === null ? 0 : (now - last) / 1000 * STEPS), 6);
      const between = last === null ? 0 : now - last;
      last = now;
      if (paused && curState === 'playing') {
        owed = 0;
        taps.clear();
        look.fill(0);
        wheel = 0;
      } else {
        while (owed >= 1) {
          let held = joyBits | btnBits | pulseBits;
          actions.forEach((a, k) => { if (a.keys.some((c) => keys.has(c) || taps.has(c))) held |= 1 << k; });
          const bound = mouse === 'look' ? { look: [...look], point: [0, 0] } : { look: [0, 0], point: mouse === 'point' ? [...point] : [0, 0] };
          game.step({ held, ...bound, wheel });
          sound?.hear(game.heard, game.steps, () => game.camera());
          taps.clear();
          pulseBits = 0;
          look.fill(0);
          wheel = 0;
          owed -= 1;
        }
      }
      background();
      const why = game.problem();
      if (why) throw Error(why);
      paint(owed);
      syncStateUI();
      sound?.look(() => game.camera());
      measure(between);
    } catch (e) { return wrong(e); }
    requestAnimationFrame(frame);
  };

  const settled = async () => {
    for (coming.news = performance.now(); running && performance.now() - coming.news < PATIENCE; await new Promise((done) => { setTimeout(done, 30); })) {
      background();
      const why = game.problem();
      if (why) throw Error(why);
      if (answered === asked && workers.every((w) => !w.busy)) return true;
    }
    return false;
  };
  (async () => {
    let all = await settled();
    for (let i = 0; running && i < 8; i++) {
      paint(0);
      await host.device.queue.onSubmittedWorkDone().catch(() => {});
      if (!running) return;
      const more = background(), why = game.problem();
      if (why) throw Error(why);
      if (!all || !more) break;
      all = await settled();
    }
    if (!running) return;
    cover.end();
    sound?.fetch();
    none();
    look.fill(0);
    wheel = 0;
    syncSettingsUI();
    menuOverlay.hidden = false;
    wordsEl.classList.add('menu-hidden');
    requestAnimationFrame(frame);
  })().catch(wrong);
}

/** For the tools: everything happens when it is asked for, and nothing by the clock. */
function driven({ game, host, words, module }) {
  const settle = () => game.settle(file);
  return {
    about: game.about,
    problems,
    start(play) { this.player = new Player(game, play); },
    again(play) { game.free(); game = new Game(module, play); this.player = new Player(game, play); },
    look(...a) { game.look(...a); },
    async go(n) {
      let gone = 0, over = false;
      for (await settle(); gone < n; gone++, await settle()) if (!this.player?.next()) { if (this.player) { over = true; break; } game.step(); }
      return { gone, over, judged: this.player?.judged ?? [] };
    },
    async draw() {
      const width = canvas.width = innerWidth, height = canvas.height = innerHeight;
      let drawn = host.run(game.draw(width, height, 1));
      for (let i = 0; i < 8 && await settle(); i++) drawn = host.run(game.draw(width, height, 1));
      words.show(game.words(), width, height);
      await document.fonts.ready;
      await host.done();
      return { step: game.steps, camera: game.camera(), drawn: { ...drawn, words: words.place.childElementCount, width, height }, numbers: game.numbers(), problem: game.problem() };
    },
  };
}

const plain = (e) => ({ kind: e.kind ?? (e.name === 'StreamError' ? 'stream' : 'game'), text: e.message, fix: e.fix, line: e.line });
if (tool) {
  const safe = (work) => async (...a) => { try { return { ok: await work(...a) }; } catch (e) { return { wrong: plain(e) }; } };
  window.orc = open().then(driven).then((o) => ({ ok: true, about: o.about, problems, start: safe(async (p) => o.start({ ...p, seed: BigInt(p.seed) })), go: safe((n) => o.go(n)), draw: safe(() => o.draw()), look: safe(async (...a) => o.look(...a)), again: safe(async (p) => o.again({ ...p, seed: BigInt(p.seed) })) }), (e) => ({ ok: false, wrong: plain(e), problems }));
} else {
  const cover = curtain(coming.sizes ? document.title : ''), moves = setInterval(() => { if (running) cover.show(coming.part()); else clearInterval(moves); }, 50);
  open().then(async (o) => { cover.name(o.game.about.name); if (running) live(o, cover); }).catch((e) => { note(plain(e)); stop('This game cannot start here', e.message); });
  const done = cover.end;
  cover.end = () => { clearInterval(moves); done(); };
}
