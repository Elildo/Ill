const PREFS_KEY = 'illustra_studio_prefs_v1';

export const DEFAULT_PREFERENCES = {
  theme: 'original',
  performanceLevel: 'balanced',
  adaptiveQuality: true,
  density: 'comfortable',
  initialPanel: 'properties',
  showToolbar: true,
  showBottomDock: true,
  leftCollapsed: false,
  rightCollapsed: false,
  bottomCollapsed: false,
  layersDockPosition: 'bottom',
  showLayerThumbnails: true,
  selectLayerSelectsDescendants: false,
  hexIncludeHash: true,
  rememberPanelScroll: true,
  eyedropperConfig: {
    captureMode: 'visible',
    sampleSize: 5,
    loupeZoom: 8,
    smartProperty: 'auto',
    applyTarget: 'fill',
  },
  selectionDialProps: [],
  selectionDialActiveProp: 'rotation',
  liquidGlassRenderer: 'auto',
  renderQualityLevel: 'balanced',
  previewResolutionScale: 1.0,
  waterDropShowHandles: true,
};

export function loadPreferences() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return {
        ...DEFAULT_PREFERENCES,
        eyedropperConfig: { ...DEFAULT_PREFERENCES.eyedropperConfig },
        selectionDialProps: [],
      };
    }
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      eyedropperConfig: {
        ...DEFAULT_PREFERENCES.eyedropperConfig,
        ...(parsed?.eyedropperConfig || {}),
      },
      selectionDialProps: Array.isArray(parsed?.selectionDialProps)
        ? parsed.selectionDialProps.filter((k) => typeof k === 'string')
        : [],
    };
  } catch {
    return {
      ...DEFAULT_PREFERENCES,
      eyedropperConfig: { ...DEFAULT_PREFERENCES.eyedropperConfig },
      selectionDialProps: [],
    };
  }
}

export function savePreferences(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}
