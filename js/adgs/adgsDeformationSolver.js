/**
 * ADGS — Deformation Solver.
 * Solves the smooth 2D elastic/biharmonic displacement field on the adaptive mesh:
 *   (w_b * L^T L + w_m * L + w_s * I) v = 0   with exact Dirichlet boundary constraints v_b = D_b
 * using variable elimination + Conjugate Gradient (penalty-free).
 * Includes Jacobian determinant inversion checks, adaptive regularization, and
 * fast barycentric inverse mapping Phi^-1(x, y) with Newton-Raphson fallback.
 */

import { clamp } from '../geometry/math.js';

function cross2(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/**
 * Evaluates a SYMMETRIC positive semi-definite weighted graph Laplacian L_sym
 * (with edge weights w_ij = 1 / max(1, dist_ij), scaled by global mean row sum).
 * Symmetry ensures M = wB * L^T L + wM * L + wS * I is strictly SPD for Conjugate Gradient!
 */
function buildSparseLaplacian(mesh) {
  const n = mesh.nodes.length;
  const rows = new Array(n);
  let totalWeight = 0;

  for (let i = 0; i < n; i++) {
    const nbrs = mesh.neighbors[i];
    if (!nbrs || nbrs.length === 0) {
      rows[i] = [];
      continue;
    }
    const ni = mesh.nodes[i];
    let wSum = 0;
    const entries = [];
    for (let k = 0; k < nbrs.length; k++) {
      const j = nbrs[k];
      const nj = mesh.nodes[j];
      const d = Math.max(1.0, Math.hypot(nj.x - ni.x, nj.y - ni.y));
      const w = 1.0 / d;
      wSum += w;
      entries.push({ col: j, val: -w });
    }
    entries.push({ col: i, val: wSum });
    rows[i] = entries;
    totalWeight += wSum;
  }

  const meanScale = totalWeight > 1e-12 ? n / totalWeight : 1.0;
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    for (let k = 0; k < row.length; k++) {
      row[k].val *= meanScale;
    }
  }
  return rows;
}

/**
 * Applies operator M(v) = (wB * L^T L + wM * L + wS * I) v using sparse Laplacian rows.
 */
function applyEnergyOperator(lapRows, v, tmpLv, out, wB, wM, wS) {
  const n = lapRows.length;
  for (let i = 0; i < n; i++) {
    const row = lapRows[i];
    let sum = 0;
    for (let k = 0; k < row.length; k++) {
      sum += row[k].val * v[row[k].col];
    }
    tmpLv[i] = sum;
  }
  out.fill(0);
  for (let i = 0; i < n; i++) {
    // Diagonal/membrane/screening terms
    out[i] += wM * tmpLv[i] + wS * v[i];
    if (wB > 0) {
      const lvi = tmpLv[i];
      const row = lapRows[i];
      for (let k = 0; k < row.length; k++) {
        out[row[k].col] += wB * row[k].val * lvi;
      }
    }
  }
}

/**
 * Solves M_II * u_I = -M_IB * u_B for the interior nodes using Conjugate Gradient,
 * keeping boundary values u_B strictly exact (zero penalty distortion).
 */
function solveInteriorCG(lapRows, fullU, interiorIndices, wB, wM, wS, maxIter = 120, tol = 1e-4) {
  const n = lapRows.length;
  const m = interiorIndices.length;
  if (m === 0) return { iterations: 0, residual: 0 };

  const tmpLv = new Float64Array(n);
  const Ap = new Float64Array(n);
  const bVec = new Float64Array(m);
  const rVec = new Float64Array(m);
  const pVec = new Float64Array(m);
  const workFull = new Float64Array(n);

  // Compute RHS = -M(u_boundary_only) restricted to interior nodes
  workFull.set(fullU);
  for (let k = 0; k < m; k++) workFull[interiorIndices[k]] = 0;
  applyEnergyOperator(lapRows, workFull, tmpLv, Ap, wB, wM, wS);
  for (let k = 0; k < m; k++) {
    bVec[k] = -Ap[interiorIndices[k]];
  }

  // Initial residual r = b - M_II * u_I (warm start with current fullU interior)
  workFull.fill(0);
  for (let k = 0; k < m; k++) {
    const idx = interiorIndices[k];
    workFull[idx] = fullU[idx];
  }
  applyEnergyOperator(lapRows, workFull, tmpLv, Ap, wB, wM, wS);
  let rsOld = 0;
  for (let k = 0; k < m; k++) {
    const r = bVec[k] - Ap[interiorIndices[k]];
    rVec[k] = r;
    pVec[k] = r;
    rsOld += r * r;
  }

  let iter = 0;
  const bNorm = Math.sqrt(bVec.reduce((s, v) => s + v * v, 0)) || 1;
  if (Math.sqrt(rsOld) / bNorm <= tol) {
    return { iterations: 0, residual: Math.sqrt(rsOld) / bNorm };
  }

  for (iter = 1; iter <= maxIter; iter++) {
    workFull.fill(0);
    for (let k = 0; k < m; k++) {
      workFull[interiorIndices[k]] = pVec[k];
    }
    applyEnergyOperator(lapRows, workFull, tmpLv, Ap, wB, wM, wS);

    let pAp = 0;
    for (let k = 0; k < m; k++) {
      pAp += pVec[k] * Ap[interiorIndices[k]];
    }
    if (Math.abs(pAp) < 1e-14) break;
    const alpha = rsOld / pAp;

    let rsNew = 0;
    for (let k = 0; k < m; k++) {
      const idx = interiorIndices[k];
      fullU[idx] += alpha * pVec[k];
      rVec[k] -= alpha * Ap[idx];
      rsNew += rVec[k] * rVec[k];
    }

    const relRes = Math.sqrt(rsNew) / bNorm;
    if (relRes <= tol) {
      return { iterations: iter, residual: relRes };
    }
    const beta = rsNew / Math.max(1e-16, rsOld);
    for (let k = 0; k < m; k++) {
      pVec[k] = rVec[k] + beta * pVec[k];
    }
    rsOld = rsNew;
  }

  return { iterations: iter, residual: Math.sqrt(rsOld) / bNorm };
}

/**
 * Checks per-triangle Jacobian determinant det(J_{Phi^-1}) mapping current triangle (x0,x1,x2)
 * back to reference triangle (X0,X1,X2). Values <= 0 indicate a fold-over / inversion.
 */
function inspectJacobian(nodes, triangles, dispX, dispY) {
  let invertedCount = 0;
  let interiorInvertedCount = 0;
  let minDet = Infinity;
  let maxDet = -Infinity;
  let areaSum = 0;
  let validTris = 0;

  for (let i = 0; i < triangles.length; i++) {
    const [i0, i1, i2] = triangles[i];
    const ca = Math.abs(cross2(nodes[i0].x, nodes[i0].y, nodes[i1].x, nodes[i1].y, nodes[i2].x, nodes[i2].y));
    if (ca > 1e-4) {
      areaSum += ca;
      validTris++;
    }
  }
  const minSliverArea = validTris > 0 ? (areaSum / validTris) * 0.03 : 1e-3;

  for (let i = 0; i < triangles.length; i++) {
    const [i0, i1, i2] = triangles[i];
    const n0 = nodes[i0];
    const n1 = nodes[i1];
    const n2 = nodes[i2];
    const curArea = cross2(n0.x, n0.y, n1.x, n1.y, n2.x, n2.y);
    if (Math.abs(curArea) < minSliverArea) continue;

    const r0x = n0.x - dispX[i0], r0y = n0.y - dispY[i0];
    const r1x = n1.x - dispX[i1], r1y = n1.y - dispY[i1];
    const r2x = n2.x - dispX[i2], r2y = n2.y - dispY[i2];
    const refArea = cross2(r0x, r0y, r1x, r1y, r2x, r2y);
    const det = refArea / curArea;

    if (det < minDet) minDet = det;
    if (det > maxDet) maxDet = det;
    if (det < -1e-4) {
      invertedCount++;
      if (!n0.isBoundary || !n1.isBoundary || !n2.isBoundary) {
        interiorInvertedCount++;
      }
    }
  }

  return {
    invertedCount,
    interiorInvertedCount,
    minDet: Number.isFinite(minDet) ? minDet : 1,
    maxDet: Number.isFinite(maxDet) ? maxDet : 1,
  };
}

/**
 * Solves the ADGS inverse deformation map Phi^-1(x, y) = (x - v_x, y - v_y) across the mesh.
 */
export function solveDeformationField(mesh, adgsCfg = {}) {
  const n = mesh?.nodes?.length || 0;
  const dispX = new Float64Array(n);
  const dispY = new Float64Array(n);
  const refNodesX = new Float64Array(n);
  const refNodesY = new Float64Array(n);

  if (n === 0) {
    return {
      mesh,
      dispX,
      dispY,
      refNodesX,
      refNodesY,
      hasActiveDeformation: false,
      diagnostics: {
        iterations: 0,
        residual: 0,
        invertedTriangles: 0,
        minJacobianDet: 1,
        maxJacobianDet: 1,
        regularized: false,
      },
    };
  }

  const enabled = adgsCfg?.enabled !== false && !adgsCfg?.locked;
  const propagation = clamp(Number(adgsCfg?.propagation ?? 1.0), 0.0, 1.5);
  const influence = clamp(Number(adgsCfg?.influence ?? 0.72), 0.05, 1.0);
  const elasticity = clamp(Number(adgsCfg?.elasticity ?? 0.68), 0.0, 1.0);
  const stiffness = clamp(Number(adgsCfg?.stiffness ?? 0.30), 0.0, 1.0);
  const tension = clamp(Number(adgsCfg?.tension ?? 0.45), 0.0, 1.0);

  let maxBoundaryDisp = 0;
  if (enabled && propagation > 1e-4) {
    for (let i = 0; i < mesh.boundaryIndices.length; i++) {
      const idx = mesh.boundaryIndices[i];
      const nd = mesh.nodes[idx];
      const dx = (nd.x - (nd.refX ?? nd.x)) * propagation;
      const dy = (nd.y - (nd.refY ?? nd.y)) * propagation;
      dispX[idx] = dx;
      dispY[idx] = dy;
      const mag = Math.hypot(dx, dy);
      if (mag > maxBoundaryDisp) maxBoundaryDisp = mag;
    }
  }

  // Fast path: identity mapping when geometry matches reference or ADGS is locked/disabled
  if (maxBoundaryDisp < 1e-3 || mesh.interiorIndices.length === 0) {
    for (let i = 0; i < n; i++) {
      refNodesX[i] = mesh.nodes[i].x - dispX[i];
      refNodesY[i] = mesh.nodes[i].y - dispY[i];
    }
    const jac = inspectJacobian(mesh.nodes, mesh.triangles, dispX, dispY);
    return {
      mesh,
      dispX,
      dispY,
      refNodesX,
      refNodesY,
      hasActiveDeformation: maxBoundaryDisp >= 1e-3,
      diagnostics: {
        iterations: 0,
        residual: 0,
        invertedTriangles: jac.invertedCount,
        minJacobianDet: Number(jac.minDet.toFixed(4)),
        maxJacobianDet: Number(jac.maxDet.toFixed(4)),
        regularized: false,
      },
    };
  }

  const lapRows = buildSparseLaplacian(mesh);

  // Energy weights derived directly from user parameters:
  // wB (biharmonic L^T L) -> smooth elastic propagation
  // wM (membrane L)       -> taut harmonic tension
  // wS (screening I)      -> local falloff / stiffness resistance
  const wB = 0.08 + elasticity * 1.45;
  const wM = 0.15 + tension * 1.15;
  const wS = Math.max(0.002, (1.0 - influence) * 0.42 + stiffness * 0.24);

  const resX = solveInteriorCG(lapRows, dispX, mesh.interiorIndices, wB, wM, wS, 140, 1e-4);
  const resY = solveInteriorCG(lapRows, dispY, mesh.interiorIndices, wB, wM, wS, 140, 1e-4);

  // Jacobian determinant guard: if biharmonic overshoot flips any triangle under extreme drags,
  // first relax ONLY interior nodes toward the discrete harmonic solution (preserving 100% exact
  // Dirichlet boundary values so colors stay pinned to moved vertices!).
  let jac = inspectJacobian(mesh.nodes, mesh.triangles, dispX, dispY);
  let regularized = false;

  if (jac.interiorInvertedCount > 0) {
    regularized = true;
    const savedX = new Float64Array(dispX);
    const savedY = new Float64Array(dispY);

    // Stage 1: pure harmonic (membrane Laplacian) solve — satisfies discrete maximum principle
    const harmX = new Float64Array(dispX);
    const harmY = new Float64Array(dispY);
    for (let k = 0; k < mesh.interiorIndices.length; k++) {
      harmX[mesh.interiorIndices[k]] = 0;
      harmY[mesh.interiorIndices[k]] = 0;
    }
    solveInteriorCG(lapRows, harmX, mesh.interiorIndices, 0, 1.0, Math.max(0.001, (1.0 - influence) * 0.12), 140, 1e-4);
    solveInteriorCG(lapRows, harmY, mesh.interiorIndices, 0, 1.0, Math.max(0.001, (1.0 - influence) * 0.12), 140, 1e-4);

    // Binary blend from biharmonic -> pure harmonic keeping boundary nodes 100% exact
    let resolved = false;
    for (const alpha of [0.35, 0.65, 0.85, 1.0]) {
      for (let k = 0; k < mesh.interiorIndices.length; k++) {
        const idx = mesh.interiorIndices[k];
        dispX[idx] = savedX[idx] * (1 - alpha) + harmX[idx] * alpha;
        dispY[idx] = savedY[idx] * (1 - alpha) + harmY[idx] * alpha;
      }
      jac = inspectJacobian(mesh.nodes, mesh.triangles, dispX, dispY);
      if (jac.interiorInvertedCount === 0) {
        resolved = true;
        break;
      }
    }

    // Stage 2: Tutte interior relaxation on mapped reference coordinates X = x - v.
    // By Tutte's theorem, convex combinations of neighbors' reference coords untangle interior folds
    // while keeping 100% EXACT Dirichlet boundary coordinates (colors stay pinned to moved vertices!).
    if (!resolved) {
      const refTmpX = new Float64Array(n);
      const refTmpY = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        refTmpX[i] = mesh.nodes[i].x - dispX[i];
        refTmpY[i] = mesh.nodes[i].y - dispY[i];
      }
      const nextRefX = new Float64Array(refTmpX);
      const nextRefY = new Float64Array(refTmpY);

      for (let pass = 0; pass < 36 && jac.interiorInvertedCount > 0; pass++) {
        for (let k = 0; k < mesh.interiorIndices.length; k++) {
          const idx = mesh.interiorIndices[k];
          const nbrs = mesh.neighbors[idx];
          if (!nbrs || nbrs.length === 0) continue;
          let sx = 0, sy = 0;
          for (let j = 0; j < nbrs.length; j++) {
            sx += refTmpX[nbrs[j]];
            sy += refTmpY[nbrs[j]];
          }
          nextRefX[idx] = refTmpX[idx] * 0.2 + (sx / nbrs.length) * 0.8;
          nextRefY[idx] = refTmpY[idx] * 0.2 + (sy / nbrs.length) * 0.8;
        }
        for (let k = 0; k < mesh.interiorIndices.length; k++) {
          const idx = mesh.interiorIndices[k];
          refTmpX[idx] = nextRefX[idx];
          refTmpY[idx] = nextRefY[idx];
          dispX[idx] = mesh.nodes[idx].x - refTmpX[idx];
          dispY[idx] = mesh.nodes[idx].y - refTmpY[idx];
        }
        jac = inspectJacobian(mesh.nodes, mesh.triangles, dispX, dispY);
      }
    }

    // Stage 3: targeted local Tutte untangling on any remaining inverted interior-connected triangle.
    if (jac.interiorInvertedCount > 0) {
      for (let pass = 0; pass < 24 && jac.interiorInvertedCount > 0; pass++) {
        let movedAny = false;
        for (let t = 0; t < mesh.triangles.length; t++) {
          const [i0, i1, i2] = mesh.triangles[t];
          const n0 = mesh.nodes[i0], n1 = mesh.nodes[i1], n2 = mesh.nodes[i2];
          const curArea = cross2(n0.x, n0.y, n1.x, n1.y, n2.x, n2.y);
          if (Math.abs(curArea) < 1e-4) continue;
          const r0x = n0.x - dispX[i0], r0y = n0.y - dispY[i0];
          const r1x = n1.x - dispX[i1], r1y = n1.y - dispY[i1];
          const r2x = n2.x - dispX[i2], r2y = n2.y - dispY[i2];
          const refArea = cross2(r0x, r0y, r1x, r1y, r2x, r2y);
          if (refArea / curArea < -1e-4) {
            for (const idx of [i0, i1, i2]) {
              if (mesh.nodes[idx].isBoundary) continue;
              const nbrs = mesh.neighbors[idx];
              if (!nbrs || nbrs.length === 0) continue;
              let sx = 0, sy = 0;
              for (let j = 0; j < nbrs.length; j++) {
                const nb = nbrs[j];
                sx += mesh.nodes[nb].x - dispX[nb];
                sy += mesh.nodes[nb].y - dispY[nb];
              }
              const tx = sx / nbrs.length;
              const ty = sy / nbrs.length;
              dispX[idx] = mesh.nodes[idx].x - tx;
              dispY[idx] = mesh.nodes[idx].y - ty;
              movedAny = true;
            }
          }
        }
        if (!movedAny) break;
        jac = inspectJacobian(mesh.nodes, mesh.triangles, dispX, dispY);
      }
    }
  }

  for (let i = 0; i < n; i++) {
    refNodesX[i] = mesh.nodes[i].x - dispX[i];
    refNodesY[i] = mesh.nodes[i].y - dispY[i];
  }

  return {
    mesh,
    dispX,
    dispY,
    refNodesX,
    refNodesY,
    hasActiveDeformation: true,
    diagnostics: {
      iterations: Math.max(resX.iterations, resY.iterations),
      residual: Number(Math.max(resX.residual, resY.residual).toFixed(6)),
      invertedTriangles: jac.invertedCount,
      minJacobianDet: Number(jac.minDet.toFixed(4)),
      maxJacobianDet: Number(jac.maxDet.toFixed(4)),
      regularized,
    },
  };
}

/**
 * Evaluates inverse map Phi^-1(px, py) -> { refX, refY, inside, triIndex } via barycentric
 * coordinates inside the containing mesh triangle, with closest-vertex fallback.
 */
export function evaluateInverseMapPoint(solution, px, py) {
  const { mesh, refNodesX, refNodesY } = solution;
  const nodes = mesh.nodes;
  const tris = mesh.triangles;

  for (let t = 0; t < tris.length; t++) {
    const [i0, i1, i2] = tris[t];
    const a = nodes[i0];
    const b = nodes[i1];
    const c = nodes[i2];
    const denom = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    if (Math.abs(denom) < 1e-10) continue;
    const w0 = ((b.y - c.y) * (px - c.x) + (c.x - b.x) * (py - c.y)) / denom;
    const w1 = ((c.y - a.y) * (px - c.x) + (a.x - c.x) * (py - c.y)) / denom;
    const w2 = 1 - w0 - w1;
    if (w0 >= -1e-4 && w1 >= -1e-4 && w2 >= -1e-4) {
      return {
        refX: w0 * refNodesX[i0] + w1 * refNodesX[i1] + w2 * refNodesX[i2],
        refY: w0 * refNodesY[i0] + w1 * refNodesY[i1] + w2 * refNodesY[i2],
        inside: true,
        triIndex: t,
      };
    }
  }

  // Nearest-node fallback for edge rounding
  let bestIdx = 0;
  let bestD = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const d = (nodes[i].x - px) ** 2 + (nodes[i].y - py) ** 2;
    if (d < bestD) {
      bestD = d;
      bestIdx = i;
    }
  }
  return {
    refX: refNodesX[bestIdx] ?? px,
    refY: refNodesY[bestIdx] ?? py,
    inside: false,
    triIndex: -1,
  };
}
