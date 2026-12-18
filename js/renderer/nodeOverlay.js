import { svgEl } from '../core/dom.js';
import { dist, evalCubicBezier, lerpVec } from '../geometry/math.js';
import { closestPointOnSegmentWorld, inspectPathCorners, localToWorld } from '../geometry/nodeEngine.js';
import { getSubpaths, pathObjectToSvgPath } from '../geometry/pathParser.js';
import { computeObjectTransformString } from './svgObjectNode.js';

/**
 * Renders rich visual snap guides, perpendicular right-angle symbols,
 * distinct point glyphs (intersection, midpoint, endpoint, vertex, etc.),
 * and a concise snap tooltip near the snapped point.
 */
export function renderSnapVisuals(snapG, guides = [], indicators = [], zoom = 1, isTouchLayout = false) {
  snapG.innerHTML = '';
  const z = Math.max(0.05, zoom);
  const tScale = isTouchLayout ? 1.18 : 1.0;

  // Axis Snap Guides (move / resize / artboard)
  guides.forEach((sg) => {
    snapG.appendChild(
      sg.orientation === 'vertical'
        ? svgEl('line', {
            x1: sg.position,
            y1: sg.start,
            x2: sg.position,
            y2: sg.end,
            stroke: '#F43F5E',
            'stroke-width': (1.3 * tScale) / z,
            'pointer-events': 'none',
          })
        : svgEl('line', {
            x1: sg.start,
            y1: sg.position,
            x2: sg.end,
            y2: sg.position,
            stroke: '#F43F5E',
            'stroke-width': (1.3 * tScale) / z,
            'pointer-events': 'none',
          })
    );
  });

  const drawPillLabel = (x, y, text, borderColor = '#8B5CF6') => {
    const padX = (6 * tScale) / z;
    const fSize = (10 * tScale) / z;
    const boxW = Math.max((42 * tScale) / z, (text.length * 6.2 * tScale) / z + padX * 2);
    const boxH = (18 * tScale) / z;
    const g = svgEl('g', { 'pointer-events': 'none' });
    g.append(
      svgEl('rect', {
        x: x - boxW / 2,
        y: y - boxH / 2,
        width: boxW,
        height: boxH,
        rx: (4 * tScale) / z,
        fill: 'rgba(15, 17, 23, 0.92)',
        stroke: borderColor,
        'stroke-width': (1.1 * tScale) / z,
      }),
      svgEl(
        'text',
        {
          x,
          y: y + (3.5 * tScale) / z,
          'text-anchor': 'middle',
          fill: '#F8FAFC',
          'font-size': fSize,
          'font-family': 'JetBrains Mono, monospace',
          'font-weight': 600,
        },
        text
      )
    );
    snapG.appendChild(g);
  };

  indicators.forEach((ind) => {
    if (ind.kind === 'line') {
      const styleColors = {
        vertical: '#F43F5E',
        horizontal: '#F43F5E',
        collinear3: '#22D3EE',
        angular: '#A78BFA',
        parallel: '#10B981',
        perpendicular: '#F59E0B',
        tangent: '#38BDF8',
        artboard: '#A78BFA',
      };
      const color = styleColors[ind.style] || '#F43F5E';
      snapG.appendChild(
        svgEl('line', {
          x1: ind.x1,
          y1: ind.y1,
          x2: ind.x2,
          y2: ind.y2,
          stroke: color,
          'stroke-width': ((ind.style === 'collinear3' ? 1.6 : 1.3) * tScale) / z,
          'stroke-dasharray': ind.style === 'collinear3' ? `${6 / z} ${3 / z}` : `${4 / z} ${3 / z}`,
          'pointer-events': 'none',
        })
      );
      if (ind.style === 'parallel') {
        const mx = (ind.x1 + ind.x2) / 2;
        const my = (ind.y1 + ind.y2) / 2;
        const ang = (Math.atan2(ind.y2 - ind.y1, ind.x2 - ind.x1) * 180) / Math.PI;
        const tick = svgEl('g', { transform: `translate(${mx}, ${my}) rotate(${ang})`, 'pointer-events': 'none' });
        tick.append(
          svgEl('line', { x1: -2 / z, y1: -5 / z, x2: -2 / z, y2: 5 / z, stroke: '#10B981', 'stroke-width': 1.4 / z }),
          svgEl('line', { x1: 2 / z, y1: -5 / z, x2: 2 / z, y2: 5 / z, stroke: '#10B981', 'stroke-width': 1.4 / z })
        );
        snapG.appendChild(tick);
      }
      return;
    }

    if (ind.kind === 'distance') {
      const cap = (5 * tScale) / z;
      const color = '#EC4899';
      if (ind.orientation === 'horizontal') {
        const y = ind.y1;
        snapG.append(
          svgEl('line', { x1: ind.x1, y1: y, x2: ind.x2, y2: y, stroke: color, 'stroke-width': (1.4 * tScale) / z, 'pointer-events': 'none' }),
          svgEl('line', { x1: ind.x1, y1: y - cap, x2: ind.x1, y2: y + cap, stroke: color, 'stroke-width': (1.4 * tScale) / z, 'pointer-events': 'none' }),
          svgEl('line', { x1: ind.x2, y1: y - cap, x2: ind.x2, y2: y + cap, stroke: color, 'stroke-width': (1.4 * tScale) / z, 'pointer-events': 'none' })
        );
        if (ind.label) drawPillLabel((ind.x1 + ind.x2) / 2, y - (14 * tScale) / z, ind.label, color);
      } else {
        const x = ind.x1;
        snapG.append(
          svgEl('line', { x1: x, y1: ind.y1, x2: x, y2: ind.y2, stroke: color, 'stroke-width': (1.4 * tScale) / z, 'pointer-events': 'none' }),
          svgEl('line', { x1: x - cap, y1: ind.y1, x2: x + cap, y2: ind.y1, stroke: color, 'stroke-width': (1.4 * tScale) / z, 'pointer-events': 'none' }),
          svgEl('line', { x1: x - cap, y1: ind.y2, x2: x + cap, y2: ind.y2, stroke: color, 'stroke-width': (1.4 * tScale) / z, 'pointer-events': 'none' })
        );
        if (ind.label) drawPillLabel(x + (26 * tScale) / z, (ind.y1 + ind.y2) / 2, ind.label, color);
      }
      return;
    }

    if (ind.kind === 'dimension') {
      const cap = (5 * tScale) / z;
      const color = '#10B981';
      if (ind.orientation === 'horizontal') {
        const y = ind.y;
        snapG.append(
          svgEl('line', { x1: ind.x1, y1: y, x2: ind.x2, y2: y, stroke: color, 'stroke-width': (1.5 * tScale) / z, 'pointer-events': 'none' }),
          svgEl('line', { x1: ind.x1, y1: y - cap, x2: ind.x1, y2: y + cap, stroke: color, 'stroke-width': (1.5 * tScale) / z, 'pointer-events': 'none' }),
          svgEl('line', { x1: ind.x2, y1: y - cap, x2: ind.x2, y2: y + cap, stroke: color, 'stroke-width': (1.5 * tScale) / z, 'pointer-events': 'none' })
        );
        if (ind.label) drawPillLabel((ind.x1 + ind.x2) / 2, y + (15 * tScale) / z, ind.label, color);
      } else {
        const x = ind.x;
        snapG.append(
          svgEl('line', { x1: x, y1: ind.y1, x2: x, y2: ind.y2, stroke: color, 'stroke-width': (1.5 * tScale) / z, 'pointer-events': 'none' }),
          svgEl('line', { x1: x - cap, y1: ind.y1, x2: x + cap, y2: ind.y1, stroke: color, 'stroke-width': (1.5 * tScale) / z, 'pointer-events': 'none' }),
          svgEl('line', { x1: x - cap, y1: ind.y2, x2: x + cap, y2: ind.y2, stroke: color, 'stroke-width': (1.5 * tScale) / z, 'pointer-events': 'none' })
        );
        if (ind.label) drawPillLabel(x + (28 * tScale) / z, (ind.y1 + ind.y2) / 2, ind.label, color);
      }
      return;
    }

    if (ind.kind === 'angle') {
      const color = '#A78BFA';
      snapG.append(
        svgEl('line', {
          x1: ind.cx,
          y1: ind.cy,
          x2: ind.x2,
          y2: ind.y2,
          stroke: color,
          'stroke-width': (1.5 * tScale) / z,
          'stroke-dasharray': `${5 / z} ${3 / z}`,
          'pointer-events': 'none',
        }),
        svgEl('circle', {
          cx: ind.cx,
          cy: ind.cy,
          r: (16 * tScale) / z,
          fill: 'none',
          stroke: color,
          'stroke-width': (1.2 * tScale) / z,
          opacity: 0.75,
          'pointer-events': 'none',
        })
      );
      if (ind.label) drawPillLabel(ind.x2, ind.y2 - (14 * tScale) / z, ind.label, color);
      return;
    }

    if (ind.kind === 'rightAngle' && ind.tan && ind.ref) {
      const s = (9 * tScale) / z;
      const vx = ind.ref.x - ind.x;
      const vy = ind.ref.y - ind.y;
      const vLen = Math.hypot(vx, vy) || 1;
      const nx = vx / vLen;
      const ny = vy / vLen;
      const tx = ind.tan.x;
      const ty = ind.tan.y;
      const p1 = { x: ind.x + tx * s, y: ind.y + ty * s };
      const p2 = { x: p1.x + nx * s, y: p1.y + ny * s };
      const p3 = { x: ind.x + nx * s, y: ind.y + ny * s };
      snapG.appendChild(
        svgEl('polyline', {
          points: `${p1.x},${p1.y} ${p2.x},${p2.y} ${p3.x},${p3.y}`,
          fill: 'none',
          stroke: '#F59E0B',
          'stroke-width': (1.4 * tScale) / z,
          'pointer-events': 'none',
        })
      );
      return;
    }

    if (ind.kind === 'point') {
      const x = ind.x;
      const y = ind.y;
      const r = (5.5 * tScale) / z;
      const g = svgEl('g', { 'pointer-events': 'none' });

      if (ind.type === 'intersection') {
        g.appendChild(
          svgEl('polygon', {
            points: `${x},${y - r * 1.3} ${x + r * 1.3},${y} ${x},${y + r * 1.3} ${x - r * 1.3},${y}`,
            fill: 'rgba(244,63,94,0.2)',
            stroke: '#F43F5E',
            'stroke-width': (1.6 * tScale) / z,
          })
        );
        g.append(
          svgEl('line', { x1: x - r * 0.7, y1: y - r * 0.7, x2: x + r * 0.7, y2: y + r * 0.7, stroke: '#F43F5E', 'stroke-width': (1.4 * tScale) / z }),
          svgEl('line', { x1: x + r * 0.7, y1: y - r * 0.7, x2: x - r * 0.7, y2: y + r * 0.7, stroke: '#F43F5E', 'stroke-width': (1.4 * tScale) / z })
        );
      } else if (ind.type === 'midpoint') {
        g.appendChild(
          svgEl('polygon', {
            points: `${x},${y - r * 1.25} ${x + r * 1.1},${y + r * 0.95} ${x - r * 1.1},${y + r * 0.95}`,
            fill: 'rgba(34,211,238,0.22)',
            stroke: '#22D3EE',
            'stroke-width': (1.6 * tScale) / z,
          })
        );
      } else if (ind.type === 'endpoint') {
        g.append(
          svgEl('circle', { cx: x, cy: y, r: r * 1.35, fill: 'none', stroke: '#10B981', 'stroke-width': (1.4 * tScale) / z }),
          svgEl('circle', { cx: x, cy: y, r: r * 0.65, fill: '#10B981', stroke: '#FFFFFF', 'stroke-width': (1 * tScale) / z })
        );
      } else if (ind.type === 'vertex') {
        g.appendChild(
          svgEl('rect', {
            x: x - r,
            y: y - r,
            width: r * 2,
            height: r * 2,
            fill: 'rgba(34,211,238,0.25)',
            stroke: '#22D3EE',
            'stroke-width': (1.6 * tScale) / z,
          })
        );
      } else if (ind.type === 'cardinal' || ind.type === 'center') {
        g.append(
          svgEl('circle', { cx: x, cy: y, r: r * 1.15, fill: 'rgba(56,189,248,0.2)', stroke: '#38BDF8', 'stroke-width': (1.5 * tScale) / z }),
          svgEl('line', { x1: x - r * 0.7, y1: y, x2: x + r * 0.7, y2: y, stroke: '#38BDF8', 'stroke-width': (1.3 * tScale) / z }),
          svgEl('line', { x1: x, y1: y - r * 0.7, x2: x, y2: y + r * 0.7, stroke: '#38BDF8', 'stroke-width': (1.3 * tScale) / z })
        );
      } else {
        g.appendChild(
          svgEl('circle', {
            cx: x,
            cy: y,
            r,
            fill: 'rgba(167,139,250,0.25)',
            stroke: '#A78BFA',
            'stroke-width': (1.5 * tScale) / z,
          })
        );
      }

      snapG.appendChild(g);
      if (ind.label) {
        drawPillLabel(x + (28 * tScale) / z, y - (16 * tScale) / z, ind.label, '#8B5CF6');
      }
      return;
    }

    if (ind.kind === 'proximity') {
      const coll = Number(ind.collisionProximity) || 0;
      const aff = Number(ind.affinityScore) || 0;
      const color = coll >= 0.75 ? '#FB7185' : coll >= 0.45 ? '#F59E0B' : '#22D3EE';
      const opacity = Math.max(0.45, Math.min(0.96, 0.42 + aff * 0.56));
      const g = svgEl('g', { 'pointer-events': 'none', opacity });
      const dx = (ind.x2 ?? 0) - (ind.x1 ?? 0);
      const dy = (ind.y2 ?? 0) - (ind.y1 ?? 0);
      const len = Math.hypot(dx, dy);
      const rEnd = (4.2 * tScale) / z;

      if (len > 1.5 / z) {
        g.appendChild(
          svgEl('line', {
            x1: ind.x1,
            y1: ind.y1,
            x2: ind.x2,
            y2: ind.y2,
            stroke: color,
            'stroke-width': ((1.2 + aff * 0.5) * tScale) / z,
            'stroke-dasharray': `${3.5 / z} ${2.5 / z}`,
          })
        );
        g.appendChild(
          svgEl('circle', {
            cx: ind.x1,
            cy: ind.y1,
            r: rEnd * 0.65,
            fill: color,
          })
        );
      } else {
        g.appendChild(
          svgEl('circle', {
            cx: ind.x2,
            cy: ind.y2,
            r: rEnd * 1.8,
            fill: 'rgba(251, 113, 133, 0.16)',
            stroke: color,
            'stroke-width': (1.4 * tScale) / z,
          })
        );
      }

      if (ind.tgtType === 'vertex' || ind.tgtType === 'endpoint' || ind.tgtType === 'handle') {
        g.appendChild(
          svgEl('rect', {
            x: ind.x2 - rEnd,
            y: ind.y2 - rEnd,
            width: rEnd * 2,
            height: rEnd * 2,
            fill: 'rgba(15, 17, 23, 0.75)',
            stroke: color,
            'stroke-width': (1.35 * tScale) / z,
          })
        );
      } else if (ind.tgtType === 'segment' || ind.tgtType === 'midpoint') {
        g.appendChild(
          svgEl('polygon', {
            points: `${ind.x2},${ind.y2 - rEnd * 1.15} ${ind.x2 + rEnd * 1.15},${ind.y2} ${ind.x2},${ind.y2 + rEnd * 1.15} ${ind.x2 - rEnd * 1.15},${ind.y2}`,
            fill: 'rgba(15, 17, 23, 0.75)',
            stroke: color,
            'stroke-width': (1.35 * tScale) / z,
          })
        );
      } else {
        g.appendChild(
          svgEl('circle', {
            cx: ind.x2,
            cy: ind.y2,
            r: rEnd * 1.05,
            fill: 'rgba(15, 17, 23, 0.7)',
            stroke: color,
            'stroke-width': (1.35 * tScale) / z,
          })
        );
      }

      snapG.appendChild(g);
      if (ind.label) {
        const mx = (ind.x1 + ind.x2) * 0.5;
        const my = (ind.y1 + ind.y2) * 0.5;
        const nx = len > 1e-3 ? -dy / len : 0;
        const ny = len > 1e-3 ? dx / len : -1;
        const off = (13 * tScale) / z;
        drawPillLabel(mx + nx * off, my + ny * off - (len <= 1.5 / z ? (14 * tScale) / z : 0), ind.label, color);
      }
    }
  });
}

/**
 * Computes comfortable screen-space inset along the corner bisector so the
 * rounding handle stays clear of the vertex hit target (28px desktop / 36px touch)
 * even on small edges or low zoom levels.
 */
export function computeCornerHandleInsetWorld(corner, zoom = 1, isTouchLayout = false) {
  const z = Math.max(0.05, zoom || 1);
  const edgeScale = Math.max(0.05, corner?.edgeScale || 1);
  const maxRadiusW = (corner?.maxRadius || 0) * edgeScale;
  const radiusW = (corner?.radius || 0) * edgeScale;
  const minInsetW = (isTouchLayout ? 36 : 28) / z;
  if (corner?.isRounded) {
    const capW = Math.max(minInsetW, maxRadiusW * 0.92);
    return Math.max(minInsetW, Math.min(capW, minInsetW + radiusW * 0.55));
  }
  const maxIdleW = minInsetW + (isTouchLayout ? 6 : 6) / z;
  return Math.max(minInsetW, Math.min(maxIdleW, maxRadiusW * 0.28));
}

/**
 * Renders full node, handle, segment, endpoint-extension, corner-rounding,
 * and optimization-preview overlays for a selected path object.
 */
export function renderNodeEditingOverlay(overlayG, ctx) {
  const {
    obj,
    zoom,
    isTouchLayout,
    nodeMode = 'selectVertex',
    selectedVertexIds = [],
    activeVertexId = null,
    selectedSegmentKeys = [],
    hoverSegmentInfo = null,
    endpointDragPreview = null,
    snappedVertexId = null,
    optPreviewObj = null,
    cornerDragInfo = null,
  } = ctx;

  if (!obj || obj.kind !== 'path') {
    overlayG.innerHTML = '';
    overlayG.__nodeCache = null;
    return;
  }

  const z = Math.max(0.05, zoom);
  const subs = getSubpaths(obj);
  const selVtxSet = new Set(selectedVertexIds);
  const selSegSet = new Set(selectedSegmentKeys);
  const resolvedActiveVtxId = activeVertexId || selectedVertexIds[0] || null;
  const handleSize = (isTouchLayout ? 10.5 : 7.5) / z;
  const hitRadius = (isTouchLayout ? 20 : 11) / z;
  const parametricCorners = inspectPathCorners(obj);

  // Topological signature for 60fps in-place DOM updates during drags
  const topoSig = [
    obj.id,
    nodeMode,
    Math.round(z * 100),
    isTouchLayout ? 1 : 0,
    subs.map((sp) => `${sp.closed ? 1 : 0}:${sp.anchors.map((a) => `${a.id}|${a.type || 'corner'}|${a.locked ? 1 : 0}|${a.inHandle ? 1 : 0}|${a.outHandle ? 1 : 0}`).join(',')}`).join(';'),
    selectedVertexIds.join(','),
    resolvedActiveVtxId || '',
    selectedSegmentKeys.join(','),
    snappedVertexId || '',
    hoverSegmentInfo ? 1 : 0,
    endpointDragPreview ? 1 : 0,
    optPreviewObj && optPreviewObj.id === obj.id ? 1 : 0,
    cornerDragInfo ? 1 : 0,
    parametricCorners.map((c) => `${c.cornerId}:${c.isRounded ? 1 : 0}`).join(','),
  ].join('||');

  const existingCache = overlayG.__nodeCache;
  if (existingCache && existingCache.sig === topoSig && existingCache.root?.parentNode === overlayG) {
    existingCache.ctx = ctx;

    // Fast-path in-place coordinate updates (no DOM clearing or listener rebinding!)
    subs.forEach((sp, subIdx) => {
      const n = sp.anchors.length;
      const segCount = sp.closed ? n : n - 1;
      for (let segIdx = 0; segIdx < segCount; segIdx++) {
        const segSlot = existingCache.segs.get(`${subIdx}:${segIdx}`);
        if (!segSlot) continue;
        const a = sp.anchors[segIdx];
        const b = sp.anchors[(segIdx + 1) % n];
        const p0 = localToWorld(obj, a);
        const p3 = localToWorld(obj, b);
        const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : null;
        const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : null;
        const segD =
          !p1 && !p2
            ? `M ${p0.x} ${p0.y} L ${p3.x} ${p3.y}`
            : `M ${p0.x} ${p0.y} C ${(p1 || p0).x} ${(p1 || p0).y}, ${(p2 || p3).x} ${(p2 || p3).y}, ${p3.x} ${p3.y}`;
        segSlot.vis.setAttribute('d', segD);
        segSlot.hit.setAttribute('d', segD);
        if (segSlot.mid) {
          const mid = p1 || p2 ? evalCubicBezier(p0, p1 || p0, p2 || p3, p3, 0.5) : lerpVec(p0, p3, 0.5);
          segSlot.mid.setAttribute('cx', mid.x);
          segSlot.mid.setAttribute('cy', mid.y);
        }
      }

      sp.anchors.forEach((a, vtxIdx) => {
        const wp = localToWorld(obj, a);
        const vtxSlot = existingCache.vtxs.get(`${subIdx}:${vtxIdx}`);
        if (!vtxSlot) return;

        if (vtxSlot.inHandle && a.inHandle) {
          const ih = localToWorld(obj, a.inHandle);
          vtxSlot.inHandle.line.setAttribute('x1', wp.x);
          vtxSlot.inHandle.line.setAttribute('y1', wp.y);
          vtxSlot.inHandle.line.setAttribute('x2', ih.x);
          vtxSlot.inHandle.line.setAttribute('y2', ih.y);
          vtxSlot.inHandle.ring.setAttribute('cx', ih.x);
          vtxSlot.inHandle.ring.setAttribute('cy', ih.y);
          vtxSlot.inHandle.vis.setAttribute('cx', ih.x);
          vtxSlot.inHandle.vis.setAttribute('cy', ih.y);
          vtxSlot.inHandle.hit.setAttribute('cx', ih.x);
          vtxSlot.inHandle.hit.setAttribute('cy', ih.y);
        }
        if (vtxSlot.outHandle && a.outHandle) {
          const oh = localToWorld(obj, a.outHandle);
          vtxSlot.outHandle.line.setAttribute('x1', wp.x);
          vtxSlot.outHandle.line.setAttribute('y1', wp.y);
          vtxSlot.outHandle.line.setAttribute('x2', oh.x);
          vtxSlot.outHandle.line.setAttribute('y2', oh.y);
          vtxSlot.outHandle.ring.setAttribute('cx', oh.x);
          vtxSlot.outHandle.ring.setAttribute('cy', oh.y);
          vtxSlot.outHandle.vis.setAttribute('cx', oh.x);
          vtxSlot.outHandle.vis.setAttribute('cy', oh.y);
          vtxSlot.outHandle.hit.setAttribute('cx', oh.x);
          vtxSlot.outHandle.hit.setAttribute('cy', oh.y);
        }

        vtxSlot.rings.forEach((c) => {
          c.setAttribute('cx', wp.x);
          c.setAttribute('cy', wp.y);
        });
        if (vtxSlot.shapeTag === 'rect') {
          vtxSlot.shape.setAttribute('x', wp.x - handleSize / 2);
          vtxSlot.shape.setAttribute('y', wp.y - handleSize / 2);
        } else if (vtxSlot.shapeTag === 'polygon') {
          const r = handleSize * 0.65;
          vtxSlot.shape.setAttribute('points', `${wp.x},${wp.y - r} ${wp.x + r},${wp.y} ${wp.x},${wp.y + r} ${wp.x - r},${wp.y}`);
        } else {
          vtxSlot.shape.setAttribute('cx', wp.x);
          vtxSlot.shape.setAttribute('cy', wp.y);
        }
        vtxSlot.hit.setAttribute('cx', wp.x);
        vtxSlot.hit.setAttribute('cy', wp.y);
        if (vtxSlot.symDot) {
          vtxSlot.symDot.setAttribute('cx', wp.x);
          vtxSlot.symDot.setAttribute('cy', wp.y);
        }
        if (vtxSlot.lockLines) {
          const lr = handleSize * 0.35;
          const [l1, l2] = vtxSlot.lockLines;
          l1.setAttribute('x1', wp.x - lr); l1.setAttribute('y1', wp.y - lr);
          l1.setAttribute('x2', wp.x + lr); l1.setAttribute('y2', wp.y + lr);
          l2.setAttribute('x1', wp.x + lr); l2.setAttribute('y1', wp.y - lr);
          l2.setAttribute('x2', wp.x - lr); l2.setAttribute('y2', wp.y + lr);
        }
      });
    });

    if (hoverSegmentInfo?.pt && existingCache.hoverPtEls) {
      const { pt } = hoverSegmentInfo;
      const [circ, hLine, vLine] = existingCache.hoverPtEls;
      circ.setAttribute('cx', pt.x);
      circ.setAttribute('cy', pt.y);
      hLine.setAttribute('x1', pt.x - 4 / z); hLine.setAttribute('y1', pt.y);
      hLine.setAttribute('x2', pt.x + 4 / z); hLine.setAttribute('y2', pt.y);
      vLine.setAttribute('x1', pt.x); vLine.setAttribute('y1', pt.y - 4 / z);
      vLine.setAttribute('x2', pt.x); vLine.setAttribute('y2', pt.y + 4 / z);
    }

    if (endpointDragPreview && existingCache.endpointEls) {
      const { fromWorld, toWorld, ctrl1World, ctrl2World, isCurved } = endpointDragPreview;
      const prevD = isCurved
        ? `M ${fromWorld.x} ${fromWorld.y} C ${ctrl1World.x} ${ctrl1World.y}, ${ctrl2World.x} ${ctrl2World.y}, ${toWorld.x} ${toWorld.y}`
        : `M ${fromWorld.x} ${fromWorld.y} L ${toWorld.x} ${toWorld.y}`;
      existingCache.endpointEls.path.setAttribute('d', prevD);
      existingCache.endpointEls.dot.setAttribute('cx', toWorld.x);
      existingCache.endpointEls.dot.setAttribute('cy', toWorld.y);
    }

    if (cornerDragInfo?.anchorWorld && Number.isFinite(cornerDragInfo.radius) && existingCache.cornerPill) {
      const px = cornerDragInfo.anchorWorld.x;
      const py = cornerDragInfo.anchorWorld.y - (22 * (isTouchLayout ? 1.15 : 1)) / z;
      const txt = `${Math.round(cornerDragInfo.radius * 10) / 10}px (${cornerDragInfo.count || 1}x)`;
      const bw = Math.max(58 / z, (txt.length * 6.5) / z + 12 / z);
      const bh = 18 / z;
      existingCache.cornerPill.rect.setAttribute('x', px - bw / 2);
      existingCache.cornerPill.rect.setAttribute('y', py - bh / 2);
      existingCache.cornerPill.rect.setAttribute('width', bw);
      existingCache.cornerPill.rect.setAttribute('height', bh);
      existingCache.cornerPill.text.setAttribute('x', px);
      existingCache.cornerPill.text.setAttribute('y', py + 3.5 / z);
      existingCache.cornerPill.text.textContent = txt;
    }

    // Keep corner rounding handles and revert buttons synced on all live updates
    parametricCorners.forEach((corner) => {
      const cSlot = existingCache.corners.get(corner.cornerId);
      if (!cSlot || !corner.originWorld) return;
      cSlot.corner = corner;
      const originW = corner.originWorld;
      const bx = corner.bisectorWorld?.x ?? 0;
      const by = corner.bisectorWorld?.y ?? 0;
      if (Math.hypot(bx, by) < 1e-4) return;
      const insetW = computeCornerHandleInsetWorld(corner, z, isTouchLayout);
      const hx = originW.x + bx * insetW;
      const hy = originW.y + by * insetW;
      if (cSlot.originMarker) {
        cSlot.originMarker.setAttribute('cx', originW.x);
        cSlot.originMarker.setAttribute('cy', originW.y);
      }
      if (cSlot.line) {
        cSlot.line.setAttribute('x1', originW.x); cSlot.line.setAttribute('y1', originW.y);
        cSlot.line.setAttribute('x2', hx); cSlot.line.setAttribute('y2', hy);
      }
      cSlot.vis?.setAttribute('cx', hx); cSlot.vis?.setAttribute('cy', hy);
      cSlot.inner?.setAttribute('cx', hx); cSlot.inner?.setAttribute('cy', hy);
      cSlot.hit?.setAttribute('cx', hx); cSlot.hit?.setAttribute('cy', hy);
      if (cSlot.revLine || cSlot.revVis || cSlot.revHit) {
        const outsetW = (isTouchLayout ? 36 : 26) / z;
        const rx = originW.x - bx * outsetW;
        const ry = originW.y - by * outsetW;
        if (cSlot.revLine) {
          cSlot.revLine.setAttribute('x1', originW.x); cSlot.revLine.setAttribute('y1', originW.y);
          cSlot.revLine.setAttribute('x2', rx); cSlot.revLine.setAttribute('y2', ry);
        }
        cSlot.revVis?.setAttribute('transform', `translate(${rx}, ${ry})`);
        cSlot.revHit?.setAttribute('cx', rx); cSlot.revHit?.setAttribute('cy', ry);
      }
    });

    return;
  }

  // Full build when topology/selection/mode changed
  overlayG.innerHTML = '';
  const root = svgEl('g', { class: 'node-overlay-root' });
  overlayG.appendChild(root);

  const cache = {
    sig: topoSig,
    root,
    ctx,
    segs: new Map(),
    vtxs: new Map(),
    corners: new Map(),
    hoverPtEls: null,
    endpointEls: null,
    cornerPill: null,
  };
  overlayG.__nodeCache = cache;

  // 0. Non-destructive Optimization Live Preview
  if (optPreviewObj && optPreviewObj.id === obj.id) {
    const prevD = pathObjectToSvgPath(optPreviewObj);
    if (prevD) {
      const trStr = computeObjectTransformString(optPreviewObj);
      root.appendChild(
        svgEl('path', {
          d: prevD,
          transform: trStr,
          fill: 'none',
          stroke: '#22D3EE',
          'stroke-width': 2.2 / z,
          'stroke-dasharray': `${6 / z} ${4 / z}`,
          'pointer-events': 'none',
        })
      );
    }
  }

  // 1. Segments (clickable, bendable, double-click toggleable, hoverable)
  subs.forEach((sp, subIdx) => {
    const n = sp.anchors.length;
    const segCount = sp.closed ? n : n - 1;
    for (let segIdx = 0; segIdx < segCount; segIdx++) {
      const a = sp.anchors[segIdx];
      const b = sp.anchors[(segIdx + 1) % n];
      const p0 = localToWorld(obj, a);
      const p3 = localToWorld(obj, b);
      const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : null;
      const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : null;

      const segD =
        !p1 && !p2
          ? `M ${p0.x} ${p0.y} L ${p3.x} ${p3.y}`
          : `M ${p0.x} ${p0.y} C ${(p1 || p0).x} ${(p1 || p0).y}, ${(p2 || p3).x} ${(p2 || p3).y}, ${p3.x} ${p3.y}`;

      const segKey = `${subIdx}:${segIdx}`;
      const isSegSelected = selSegSet.has(segKey);
      const segG = svgEl('g', { class: 'node-seg-group', 'data-node-seg': segKey });

      const visualSeg = svgEl('path', {
        class: 'node-seg-vis',
        d: segD,
        fill: 'none',
        stroke: isSegSelected ? '#22D3EE' : '#A78BFA',
        'stroke-width': (isSegSelected ? 3.5 : 2) / z,
        'stroke-opacity': isSegSelected ? 1 : 0.72,
        'pointer-events': 'none',
      });

      const hitSeg = svgEl('path', {
        d: segD,
        fill: 'none',
        stroke: 'transparent',
        'stroke-width': (isTouchLayout ? 22 : 12) / z,
        style: {
          cursor:
            nodeMode === 'addVertex'
              ? 'copy'
              : nodeMode === 'selectSegment'
              ? 'move'
              : 'pointer',
        },
      });

      const getLatestSegWorld = () => {
        const curObj = cache.ctx.obj;
        const curSp = getSubpaths(curObj)[subIdx];
        if (!curSp) return { p0, p1: p1 || p0, p2: p2 || p3, p3, isCurved: Boolean(p1 || p2) };
        const ca = curSp.anchors[segIdx];
        const cb = curSp.anchors[(segIdx + 1) % curSp.anchors.length];
        const cp0 = localToWorld(curObj, ca);
        const cp3 = localToWorld(curObj, cb);
        const cp1 = ca.outHandle ? localToWorld(curObj, ca.outHandle) : null;
        const cp2 = cb.inHandle ? localToWorld(curObj, cb.inHandle) : null;
        return { p0: cp0, p1: cp1 || cp0, p2: cp2 || cp3, p3: cp3, isCurved: Boolean(cp1 || cp2) };
      };

      hitSeg.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        cache.ctx.onSegmentPointerDown?.(e, subIdx, segIdx, getLatestSegWorld());
      });

      hitSeg.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        cache.ctx.onSegmentDoubleClick?.(e, subIdx, segIdx, getLatestSegWorld());
      });

      if (nodeMode === 'addVertex') {
        hitSeg.addEventListener('pointermove', (e) => {
          cache.ctx.onSegmentHover?.(e, subIdx, segIdx, getLatestSegWorld());
        });
      }

      segG.append(visualSeg, hitSeg);
      let midDot = null;
      if (isSegSelected) {
        const mid = p1 || p2 ? evalCubicBezier(p0, p1 || p0, p2 || p3, p3, 0.5) : lerpVec(p0, p3, 0.5);
        midDot = svgEl('circle', {
          cx: mid.x,
          cy: mid.y,
          r: 4 / z,
          fill: '#22D3EE',
          stroke: '#0F172A',
          'stroke-width': 1.2 / z,
          'pointer-events': 'none',
        });
        segG.appendChild(midDot);
      }
      root.appendChild(segG);
      cache.segs.set(segKey, { vis: visualSeg, hit: hitSeg, mid: midDot });
    }
  });

  // 2. Hover Preview in Add Vertex Mode
  if (nodeMode === 'addVertex' && hoverSegmentInfo?.pt) {
    const { pt } = hoverSegmentInfo;
    const circ = svgEl('circle', {
      cx: pt.x,
      cy: pt.y,
      r: 7 / z,
      fill: 'rgba(16, 185, 129, 0.25)',
      stroke: '#10B981',
      'stroke-width': 2 / z,
      'pointer-events': 'none',
    });
    const hLine = svgEl('line', { x1: pt.x - 4 / z, y1: pt.y, x2: pt.x + 4 / z, y2: pt.y, stroke: '#10B981', 'stroke-width': 1.6 / z, 'pointer-events': 'none' });
    const vLine = svgEl('line', { x1: pt.x, y1: pt.y - 4 / z, x2: pt.x, y2: pt.y + 4 / z, stroke: '#10B981', 'stroke-width': 1.6 / z, 'pointer-events': 'none' });
    root.append(circ, hLine, vLine);
    cache.hoverPtEls = [circ, hLine, vLine];
  }

  // 3. Handles + Vertices + Endpoint Targets + Interactive Corner Handles
  subs.forEach((sp, subIdx) => {
    const n = sp.anchors.length;
    sp.anchors.forEach((a, vtxIdx) => {
      const wp = localToWorld(obj, a);
      const isSel = selVtxSet.has(a.id);
      const isActive = resolvedActiveVtxId === a.id;
      const isStart = !sp.closed && vtxIdx === 0;
      const isEnd = !sp.closed && vtxIdx === n - 1;
      const isEndpoint = isStart || isEnd;
      const isSnapped = snappedVertexId === a.id;
      const isLocked = Boolean(a.locked);
      const vType = a.type || 'corner';

      const vtxSlot = {
        inHandle: null,
        outHandle: null,
        rings: [],
        shape: null,
        shapeTag: 'rect',
        hit: null,
        symDot: null,
        lockLines: null,
      };

      const getLatestAnchor = () => {
        const curObj = cache.ctx.obj;
        return getSubpaths(curObj)[subIdx]?.anchors?.[vtxIdx] || a;
      };

      // Bezier Handles (show for selected/active vertices or all when few vertices)
      const showHandles = isSel || isActive || n <= 18;
      if (showHandles) {
        const buildHandle = (which, handlePt) => {
          const hp = localToWorld(obj, handlePt);
          const hg = svgEl('g', { class: 'node-handle-group', 'data-node-handle': `${a.id}:${which}` });
          const line = svgEl('line', {
            x1: wp.x,
            y1: wp.y,
            x2: hp.x,
            y2: hp.y,
            stroke: '#38BDF8',
            'stroke-width': 1.25 / z,
            'pointer-events': 'none',
          });
          const ring = svgEl('circle', {
            class: 'node-handle-hover-ring',
            cx: hp.x,
            cy: hp.y,
            r: handleSize * 1.05,
            fill: 'none',
            stroke: '#7DD3FC',
            'stroke-width': 1.4 / z,
            'pointer-events': 'none',
          });
          const vis = svgEl('circle', {
            class: 'node-handle-vis',
            cx: hp.x,
            cy: hp.y,
            r: handleSize * 0.62,
            fill: '#38BDF8',
            stroke: '#0F172A',
            'stroke-width': 1.25 / z,
            'pointer-events': 'none',
          });
          const hit = svgEl('circle', {
            cx: hp.x,
            cy: hp.y,
            r: hitRadius * 0.85,
            fill: 'transparent',
            style: { cursor: isLocked ? 'not-allowed' : 'grab' },
          });
          hit.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            const curAnc = getLatestAnchor();
            if (!curAnc.locked) cache.ctx.onHandlePointerDown?.(e, subIdx, vtxIdx, which, curAnc);
          });
          hg.append(line, ring, vis, hit);
          root.appendChild(hg);
          return { line, ring, vis, hit };
        };

        if (a.inHandle) vtxSlot.inHandle = buildHandle('in', a.inHandle);
        if (a.outHandle) vtxSlot.outHandle = buildHandle('out', a.outHandle);
      }

      const vtxG = svgEl('g', { class: 'node-vtx-group', 'data-node-vtx': a.id });

      if (isSnapped) {
        const c = svgEl('circle', {
          cx: wp.x,
          cy: wp.y,
          r: handleSize * 1.45,
          fill: 'none',
          stroke: '#22D3EE',
          'stroke-width': 2 / z,
          'pointer-events': 'none',
        });
        vtxG.appendChild(c);
        vtxSlot.rings.push(c);
      }

      if (isActive) {
        const c = svgEl('circle', {
          cx: wp.x,
          cy: wp.y,
          r: handleSize * 1.15,
          fill: 'none',
          stroke: '#C4B5FD',
          'stroke-width': 1.5 / z,
          'pointer-events': 'none',
        });
        vtxG.appendChild(c);
        vtxSlot.rings.push(c);
      }

      if (isEndpoint) {
        const epColor = isStart ? '#10B981' : '#F59E0B';
        const c = svgEl('circle', {
          cx: wp.x,
          cy: wp.y,
          r: handleSize * (nodeMode === 'addEndpoint' ? 1.55 : 0.95),
          fill: nodeMode === 'addEndpoint' ? 'rgba(16, 185, 129, 0.14)' : 'none',
          stroke: epColor,
          'stroke-width': (nodeMode === 'addEndpoint' ? 2 : 1.4) / z,
          'stroke-dasharray': nodeMode === 'addEndpoint' ? `${3 / z} ${2 / z}` : 'none',
          'pointer-events': 'none',
        });
        vtxG.appendChild(c);
        vtxSlot.rings.push(c);
      }

      if (a.corner && (Number(a.corner.radius) || 0) >= 0.5) {
        const c = svgEl('circle', {
          class: 'node-vtx-live-corner-ring',
          cx: wp.x,
          cy: wp.y,
          r: handleSize * 1.18,
          fill: 'none',
          stroke: '#22D3EE',
          'stroke-width': 1.35 / z,
          'stroke-dasharray': `${2.4 / z} ${1.8 / z}`,
          'pointer-events': 'none',
        });
        vtxG.appendChild(c);
        vtxSlot.rings.push(c);
      }

      // Hover Ring (CSS reveals cleanly on mouseover without rebuilding overlay)
      const hoverRing = svgEl('circle', {
        class: 'node-vtx-hover-ring',
        cx: wp.x,
        cy: wp.y,
        r: handleSize * 1.28,
        fill: 'rgba(56, 189, 248, 0.16)',
        stroke: '#38BDF8',
        'stroke-width': 1.4 / z,
        'pointer-events': 'none',
      });
      vtxG.appendChild(hoverRing);
      vtxSlot.rings.push(hoverRing);

      const fill = isLocked
        ? '#EF4444'
        : isSel
        ? '#8B5CF6'
        : isEndpoint
        ? isStart
          ? '#10B981'
          : '#F59E0B'
        : '#FFFFFF';
      const stroke = isLocked ? '#FCA5A5' : isSel ? '#FFFFFF' : '#8B5CF6';

      let shapeEl;
      if (vType === 'cusp') {
        const r = handleSize * 0.65;
        vtxSlot.shapeTag = 'polygon';
        shapeEl = svgEl('polygon', {
          class: 'node-vtx-vis',
          points: `${wp.x},${wp.y - r} ${wp.x + r},${wp.y} ${wp.x},${wp.y + r} ${wp.x - r},${wp.y}`,
          fill,
          stroke,
          'stroke-width': 1.6 / z,
          'pointer-events': 'none',
        });
      } else if (vType === 'smooth' || vType === 'symmetric' || vType === 'auto') {
        vtxSlot.shapeTag = 'circle';
        shapeEl = svgEl('circle', {
          class: 'node-vtx-vis',
          cx: wp.x,
          cy: wp.y,
          r: handleSize * 0.56,
          fill: vType === 'auto' && !isSel ? '#E0F2FE' : fill,
          stroke,
          'stroke-width': 1.6 / z,
          'pointer-events': 'none',
        });
      } else {
        vtxSlot.shapeTag = 'rect';
        shapeEl = svgEl('rect', {
          class: 'node-vtx-vis',
          x: wp.x - handleSize / 2,
          y: wp.y - handleSize / 2,
          width: handleSize,
          height: handleSize,
          rx: 0.5 / z,
          fill,
          stroke,
          'stroke-width': 1.6 / z,
          'pointer-events': 'none',
        });
      }
      vtxSlot.shape = shapeEl;

      const hitEl = svgEl('circle', {
        cx: wp.x,
        cy: wp.y,
        r: hitRadius,
        fill: 'transparent',
        style: {
          cursor:
            nodeMode === 'removeVertex'
              ? 'not-allowed'
              : nodeMode === 'addEndpoint' && isEndpoint
              ? 'crosshair'
              : isLocked
              ? 'not-allowed'
              : 'move',
        },
      });
      vtxSlot.hit = hitEl;

      hitEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        const curAnc = getLatestAnchor();
        const curWp = localToWorld(cache.ctx.obj, curAnc);
        if (nodeMode === 'addEndpoint' && isEndpoint) {
          cache.ctx.onEndpointPointerDown?.(e, subIdx, isStart ? 'start' : 'end', curWp);
          return;
        }
        cache.ctx.onVertexPointerDown?.(e, subIdx, vtxIdx, curAnc);
      });

      hitEl.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        const curAnc = getLatestAnchor();
        if (!curAnc.locked) cache.ctx.onVertexDoubleClick?.(e, subIdx, vtxIdx, curAnc);
      });

      vtxG.append(shapeEl, hitEl);

      if (vType === 'symmetric' && !isSel) {
        const symDot = svgEl('circle', {
          cx: wp.x,
          cy: wp.y,
          r: handleSize * 0.2,
          fill: '#8B5CF6',
          'pointer-events': 'none',
        });
        vtxG.appendChild(symDot);
        vtxSlot.symDot = symDot;
      }

      if (isLocked) {
        const lr = handleSize * 0.35;
        const l1 = svgEl('line', { x1: wp.x - lr, y1: wp.y - lr, x2: wp.x + lr, y2: wp.y + lr, stroke: '#FFFFFF', 'stroke-width': 1.2 / z, 'pointer-events': 'none' });
        const l2 = svgEl('line', { x1: wp.x + lr, y1: wp.y - lr, x2: wp.x - lr, y2: wp.y + lr, stroke: '#FFFFFF', 'stroke-width': 1.2 / z, 'pointer-events': 'none' });
        vtxG.append(l1, l2);
        vtxSlot.lockLines = [l1, l2];
      }

      root.appendChild(vtxG);
      cache.vtxs.set(`${subIdx}:${vtxIdx}`, vtxSlot);
    });
  });

  // 3B. Unified Parametric Corner Rounding & Independent Revert Overlay
  parametricCorners.forEach((corner) => {
    const isCornerSel =
      selVtxSet.has(corner.cornerId) ||
      (corner.anchorIds || []).some((id) => selVtxSet.has(id));
    const showHandle = nodeMode === 'cornerRound' || isCornerSel;
    const showRevert = corner.isRounded && (nodeMode === 'cornerRound' || isCornerSel);
    if (!showHandle && !showRevert) return;

    const originW = corner.originWorld;
    const bx = corner.bisectorWorld?.x ?? 0;
    const by = corner.bisectorWorld?.y ?? 0;
    if (!originW || Math.hypot(bx, by) < 1e-4) return;
    const edgeScale = Math.max(0.05, corner.edgeScale || 1);
    const cSlot = {
      corner,
      originMarker: null,
      line: null,
      vis: null,
      inner: null,
      hit: null,
      revLine: null,
      revVis: null,
      revHit: null,
    };

    if (corner.isRounded) {
      cSlot.originMarker = svgEl('circle', {
        cx: originW.x,
        cy: originW.y,
        r: 2.6 / z,
        fill: 'rgba(15, 23, 42, 0.85)',
        stroke: '#F59E0B',
        'stroke-width': 1.2 / z,
        'pointer-events': 'none',
      });
      root.appendChild(cSlot.originMarker);
    }

    if (showHandle) {
      const insetW = computeCornerHandleInsetWorld(corner, z, isTouchLayout);
      const hx = originW.x + bx * insetW;
      const hy = originW.y + by * insetW;
      const handleHitR = (isTouchLayout ? 15 : 10) / z;

      cSlot.line = svgEl('line', {
        x1: originW.x,
        y1: originW.y,
        x2: hx,
        y2: hy,
        stroke: isCornerSel ? '#8B5CF6' : '#22D3EE',
        'stroke-opacity': corner.isRounded || isCornerSel ? 0.95 : 0.72,
        'stroke-width': 1.25 / z,
        'stroke-dasharray': `${3 / z} ${2.5 / z}`,
        'pointer-events': 'none',
      });
      root.appendChild(cSlot.line);

      cSlot.vis = svgEl('circle', {
        cx: hx,
        cy: hy,
        r: (isTouchLayout ? 6 : 4.8) / z,
        fill: isCornerSel ? '#8B5CF6' : corner.isRounded ? '#22D3EE' : '#FFFFFF',
        stroke: isCornerSel ? '#FFFFFF' : corner.isRounded ? '#0F172A' : '#22D3EE',
        'stroke-width': 1.7 / z,
        'pointer-events': 'none',
      });
      cSlot.inner = corner.isRounded || isCornerSel
        ? svgEl('circle', {
            cx: hx,
            cy: hy,
            r: (isTouchLayout ? 2.1 : 1.7) / z,
            fill: isCornerSel ? '#FFFFFF' : '#0F172A',
            'pointer-events': 'none',
          })
        : null;

      cSlot.hit = svgEl('circle', {
        cx: hx,
        cy: hy,
        r: handleHitR,
        fill: 'transparent',
        'data-corner-role': 'radius-handle',
        'data-corner-id': corner.cornerId,
        style: { cursor: 'pointer' },
      });
      cSlot.hit.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        const curCorner = cSlot.corner || corner;
        const curBx = curCorner.bisectorWorld?.x ?? bx;
        const curBy = curCorner.bisectorWorld?.y ?? by;
        const curEdgeScale = Math.max(0.05, curCorner.edgeScale || 1);
        cache.ctx.onCornerHandlePointerDown?.(e, curCorner.subIdx, curCorner.vtxIdx ?? curCorner.startIdx, {
          cornerId: curCorner.cornerId,
          anchorIds: curCorner.anchorIds,
          originWorld: curCorner.originWorld || originW,
          bisector: { x: curBx, y: curBy },
          maxRadius: curCorner.maxRadius,
          initialRadius: curCorner.radius || 0,
          isRounded: curCorner.isRounded,
          edgeScale: curEdgeScale,
        });
      });

      root.append(cSlot.vis);
      if (cSlot.inner) root.append(cSlot.inner);
      root.append(cSlot.hit);
    }

    if (showRevert) {
      const outsetW = (isTouchLayout ? 36 : 26) / z;
      const rx = originW.x - bx * outsetW;
      const ry = originW.y - by * outsetW;
      const revVisR = (isTouchLayout ? 9.5 : 8) / z;
      const revHitR = (isTouchLayout ? 15 : 10) / z;
      const iconS = revVisR * 0.48;

      cSlot.revLine = svgEl('line', {
        x1: originW.x,
        y1: originW.y,
        x2: rx,
        y2: ry,
        stroke: '#FB7185',
        'stroke-width': 1.15 / z,
        'stroke-dasharray': `${2.5 / z} ${2 / z}`,
        'pointer-events': 'none',
      });
      root.appendChild(cSlot.revLine);

      const revVis = svgEl('g', {
        transform: `translate(${rx}, ${ry})`,
        'pointer-events': 'none',
      });
      revVis.append(
        svgEl('circle', {
          cx: 0,
          cy: 0,
          r: revVisR,
          fill: '#0F172A',
          stroke: '#FB7185',
          'stroke-width': 1.6 / z,
        }),
        svgEl('path', {
          d: `M ${-iconS * 0.85} ${-iconS * 0.25} A ${iconS * 0.95} ${iconS * 0.95} 0 1 1 ${-iconS * 0.55} ${iconS * 0.8}`,
          fill: 'none',
          stroke: '#FDE047',
          'stroke-width': 1.5 / z,
          'stroke-linecap': 'round',
        }),
        svgEl('polyline', {
          points: `${-iconS * 1.15},${-iconS * 0.85} ${-iconS * 0.85},${-iconS * 0.15} ${-iconS * 0.15},${-iconS * 0.35}`,
          fill: 'none',
          stroke: '#FDE047',
          'stroke-width': 1.4 / z,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      );
      cSlot.revVis = revVis;

      const revHit = svgEl('circle', {
        cx: rx,
        cy: ry,
        r: revHitR,
        fill: 'transparent',
        'data-corner-role': 'revert-button',
        'data-corner-id': corner.cornerId,
        style: { cursor: 'pointer' },
      });
      revHit.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        cache.ctx.onCornerRevertPointerDown?.(e, cSlot.corner || corner);
      });
      cSlot.revHit = revHit;

      root.append(revVis, revHit);
    }

    cache.corners.set(corner.cornerId, cSlot);
  });

  if (cornerDragInfo?.anchorWorld && Number.isFinite(cornerDragInfo.radius)) {
    const px = cornerDragInfo.anchorWorld.x;
    const py = cornerDragInfo.anchorWorld.y - (22 * (isTouchLayout ? 1.15 : 1)) / z;
    const txt = `${Math.round(cornerDragInfo.radius * 10) / 10}px (${cornerDragInfo.count || 1}x)`;
    const fSize = (10.5 * (isTouchLayout ? 1.1 : 1)) / z;
    const bw = Math.max(58 / z, (txt.length * 6.5) / z + 12 / z);
    const bh = 18 / z;
    const gPill = svgEl('g', { 'pointer-events': 'none' });
    const pillRect = svgEl('rect', {
      x: px - bw / 2,
      y: py - bh / 2,
      width: bw,
      height: bh,
      rx: 4 / z,
      fill: 'rgba(15, 23, 42, 0.94)',
      stroke: '#22D3EE',
      'stroke-width': 1.2 / z,
    });
    const pillText = svgEl(
      'text',
      {
        x: px,
        y: py + 3.5 / z,
        'text-anchor': 'middle',
        fill: '#F8FAFC',
        'font-size': fSize,
        'font-family': 'JetBrains Mono, monospace',
        'font-weight': 600,
      },
      txt
    );
    gPill.append(pillRect, pillText);
    root.appendChild(gPill);
    cache.cornerPill = { rect: pillRect, text: pillText };
  }

  // 4. Endpoint Drag Extension Live Preview
  if (endpointDragPreview) {
    const { fromWorld, toWorld, ctrl1World, ctrl2World, isCurved } = endpointDragPreview;
    const prevD = isCurved
      ? `M ${fromWorld.x} ${fromWorld.y} C ${ctrl1World.x} ${ctrl1World.y}, ${ctrl2World.x} ${ctrl2World.y}, ${toWorld.x} ${toWorld.y}`
      : `M ${fromWorld.x} ${fromWorld.y} L ${toWorld.x} ${toWorld.y}`;
    const epPath = svgEl('path', {
      d: prevD,
      fill: 'none',
      stroke: '#10B981',
      'stroke-width': 2.2 / z,
      'stroke-dasharray': `${5 / z} ${3 / z}`,
      'pointer-events': 'none',
    });
    const epDot = svgEl('circle', {
      cx: toWorld.x,
      cy: toWorld.y,
      r: 5.5 / z,
      fill: '#10B981',
      stroke: '#FFFFFF',
      'stroke-width': 1.5 / z,
      'pointer-events': 'none',
    });
    root.append(epPath, epDot);
    cache.endpointEls = { path: epPath, dot: epDot };
  }
}

/**
 * Helper used during canvas hover in addVertex mode to find exact closest curve/line projection.
 */
export function projectCursorOntoSegment(segWorld, cursorWorld) {
  return closestPointOnSegmentWorld(segWorld, cursorWorld);
}
