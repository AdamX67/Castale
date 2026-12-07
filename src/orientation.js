// ---------------------------------------------------------------------------
// Phone orientation.
//
// The board is a wide 30x16 grid. On a portrait phone it can only be as tall
// as the few hundred pixels left between the HUD and the tower dock, which is
// a thin strip of tiles too small to tap. Landscape is the only shape that
// works.
//
// Three ways to get there, tried in order:
//
//   1. Ask the browser to rotate the tab (Screen Orientation API). Android
//      Chrome genuinely turns the viewport; iOS Safari has no such call.
//   2. Rotate the whole game shell with a CSS transform, so holding the phone
//      upright shows the game sideways. Apps use this when the platform
//      refuses to rotate (rotation lock on, or iOS).
//   3. Give up and show a "turn your phone" card — only when neither of the
//      above can produce a landscape box (a very short/wide viewport is
//      already landscape, so this is rare).
//
// The live path is (1) -> (2). Both are re-evaluated on every orientation
// change, so turning the phone for real drops the fake rotation immediately.
// ---------------------------------------------------------------------------

const LOCK_KEY = 'castale.landscape';
// a phone (or a foldable), not a tablet: wider portrait viewports keep the
// normal responsive layout instead of a forced rotation
const PHONE_MAX_W = 560;
// hysteresis: the stage keys off its own aspect, so the threshold must not sit
// where a resize could flip it back and forth
const PORTRAIT_RATIO = 1.15;

/** Is this viewport a phone held upright? */
export const isPhonePortrait = (w = window.innerWidth, h = window.innerHeight) =>
  w > 0 && h > 0 && h > w * PORTRAIT_RATIO && Math.min(w, h) <= PHONE_MAX_W;

/**
 * Is this a tablet? An iPad in Split View can be 320-507px wide, which looks
 * exactly like a phone to isPhonePortrait(), but turning an iPad app window
 * sideways is not the fix: it has the height for the tall board already.
 * `screen` is the device, not the (possibly split) window, and iPadOS reports
 * itself as a touch Mac — so ask the screen size and the touch capability.
 */
export const isTablet = () => {
  if (typeof window === 'undefined') return false;
  const touch = (typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0) ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
  if (!touch) return false;
  const s = window.screen;
  const short = Math.min(s?.width || 0, s?.height || 0);
  return short >= 600;
};

export const landscapeWanted = () => {
  try { return localStorage.getItem(LOCK_KEY) !== 'off'; } catch { return true; }
};
export const setLandscapeWanted = on => {
  try { localStorage.setItem(LOCK_KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
};

// What the current viewport needs, in one place, so the CSS class, the
// renderer's coordinate model and the "turn me" card can never disagree.
//   mode = 'portrait'  -> the shell itself is rotated 90 degrees
//   mode = 'native'    -> the viewport is genuinely landscape
//   mode = 'blocked'   -> rotated shell AND a card asking for a real turn
let mode = 'native';
export const rotationMode = () => mode;
export const isFakeRotated = () => mode === 'portrait';
// 90 for the fake rotation, 0 when the screen is really landscape
export const rotateDegrees = () => (mode === 'portrait' ? 90 : 0);

let realLockTried = false;

async function tryRealLock() {
  const so = typeof screen !== 'undefined' ? screen.orientation : null;
  if (!so || typeof so.lock !== 'function') return false;
  try {
    // rejects (rather than throws) when the platform refuses — e.g. the
    // document is not fullscreen, or the device has rotation lock on
    await so.lock('landscape');
    realLockTried = true;
    return true;
  } catch {
    realLockTried = true;
    return false;
  }
}

function setMode(next) {
  const root = document.documentElement;
  if (mode === next) return;
  mode = next;
  root.classList.toggle('fakeLandscape', next === 'portrait');
  root.classList.toggle('needLandscape', next === 'blocked');
  // the renderer listens for this and re-fits; the stage box changed shape
  try {
    const ev = typeof Event === 'function' ? new Event('castale:orientation')
      : new (window.CustomEvent || window.Event)('castale:orientation');
    window.dispatchEvent(ev);
  } catch { /* no event constructor in a test shim: nothing is listening anyway */ }
}

let scheduled = null;
function sync() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  // The visual viewport shrinks when the on-screen keyboard opens — typing in
  // chat would otherwise look like a phone handed over to portrait and flip
  // the whole shell mid-game. The layout viewport ignores the keyboard, so it
  // is the one that decides orientation.
  const w = Math.round(window.innerWidth || vv?.width || 0);
  const h = Math.round(window.innerHeight || vv?.height || 0);
  if (!wantsLandscapeSafe()) { setMode('native'); return; }
  // a tablet keeps the normal responsive layout at every size, including a
  // narrow Split View window: it has room for the tall board already
  if (isTablet()) { setMode('native'); return; }
  if (!isPhonePortrait(w, h)) { setMode('native'); return; }

  // portrait phone. A real lock is preferred because it turns the whole tab
  // (modals, sheets, the lobby), not just the game shell.
  tryRealLock().then(locked => {
    if (locked) { setMode('native'); return; }
    // no real rotation available: rotate the shell, and if the viewport is too
    // short to give the rotated shell a usable width, ask for a real turn
    setMode(h >= 360 ? 'portrait' : 'blocked');
  });
}
const wantsLandscapeSafe = () => {
  try { return landscapeWanted(); } catch { return true; }
};

export function initOrientation() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const run = () => {
    clearTimeout(scheduled);
    // orientationchange fires before the viewport settles, so defer one beat
    scheduled = setTimeout(sync, 160);
  };
  window.addEventListener('resize', run);
  window.addEventListener('orientationchange', run);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', run);
  // a user gesture is what lets the Screen Orientation lock succeed
  window.addEventListener('pointerdown', () => { if (!realLockTried) sync(); }, { once: true });
  sync();
}
