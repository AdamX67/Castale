// ---------------------------------------------------------------------------
// Draggable sheets.
//
// The admin panel is a big overlay: on a phone it covers the board, and even on
// a desktop it hides the gold counter the admin is watching. Rather than
// shrinking it, the sheet can be picked up by its header and moved anywhere on
// screen.
//
// Rules that keep a dragged panel usable:
//   * The header is the handle (buttons inside it keep working).
//   * Movement is clamped so at least a strip of the sheet and its whole header
//     stay on screen — a panel cannot be dragged out of reach.
//   * The viewer's position is remembered per panel in localStorage, so the
//     admin's rearrangement survives a reload, and is reset when the viewport
//     is too small to hold it (a phone in landscape vs. portrait).
//   * Any <select>, <input> or button inside the header is not a drag target,
//     and a click that never moved the sheet is passed through normally.
//   * Double-clicking the header snaps back to the centred layout.
// ---------------------------------------------------------------------------

const MIN_VISIBLE = 72;   // px of the sheet that must stay on screen
const SNAP_KEY = 'castale.panels';

const load = () => {
  try { return JSON.parse(localStorage.getItem(SNAP_KEY)) || {}; } catch { return {}; }
};
const save = all => {
  try { localStorage.setItem(SNAP_KEY, JSON.stringify(all)); } catch { /* private mode */ }
};

const INTERACTIVE = 'button, input, select, textarea, a, [contenteditable="true"]';

// On a portrait phone the whole shell (and this sheet with it) is rotated
// 90deg, so a screen delta is not an element-space delta. The rotated shell
// maps local (x,y) -> screen (W - y, x), where W is the portrait width.
const rotated = () => typeof document !== 'undefined' &&
  document.documentElement.classList.contains('fakeLandscape');
const localPoint = (clientX, clientY) => rotated()
  ? { x: clientY, y: window.innerWidth - clientX }
  : { x: clientX, y: clientY };
const localViewport = () => rotated()
  ? { w: window.innerHeight, h: window.innerWidth }
  : { w: window.innerWidth, h: window.innerHeight };

/**
 * Make a sheet draggable by its header.
 * @param {HTMLElement} sheet   the panel to move
 * @param {object} opts
 * @param {string} opts.key     stable name for remembering the position
 * @param {HTMLElement} [opts.handle]  defaults to the sheet's `.sheetHead`
 * @param {HTMLElement} [opts.container] the overlay it lives in
 */
export function makeDraggable(sheet, { key, handle, container } = {}) {
  if (!sheet || sheet._draggable) return sheet;
  const head = handle || sheet.querySelector('.sheetHead') || sheet.firstElementChild;
  const box = container || sheet.parentElement || document.body;
  if (!head) return sheet;

  let pos = null;        // {x, y} once moved, null while centred
  let drag = null;

  const apply = () => {
    if (!pos) {
      sheet.style.position = '';
      sheet.style.left = ''; sheet.style.top = '';
      sheet.style.right = ''; sheet.style.bottom = '';
      sheet.style.transform = '';
      sheet.style.margin = '';
      sheet.style.width = '';
      sheet.style.maxWidth = '';
      sheet.classList.remove('dragged');
      return;
    }
    sheet.classList.add('dragged');
    // freeze the current size first, or a flex/grid parent resizes it. Use
    // layout (offset) sizes: a rotated sheet's screen box has its axes swapped.
    sheet.style.width = Math.round(sheet.offsetWidth || 0) + 'px';
    sheet.style.maxWidth = 'none';
    sheet.style.position = 'absolute';
    sheet.style.margin = '0';
    sheet.style.transform = 'none';
    sheet.style.left = Math.round(pos.x) + 'px';
    sheet.style.top = Math.round(pos.y) + 'px';
  };

  // The header is the only handle, so the safety rule is: the header always
  // stays fully on screen vertically, and at least MIN_VISIBLE of the panel
  // stays on screen horizontally. The panel can be pushed mostly off the right
  // edge (to see the board under it) but never out of reach.
  const clamp = (x, y) => {
    const w = sheet.offsetWidth || 320;
    const headH = head.offsetHeight || 44;
    const vp = localViewport();
    const minX = -(w - MIN_VISIBLE);
    const maxX = Math.max(minX, vp.w - MIN_VISIBLE);
    const maxY = Math.max(0, vp.h - headH);
    return {
      x: Math.min(Math.max(minX, x), maxX),
      y: Math.min(Math.max(0, y), maxY)
    };
  };

  const place = (x, y, remember = true) => {
    pos = clamp(x, y);
    apply();
    if (remember) {
      const all = load();
      all[key] = { x: Math.round(pos.x), y: Math.round(pos.y) };
      save(all);
    }
  };

  const reset = (remember = true) => {
    pos = null;
    apply();
    if (remember) {
      const all = load();
      delete all[key];
      save(all);
    }
  };

  // a stored position only applies while it still fits the current viewport.
  // Read it fresh: re-centring deletes the entry, and a resize must not bring
  // back the position that was current when the panel was first wired.
  const restore = () => {
    // The overlay is display:none while closed, so its box is 0; restoring
    // against that would clamp a saved spot to the wrong place. The
    // MutationObserver below calls us again when it opens.
    if (box !== document.body && box.classList.contains('hidden')) return;
    const remembered = load()[key] || null;
    if (!remembered) return;
    const { x, y } = remembered;
    const vp = localViewport();
    if (x > vp.w - MIN_VISIBLE || y > vp.h - 40) { reset(); return; }
    if (x < -(sheet.offsetWidth || 320)) { reset(); return; }
    place(x, y, false);
  };

  // ---- pointer handling ---------------------------------------------------
  const down = e => {
    // a button/link/field inside the header is a control, not a handle
    if (e.target.closest(INTERACTIVE) && e.target.closest(INTERACTIVE) !== head) return;
    if (e.button != null && e.button > 0) return;
    const p = localPoint(e.clientX, e.clientY);
    const start = { x: sheet.offsetLeft, y: sheet.offsetTop };
    drag = {
      id: e.pointerId ?? 'mouse',
      // everything is tracked in the sheet's own (possibly rotated) space;
      // screen -> element for the rotated shell is (y, W - x)
      dx: p.x - start.x,
      dy: p.y - start.y,
      sx: e.clientX, sy: e.clientY,
      moved: false
    };
    // from here the panel is absolutely positioned even if it was centred
    pos = start;
    apply();
    head.classList.add('dragging');
    sheet.classList.add('dragging');
    if (head.setPointerCapture && e.pointerId != null) {
      try { head.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
    }
    e.preventDefault();
  };

  const move = e => {
    if (!drag) return;
    if (e.pointerId != null && drag.id !== 'mouse' && e.pointerId !== drag.id) return;
    if (Math.abs(e.clientX - drag.sx) < 2 && Math.abs(e.clientY - drag.sy) < 2) return;
    drag.moved = true;
    const p = localPoint(e.clientX, e.clientY);
    place(p.x - drag.dx, p.y - drag.dy);
    e.preventDefault();
  };

  const up = e => {
    if (!drag) return;
    if (e?.pointerId != null && drag.id !== 'mouse' && e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    head.classList.remove('dragging');
    sheet.classList.remove('dragging');
    if (moved) place(pos.x, pos.y);   // persist only a real move
  };

  head.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  // touch: pointer events cover it in every browser this ships to, but a
  // constrained desktop without them still needs the mouse pair
  if (typeof window.PointerEvent === 'undefined') {
    head.addEventListener('mousedown', e => {
      down({ ...e, pointerId: null, target: e.target, clientX: e.clientX, clientY: e.clientY, preventDefault: () => e.preventDefault() });
      const mm = ev => move(ev);
      const mu = () => { up(); window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); };
      window.addEventListener('mousemove', mm);
      window.addEventListener('mouseup', mu);
    });
  }

  // double-click the header (but not a button in it) to re-centre
  head.addEventListener('dblclick', e => {
    if (e.target.closest(INTERACTIVE)) return;
    reset();
  });

  // keep a dragged panel inside the screen when it is resized/rotated, and
  // drop a remembered spot that no longer fits
  let wasRotated = rotated();
  const onResize = () => {
    // A position is in the shell's local space; rotating the shell swaps the
    // axes, so a spot from the other orientation is meaningless.
    const nowRotated = rotated();
    if (nowRotated !== wasRotated) {
      wasRotated = nowRotated;
      pos = null;
      apply();
      // The stored spot belongs to the other orientation's coordinate space.
      const all = load();
      delete all[key];
      save(all);
      return;
    }
    if (pos) place(pos.x, pos.y, false);
    else restore();
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('castale:orientation', onResize);

  // a fresh open should re-apply the remembered spot: the sheet is display:none
  // while hidden, so its size is 0 and a stored position would clamp to 0,0
  const overlay = box === document.body ? null : box;
  if (overlay) {
    const watch = () => {
      if (overlay.classList.contains('hidden')) { drag = null; return; }
      if (pos) apply(); else restore();
    };
    if (typeof MutationObserver !== 'undefined') {
      new MutationObserver(watch).observe(overlay, { attributes: true, attributeFilter: ['class'] });
    }
  }

  sheet._draggable = { reset, restore, place, get pos() { return pos; } };
  // grid centring would fight absolute positioning; do it on the next frame
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore);
  else restore();
  return sheet;
}

/** The `.sheet`/`.draftSheet` inside an overlay, if any. */
export const sheetOf = overlay => overlay?.querySelector('.sheet, .draftSheet') || null;
