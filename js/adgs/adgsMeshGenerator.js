/**
 * ADGS — Adaptive Mesh Generator.
 * Builds a constrained internal triangulation respecting the object's outer contour,
 * concavities, and holes. Uses rightmost-vertex hole bridging, ear-clipping triangulation,
 * adaptive interior Steiner points, and constrained Delaunay edge-flipping on interior edges.
 * Never mutates the original vector path or object geometry.
 */

import { clamp } from '../geometry/math.js';
import { computePolygonSignedArea, pointInPolygon } from './adgsGeometryAdapter.js';

function cross2(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function pointInTriangle(px, py, a, b, c) {
  const c1 = cross2(a.x, a.y, b.x, b.y, px, py);
  const c2 = cross2(b.x, b.y, c.x, c.y, px, py);
  const c3 = cross2(c.x, c.y, a.x, a.y, px, py);
  const eps = 1e-9;
  const hasNeg = c1 < -eps || c2 < -eps || c3 < -eps;
  const hasPos = c1 > eps || c2 > eps || c3 > eps;
  return !(hasNeg && hasPos);
}

function pointInTriangleStrict(px, py, a, b, c, minFrac = 0.01) {
  const area = cross2(a.x, a.y, b.x, b.y, c.x, c.y);
  if (area <= 1e-6) return false;
  const l1 = cross2(b.x, b.y, c.x, c.y, px, py) / area;
  const l2 = cross2(c.x, c.y, a.x, a.y, px, py) / area;
  const l3 = 1 - l1 - l2;
  return l1 > minFrac && l2 > minFrac && l3 > minFrac;
}

function distToSegmentSq(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-12) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  const qx = ax + abx * t;
  const qy = ay + aby * t;
  const dx = px - qx;
  const dy = py - qy;
  return dx * dx + dy * dy;
}

/**
 * In-circle test for CCW triangle (a, b, c) and point d.
 * Positive when d lies strictly inside circumcircle(a, b, c).
 */
function inCircleCCW(a, b, c, d) {
  const adx = a.x - d.x;
  const ady = a.y - d.y;
  const bdx = b.x - d.x;
  const bdy = b.y - d.y;
  const cdx = c.x - d.x;
  const cdy = c.y - d.y;

  const abdet = adx * bdy - bdx * ady;
  const bcdet = bdx * cdy - cdx * bdy;
  const cadet = cdx * ady - adx * cdy;

  const alift = adx * adx + ady * ady;
  const blift = bdx * bdx + bdy * bdy;
  const clift = cdx * cdx + cdy * cdy;

  return alift * bcdet + blift * cadet + clift * abdet;
}

function findHoleBridgeIndex(outer, hole) {
  // Pick rightmost vertex M on the hole
  let mIdx = 0;
  for (let i = 1; i < hole.length; i++) {
    if (hole[i].x > hole[mIdx].x) mIdx = i;
  }
  const M = hole[mIdx];

  // Cast horizontal ray to +X and find closest intersection I on outer edges
  let bestX = Infinity;
  let bestEdge = -1;
  let bestP = null;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    if ((a.y <= M.y && b.y >= M.y) || (b.y <= M.y && a.y >= M.y)) {
      if (Math.abs(a.y - b.y) < 1e-10) {
        if (Math.max(a.x, b.x) >= M.x) {
          const x = Math.max(M.x, Math.min(a.x, b.x));
          if (x < bestX) {
            bestX = x;
            bestEdge = i;
            bestP = a.x >= b.x ? i : (i + 1) % outer.length;
          }
        }
        continue;
      }
      const t = (M.y - a.y) / (b.y - a.y);
      if (t >= 0 && t <= 1) {
        const ix = a.x + t * (b.x - a.x);
        if (ix >= M.x - 1e-7 && ix < bestX) {
          bestX = ix;
          bestEdge = i;
          bestP = a.x >= b.x ? i : (i + 1) % outer.length;
        }
      }
    }
  }

  if (bestEdge === -1) {
    // Fallback: closest outer vertex by Euclidean distance
    let bestD = Infinity;
    let idx = 0;
    for (let i = 0; i < outer.length; i++) {
      const d = Math.hypot(outer[i].x - M.x, outer[i].y - M.y);
      if (d < bestD) {
        bestD = d;
        idx = i;
      }
    }
    return { mIdx, outerIdx: idx };
  }

  const I = { x: bestX, y: M.y };
  const P = outer[bestP];
  // Check if any reflex vertex lies strictly inside triangle (M, I, P)
  let candidateIdx = bestP;
  let minAngle = Infinity;
  for (let i = 0; i < outer.length; i++) {
    if (i === bestP) continue;
    const v = outer[i];
    if (v.x < M.x - 1e-7) continue;
    const triA = I;
    const triB = P;
    const area = cross2(M.x, M.y, triA.x, triA.y, triB.x, triB.y);
    const inside = area >= 0
      ? pointInTriangle(v.x, v.y, M, triA, triB)
      : pointInTriangle(v.x, v.y, M, triB, triA);
    if (inside) {
      const ang = Math.abs(Math.atan2(v.y - M.y, Math.max(1e-9, v.x - M.x)));
      if (ang < minAngle - 1e-9 || (Math.abs(ang - minAngle) <= 1e-9 && Math.hypot(v.x - M.x, v.y - M.y) < Math.hypot(outer[candidateIdx].x - M.x, outer[candidateIdx].y - M.y))) {
        minAngle = ang;
        candidateIdx = i;
      }
    }
  }

  return { mIdx, outerIdx: candidateIdx };
}

/**
 * Stitches a CCW outer ring and its CW hole rings into a single simple ring using vertex node indices.
 */
function bridgeHolesIntoRing(outerIndices, holeIndexLists, nodes) {
  let ring = [...outerIndices];
  if (!holeIndexLists || holeIndexLists.length === 0) return ring;

  // Sort holes by rightmost vertex X descending (Eberly's algorithm)
  const sortedHoles = holeIndexLists
    .map((hIdxList) => {
      let maxX = -Infinity;
      for (const id of hIdxList) {
        if (nodes[id].x > maxX) maxX = nodes[id].x;
      }
      return { ids: hIdxList, maxX };
    })
    .sort((a, b) => b.maxX - a.maxX);

  for (const h of sortedHoles) {
    const outerPts = ring.map((id) => nodes[id]);
    const holePts = h.ids.map((id) => nodes[id]);
    const { mIdx, outerIdx } = findHoleBridgeIndex(outerPts, holePts);
    const rotatedHole = [];
    for (let i = 0; i < h.ids.length; i++) {
      rotatedHole.push(h.ids[(mIdx + i) % h.ids.length]);
    }
    const bridgeOuterId = ring[outerIdx];
    const bridgeHoleId = rotatedHole[0];
    // Splice: ... -> bridgeOuter -> bridgeHole -> ... -> bridgeHole -> bridgeOuter -> ...
    ring = [
      ...ring.slice(0, outerIdx + 1),
      ...rotatedHole,
      bridgeHoleId,
      bridgeOuterId,
      ...ring.slice(outerIdx + 1),
    ];
  }
  return ring;
}

/**
 * Robust ear-clipping triangulation on a ring of vertex indices referencing `nodes`.
 * Handles concavities, collinear points, and zero-area bridged duplicates safely.
 */
function earClipRing(ringIndices, nodes) {
  const tris = [];
  if (ringIndices.length < 3) return tris;

  const verts = [...ringIndices];
  // Remove consecutive duplicates
  for (let i = verts.length - 1; i >= 0 && verts.length > 3; i--) {
    const a = nodes[verts[i]];
    const b = nodes[verts[(i + 1) % verts.length]];
    if (verts[i] === verts[(i + 1) % verts.length] || Math.hypot(a.x - b.x, a.y - b.y) < 1e-7) {
      verts.splice(i, 1);
    }
  }

  let guard = verts.length * verts.length + 128;
  let earFound = true;
  let strictMode = true;

  while (verts.length > 3 && guard-- > 0) {
    earFound = false;
    const len = verts.length;

    for (let i = 0; i < len; i++) {
      const iPrev = verts[(i - 1 + len) % len];
      const iCurr = verts[i];
      const iNext = verts[(i + 1) % len];
      if (iPrev === iCurr || iCurr === iNext || iPrev === iNext) {
        verts.splice(i, 1);
        earFound = true;
        break;
      }
      const a = nodes[iPrev];
      const b = nodes[iCurr];
      const c = nodes[iNext];
      const area = cross2(a.x, a.y, b.x, b.y, c.x, c.y);
      if (strictMode ? area <= 1e-7 : area < -1e-9) continue;

      let blocked = false;
      for (let j = 0; j < len; j++) {
        const vid = verts[j];
        if (vid === iPrev || vid === iCurr || vid === iNext) continue;
        const p = nodes[vid];
        // Skip vertices sitting exactly on the same coordinates (bridge duplicates)
        if (
          (Math.abs(p.x - a.x) < 1e-7 && Math.abs(p.y - a.y) < 1e-7) ||
          (Math.abs(p.x - b.x) < 1e-7 && Math.abs(p.y - b.y) < 1e-7) ||
          (Math.abs(p.x - c.x) < 1e-7 && Math.abs(p.y - c.y) < 1e-7)
        ) {
          continue;
        }
        if (pointInTriangle(p.x, p.y, a, b, c)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        if (area > 1e-7) tris.push([iPrev, iCurr, iNext]);
        verts.splice(i, 1);
        earFound = true;
        strictMode = true;
        break;
      }
    }

    if (!earFound) {
      if (strictMode) {
        strictMode = false;
      } else {
        // Emergency cleanup: drop smallest-angle collinear vertex
        let bestIdx = 0;
        let bestAbs = Infinity;
        for (let i = 0; i < verts.length; i++) {
          const a = nodes[verts[(i - 1 + verts.length) % verts.length]];
          const b = nodes[verts[i]];
          const c = nodes[verts[(i + 1) % verts.length]];
          const absA = Math.abs(cross2(a.x, a.y, b.x, b.y, c.x, c.y));
          if (absA < bestAbs) {
            bestAbs = absA;
            bestIdx = i;
          }
        }
        verts.splice(bestIdx, 1);
        strictMode = true;
      }
    }
  }

  if (verts.length === 3) {
    const a = nodes[verts[0]];
    const b = nodes[verts[1]];
    const c = nodes[verts[2]];
    if (cross2(a.x, a.y, b.x, b.y, c.x, c.y) > 1e-7) {
      tris.push([verts[0], verts[1], verts[2]]);
    } else if (cross2(a.x, a.y, c.x, c.y, b.x, b.y) > 1e-7) {
      tris.push([verts[0], verts[2], verts[1]]);
    }
  }
  return tris;
}

function edgeKey(a, b) {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

/**
 * Splits containing triangles to insert interior Steiner points cleanly without ever
 * modifying constrained outer or hole boundary edges.
 */
function insertInteriorSteinerPoints(nodes, tris, steinerPoints) {
  for (let s = 0; s < steinerPoints.length; s++) {
    const pt = steinerPoints[s];
    for (let tIdx = 0; tIdx < tris.length; tIdx++) {
      const tri = tris[tIdx];
      const a = nodes[tri[0]];
      const b = nodes[tri[1]];
      const c = nodes[tri[2]];
      if (pointInTriangleStrict(pt.x, pt.y, a, b, c, 0.03)) {
        const newIdx = nodes.length;
        nodes.push({
          x: pt.x,
          y: pt.y,
          refX: pt.x,
          refY: pt.y,
          isBoundary: false,
          isControl: false,
          anchorId: null,
        });
        const [i0, i1, i2] = tri;
        tris[tIdx] = [i0, i1, newIdx];
        tris.push([i1, i2, newIdx]);
        tris.push([i2, i0, newIdx]);
        break;
      }
    }
  }
}

/**
 * Constrained Delaunay edge-flipping on unconstrained interior edges only.
 * Improves triangle aspect ratio while preserving 100% of contour & hole boundaries.
 */
function flipInteriorEdgesToDelaunay(nodes, tris, constrainedEdgeSet, maxPasses = 4) {
  for (let pass = 0; pass < maxPasses; pass++) {
    let flipped = 0;
    const edgeToTris = new Map();
    for (let tIdx = 0; tIdx < tris.length; tIdx++) {
      const [i0, i1, i2] = tris[tIdx];
      const pairs = [
        [i0, i1, i2],
        [i1, i2, i0],
        [i2, i0, i1],
      ];
      for (const [u, v, opp] of pairs) {
        const key = edgeKey(u, v);
        if (constrainedEdgeSet.has(key)) continue;
        let list = edgeToTris.get(key);
        if (!list) {
          list = [];
          edgeToTris.set(key, list);
        }
        list.push({ tIdx, u, v, opp });
      }
    }

    const touched = new Set();
    for (const [key, list] of edgeToTris.entries()) {
      if (list.length !== 2) continue;
      const e1 = list[0];
      const e2 = list[1];
      if (touched.has(e1.tIdx) || touched.has(e2.tIdx)) continue;
      if (e1.opp === e2.opp) continue;

      const u = nodes[e1.u];
      const v = nodes[e1.v];
      const o1 = nodes[e1.opp];
      const o2 = nodes[e2.opp];

      // Determine CCW order for triangle 1 (u, v, o1) and check circumcircle
      const areaOri = cross2(u.x, u.y, v.x, v.y, o1.x, o1.y);
      if (Math.abs(areaOri) <= 1e-6) continue;
      const inCirc = areaOri > 0 ? inCircleCCW(u, v, o1, o2) : inCircleCCW(v, u, o1, o2);
      if (inCirc <= 1e-5) continue;

      if (constrainedEdgeSet.has(edgeKey(e1.opp, e2.opp))) continue;

      // Ensure o1 -> o2 strictly separates u and v (strictly convex quad)
      const sideU = cross2(o1.x, o1.y, o2.x, o2.y, u.x, u.y);
      const sideV = cross2(o1.x, o1.y, o2.x, o2.y, v.x, v.y);
      if (sideU * sideV >= -1e-6) continue;

      const tri1 = sideV > 0 ? [e1.opp, e2.opp, e1.v] : [e2.opp, e1.opp, e1.v];
      const tri2 = sideU > 0 ? [e1.opp, e2.opp, e1.u] : [e2.opp, e1.opp, e1.u];
      const area1 = cross2(nodes[tri1[0]].x, nodes[tri1[0]].y, nodes[tri1[1]].x, nodes[tri1[1]].y, nodes[tri1[2]].x, nodes[tri1[2]].y);
      const area2 = cross2(nodes[tri2[0]].x, nodes[tri2[0]].y, nodes[tri2[1]].x, nodes[tri2[1]].y, nodes[tri2[2]].x, nodes[tri2[2]].y);
      if (area1 > 1e-6 && area2 > 1e-6) {
        tris[e1.tIdx] = tri1;
        tris[e2.tIdx] = tri2;
        touched.add(e1.tIdx);
        touched.add(e2.tIdx);
        flipped++;
      }
    }
    if (flipped === 0) break;
  }
}

/**
 * Generates adaptive interior Steiner points strictly inside `region.outer` and outside
 * all `region.holes`, maintaining safe minimum clearance from constrained boundary edges.
 */
function generateInteriorSteinerPoints(region, precision = 0.55, highDensity = false) {
  const outer = region.outer;
  const holes = region.holes || [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < outer.length; i++) {
    const p = outer[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const p = clamp(precision, 0.1, 1.0);
  // Adaptive target grid density: higher resolution only when exporting (or high precision preview)
  const targetDiv = highDensity ? Math.round(9 + p * 15) : Math.round(5 + p * 11);
  const step = Math.max(w, h) / targetDiv;
  const minClearanceSq = (step * 0.28) * (step * 0.28);

  const edges = [];
  const addRingEdges = (ring) => {
    for (let i = 0; i < ring.length; i++) {
      edges.push([ring[i], ring[(i + 1) % ring.length]]);
    }
  };
  addRingEdges(outer);
  holes.forEach(addRingEdges);

  const pts = [];
  const maxPoints = highDensity ? Math.round(120 + p * 380) : Math.round(48 + p * 220);
  const cols = Math.max(1, Math.floor(w / step));
  const rows = Math.max(1, Math.floor(h / step));
  const startX = minX + (w - cols * step) * 0.5;
  const startY = minY + (h - rows * step) * 0.5;

  for (let r = 0; r <= rows && pts.length < maxPoints; r++) {
    const y = startY + r * step;
    const stagger = r % 2 === 1 ? step * 0.5 : 0;
    for (let c = 0; c <= cols && pts.length < maxPoints; c++) {
      const x = startX + c * step + stagger;
      if (x <= minX + 1e-4 || x >= maxX - 1e-4 || y <= minY + 1e-4 || y >= maxY - 1e-4) continue;
      if (!pointInPolygon(x, y, outer)) continue;
      let insideHole = false;
      for (let hi = 0; hi < holes.length; hi++) {
        if (pointInPolygon(x, y, holes[hi])) {
          insideHole = true;
          break;
        }
      }
      if (insideHole) continue;

      let tooClose = false;
      for (let ei = 0; ei < edges.length; ei++) {
        const [a, b] = edges[ei];
        if (distToSegmentSq(x, y, a.x, a.y, b.x, b.y) < minClearanceSq) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) pts.push({ x, y });
    }
  }
  return pts;
}

/**
 * Adaptively subdivides boundary edges longer than `maxLen`, linearly interpolating both
 * current (x, y) and reference (refX, refY) positions so pulled peaks have smooth interior support.
 */
function subdivideRingEdges(ring, maxLen) {
  if (!ring || ring.length < 3 || maxLen <= 1) return ring;
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    out.push(a);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const segs = Math.min(8, Math.floor(len / maxLen));
    for (let k = 1; k < segs; k++) {
      const t = k / segs;
      out.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        refX: (a.refX ?? a.x) + ((b.refX ?? b.x) - (a.refX ?? a.x)) * t,
        refY: (a.refY ?? a.y) + ((b.refY ?? b.y) - (a.refY ?? a.y)) * t,
        isBoundary: true,
        isControl: false,
        anchorId: null,
      });
    }
  }
  return out;
}

/**
 * Generates a complete adaptive constrained mesh from `adaptedGeom` (returned by `adaptObjectGeometry`).
 * Returns `{ nodes, triangles, edges, neighbors, boundaryIndices, interiorIndices, stats }`.
 */
export function generateAdaptiveMesh(adaptedGeom, adgsCfg = {}, options = {}) {
  const regions = adaptedGeom?.regions || [];
  const precision = clamp(Number(adgsCfg?.precision ?? 0.55), 0.1, 1.0);
  const highDensity = Boolean(options?.highDensity);
  const nodes = [];
  const triangles = [];
  const constrainedEdges = new Set();

  for (let rIdx = 0; rIdx < regions.length; rIdx++) {
    const reg = regions[rIdx];
    const rawOuter = computePolygonSignedArea(reg.outer) < 0 ? [...reg.outer].reverse() : reg.outer;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < rawOuter.length; i++) {
      minX = Math.min(minX, rawOuter[i].x);
      minY = Math.min(minY, rawOuter[i].y);
      maxX = Math.max(maxX, rawOuter[i].x);
      maxY = Math.max(maxY, rawOuter[i].y);
    }
    const maxEdgeLen = Math.max(maxX - minX, maxY - minY, 1) / (highDensity ? (7 + precision * 10) : (5 + precision * 7));
    const outer = subdivideRingEdges(rawOuter, maxEdgeLen);
    const holes = (reg.holes || []).map((h) => {
      const cw = computePolygonSignedArea(h) > 0 ? [...h].reverse() : h;
      return subdivideRingEdges(cw, maxEdgeLen);
    });

    const outerIndices = [];
    for (let i = 0; i < outer.length; i++) {
      const p = outer[i];
      const idx = nodes.length;
      nodes.push({
        x: p.x,
        y: p.y,
        refX: p.refX ?? p.x,
        refY: p.refY ?? p.y,
        isBoundary: true,
        isControl: Boolean(p.isControl),
        anchorId: p.anchorId || null,
      });
      outerIndices.push(idx);
    }
    for (let i = 0; i < outerIndices.length; i++) {
      constrainedEdges.add(edgeKey(outerIndices[i], outerIndices[(i + 1) % outerIndices.length]));
    }

    const holeIndexLists = holes.map((hole) => {
      const hIds = [];
      for (let i = 0; i < hole.length; i++) {
        const p = hole[i];
        const idx = nodes.length;
        nodes.push({
          x: p.x,
          y: p.y,
          refX: p.refX ?? p.x,
          refY: p.refY ?? p.y,
          isBoundary: true,
          isControl: Boolean(p.isControl),
          anchorId: p.anchorId || null,
        });
        hIds.push(idx);
      }
      for (let i = 0; i < hIds.length; i++) {
        constrainedEdges.add(edgeKey(hIds[i], hIds[(i + 1) % hIds.length]));
      }
      return hIds;
    });

    const stitchedRing = bridgeHolesIntoRing(outerIndices, holeIndexLists, nodes);
    const localTris = earClipRing(stitchedRing, nodes);
    const steinerPts = generateInteriorSteinerPoints({ outer, holes }, precision, highDensity);
    insertInteriorSteinerPoints(nodes, localTris, steinerPts);
    flipInteriorEdgesToDelaunay(nodes, localTris, constrainedEdges, 4);

    for (let i = 0; i < localTris.length; i++) {
      triangles.push(localTris[i]);
    }
  }

  // Build unique edge list & adjacency neighbor tables
  const neighborSets = nodes.map(() => new Set());
  const edgeSet = new Set();
  const edges = [];
  for (let t = 0; t < triangles.length; t++) {
    const [a, b, c] = triangles[t];
    const pairs = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [u, v] of pairs) {
      neighborSets[u].add(v);
      neighborSets[v].add(u);
      const k = edgeKey(u, v);
      if (!edgeSet.has(k)) {
        edgeSet.add(k);
        edges.push([u, v]);
      }
    }
  }

  const neighbors = neighborSets.map((s) => Array.from(s));
  const boundaryIndices = [];
  const interiorIndices = [];
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].isBoundary) boundaryIndices.push(i);
    else interiorIndices.push(i);
  }

  return {
    nodes,
    triangles,
    edges,
    neighbors,
    constrainedEdges,
    boundaryIndices,
    interiorIndices,
    stats: {
      vertexCount: nodes.length,
      boundaryVertexCount: boundaryIndices.length,
      interiorVertexCount: interiorIndices.length,
      triangleCount: triangles.length,
      edgeCount: edges.length,
    },
  };
}
