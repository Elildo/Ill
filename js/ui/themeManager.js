/**
 * Centralized Theme Manager for Illustra Studio.
 * Handles all 6 official themes with zero-flicker class diffing, alias migration,
 * Android WebView / low-GPU detection, and zero canvas/DOM rebuilds on switch.
 */

export const THEME_OPTIONS = [
  {
    id: 'original',
    label: 'Original (Grafite)',
    shortLabel: 'Original',
    scheme: 'dark',
    metaColor: '#1E2028',
    classes: ['dark', 'theme-original'],
    isGlass: false,
    isLiquidControls: false,
    isPerformance: false,
  },
  {
    id: 'liquid-glass-light',
    label: 'Liquid Glass Light',
    shortLabel: 'Glass Light',
    scheme: 'light',
    metaColor: '#dce6f4',
    classes: ['liquid-glass', 'theme-liquid-glass-light'],
    isGlass: true,
    isLiquidControls: true,
    isPerformance: false,
  },
  {
    id: 'liquid-glass-dark',
    label: 'Liquid Glass Dark',
    shortLabel: 'Glass Dark',
    scheme: 'dark',
    metaColor: '#070b15',
    classes: ['liquid-glass-heavy', 'theme-liquid-glass-dark'],
    isGlass: true,
    isLiquidControls: true,
    isPerformance: false,
  },
  {
    id: 'liquid-controls-light',
    label: 'Liquid Controls Light',
    shortLabel: 'Controls Light',
    scheme: 'light',
    metaColor: '#e8edf5',
    classes: ['theme-liquid-controls-light', 'liquid-controls'],
    isGlass: false,
    isLiquidControls: true,
    isPerformance: false,
  },
  {
    id: 'liquid-controls-dark',
    label: 'Liquid Controls Dark',
    shortLabel: 'Controls Dark',
    scheme: 'dark',
    metaColor: '#181a22',
    classes: ['dark', 'theme-liquid-controls-dark', 'liquid-controls'],
    isGlass: false,
    isLiquidControls: true,
    isPerformance: false,
  },
  {
    id: 'performance',
    label: 'Performance Mode',
    shortLabel: 'Performance',
    scheme: 'dark',
    metaColor: '#181a20',
    classes: ['dark', 'theme-performance'],
    isGlass: false,
    isLiquidControls: false,
    isPerformance: true,
  },
];

// Preserves backward compatibility with previously saved user preferences.
const THEME_ALIASES = {
  dark: 'original',
  light: 'liquid-controls-light',
  'liquid-glass': 'liquid-glass-light',
  'liquid-glass-heavy': 'liquid-glass-dark',
};

const ALL_MANAGED_CLASSES = Array.from(
  new Set(THEME_OPTIONS.flatMap((t) => t.classes))
);

export function normalizeThemeId(rawTheme) {
  const key = String(rawTheme || 'original').trim().toLowerCase();
  const aliased = THEME_ALIASES[key] || key;
  return THEME_OPTIONS.some((t) => t.id === aliased) ? aliased : 'original';
}

export function getThemeDefinition(rawTheme) {
  const id = normalizeThemeId(rawTheme);
  return THEME_OPTIONS.find((t) => t.id === id) || THEME_OPTIONS[0];
}

export function getThemeLabel(rawTheme) {
  return getThemeDefinition(rawTheme).label;
}

export function cycleThemeId(currentTheme) {
  const norm = normalizeThemeId(currentTheme);
  const idx = THEME_OPTIONS.findIndex((t) => t.id === norm);
  return THEME_OPTIONS[(idx + 1) % THEME_OPTIONS.length].id;
}

/**
 * Detects Android WebView or environments lacking hardware backdrop-filter support
 * so CSS can automatically apply lightweight, flicker-free solid/translucent fallbacks.
 */
export function detectLowGpuEnvironment() {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '');
  const isAndroidWebView = /;\s*wv\)/i.test(ua) || (/Android/i.test(ua) && /Version\/\d+\.\d+/i.test(ua));
  const lacksBackdrop =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    !CSS.supports('backdrop-filter', 'blur(4px)') &&
    !CSS.supports('-webkit-backdrop-filter', 'blur(4px)');
  const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 2;
  const lowCores = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 2;
  return Boolean(isAndroidWebView || lacksBackdrop || (lowMem && lowCores));
}

/**
 * Applies a theme to `document.documentElement` using minimal class diffing.
 * Never removes and re-adds unchanged classes, eliminating theme-switch flicker
 * and avoiding unnecessary style recalculations or DOM/canvas rebuilds.
 */
export function applyThemeToDocument(rawTheme, { root = null, metaTheme = null } = {}) {
  const targetRoot = root || (typeof document !== 'undefined' ? document.documentElement : null);
  const def = getThemeDefinition(rawTheme);
  if (!targetRoot) return def;

  const desiredSet = new Set(def.classes);
  const classList = targetRoot.classList;

  // Diff classes: remove only obsolete managed classes, add only missing desired ones
  for (const cls of ALL_MANAGED_CLASSES) {
    const shouldHave = desiredSet.has(cls);
    const hasIt = classList.contains(cls);
    if (shouldHave && !hasIt) classList.add(cls);
    else if (!shouldHave && hasIt) classList.remove(cls);
  }

  if (targetRoot.dataset) {
    if (targetRoot.dataset.theme !== def.id) {
      targetRoot.dataset.theme = def.id;
    }
    if (targetRoot.dataset.colorScheme !== def.scheme) {
      targetRoot.dataset.colorScheme = def.scheme;
    }
  }

  if (targetRoot.style && targetRoot.style.colorScheme !== def.scheme) {
    targetRoot.style.colorScheme = def.scheme;
  }

  const isLowGpu = detectLowGpuEnvironment();
  if (isLowGpu && !classList.contains('low-gpu')) {
    classList.add('low-gpu');
  }

  const meta =
    metaTheme ||
    (typeof document !== 'undefined' && typeof document.querySelector === 'function'
      ? document.querySelector('meta[name="theme-color"]')
      : null);
  if (meta && meta.getAttribute('content') !== def.metaColor) {
    meta.setAttribute('content', def.metaColor);
  }

  return def;
}
