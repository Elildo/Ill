/**
 * IllustraApp — Render Parity Engine
 *
 * Quantitative visual-fidelity validator comparing any two RGBA buffers
 * (e.g., editor preview vs. WebGL2 high-res vs. PNG export vs. rasterized SVG / hybrid).
 *
 * Metrics:
 *   - Absolute pixel difference (mean & max per channel, percentage over threshold)
 *   - Mean color error (RGB Euclidean normalized + perceptual OKLab deltaE approx)
 *   - Per-channel RGBA deltas
 *   - Transparency (alpha) difference
 *   - Structural / contour edge comparison (Sobel gradient magnitude diff)
 *   - Optional per-effect region breakdowns
 *   - Classification distinguishing geometric errors from natural antialiasing deltas
 */

import { rgbToOklab } from '../adgs/adgsColorField.js';

export const DEFAULT_PARITY_TOLERANCES = Object.freeze({
  channelTolerance: 4, // 0..255 natural AA/dither tolerance
  meanAbsErrorMax: 3.5, // 0..255 overall MAE threshold
  alphaMaeMax: 2.0,
  meanDeltaEMax: 0.025, // OKLab deltaE threshold
  edgeDiffRatioMax: 0.05, // fraction of mismatched strong contour pixels
  maxDiffPixelRatio: 0.08, // fraction of pixels exceeding channelTolerance
});

function computeSobelMagnitude(rgba, width, height) {
  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    const a = rgba[p + 3] / 255;
    luma[i] = (0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]) * a;
  }

  const mag = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const tl = luma[idx - width - 1];
      const tc = luma[idx - width];
      const tr = luma[idx - width + 1];
      const ml = luma[idx - 1];
      const mr = luma[idx + 1];
      const bl = luma[idx + width - 1];
      const bc = luma[idx + width];
      const br = luma[idx + width + 1];
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      mag[idx] = Math.hypot(gx, gy);
    }
  }
  return mag;
}

function measureRegion(refBuf, testBuf, width, height, region, channelTolerance) {
  const x0 = Math.max(0, Math.floor(region.x || 0));
  const y0 = Math.max(0, Math.floor(region.y || 0));
  const x1 = Math.min(width, Math.ceil((region.x || 0) + (region.width ?? width)));
  const y1 = Math.min(height, Math.ceil((region.y || 0) + (region.height ?? height)));

  let count = 0;
  let sumR = 0, sumG = 0, sumB = 0, sumA = 0;
  let sumAbs = 0;
  let maxAbs = 0;
  let diffPixels = 0;

  for (let y = y0; y < y1; y++) {
    let p = (y * width + x0) * 4;
    for (let x = x0; x < x1; x++, p += 4) {
      const dr = Math.abs(refBuf[p] - testBuf[p]);
      const dg = Math.abs(refBuf[p + 1] - testBuf[p + 1]);
      const db = Math.abs(refBuf[p + 2] - testBuf[p + 2]);
      const da = Math.abs(refBuf[p + 3] - testBuf[p + 3]);
      sumR += dr;
      sumG += dg;
      sumB += db;
      sumA += da;
      const localMax = Math.max(dr, dg, db, da);
      if (localMax > maxAbs) maxAbs = localMax;
      if (localMax > channelTolerance) diffPixels++;
      sumAbs += (dr + dg + db + da) * 0.25;
      count++;
    }
  }

  if (count === 0) {
    return { name: region.name || 'region', pixels: 0, maeRgba: 0, maxAbs: 0, diffPixelRatio: 0, channels: { r: 0, g: 0, b: 0, a: 0 } };
  }

  return {
    name: region.name || 'region',
    bounds: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
    pixels: count,
    maeRgba: Number((sumAbs / count).toFixed(4)),
    maxAbs,
    diffPixelRatio: Number((diffPixels / count).toFixed(6)),
    channels: {
      r: Number((sumR / count).toFixed(4)),
      g: Number((sumG / count).toFixed(4)),
      b: Number((sumB / count).toFixed(4)),
      a: Number((sumA / count).toFixed(4)),
    },
  };
}

/**
 * Compares two RGBA byte arrays (Uint8ClampedArray | Uint8Array) of identical dimensions.
 */
export function compareRgbaBuffers(refBuf, testBuf, width, height, options = {}) {
  const w = Math.max(1, Math.round(Number(width) || 0));
  const h = Math.max(1, Math.round(Number(height) || 0));
  const expectedLen = w * h * 4;
  if (!refBuf || !testBuf || refBuf.length < expectedLen || testBuf.length < expectedLen) {
    throw new Error(`Buffers RGBA incompatíveis para comparação (${w}x${h}, esperado ${expectedLen} bytes).`);
  }

  const tol = { ...DEFAULT_PARITY_TOLERANCES, ...(options.tolerances || {}) };
  const labelRef = options.refLabel || 'referencia';
  const labelTest = options.testLabel || 'teste';
  const pixelCount = w * h;

  let sumR = 0, sumG = 0, sumB = 0, sumA = 0;
  let sumAbsRgba = 0;
  let sumRgbEuclid = 0;
  let sumDeltaE = 0;
  let maxAbs = 0;
  let maxRgbDiff = 0;
  let maxAlphaDiff = 0;
  let diffPixels = 0;
  let identicalPixels = 0;
  let alphaMismatchPixels = 0;

  // Sample OKLab stride for large buffers to stay fast on mobile while staying accurate
  const labStride = pixelCount > 262144 ? Math.ceil(pixelCount / 65536) : 1;
  let labSamples = 0;

  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    const r0 = refBuf[p], g0 = refBuf[p + 1], b0 = refBuf[p + 2], a0 = refBuf[p + 3];
    const r1 = testBuf[p], g1 = testBuf[p + 1], b1 = testBuf[p + 2], a1 = testBuf[p + 3];

    const dr = Math.abs(r0 - r1);
    const dg = Math.abs(g0 - g1);
    const db = Math.abs(b0 - b1);
    const da = Math.abs(a0 - a1);

    sumR += dr;
    sumG += dg;
    sumB += db;
    sumA += da;
    sumAbsRgba += (dr + dg + db + da) * 0.25;
    sumRgbEuclid += Math.hypot(dr, dg, db);

    const localMax = Math.max(dr, dg, db, da);
    if (localMax === 0) identicalPixels++;
    if (localMax > maxAbs) maxAbs = localMax;
    if (localMax > tol.channelTolerance) diffPixels++;
    if (da > tol.channelTolerance) alphaMismatchPixels++;
    if (Math.max(dr, dg, db) > maxRgbDiff) maxRgbDiff = Math.max(dr, dg, db);
    if (da > maxAlphaDiff) maxAlphaDiff = da;

    if (i % labStride === 0) {
      if (dr === 0 && dg === 0 && db === 0) {
        labSamples++;
      } else {
        const l0 = rgbToOklab(r0, g0, b0);
        const l1 = rgbToOklab(r1, g1, b1);
        sumDeltaE += Math.hypot(l0.L - l1.L, l0.a - l1.a, l0.b - l1.b);
        labSamples++;
      }
    }
  }

  // Structural / contour edge comparison via Sobel gradient magnitudes
  const edgeA = computeSobelMagnitude(refBuf, w, h);
  const edgeB = computeSobelMagnitude(testBuf, w, h);
  const edgeStrongThreshold = Number(options.edgeThreshold) || 28;
  const edgeDiffThreshold = Number(options.edgeDiffThreshold) || 40;
  let strongEdgePixels = 0;
  let mismatchedEdgePixels = 0;
  let edgeDot = 0, edgeNormA = 0, edgeNormB = 0;

  for (let i = 0; i < pixelCount; i++) {
    const ea = edgeA[i];
    const eb = edgeB[i];
    edgeDot += ea * eb;
    edgeNormA += ea * ea;
    edgeNormB += eb * eb;
    if (ea > edgeStrongThreshold || eb > edgeStrongThreshold) {
      strongEdgePixels++;
      if (Math.abs(ea - eb) > edgeDiffThreshold) mismatchedEdgePixels++;
    }
  }

  const edgeCosineSimilarity = edgeNormA > 0 && edgeNormB > 0
    ? Number((edgeDot / Math.sqrt(edgeNormA * edgeNormB)).toFixed(6))
    : 1;
  const edgeDiffRatio = strongEdgePixels > 0 ? mismatchedEdgePixels / strongEdgePixels : 0;

  // Effect-region breakdowns (optional)
  const effectRegions = Array.isArray(options.regions)
    ? options.regions.map((reg) => measureRegion(refBuf, testBuf, w, h, reg, tol.channelTolerance))
    : [];

  const maeRgba = sumAbsRgba / pixelCount;
  const meanColorError = sumRgbEuclid / pixelCount;
  const meanAlphaError = sumA / pixelCount;
  const meanDeltaE = labSamples > 0 ? sumDeltaE / labSamples : 0;
  const diffPixelRatio = diffPixels / pixelCount;

  const passed =
    maeRgba <= tol.meanAbsErrorMax &&
    meanAlphaError <= tol.alphaMaeMax &&
    meanDeltaE <= tol.meanDeltaEMax &&
    edgeDiffRatio <= tol.edgeDiffRatioMax &&
    diffPixelRatio <= tol.maxDiffPixelRatio;

  let classification = 'exact-match';
  if (identicalPixels === pixelCount) {
    classification = 'exact-match';
  } else if (passed && edgeDiffRatio <= 0.015) {
    classification = 'antialiasing-or-rounding';
  } else if (edgeDiffRatio > tol.edgeDiffRatioMax && edgeCosineSimilarity < 0.92) {
    classification = 'geometry-or-contour-divergence';
  } else if (meanAlphaError > tol.alphaMaeMax) {
    classification = 'transparency-divergence';
  } else if (meanDeltaE > tol.meanDeltaEMax || maeRgba > tol.meanAbsErrorMax) {
    classification = 'color-or-effect-divergence';
  } else {
    classification = 'within-tolerance';
  }

  return {
    pair: { ref: labelRef, test: labelTest },
    dimensions: { width: w, height: h, pixels: pixelCount },
    passed,
    classification,
    tolerances: tol,
    metrics: {
      maeRgba: Number(maeRgba.toFixed(4)),
      maxAbsDiff: maxAbs,
      maxRgbDiff,
      maxAlphaDiff,
      meanColorError: Number(meanColorError.toFixed(4)),
      meanDeltaE: Number(meanDeltaE.toFixed(6)),
      meanAlphaError: Number(meanAlphaError.toFixed(4)),
      identicalPixelRatio: Number((identicalPixels / pixelCount).toFixed(6)),
      diffPixelRatio: Number(diffPixelRatio.toFixed(6)),
      alphaMismatchRatio: Number((alphaMismatchPixels / pixelCount).toFixed(6)),
      channels: {
        r: Number((sumR / pixelCount).toFixed(4)),
        g: Number((sumG / pixelCount).toFixed(4)),
        b: Number((sumB / pixelCount).toFixed(4)),
        a: Number((sumA / pixelCount).toFixed(4)),
      },
      structure: {
        edgeCosineSimilarity,
        strongEdgePixels,
        mismatchedEdgePixels,
        edgeDiffRatio: Number(edgeDiffRatio.toFixed(6)),
      },
    },
    effectRegions,
  };
}

/**
 * Generates a human-readable divergence report summarizing one or more parity comparisons.
 */
export function buildParityDivergenceReport(comparisons = []) {
  const list = Array.isArray(comparisons) ? comparisons : [comparisons];
  const passedCount = list.filter((c) => c?.passed).length;
  const failedCount = list.length - passedCount;

  const lines = list.map((c) => {
    const status = c.passed ? 'OK' : 'DIVERGENTE';
    return `[${status}] ${c.pair.ref} vs ${c.pair.test}: MAE=${c.metrics.maeRgba}, dE=${c.metrics.meanDeltaE}, ` +
      `alphaMAE=${c.metrics.meanAlphaError}, edgeSim=${c.metrics.structure.edgeCosineSimilarity}, class=${c.classification}`;
  });

  return {
    total: list.length,
    passed: passedCount,
    failed: failedCount,
    allPassed: failedCount === 0,
    summary: lines.join('\n'),
    comparisons: list,
  };
}
