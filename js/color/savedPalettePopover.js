import { installUniversalColorPicker } from './universalColorPicker.js';

/**
 * Installs the unified modern custom color picker across every `<input type="color">`
 * in the entire studio (editor, properties, text, patterns, lighting, tools, layers,
 * 3D, pixel editor, modals, and the Animator).
 */
export function installUniversalColorPaletteAccess({ onNotify } = {}) {
  return installUniversalColorPicker({ onNotify });
}
