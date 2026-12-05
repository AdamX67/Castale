// ---------------------------------------------------------------------------
// Board sizing.
//
// The canvas is a 1320x704 (or 704x1056) drawing surface shown at whatever size
// the stage allows. Two things must hold at every viewport:
//
//   1. TILES STAY SQUARE. The CSS box and the backing store must share one
//      aspect ratio. If a rule sets `width: 100%` and then clamps the height,
//      the browser breaks the ratio and the whole board — every sprite, every
//      range ring — is squeezed horizontally.
//   2. NO LAYOUT FEEDBACK LOOP. Sizing the canvas from `getBoundingClientRect`
//      while that size depends on the canvas' own height oscillates: grow,
//      clamp, measure, grow. So the fit is computed from the *stage's* inner
//      box and applied as explicit pixels, and the CSS sizes the stage, never
//      the canvas.
// ---------------------------------------------------------------------------

// Ratio actually rendered on screen, and the model ratio it should be.
export function measureCanvas(canvas, modelW, modelH) {
  const r = canvas.getBoundingClientRect();
  const modelAspect = modelW / modelH;
  const shownAspect = r.width && r.height ? r.width / r.height : modelAspect;
  return {
    cssW: Math.round(r.width),
    cssH: Math.round(r.height),
    modelAspect,
    shownAspect,
    // 1.000 means square tiles; anything else is the distortion factor
    squash: shownAspect ? modelAspect / shownAspect : 1
  };
}

// The largest box that fits `availW x availH` without upscaling past `maxScale`.
export function fitBox(availW, availH, modelW, modelH, maxScale = Infinity) {
  const w = Math.max(1, Math.floor(availW));
  const h = Math.max(1, Math.floor(availH));
  let scale = Math.min(w / modelW, h / modelH);
  if (Number.isFinite(maxScale)) scale = Math.min(scale, maxScale);
  // never ask for a degenerate canvas
  scale = Math.max(scale, 0.05);
  return { width: Math.round(modelW * scale), height: Math.round(modelH * scale), scale };
}
