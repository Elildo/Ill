/**
 * Object Animator compatibility helpers — re-exported from the central
 * IllustraApp Android WebView compatibility layer to avoid duplication.
 */

export {
  copyTextToClipboard,
  createSafeAbortController,
  detectVideoExportSupport,
  downloadBlobCompat,
  safeReleasePointerCapture,
  safeSetPointerCapture,
  setElementChildren,
  supportsCssAspectRatio,
} from '../platform/WebViewCompatibility.js';
