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

  const remembered = load()[key] || null;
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
      sheet.classList.remove('dragged');
      return;
    }
    sheet.classList.add('dragged');
    // freeze the current size first, or a flex/grid parent resizes it
    const r = sheet.getBoundingClientRect();
    sheet.style.width = Math.round(r.width) + 'px';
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
    const minX = -(w - MIN_VISIBLE);
    const maxX = Math.max(minX, window.innerWidth - MIN_VISIBLE);
    const maxY = Math.max(0, window.innerHeight - headH);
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

  // a stored position only applies while it still fits the current viewport
  const restore = () => {
    if (!remembered) return;
    const { x, y } = remembered;
    if (x > window.innerWidth - MIN_VISIBLE || y > window.innerHeight - 40) { reset(); return; }
    if (x < -(sheet.offsetWidth || 320)) { reset(); return; }
    place(x, y, false);
  };

  // ---- pointer handling ---------------------------------------------------
  const down = e => {
    // a button/link/field inside the header is a control, not a handle
    if (e.target.closest(INTERACTIVE) && e.target.closest(INTERACTIVE) !== head) return;
    if (e.button != null && e.button > 0) return;
    const r = sheet.getBoundingClientRect();
    drag = {
      id: e.pointerId ?? 'mouse',
      // once a drag has started the panel is positioned, so work from its rect
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
      ox: r.left, oy: r.top,
      moved: false
    };
    // from here the panel is absolutely positioned even if it was centred
    pos = { x: r.left, y: r.top };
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
    if (e.clientX - drag.ox - drag.dx === 0 && e.clientY - drag.oy - drag.dy === 0) return;
    drag.moved = true;
    place(e.clientX - drag.dx, e.clientY - drag.dy);
    e.preventDefault();
  };

  const up = () => {
    if (!drag) return;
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
  const onResize = () => {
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
