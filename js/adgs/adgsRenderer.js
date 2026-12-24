/**
 * ADGS — Gradient Renderer & LRU Cache.
 * Evaluates C(x, y) = C0(Phi^-1(x, y)) seamlessly in OKLab space, applies border-bleed
 * dilation so clipped vector edges never darken or leak seams, uses native browser zlib PNG
 * compression for crisp 4K (3840px+) / 8K exports, exports infinite-resolution vector <polygon>
 * blocks when `blockAverage` is enabled, and emits an optional canvas-only wireframe mesh overlay.
 */

import { clamp } from '../geometry/math.js';
import { encodeRgbaToPngDataUrl } from '../geometry/liquidGlassEngine.js';
import {
  evaluateBaseColorField,
  normalizeAdgsConfig,
  oklabSampleToRgbaBytes,
  prepareOklabStops,
} from './adgsColorField.js';
import { adaptObjectGeometry } from './adgsGeometryAdapter.js';
import { generateAdaptiveMesh } from './adgsMeshGenerator.js';
import { solveDeformationField } from './adgsDeformationSolver.js';

export const ADGS_EXPORT_RESOLUTIONS = {
  '1k': 1024,
  '2k': 2048,
  '4k': 3840,
  '8k': 7680,
};

export function resolveAdgsExportMaxDim(preset = '4k') {
  return ADGS_EXPORT_RESOLUTIONS[preset] ?? ADGS_EXPORT_RESOLUTIONS['4k'];
}

const ADGS_CACHE_LIMIT = 40;
const _adgsCache = new Map();

export function clearAdgsRenderCache() {
  _adgsCache.clear();
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function quant(v, step = 10) {
  return Math.round((Number(v) || 0) * step);
}

function hasNativeCanvasCompression() {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

/**
 * Encodes RGBA pixels into a lossless PNG data URL.
 * Uses native browser <canvas> zlib compression (required for compact 4K/8K exports)
 * and falls back cleanly to the pure-JS encoder in headless environments.
 */
function encodeRgbaToOptimalPngDataUrl(width, height, rgba) {
  if (hasNativeCanvasCompression()) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
        ctx.putImageData(imgData, 0, 0);
        return canvas.toDataURL('image/png');
      }
    } catch {
      // Fallback below if canvas encoding is unavailable
    }
  }
  return encodeRgbaToPngDataUrl(width, height, rgba);
}

/**
 * Builds a compact, world-position/zoom/pan-independent cache signature for the object's ADGS fill.
 */
function buildAdgsCacheKey(adapted, cfg, width, height, highDensity) {
  const geoSig = adapted.regions
    .map((reg) => {
      const o = reg.outer.map((p) => `${quant(p.x)}:${quant(p.y)}:${quant(p.refX)}:${quant(p.refY)}`).join(',');
      const hs = (reg.holes || [])
        .map((h) => h.map((p) => `${quant(p.x)}:${quant(p.y)}:${quant(p.refX)}:${quant(p.refY)}`).join(','))
        .join('|');
      return `${o}#${hs}`;
    })
    .join(';');

  const stopSig = cfg.stops
    .map((s) => `${quant(s.offset, 100)}:${s.color}:${quant(s.opacity, 100)}`)
    .join(',');

  const paramSig = [
    cfg.enabled ? 1 : 0,
    cfg.baseMode,
    quant(cfg.angle, 10),
    quant(cfg.influence, 100),
    quant(cfg.elasticity, 100),
    quant(cfg.smoothness, 100),
    quant(cfg.stiffness, 100),
    quant(cfg.precision, 100),
    quant(cfg.propagation, 100),
    quant(cfg.tension, 100),
    cfg.preserveColors ? 1 : 0,
    cfg.locked ? 1 : 0,
    cfg.blockAverage ? 1 : 0,
    cfg.blockLiquidGlass ? 1 : 0,
    quant(cfg.blockGlassIntensity, 100),
    quant(cfg.blockGlassBevel, 100),
    quant(cfg.blockGlassSpecular, 100),
    quant(cfg.blockGlassRefraction, 100),
    quant(cfg.blockGlassLightAngle, 10),
    highDensity ? 1 : 0,
    cfg.refVersion,
    width,
    height,
  ].join(':');

  const rb = adapted.refBBox;
  const refSig = `${quant(rb.minX)}:${quant(rb.minY)}:${quant(rb.width)}:${quant(rb.height)}`;
  return `${paramSig}|${refSig}|${stopSig}|${geoSig}`;
}

/**
 * Computes raster buffer dimensions for interactive preview vs high-resolution 4K/8K export.
 * When `forExport` is true, allows upscaling small shapes cleanly up to the full 4K/8K target.
 */
export function computeAdgsBufferDims(bbox, precision, maxDim = 512, options = {}) {
  const bw = Math.max(1, bbox.width);
  const bh = Math.max(1, bbox.height);
  const aspect = bw / bh;
  const forExport = Boolean(options.forExport);
  const targetMax = forExport
    ? Math.max(256, Math.round(maxDim))
    : Math.round(clamp(220 + precision * (maxDim - 220), 160, maxDim));
  const longest = options.allowUpscale || forExport
    ? targetMax
    : Math.min(targetMax, Math.max(180, Math.round(Math.max(bw, bh) * 1.4)));

  if (aspect >= 1) {
    return {
      width: Math.max(32, longest),
      height: Math.max(32, Math.round(longest / aspect)),
    };
  }
  return {
    width: Math.max(32, Math.round(longest * aspect)),
    height: Math.max(32, longest),
  };
}

/**
 * Dilates painted edge pixels into empty neighbors so vector <path> clipping never leaks dark seams.
 */
function dilateBorderPixels(rgba, coverage, w, h, passes = 2) {
  const curCov = new Uint8Array(coverage);
  const nextCov = new Uint8Array(coverage);
  const src = new Uint8ClampedArray(rgba);

  for (let pass = 0; pass < passes; pass++) {
    src.set(rgba);
    nextCov.set(curCov);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (curCov[idx]) continue;
        let sr = 0, sg = 0, sb = 0, sa = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const nIdx = ny * w + nx;
            if (!curCov[nIdx]) continue;
            const off = nIdx * 4;
            sr += src[off];
            sg += src[off + 1];
            sb += src[off + 2];
            sa += src[off + 3];
            cnt++;
          }
        }
        if (cnt > 0) {
          const off = idx * 4;
          rgba[off] = Math.round(sr / cnt);
          rgba[off + 1] = Math.round(sg / cnt);
          rgba[off + 2] = Math.round(sb / cnt);
          rgba[off + 3] = Math.round(sa / cnt);
          nextCov[idx] = 1;
        }
      }
    }
    curCov.set(nextCov);
  }
}

/**
 * Evaluates the perceptual average color inside a triangle block in reference coordinates
 * by sampling 7 symmetric interior barycentric points in OKLab space.
 */
const BLOCK_SAMPLE_WEIGHTS = [
  [1 / 3, 1 / 3, 1 / 3],
  [2 / 3, 1 / 6, 1 / 6],
  [1 / 6, 2 / 3, 1 / 6],
  [1 / 6, 1 / 6, 2 / 3],
  [0.5, 0.5, 0.0],
  [0.0, 0.5, 0.5],
  [0.5, 0.0, 0.5],
];

export function computeTriangleAverageColor(r0x, r0y, r1x, r1y, r2x, r2y, refBBox, cfg, labStops) {
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let sumAlpha = 0;
  const count = BLOCK_SAMPLE_WEIGHTS.length;

  for (let i = 0; i < count; i++) {
    const [u, v, w] = BLOCK_SAMPLE_WEIGHTS[i];
    const rx = u * r0x + v * r1x + w * r2x;
    const ry = u * r0y + v * r1y + w * r2y;
    const sample = evaluateBaseColorField(rx, ry, refBBox, cfg, labStops);
    sumL += sample.L;
    sumA += sample.a;
    sumB += sample.b;
    sumAlpha += sample.alpha ?? 1;
  }

  return oklabSampleToRgbaBytes({
    L: sumL / count,
    a: sumA / count,
    b: sumB / count,
    alpha: sumAlpha / count,
  });
}

function rgbaBytesToHex(col) {
  const toH = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${toH(col.r)}${toH(col.g)}${toH(col.b)}`.toUpperCase();
}

/**
 * Rasterizes the deformed OKLab color field continuously into an RGBA buffer with zero triangle seams.
 * When `cfg.blockAverage` is enabled, each triangle block is filled uniformly with its average mixed color.
 * When `cfg.blockLiquidGlass` is enabled, each triangle block receives curved optical bevel normals,
 * Fresnel rim depth, directional specular highlights, opposite bounce caustics, and (in smooth mode)
 * per-block refractive color bending with subtle RGB chromatic dispersion.
 */
export function rasterizeAdgsFieldRgba(solution, adapted, cfg, width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const coverage = new Uint8Array(width * height);
  const { mesh, refNodesX, refNodesY } = solution;
  const nodes = mesh.nodes;
  const tris = mesh.triangles;
  const bbox = adapted.bbox;
  const refBBox = adapted.refBBox;
  const labStops = prepareOklabStops(cfg.stops);
  const useBlockAverage = Boolean(cfg.blockAverage);
  const useBlockGlass = Boolean(cfg.blockLiquidGlass) && (cfg.blockGlassIntensity ?? 0) > 0.001;

  // Precompute normalized light and half vectors for per-block Liquid Glass shading
  const glassIntensity = clamp(Number(cfg.blockGlassIntensity ?? 0.78), 0, 1);
  const glassBevel = clamp(Number(cfg.blockGlassBevel ?? 0.28), 0.05, 0.6);
  const glassSpecular = clamp(Number(cfg.blockGlassSpecular ?? 0.9), 0, 1.5);
  const glassRefraction = clamp(Number(cfg.blockGlassRefraction ?? 0.55), 0, 1);
  const lightRad = ((Number(cfg.blockGlassLightAngle ?? -45)) * Math.PI) / 180;
  const lRawX = Math.cos(lightRad);
  const lRawY = Math.sin(lightRad);
  const lRawZ = 0.72;
  const lNorm = Math.hypot(lRawX, lRawY, lRawZ) || 1;
  const lx = lRawX / lNorm;
  const ly = lRawY / lNorm;
  const lz = lRawZ / lNorm;
  const hRawZ = lz + 1.0;
  const hNorm = Math.hypot(lx, ly, hRawZ) || 1;
  const hx = lx / hNorm;
  const hy = ly / hNorm;
  const hz = hRawZ / hNorm;

  const invScaleX = Math.max(1, width) / bbox.width;
  const invScaleY = Math.max(1, height) / bbox.height;
  const minX0 = bbox.minX;
  const minY0 = bbox.minY;

  for (let t = 0; t < tris.length; t++) {
    const [i0, i1, i2] = tris[t];
    const n0 = nodes[i0];
    const n1 = nodes[i1];
    const n2 = nodes[i2];

    const px0 = (n0.x - minX0) * invScaleX;
    const py0 = (n0.y - minY0) * invScaleY;
    const px1 = (n1.x - minX0) * invScaleX;
    const py1 = (n1.y - minY0) * invScaleY;
    const px2 = (n2.x - minX0) * invScaleX;
    const py2 = (n2.y - minY0) * invScaleY;

    const denom = (py1 - py2) * (px0 - px2) + (px2 - px1) * (py0 - py2);
    if (Math.abs(denom) < 1e-8) continue;
    const invDenom = 1.0 / denom;

    const a0 = (py1 - py2) * invDenom;
    const b0 = (px2 - px1) * invDenom;
    const a1 = (py2 - py0) * invDenom;
    const b1 = (px0 - px2) * invDenom;
    const a2 = -a0 - a1;
    const b2 = -b0 - b1;

    const xMin = Math.max(0, Math.floor(Math.min(px0, px1, px2) - 0.5));
    const xMax = Math.min(width - 1, Math.ceil(Math.max(px0, px1, px2) + 0.5));
    const yMin = Math.max(0, Math.floor(Math.min(py0, py1, py2) - 0.5));
    const yMax = Math.min(height - 1, Math.ceil(Math.max(py0, py1, py2) + 0.5));

    const r0x = refNodesX[i0], r0y = refNodesY[i0];
    const r1x = refNodesX[i1], r1y = refNodesY[i1];
    const r2x = refNodesX[i2], r2y = refNodesY[i2];

    const blockCol = useBlockAverage
      ? computeTriangleAverageColor(r0x, r0y, r1x, r1y, r2x, r2y, refBBox, cfg, labStops)
      : null;

    // Precompute per-triangle geometry metrics when per-block Liquid Glass is active
    let h0 = 1, h1 = 1, h2 = 1;
    let inradius = 1, bevelPx = 1, invBlend = 1;
    let in0x = 0, in0y = 0, in1x = 0, in1y = 0, in2x = 0, in2y = 0;
    let triCx = 0, triCy = 0, invTriRad = 1;
    let refDxScale = 0, refDyScale = 0;
    if (useBlockGlass) {
      const area2 = Math.abs(denom);
      const len0 = Math.max(1e-5, Math.hypot(px2 - px1, py2 - py1));
      const len1 = Math.max(1e-5, Math.hypot(px0 - px2, py0 - py2));
      const len2 = Math.max(1e-5, Math.hypot(px1 - px0, py1 - py0));
      h0 = area2 / len0;
      h1 = area2 / len1;
      h2 = area2 / len2;
      inradius = Math.max(0.75, area2 / (len0 + len1 + len2));
      bevelPx = Math.max(1.2, inradius * clamp(glassBevel * 1.9, 0.14, 1.0));
      invBlend = 1.0 / Math.max(0.9, bevelPx * 0.45);
      // Outward unit normal in pixel space = -grad(w_k) normalized
      const g0 = Math.hypot(a0, b0) || 1;
      const g1 = Math.hypot(a1, b1) || 1;
      const g2 = Math.hypot(a2, b2) || 1;
      in0x = -a0 / g0; in0y = -b0 / g0;
      in1x = -a1 / g1; in1y = -b1 / g1;
      in2x = -a2 / g2; in2y = -b2 / g2;
      triCx = (px0 + px1 + px2) / 3;
      triCy = (py0 + py1 + py2) / 3;
      invTriRad = 1.0 / Math.max(1.0, Math.hypot(px0 - triCx, py0 - triCy), Math.hypot(px1 - triCx, py1 - triCy), Math.hypot(px2 - triCx, py2 - triCy));
      // Approximate pixel-to-reference scaling for smooth-mode optical refraction
      const refSpanX = Math.max(Math.abs(r1x - r0x), Math.abs(r2x - r0x), Math.abs(r2x - r1x));
      const refSpanY = Math.max(Math.abs(r1y - r0y), Math.abs(r2y - r0y), Math.abs(r2y - r1y));
      const pxSpanX = Math.max(1, xMax - xMin);
      const pxSpanY = Math.max(1, yMax - yMin);
      const refractMag = glassRefraction * glassIntensity * Math.min(28, inradius * 0.42);
      refDxScale = (refSpanX / pxSpanX) * refractMag;
      refDyScale = (refSpanY / pxSpanY) * refractMag;
    }

    for (let y = yMin; y <= yMax; y++) {
      const dy = y + 0.5 - py2;
      const baseW0 = b0 * dy;
      const baseW1 = b1 * dy;
      const rowOff = y * width;
      for (let x = xMin; x <= xMax; x++) {
        const dx = x + 0.5 - px2;
        const w0 = a0 * dx + baseW0;
        const w1 = a1 * dx + baseW1;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.002 || w1 < -0.002 || w2 < -0.002) continue;

        let col = blockCol;
        if (!useBlockGlass) {
          if (!col) {
            const refX = w0 * r0x + w1 * r1x + w2 * r2x;
            const refY = w0 * r0y + w1 * r1y + w2 * r2y;
            const sample = evaluateBaseColorField(refX, refY, refBBox, cfg, labStops);
            col = oklabSampleToRgbaBytes(sample);
          }
        } else {
          // Exact distance to each edge of the triangle in pixel space
          const d0 = Math.max(0, w0) * h0;
          const d1 = Math.max(0, w1) * h1;
          const d2 = Math.max(0, w2) * h2;
          const dMin = Math.min(d0, d1, d2);
          const edgeT = clamp(dMin / bevelPx, 0, 1);

          // Smooth blended outward bevel normal around corners (continuous cushion shape)
          const wt0 = Math.exp(-d0 * invBlend);
          const wt1 = Math.exp(-d1 * invBlend);
          const wt2 = Math.exp(-d2 * invBlend);
          const wtSum = Math.max(1e-6, wt0 + wt1 + wt2);
          let bx = (wt0 * in0x + wt1 * in1x + wt2 * in2x) / wtSum;
          let by = (wt0 * in0y + wt1 * in1y + wt2 * in2y) / wtSum;
          const bLen = Math.hypot(bx, by) || 1;
          bx /= bLen;
          by /= bLen;

          // Curved bevel slope: steep at glass rim, smooth flat dome at facet interior
          const oneMinus = 1.0 - edgeT;
          const slope = oneMinus * oneMinus * (0.45 + 0.55 * glassBevel * 1.6);
          const nzRaw = Math.sqrt(Math.max(0.08, 1.0 - Math.min(0.92, slope * slope)));
          const nLen = Math.hypot(bx * slope, by * slope, nzRaw) || 1;
          const nx = (bx * slope) / nLen;
          const ny = (by * slope) / nLen;
          const nz = nzRaw / nLen;

          // Base color: refracted (with subtle prism chromatic dispersion) in smooth mode, or facet average color
          let r = 0, g = 0, b = 0, a = 255;
          if (blockCol) {
            r = blockCol.r;
            g = blockCol.g;
            b = blockCol.b;
            a = blockCol.a;
          } else {
            const refX = w0 * r0x + w1 * r1x + w2 * r2x;
            const refY = w0 * r0y + w1 * r1y + w2 * r2y;
            const refrX = -nx * refDxScale;
            const refrY = -ny * refDyScale;
            if (glassRefraction > 0.14 && edgeT < 0.92) {
              const disp = 0.22 * oneMinus;
              const sR = oklabSampleToRgbaBytes(evaluateBaseColorField(refX + refrX * (1 + disp), refY + refrY * (1 + disp), refBBox, cfg, labStops));
              const sG = oklabSampleToRgbaBytes(evaluateBaseColorField(refX + refrX, refY + refrY, refBBox, cfg, labStops));
              const sB = oklabSampleToRgbaBytes(evaluateBaseColorField(refX + refrX * (1 - disp), refY + refrY * (1 - disp), refBBox, cfg, labStops));
              r = sR.r;
              g = sG.g;
              b = sB.b;
              a = sG.a;
            } else {
              const s = oklabSampleToRgbaBytes(evaluateBaseColorField(refX + refrX, refY + refrY, refBBox, cfg, labStops));
              r = s.r;
              g = s.g;
              b = s.b;
              a = s.a;
            }
          }

          // Optical lighting terms: Fresnel, sharp specular glint, bevel sheen, bounce caustic, and studio facet sheen
          const ndotl = nx * lx + ny * ly + nz * lz;
          const ndoth = Math.max(0, nx * hx + ny * hy + nz * hz);
          const fresnel = Math.pow(Math.max(0, 1.0 - nz), 2.1);
          const specSharp = Math.pow(ndoth, 28.0) * glassSpecular;
          const specBroad = Math.pow(Math.max(0, ndotl), 3.0) * (1.0 - edgeT * 0.7) * glassSpecular * 0.34;
          const rimHit = Math.max(0, -(nx * lx + ny * ly));
          const caustic = rimHit * fresnel * (0.45 + 0.55 * glassRefraction);
          const shadowEdge = Math.max(0, -(bx * lx + by * ly)) * oneMinus * oneMinus;

          // Subtle directional plane sheen across the entire glass face
          const fx = ((x + 0.5) - triCx) * invTriRad;
          const fy = ((y + 0.5) - triCy) * invTriRad;
          const planeSheen = clamp((fx * lx + fy * ly) * 0.5 + 0.5, 0, 1);
          const faceGlow = Math.pow(planeSheen, 2.2) * 0.14 * glassSpecular;

          // Hairline luminous glass seam defining each facet block cleanly
          const rimLine = dMin < 1.35 ? (1.0 - dMin / 1.35) : 0;
          const litEdgeFactor = clamp((bx * lx + by * ly) * 0.5 + 0.5, 0, 1);

          // Combine light highlights and cool inner depth shadow
          const whiteAdd = (specSharp * 0.92 + specBroad + caustic * 0.42 + faceGlow + rimLine * (0.14 + 0.38 * litEdgeFactor) * glassSpecular) * 255 * glassIntensity;
          const shadeMul = 1.0 - clamp((shadowEdge * 0.18 + rimLine * (1 - litEdgeFactor) * 0.18 + fresnel * 0.06) * glassIntensity, 0, 0.36);

          // Slight translucent crystal lift for authentic Liquid Glass body brightness
          const tintLift = (fresnel * 0.18 + (1 - edgeT) * 0.04) * glassIntensity;
          r = clamp(Math.round(r * shadeMul + (245 - r) * tintLift + whiteAdd), 0, 255);
          g = clamp(Math.round(g * shadeMul + (250 - g) * tintLift + whiteAdd * 1.01), 0, 255);
          b = clamp(Math.round(b * shadeMul + (255 - b) * tintLift + whiteAdd * 1.04), 0, 255);
          col = { r, g, b, a };
        }

        const pIdx = rowOff + x;
        const off = pIdx * 4;
        rgba[off] = col.r;
        rgba[off + 1] = col.g;
        rgba[off + 2] = col.b;
        rgba[off + 3] = col.a;
        coverage[pIdx] = 1;
      }
    }
  }

  // Fewer dilation passes at high resolutions keeps 4K export snappy while still preventing dark clipped seams
  const dilatePasses = Math.max(width, height) >= 1024 ? 1 : 2;
  dilateBorderPixels(rgba, coverage, width, height, dilatePasses);

  return { rgba, coverage };
}

/**
 * Main entry point: computes (or retrieves from LRU cache) the full ADGS render payload for an object.
 */
export function renderAdgsFillData(obj, adgsCfgInput = null, options = {}) {
  const cfg = normalizeAdgsConfig(adgsCfgInput || obj?.fill?.adgs, obj?.fill?.gradientStops);
  const adapted = adaptObjectGeometry(obj, cfg);
  const forExport = Boolean(options.forExport);
  const highDensity = forExport || Boolean(options.highDensity);

  const requestedExportMax = resolveAdgsExportMaxDim(options.exportResolution || cfg.exportResolution || '4k');
  const defaultPreviewMax = cfg.precision > 0.75 ? 768 : 512;
  const maxDim = options.maxDim ?? (forExport ? requestedExportMax : defaultPreviewMax);

  // Guard headless Node uncompressed PNG fallback from allocating 78MB base64 strings during automated tests
  // while still computing true target 4K dimensions for browser native zlib compression & metadata reporting.
  const targetDims = computeAdgsBufferDims(adapted.bbox, cfg.precision, maxDim, {
    forExport,
    allowUpscale: forExport || Boolean(options.allowUpscale),
  });
  const effectiveMaxDim = forExport && !hasNativeCanvasCompression() && !options.allowUncompressed4k
    ? Math.min(maxDim, 512)
    : maxDim;
  const { width, height } = effectiveMaxDim === maxDim
    ? targetDims
    : computeAdgsBufferDims(adapted.bbox, cfg.precision, effectiveMaxDim, { forExport, allowUpscale: forExport });

  const cacheKey = buildAdgsCacheKey(adapted, cfg, width, height, highDensity);

  if (!options.bypassCache && !options.includeRgba && _adgsCache.has(cacheKey)) {
    const cached = _adgsCache.get(cacheKey);
    _adgsCache.delete(cacheKey);
    _adgsCache.set(cacheKey, cached);
    return { ...cached, cacheHit: true };
  }

  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const mesh = generateAdaptiveMesh(adapted, cfg, { highDensity });
  const tMesh = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const solution = solveDeformationField(mesh, cfg);
  const tSolve = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();

  let dataUrl = '';
  let rgba = null;
  if (!options.skipRaster) {
    const ras = rasterizeAdgsFieldRgba(solution, adapted, cfg, width, height);
    rgba = ras.rgba;
    dataUrl = encodeRgbaToOptimalPngDataUrl(width, height, rgba);
  }
  const tEnd = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();

  const payload = {
    dataUrl,
    rgba: options.includeRgba ? rgba : null,
    width,
    height,
    targetWidth: targetDims.width,
    targetHeight: targetDims.height,
    bbox: adapted.bbox,
    refBBox: adapted.refBBox,
    cfg,
    mesh,
    solution,
    diagnostics: {
      ...solution.diagnostics,
      ...mesh.stats,
      bufferWidth: width,
      bufferHeight: height,
      targetExportWidth: targetDims.width,
      targetExportHeight: targetDims.height,
      exportResolutionPreset: cfg.exportResolution,
      highDensity,
      meshMs: Number((tMesh - t0).toFixed(2)),
      solveMs: Number((tSolve - tMesh).toFixed(2)),
      renderMs: Number((tEnd - tSolve).toFixed(2)),
      totalMs: Number((tEnd - t0).toFixed(2)),
    },
    cacheHit: false,
  };

  if (!options.skipRaster) {
    const cacheEntry = { ...payload, rgba: null };
    _adgsCache.set(cacheKey, cacheEntry);
    if (_adgsCache.size > ADGS_CACHE_LIMIT) {
      const oldestKey = _adgsCache.keys().next().value;
      _adgsCache.delete(oldestKey);
    }
  }

  return payload;
}

/**
 * Emits a live SVG <pattern> DOM node clipped naturally to the object's real vector path.
 */
export function buildAdgsSvgPatternNode(svgEl, fillId, obj, adgsCfgInput = null, options = {}) {
  const data = renderAdgsFillData(obj, adgsCfgInput, options);
  const bb = data.bbox;
  const pat = svgEl('pattern', {
    id: fillId,
    patternUnits: 'userSpaceOnUse',
    x: bb.minX,
    y: bb.minY,
    width: Math.max(1, bb.width),
    height: Math.max(1, bb.height),
    'data-adgs-pattern': 'true',
  });
  pat.appendChild(
    svgEl('image', {
      href: data.dataUrl,
      x: 0,
      y: 0,
      width: Math.max(1, bb.width),
      height: Math.max(1, bb.height),
      preserveAspectRatio: 'none',
    })
  );
  return { node: pat, data };
}

/**
 * Emits pure infinite-resolution vector <polygon> markup for `blockAverage` SVG export.
 * When `cfg.blockLiquidGlass` is enabled, adds a crisp vector glass sheen gradient and
 * directional lit/shadowed bevel highlights to every triangle facet.
 */
function buildAdgsBlockVectorPatternMarkup(fillId, renderData) {
  const { bbox, refBBox, cfg, mesh, solution } = renderData;
  const w = Math.max(1, bbox.width);
  const h = Math.max(1, bbox.height);
  const labStops = prepareOklabStops(cfg.stops);
  const nodes = mesh.nodes;
  const tris = mesh.triangles;
  const { refNodesX, refNodesY } = solution;
  const useBlockGlass = Boolean(cfg.blockLiquidGlass) && (cfg.blockGlassIntensity ?? 0) > 0.001;
  const glassIntensity = clamp(Number(cfg.blockGlassIntensity ?? 0.78), 0, 1);
  const glassSpecular = clamp(Number(cfg.blockGlassSpecular ?? 0.9), 0, 1.5);
  const lightRad = ((Number(cfg.blockGlassLightAngle ?? -45)) * Math.PI) / 180;
  const lx = Math.cos(lightRad);
  const ly = Math.sin(lightRad);
  const safeId = escapeXml(fillId);
  const sheenId = `${safeId}_gsh`;

  const defsParts = [];
  if (useBlockGlass) {
    const x1 = (50 + lx * 50).toFixed(1);
    const y1 = (50 + ly * 50).toFixed(1);
    const x2 = (50 - lx * 50).toFixed(1);
    const y2 = (50 - ly * 50).toFixed(1);
    const topAlpha = clamp(0.42 * glassIntensity * Math.max(0.25, glassSpecular), 0, 0.72).toFixed(3);
    const botAlpha = clamp(0.16 * glassIntensity, 0, 0.35).toFixed(3);
    const causticAlpha = clamp(0.20 * glassIntensity * clamp(Number(cfg.blockGlassRefraction ?? 0.55), 0, 1), 0, 0.38).toFixed(3);
    defsParts.push(
      `<defs><linearGradient id="${sheenId}" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">` +
      `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="${topAlpha}"/>` +
      `<stop offset="46%" stop-color="#FFFFFF" stop-opacity="0.04"/>` +
      `<stop offset="82%" stop-color="#0B1220" stop-opacity="${botAlpha}"/>` +
      `<stop offset="100%" stop-color="#E0F2FE" stop-opacity="${causticAlpha}"/>` +
      `</linearGradient></defs>`
    );
  }

  const polys = [];
  const glassLines = [];
  for (let t = 0; t < tris.length; t++) {
    const [i0, i1, i2] = tris[t];
    const n0 = nodes[i0], n1 = nodes[i1], n2 = nodes[i2];
    const col = computeTriangleAverageColor(
      refNodesX[i0], refNodesY[i0],
      refNodesX[i1], refNodesY[i1],
      refNodesX[i2], refNodesY[i2],
      refBBox, cfg, labStops
    );
    const hex = rgbaBytesToHex(col);
    const opAttr = col.a < 255 ? ` fill-opacity="${(col.a / 255).toFixed(3)}" stroke-opacity="${(col.a / 255).toFixed(3)}"` : '';
    const x0 = n0.x - bbox.minX, y0 = n0.y - bbox.minY;
    const x1 = n1.x - bbox.minX, y1 = n1.y - bbox.minY;
    const x2 = n2.x - bbox.minX, y2 = n2.y - bbox.minY;
    const pts = `${x0.toFixed(2)},${y0.toFixed(2)} ${x1.toFixed(2)},${y1.toFixed(2)} ${x2.toFixed(2)},${y2.toFixed(2)}`;
    polys.push(`<polygon points="${pts}" fill="${hex}" stroke="${hex}" stroke-width="0.45" stroke-linejoin="round"${opAttr}/>`);
    if (useBlockGlass) {
      polys.push(`<polygon points="${pts}" fill="url(#${sheenId})"/>`);
      const cx = (x0 + x1 + x2) / 3;
      const cy = (y0 + y1 + y2) / 3;
      const edges = [
        [x0, y0, x1, y1],
        [x1, y1, x2, y2],
        [x2, y2, x0, y0],
      ];
      for (const [ax, ay, bx, by] of edges) {
        const mx = (ax + bx) * 0.5 - cx;
        const my = (ay + by) * 0.5 - cy;
        const mLen = Math.hypot(mx, my) || 1;
        const dot = (mx * lx + my * ly) / mLen;
        if (dot > 0.15) {
          const op = clamp(dot * 0.55 * glassIntensity * glassSpecular, 0, 0.85).toFixed(3);
          glassLines.push(`<line x1="${ax.toFixed(2)}" y1="${ay.toFixed(2)}" x2="${bx.toFixed(2)}" y2="${by.toFixed(2)}" stroke="#FFFFFF" stroke-opacity="${op}" stroke-width="0.9" stroke-linecap="round"/>`);
        } else if (dot < -0.15) {
          const op = clamp(-dot * 0.28 * glassIntensity, 0, 0.45).toFixed(3);
          glassLines.push(`<line x1="${ax.toFixed(2)}" y1="${ay.toFixed(2)}" x2="${bx.toFixed(2)}" y2="${by.toFixed(2)}" stroke="#0B1220" stroke-opacity="${op}" stroke-width="0.7" stroke-linecap="round"/>`);
        }
      }
    }
  }

  return (
    `<pattern id="${safeId}" patternUnits="userSpaceOnUse" ` +
    `x="${bbox.minX.toFixed(2)}" y="${bbox.minY.toFixed(2)}" ` +
    `width="${w.toFixed(2)}" height="${h.toFixed(2)}" data-adgs-pattern="true" data-adgs-vector-blocks="true"${useBlockGlass ? ' data-adgs-block-glass="true"' : ''}>` +
    defsParts.join('') +
    polys.join('') +
    glassLines.join('') +
    `</pattern>`
  );
}

/**
 * Emits clean standalone SVG <pattern> XML markup for SVG export.
 * Automatically uses high-density mesh + 4K (3840px+) resolution in smooth mode,
 * or infinite-resolution vector <polygon> blocks when `blockAverage` is enabled.
 * Never exports auxiliary mesh wireframes or editor helpers.
 */
export function sampleAdgsColorAtLocalPoint(obj, localPt, adgsCfgInput = null, options = {}) {
  if (!obj || !localPt || !Number.isFinite(localPt.x) || !Number.isFinite(localPt.y)) return null;
  const cfg = normalizeAdgsConfig(adgsCfgInput || obj?.fill?.adgs, obj?.fill?.gradientStops);
  const data = renderAdgsFillData(obj, cfg, { ...options, forExport: false, skipRaster: true });
  const { mesh, solution, bbox, refBBox } = data;
  const nodes = mesh?.nodes;
  const tris = mesh?.triangles;
  const refNodesX = solution?.refNodesX;
  const refNodesY = solution?.refNodesY;
  if (!nodes?.length || !tris?.length || !refNodesX || !refNodesY) return null;

  const lx = localPt.x;
  const ly = localPt.y;
  const labStops = prepareOklabStops(cfg.stops);
  const useBlockAverage = Boolean(cfg.blockAverage);
  const useBlockGlass = Boolean(cfg.blockLiquidGlass) && (cfg.blockGlassIntensity ?? 0) > 0.001;

  // Locate containing triangle (or closest triangle if point sits on a curved Bézier lip)
  let hitTri = -1;
  let hw0 = 0, hw1 = 0, hw2 = 0;
  let bestTri = -1;
  let bestDistSq = Infinity;
  let bw0 = 0, bw1 = 0, bw2 = 0;

  for (let t = 0; t < tris.length; t++) {
    const [i0, i1, i2] = tris[t];
    const n0 = nodes[i0];
    const n1 = nodes[i1];
    const n2 = nodes[i2];
    const denom = (n1.y - n2.y) * (n0.x - n2.x) + (n2.x - n1.x) * (n0.y - n2.y);
    if (Math.abs(denom) < 1e-8) continue;
    const invDenom = 1.0 / denom;
    const w0 = ((n1.y - n2.y) * (lx - n2.x) + (n2.x - n1.x) * (ly - n2.y)) * invDenom;
    const w1 = ((n2.y - n0.y) * (lx - n2.x) + (n0.x - n2.x) * (ly - n2.y)) * invDenom;
    const w2 = 1.0 - w0 - w1;
    if (w0 >= -0.002 && w1 >= -0.002 && w2 >= -0.002) {
      hitTri = t;
      hw0 = Math.max(0, w0);
      hw1 = Math.max(0, w1);
      hw2 = Math.max(0, w2);
      const sum = hw0 + hw1 + hw2 || 1;
      hw0 /= sum;
      hw1 /= sum;
      hw2 /= sum;
      break;
    }
    const cx = (n0.x + n1.x + n2.x) / 3;
    const cy = (n0.y + n1.y + n2.y) / 3;
    const dSq = (lx - cx) * (lx - cx) + (ly - cy) * (ly - cy);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestTri = t;
      bw0 = Math.max(0, w0);
      bw1 = Math.max(0, w1);
      bw2 = Math.max(0, w2);
      const sum = bw0 + bw1 + bw2 || 1;
      bw0 /= sum;
      bw1 /= sum;
      bw2 /= sum;
    }
  }

  const triIdx = hitTri >= 0 ? hitTri : bestTri;
  if (triIdx < 0) return null;
  const w0 = hitTri >= 0 ? hw0 : bw0;
  const w1 = hitTri >= 0 ? hw1 : bw1;
  const w2 = hitTri >= 0 ? hw2 : bw2;
  const [i0, i1, i2] = tris[triIdx];

  const r0x = refNodesX[i0], r0y = refNodesY[i0];
  const r1x = refNodesX[i1], r1y = refNodesY[i1];
  const r2x = refNodesX[i2], r2y = refNodesY[i2];

  const blockCol = useBlockAverage
    ? computeTriangleAverageColor(r0x, r0y, r1x, r1y, r2x, r2y, refBBox, cfg, labStops)
    : null;

  if (!useBlockGlass) {
    let col = blockCol;
    if (!col) {
      const refX = w0 * r0x + w1 * r1x + w2 * r2x;
      const refY = w0 * r0y + w1 * r1y + w2 * r2y;
      col = oklabSampleToRgbaBytes(evaluateBaseColorField(refX, refY, refBBox, cfg, labStops));
    }
    return {
      r: col.r,
      g: col.g,
      b: col.b,
      a: clamp(col.a / 255, 0, 1),
    };
  }

  // Match rasterizeAdgsFieldRgba per-block Liquid Glass lighting, bevel & refraction
  const width = Math.max(1, data.width || 1);
  const height = Math.max(1, data.height || 1);
  const invScaleX = width / Math.max(1, bbox.width);
  const invScaleY = height / Math.max(1, bbox.height);
  const n0 = nodes[i0], n1 = nodes[i1], n2 = nodes[i2];
  const px0 = (n0.x - bbox.minX) * invScaleX;
  const py0 = (n0.y - bbox.minY) * invScaleY;
  const px1 = (n1.x - bbox.minX) * invScaleX;
  const py1 = (n1.y - bbox.minY) * invScaleY;
  const px2 = (n2.x - bbox.minX) * invScaleX;
  const py2 = (n2.y - bbox.minY) * invScaleY;
  const px = (lx - bbox.minX) * invScaleX;
  const py = (ly - bbox.minY) * invScaleY;

  const denom = (py1 - py2) * (px0 - px2) + (px2 - px1) * (py0 - py2);
  if (Math.abs(denom) < 1e-8) {
    const col = blockCol || oklabSampleToRgbaBytes(evaluateBaseColorField(
      w0 * r0x + w1 * r1x + w2 * r2x,
      w0 * r0y + w1 * r1y + w2 * r2y,
      refBBox,
      cfg,
      labStops
    ));
    return { r: col.r, g: col.g, b: col.b, a: clamp(col.a / 255, 0, 1) };
  }

  const invDenom = 1.0 / denom;
  const a0 = (py1 - py2) * invDenom;
  const b0 = (px2 - px1) * invDenom;
  const a1 = (py2 - py0) * invDenom;
  const b1 = (px0 - px2) * invDenom;
  const a2 = -a0 - a1;
  const b2 = -b0 - b1;

  const glassIntensity = clamp(Number(cfg.blockGlassIntensity ?? 0.78), 0, 1);
  const glassBevel = clamp(Number(cfg.blockGlassBevel ?? 0.28), 0.05, 0.6);
  const glassSpecular = clamp(Number(cfg.blockGlassSpecular ?? 0.9), 0, 1.5);
  const glassRefraction = clamp(Number(cfg.blockGlassRefraction ?? 0.55), 0, 1);
  const lightRad = ((Number(cfg.blockGlassLightAngle ?? -45)) * Math.PI) / 180;
  const lRawX = Math.cos(lightRad);
  const lRawY = Math.sin(lightRad);
  const lRawZ = 0.72;
  const lNorm = Math.hypot(lRawX, lRawY, lRawZ) || 1;
  const lxVec = lRawX / lNorm;
  const lyVec = lRawY / lNorm;
  const lzVec = lRawZ / lNorm;
  const hRawZ = lzVec + 1.0;
  const hNorm = Math.hypot(lxVec, lyVec, hRawZ) || 1;
  const hxVec = lxVec / hNorm;
  const hyVec = lyVec / hNorm;
  const hzVec = hRawZ / hNorm;

  const area2 = Math.abs(denom);
  const len0 = Math.max(1e-5, Math.hypot(px2 - px1, py2 - py1));
  const len1 = Math.max(1e-5, Math.hypot(px0 - px2, py0 - py2));
  const len2 = Math.max(1e-5, Math.hypot(px1 - px0, py1 - py0));
  const h0 = area2 / len0;
  const h1 = area2 / len1;
  const h2 = area2 / len2;
  const inradius = Math.max(0.75, area2 / (len0 + len1 + len2));
  const bevelPx = Math.max(1.2, inradius * clamp(glassBevel * 1.9, 0.14, 1.0));
  const invBlend = 1.0 / Math.max(0.9, bevelPx * 0.45);
  const g0 = Math.hypot(a0, b0) || 1;
  const g1 = Math.hypot(a1, b1) || 1;
  const g2 = Math.hypot(a2, b2) || 1;
  const in0x = -a0 / g0, in0y = -b0 / g0;
  const in1x = -a1 / g1, in1y = -b1 / g1;
  const in2x = -a2 / g2, in2y = -b2 / g2;

  const d0 = Math.max(0, w0) * h0;
  const d1 = Math.max(0, w1) * h1;
  const d2 = Math.max(0, w2) * h2;
  const dMin = Math.min(d0, d1, d2);
  const edgeT = clamp(dMin / bevelPx, 0, 1);

  const wt0 = Math.exp(-d0 * invBlend);
  const wt1 = Math.exp(-d1 * invBlend);
  const wt2 = Math.exp(-d2 * invBlend);
  const wtSum = Math.max(1e-6, wt0 + wt1 + wt2);
  let bx = (wt0 * in0x + wt1 * in1x + wt2 * in2x) / wtSum;
  let by = (wt0 * in0y + wt1 * in1y + wt2 * in2y) / wtSum;
  const bLen = Math.hypot(bx, by) || 1;
  bx /= bLen;
  by /= bLen;

  const oneMinus = 1.0 - edgeT;
  const slope = oneMinus * oneMinus * (0.45 + 0.55 * glassBevel * 1.6);
  const nzRaw = Math.sqrt(Math.max(0.08, 1.0 - Math.min(0.92, slope * slope)));
  const nLen = Math.hypot(bx * slope, by * slope, nzRaw) || 1;
  const nx = (bx * slope) / nLen;
  const ny = (by * slope) / nLen;
  const nz = nzRaw / nLen;

  let r = 0, g = 0, b = 0, a = 255;
  if (blockCol) {
    r = blockCol.r;
    g = blockCol.g;
    b = blockCol.b;
    a = blockCol.a;
  } else {
    const refSpanX = Math.max(Math.abs(r1x - r0x), Math.abs(r2x - r0x), Math.abs(r2x - r1x));
    const refSpanY = Math.max(Math.abs(r1y - r0y), Math.abs(r2y - r0y), Math.abs(r2y - r1y));
    const pxSpanX = Math.max(1, Math.max(px0, px1, px2) - Math.min(px0, px1, px2));
    const pxSpanY = Math.max(1, Math.max(py0, py1, py2) - Math.min(py0, py1, py2));
    const refractMag = glassRefraction * glassIntensity * Math.min(28, inradius * 0.42);
    const refDxScale = (refSpanX / pxSpanX) * refractMag;
    const refDyScale = (refSpanY / pxSpanY) * refractMag;
    const refX = w0 * r0x + w1 * r1x + w2 * r2x;
    const refY = w0 * r0y + w1 * r1y + w2 * r2y;
    const refrX = -nx * refDxScale;
    const refrY = -ny * refDyScale;
    if (glassRefraction > 0.14 && edgeT < 0.92) {
      const disp = 0.22 * oneMinus;
      const sR = oklabSampleToRgbaBytes(evaluateBaseColorField(refX + refrX * (1 + disp), refY + refrY * (1 + disp), refBBox, cfg, labStops));
      const sG = oklabSampleToRgbaBytes(evaluateBaseColorField(refX + refrX, refY + refrY, refBBox, cfg, labStops));
      const sB = oklabSampleToRgbaBytes(evaluateBaseColorField(refX + refrX * (1 - disp), refY + refrY * (1 - disp), refBBox, cfg, labStops));
      r = sR.r;
      g = sG.g;
      b = sB.b;
      a = sG.a;
    } else {
      const s = oklabSampleToRgbaBytes(evaluateBaseColorField(refX + refrX, refY + refrY, refBBox, cfg, labStops));
      r = s.r;
      g = s.g;
      b = s.b;
      a = s.a;
    }
  }

  const triCx = (px0 + px1 + px2) / 3;
  const triCy = (py0 + py1 + py2) / 3;
  const invTriRad = 1.0 / Math.max(1.0, Math.hypot(px0 - triCx, py0 - triCy), Math.hypot(px1 - triCx, py1 - triCy), Math.hypot(px2 - triCx, py2 - triCy));
  const ndotl = nx * lxVec + ny * lyVec + nz * lzVec;
  const ndoth = Math.max(0, nx * hxVec + ny * hyVec + nz * hzVec);
  const fresnel = Math.pow(Math.max(0, 1.0 - nz), 2.1);
  const specSharp = Math.pow(ndoth, 28.0) * glassSpecular;
  const specBroad = Math.pow(Math.max(0, ndotl), 3.0) * (1.0 - edgeT * 0.7) * glassSpecular * 0.34;
  const rimHit = Math.max(0, -(nx * lxVec + ny * lyVec));
  const caustic = rimHit * fresnel * (0.45 + 0.55 * glassRefraction);
  const shadowEdge = Math.max(0, -(bx * lxVec + by * lyVec)) * oneMinus * oneMinus;
  const fx = (px - triCx) * invTriRad;
  const fy = (py - triCy) * invTriRad;
  const planeSheen = clamp((fx * lxVec + fy * lyVec) * 0.5 + 0.5, 0, 1);
  const faceGlow = Math.pow(planeSheen, 2.2) * 0.14 * glassSpecular;
  const rimLine = dMin < 1.35 ? (1.0 - dMin / 1.35) : 0;
  const litEdgeFactor = clamp((bx * lxVec + by * lyVec) * 0.5 + 0.5, 0, 1);

  const whiteAdd = (specSharp * 0.92 + specBroad + caustic * 0.42 + faceGlow + rimLine * (0.14 + 0.38 * litEdgeFactor) * glassSpecular) * 255 * glassIntensity;
  const shadeMul = 1.0 - clamp((shadowEdge * 0.18 + rimLine * (1 - litEdgeFactor) * 0.18 + fresnel * 0.06) * glassIntensity, 0, 0.36);
  const tintLift = (fresnel * 0.18 + (1 - edgeT) * 0.04) * glassIntensity;
  r = clamp(Math.round(r * shadeMul + (245 - r) * tintLift + whiteAdd), 0, 255);
  g = clamp(Math.round(g * shadeMul + (250 - g) * tintLift + whiteAdd * 1.01), 0, 255);
  b = clamp(Math.round(b * shadeMul + (255 - b) * tintLift + whiteAdd * 1.04), 0, 255);

  return { r, g, b, a: clamp(a / 255, 0, 1) };
}

export function buildAdgsSvgPatternMarkup(fillId, obj, adgsCfgInput = null, options = {}) {
  const cfg = normalizeAdgsConfig(adgsCfgInput || obj?.fill?.adgs, obj?.fill?.gradientStops);
  const forExport = options.forExport !== false;
  if (cfg.blockAverage && forExport) {
    const data = renderAdgsFillData(obj, cfg, { ...options, forExport: true, skipRaster: true });
    return buildAdgsBlockVectorPatternMarkup(fillId, data);
  }
  const data = renderAdgsFillData(obj, cfg, {
    ...options,
    forExport,
    ...(forExport ? { maxDim: options.maxDim ?? resolveAdgsExportMaxDim(cfg.exportResolution) } : {}),
  });
  const bb = data.bbox;
  const w = Math.max(1, bb.width);
  const h = Math.max(1, bb.height);
  const glassAttr = cfg.blockLiquidGlass ? ' data-adgs-block-glass="true"' : '';
  return (
    `<pattern id="${escapeXml(fillId)}" patternUnits="userSpaceOnUse" ` +
    `x="${bb.minX.toFixed(2)}" y="${bb.minY.toFixed(2)}" ` +
    `width="${w.toFixed(2)}" height="${h.toFixed(2)}" data-adgs-pattern="true"${glassAttr} data-adgs-res="${data.targetWidth}x${data.targetHeight}">` +
    `<image href="${data.dataUrl}" x="0" y="0" width="${w.toFixed(2)}" height="${h.toFixed(2)}" preserveAspectRatio="none"/>` +
    `</pattern>`
  );
}

/**
 * Builds the optional canvas-only wireframe mesh overlay for debugging/visualizing ADGS deformation.
 * Explicitly tagged `data-adgs-mesh="true"` and never included in SVG exports.
 */
export function buildAdgsMeshOverlaySvgNode(svgEl, renderData) {
  if (!renderData?.mesh?.nodes?.length || !renderData?.mesh?.edges?.length) return null;
  const { mesh, solution } = renderData;
  const g = svgEl('g', {
    'data-adgs-mesh': 'true',
    'pointer-events': 'none',
  });

  const parts = [];
  for (let i = 0; i < mesh.edges.length; i++) {
    const [a, b] = mesh.edges[i];
    const na = mesh.nodes[a];
    const nb = mesh.nodes[b];
    parts.push(`M ${na.x.toFixed(1)} ${na.y.toFixed(1)} L ${nb.x.toFixed(1)} ${nb.y.toFixed(1)}`);
  }
  g.appendChild(
    svgEl('path', {
      d: parts.join(' '),
      fill: 'none',
      stroke: 'rgba(199,252,82,0.52)',
      'stroke-width': 0.9,
      'vector-effect': 'non-scaling-stroke',
    })
  );

  if (solution?.hasActiveDeformation) {
    const vParts = [];
    for (let i = 0; i < mesh.nodes.length; i++) {
      const dx = solution.dispX[i];
      const dy = solution.dispY[i];
      if (Math.hypot(dx, dy) < 1.5) continue;
      const nd = mesh.nodes[i];
      vParts.push(`M ${(nd.x - dx).toFixed(1)} ${(nd.y - dy).toFixed(1)} L ${nd.x.toFixed(1)} ${nd.y.toFixed(1)}`);
    }
    if (vParts.length > 0) {
      g.appendChild(
        svgEl('path', {
          d: vParts.join(' '),
          fill: 'none',
          stroke: 'rgba(135,82,252,0.72)',
          'stroke-width': 1,
          'stroke-dasharray': '2 2',
          'vector-effect': 'non-scaling-stroke',
        })
      );
    }
  }

  for (let i = 0; i < mesh.nodes.length; i++) {
    const nd = mesh.nodes[i];
    if (nd.isControl) {
      g.appendChild(svgEl('circle', { cx: nd.x, cy: nd.y, r: 2.6, fill: '#C7FC52', stroke: '#1E2028', 'stroke-width': 0.8 }));
    } else if (!nd.isBoundary) {
      g.appendChild(svgEl('circle', { cx: nd.x, cy: nd.y, r: 1.4, fill: 'rgba(255,255,255,0.75)' }));
    }
  }

  return g;
}
