import { getMultiSelectionBBox, getObjectBBox } from './math.js';
import { getCollectDescendants } from '../core/objectManager.js';

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 16;

export function clampZoom(z) {
  const num = Number(z);
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(num.toFixed(4))));
}

/**
 * Zooms cleanly keeping the world point under `screenPtSvg` invariant on screen.
 */
export function computeZoomAroundPoint({ zoom = 1, pan = { x: 0, y: 0 } }, targetZoom, screenPtSvg) {
  const curZ = Math.max(MIN_ZOOM, Number(zoom) || 1);
  const nextZoom = clampZoom(targetZoom);
  const sx = Number(screenPtSvg?.x) || 0;
  const sy = Number(screenPtSvg?.y) || 0;
  const wx = (sx - (pan?.x || 0)) / curZ;
  const wy = (sy - (pan?.y || 0)) / curZ;
  return {
    zoom: nextZoom,
    pan: {
      x: sx - wx * nextZoom,
      y: sy - wy * nextZoom,
    },
  };
}

/**
 * Exact pinch-to-zoom viewport solver.
 * Anchors `pinchStart.worldMid` directly underneath the live finger midpoint `curMidSvg`,
 * simultaneously supporting smooth scaling and two-finger pan with zero center drift.
 */
export function computePinchTransform(pinchStart, ptsSvg) {
  if (!pinchStart || !Array.isArray(ptsSvg) || ptsSvg.length < 2) {
    return null;
  }
  const p0 = ptsSvg[0];
  const p1 = ptsSvg[1];
  const curDist = Math.max(4, Math.hypot(p1.x - p0.x, p1.y - p0.y));
  const startDist = Math.max(4, pinchStart.dist || 1);
  const nextZoom = clampZoom((pinchStart.zoom || 1) * (curDist / startDist));
  const curMidSvg = {
    x: (p0.x + p1.x) / 2,
    y: (p0.y + p1.y) / 2,
  };
  const worldMid = pinchStart.worldMid || {
    x: ((pinchStart.midSvg?.x ?? curMidSvg.x) - (pinchStart.pan?.x || 0)) / Math.max(MIN_ZOOM, pinchStart.zoom || 1),
    y: ((pinchStart.midSvg?.y ?? curMidSvg.y) - (pinchStart.pan?.y || 0)) / Math.max(MIN_ZOOM, pinchStart.zoom || 1),
  };

  return {
    zoom: nextZoom,
    pan: {
      x: curMidSvg.x - worldMid.x * nextZoom,
      y: curMidSvg.y - worldMid.y * nextZoom,
    },
    midSvg: curMidSvg,
  };
}

/**
 * Computes exact viewport `{ zoom, pan }` framing a world bounding box inside
 * the visible canvas area while preserving aspect ratio and never modifying geometry.
 */
export function computeSmartFitViewport({
  bbox,
  viewportWidth,
  viewportHeight,
  padding = 48,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
}) {
  if (!bbox) return null;
  const vw = Math.max(120, Number(viewportWidth) || 800);
  const vh = Math.max(120, Number(viewportHeight) || 600);
  const pad = Math.min(padding, Math.min(vw, vh) * 0.22);
  const availW = Math.max(40, vw - pad * 2);
  const availH = Math.max(40, vh - pad * 2);

  const bw = Math.max(4, Number(bbox.width) || 0);
  const bh = Math.max(4, Number(bbox.height) || 0);
  const cx = (Number(bbox.x) || 0) + (Number(bbox.width) || 0) / 2;
  const cy = (Number(bbox.y) || 0) + (Number(bbox.height) || 0) / 2;

  const rawZoom = Math.min(availW / bw, availH / bh);
  const nextZoom = Math.min(maxZoom, Math.max(minZoom, clampZoom(rawZoom)));

  return {
    zoom: nextZoom,
    pan: {
      x: vw / 2 - cx * nextZoom,
      y: vh / 2 - cy * nextZoom,
    },
  };
}

export function computeSelectionWorldBBox(doc, selectedIds) {
  if (!doc || !Array.isArray(selectedIds) || selectedIds.length === 0) return null;
  const objs = [];
  const seen = new Set();

  selectedIds.forEach((id) => {
    const obj = doc.objects?.[id];
    if (!obj) return;
    if (obj.kind === 'group') {
      getCollectDescendants(doc, id).forEach((did) => {
        if (seen.has(did)) return;
        const d = doc.objects?.[did];
        if (d && d.kind !== 'group' && d.visible !== false) {
          seen.add(did);
          objs.push(d);
        }
      });
    } else if (!seen.has(id)) {
      seen.add(id);
      objs.push(obj);
    }
  });

  if (objs.length === 0) {
    // Fallback if group only contains nested empty/hidden children
    selectedIds.forEach((id) => {
      const o = doc.objects?.[id];
      if (o) objs.push(o);
    });
  }

  return getMultiSelectionBBox(objs);
}

export function computeAllObjectsWorldBBox(doc, artboardId = null) {
  if (!doc) return null;
  const targetArt = artboardId || doc.activeArtboardId;
  const objs = Object.values(doc.objects || {}).filter(
    (o) =>
      o &&
      o.visible !== false &&
      o.kind !== 'group' &&
      (!targetArt || o.artboardId === targetArt)
  );
  if (objs.length === 0) {
    return computeArtboardWorldBBox(doc, targetArt);
  }
  return getMultiSelectionBBox(objs);
}

export function computeArtboardWorldBBox(doc, artboardId = null) {
  if (!doc?.artboards?.length) return null;
  const art = doc.artboards.find((a) => a.id === (artboardId || doc.activeArtboardId)) || doc.artboards[0];
  if (!art) return null;
  return {
    x: art.x,
    y: art.y,
    width: art.width,
    height: art.height,
    cx: art.x + art.width / 2,
    cy: art.y + art.height / 2,
  };
}

export function computeObjectPaddingAwareBBox(obj) {
  if (!obj) return null;
  const b = getObjectBBox(obj);
  const sw = Math.max(0, obj.stroke?.width || 0);
  if (sw <= 0) return b;
  const half = sw / 2;
  return {
    x: b.x - half,
    y: b.y - half,
    width: b.width + sw,
    height: b.height + sw,
    cx: b.cx,
    cy: b.cy,
  };
}

/**
 * Bounded zoom/pan snapshot stack for returning to previous zoom states cleanly.
 */
export function createZoomHistoryStack(maxSize = 32) {
  const stack = [];

  function isSameViewport(a, b) {
    if (!a || !b) return false;
    return (
      Math.abs((a.zoom || 1) - (b.zoom || 1)) < 0.005 &&
      Math.hypot((a.pan?.x || 0) - (b.pan?.x || 0), (a.pan?.y || 0) - (b.pan?.y || 0)) < 2
    );
  }

  function pushSnapshot(viewport, label = 'Zoom') {
    if (!viewport) return false;
    const entry = {
      zoom: clampZoom(viewport.zoom),
      pan: { x: Number(viewport.pan?.x) || 0, y: Number(viewport.pan?.y) || 0 },
      label,
    };
    const top = stack[stack.length - 1];
    if (top && isSameViewport(top, entry)) return false;
    stack.push(entry);
    if (stack.length > maxSize) stack.shift();
    return true;
  }

  function popPrevious(currentViewport = null) {
    while (stack.length > 0) {
      const top = stack.pop();
      if (!currentViewport || !isSameViewport(top, currentViewport)) {
        return top;
      }
    }
    return null;
  }

  function canGoBack() {
    return stack.length > 0;
  }

  function clear() {
    stack.length = 0;
  }

  function size() {
    return stack.length;
  }

  return {
    pushSnapshot,
    popPrevious,
    canGoBack,
    clear,
    size,
  };
}
