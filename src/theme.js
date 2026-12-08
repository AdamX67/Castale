// ---------------------------------------------------------------------------
// Light / dark theme.
//
// The game defaults to its neon-dark look. Choosing light mode is remembered
// per browser and applied to <html data-theme="light">, so the same setting
// survives reloads and covers the lobby, HUD, sheets and admin tools.
// ---------------------------------------------------------------------------

const KEY = 'castale.theme';

export function currentTheme() {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light'
    ? 'light' : 'dark';
}

function paint(theme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'light') root.dataset.theme = 'light';
  else delete root.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#eef2fb' : '#070a13');
  for (const el of document.querySelectorAll('[data-theme-toggle]')) {
    const light = theme === 'light';
    const icon = el.dataset.themeToggle === 'icon';
    el.textContent = icon ? (light ? '🌙' : '☀️') : (light ? '🌙 DARK MODE' : '☀ LIGHT MODE');
    el.setAttribute('aria-pressed', String(light));
    el.setAttribute('aria-label', light ? 'Switch to dark mode' : 'Switch to light mode');
    el.title = light ? 'Switch to dark mode' : 'Switch to light mode';
  }
}

export function setTheme(theme, { persist = true } = {}) {
  const next = theme === 'light' ? 'light' : 'dark';
  if (persist) {
    try { localStorage.setItem(KEY, next); } catch { /* private mode */ }
  }
  paint(next);
  return next;
}

export function toggleTheme() {
  return setTheme(currentTheme() === 'light' ? 'dark' : 'light');
}

export function initTheme() {
  let saved = 'dark';
  try { saved = localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch { /* private mode */ }
  setTheme(saved, { persist: false });
  // One delegated listener covers both the lobby button and the settings row.
  document.addEventListener('click', e => {
    const btn = e.target?.closest?.('[data-theme-toggle]');
    if (btn) toggleTheme();
  });
}