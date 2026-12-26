import {
  buildGlassLensNormalField,
  computeBeerLambertTransmission,
  computeGlassThermalState,
  computeHarmonicLensScale,
  computeRefractedBackgroundLights,
  computeSnellGain,
  generateRainbowSpectrumStops,
  samplePhysicalSpectralLineRgb,
  sampleRainbowSpectrumRgb,
  traceTwoInterfaceSlabRefraction,
} from '../geometry/liquidGlassEngine.js';
import { parseColorString } from '../color/colorEngine.js';
import { clamp } from '../geometry/math.js';
import { boundsOverlap, isBoundsInViewport } from './liquidGlassSharedBackdrop.js';

/**
 * High-speed Canvas 2D Optical Liquid Glass Compositor.
 * Used automatically when WebGL2 is unavailable or when the user explicitly selects "Canvas 2D".
 * Linear O(N) scaling with shared backdrop bitmap, cached object masks, viewport culling,
 * and glass-over-glass compositing via an offscreen composite buffer.
 */
export class LiquidGlassCanvas2DRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.workCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.workCtx = this.workCanvas ? this.workCanvas.getContext('2d') : null;
    this.backdropBuf = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.backdropBufCtx = this.backdropBuf ? this.backdropBuf.getContext('2d') : null;
    this.refractBuf = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.refractBufCtx = this.refractBuf ? this.refractBuf.getContext('2d') : null;
    this.pixelBuf = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.pixelBufCtx = this.pixelBuf ? this.pixelBuf.getContext('2d') : null;
    this.lightCache = new Map();
  }

  isAvailable() {
    return Boolean(this.ctx && this.workCtx && this.backdropBufCtx);
  }

  _getRefractedLightsCached(entry, doc, lightSig) {
    if (entry.cfg.lightRefraction <= 0.02) return { lobes: [], causticArcs: [] };
    const wm = entry.worldMat;
    const wmArr = Array.isArray(wm) ? wm : [wm?.a ?? 1, wm?.b ?? 0, wm?.c ?? 0, wm?.d ?? 1, wm?.e ?? 0, wm?.f ?? 0];
    const sig = `${wmArr[0].toFixed(3)},${wmArr[1].toFixed(3)},${wmArr[2].toFixed(3)},${wmArr[3].toFixed(3)},${wmArr[4].toFixed(1)},${wmArr[5].toFixed(1)}|${(entry.cfg.lightRefraction ?? 0).toFixed(2)}|${(entry.cfg.refraction ?? 0).toFixed(1)}|${(entry.cfg.ior ?? 1.52).toFixed(2)}|${(entry.cfg.dispersion ?? 0).toFixed(2)}|${lightSig}`;
    const prev = this.lightCache.get(entry.id);
    if (prev && prev.sig === sig) return prev.data;
    const data = computeRefractedBackgroundLights(entry.obj, doc, {
      localBox: entry.localBox,
      worldMat: wmArr,
    });
    if (this.lightCache.size > 160) this.lightCache.clear();
    this.lightCache.set(entry.id, { sig, data });
    return data;
  }

  render({
    doc,
    plan,
    viewportW,
    viewportH,
    dpr,
    pan,
    zoom,
    backdropEntry,
    bandEntries,
    maskCache,
    canvasBgColor = '#0C0E14',
    lowComplexity = false,
    lightSig = '',
  }) {
    if (!this.isAvailable()) return false;
    const pw = Math.max(1, Math.round(viewportW * dpr));
    const ph = Math.max(1, Math.round(viewportH * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }

    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);

    if (!plan?.hasGlass || !backdropEntry?.canvas || !backdropEntry?.rect) {
      return true;
    }

    const viewWorld = {
      minX: -pan.x / Math.max(0.01, zoom),
      minY: -pan.y / Math.max(0.01, zoom),
      maxX: (viewportW - pan.x) / Math.max(0.01, zoom),
      maxY: (viewportH - pan.y) / Math.max(0.01, zoom),
    };

    // Keep a screen-space backdrop buffer for glass-over-glass refraction when needed
    const hasInterleaving = plan.segments.some((s) => s.type === 'nonGlassBand')
      || (() => {
        for (let i = 0; i < plan.glassEntries.length; i++) {
          for (let j = i + 1; j < plan.glassEntries.length; j++) {
            if (boundsOverlap(plan.glassEntries[i].expandedBounds, plan.glassEntries[j].worldBounds, 2)) {
              return true;
            }
          }
        }
        return false;
      })();

    const bRect = backdropEntry.rect;
    let activeBackdrop = backdropEntry.canvas;
    let activeBackdropRect = bRect;
    if (hasInterleaving) {
      if (this.backdropBuf.width !== pw || this.backdropBuf.height !== ph) {
        this.backdropBuf.width = pw;
        this.backdropBuf.height = ph;
      }
      const bctx = this.backdropBufCtx;
      bctx.setTransform(1, 0, 0, 1, 0, 0);
      bctx.fillStyle = canvasBgColor;
      bctx.fillRect(0, 0, pw, ph);
      bctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * pan.x, dpr * pan.y);
      bctx.drawImage(backdropEntry.canvas, bRect.x, bRect.y, bRect.width, bRect.height);
      activeBackdrop = this.backdropBuf;
      activeBackdropRect = {
        x: viewWorld.minX,
        y: viewWorld.minY,
        width: Math.max(1, viewWorld.maxX - viewWorld.minX),
        height: Math.max(1, viewWorld.maxY - viewWorld.minY),
      };
    }

    const drawnBounds = [];
    const wc = this.workCanvas;
    const wctx = this.workCtx;

    for (let si = 0; si < plan.segments.length; si++) {
      const seg = plan.segments[si];
      if (seg.type === 'nonGlassBand') {
        const bandSnap = bandEntries?.get(seg.bandKey);
        if (bandSnap?.canvas && bandSnap.rect) {
          ctx.save();
          ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * pan.x, dpr * pan.y);
          ctx.drawImage(bandSnap.canvas, bandSnap.rect.x, bandSnap.rect.y, bandSnap.rect.width, bandSnap.rect.height);
          ctx.restore();
          if (hasInterleaving) {
            const bctx = this.backdropBufCtx;
            bctx.save();
            bctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * pan.x, dpr * pan.y);
            bctx.drawImage(bandSnap.canvas, bandSnap.rect.x, bandSnap.rect.y, bandSnap.rect.width, bandSnap.rect.height);
            bctx.restore();
          }
        }
        continue;
      }

      const entry = seg.entry;
      if (!isBoundsInViewport(entry.expandedBounds, viewWorld, 16)) continue;

      const cfg = entry.cfg;
      const lb = entry.localBox;
      const wm = entry.worldMat;
      const maskEntry = maskCache.getMask(entry.obj, doc, lb);

      // Compute compact screen-aligned work canvas bounds for this glass object
      const resScale = clamp(dpr * zoom, 0.25, 2.0);
      const pad = Math.ceil(Math.max(12, cfg.shadowBlur * 1.4 + Math.abs(cfg.shadowOffsetY) + 8));
      const lw = Math.max(4, Math.round(lb.width * resScale));
      const lh = Math.max(4, Math.round(lb.height * resScale));

      if (wc.width !== lw || wc.height !== lh) {
        wc.width = lw;
        wc.height = lh;
      }
      wctx.setTransform(1, 0, 0, 1, 0, 0);
      wctx.clearRect(0, 0, lw, lh);

      // 1. Sample blurred/saturated/brightened backdrop inside object localBox
      const wmArr = Array.isArray(wm) ? wm : [wm?.a ?? 1, wm?.b ?? 0, wm?.c ?? 0, wm?.d ?? 1, wm?.e ?? 0, wm?.f ?? 0];
      const [ma, mb, mc, md, me, mf] = wmArr;
      const det = ma * md - mb * mc;
      const invDet = Math.abs(det) > 1e-8 ? 1 / det : 1;
      const invA = md * invDet;
      const invB = -mb * invDet;
      const invC = -mc * invDet;
      const invD = ma * invDet;
      const invE = (mc * mf - md * me) * invDet;
      const invF = (mb * me - ma * mf) * invDet;

      const pixPx = Math.max(0, Number(cfg.pixelate) || 0);
      const pixOp = clamp(Number(cfg.pixelateOpacity ?? 1.0), 0, 1);
      const usePixelate = pixPx >= 1.5 && pixOp > 0.005 && this.pixelBuf && this.pixelBufCtx;
      const blurPx = (lowComplexity ? cfg.blur * 0.42 : cfg.blur * 0.62) * resScale;
      const filterParts = [];
      if (blurPx > 0.4) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
      if (Math.abs(cfg.saturation - 1) > 0.02) filterParts.push(`saturate(${cfg.saturation.toFixed(2)})`);
      if (Math.abs(cfg.brightness - 1) > 0.02) filterParts.push(`brightness(${cfg.brightness.toFixed(2)})`);

      // Harmonic dome magnification governed by full Snell's Law equation
      const eqOpts = {
        n1: cfg.iorIncident ?? 1.0,
        snellThetaDeg: cfg.snellThetaDeg ?? 44,
        mode: cfg.snellMode || 'snell',
        gainScale: cfg.snellGainScale ?? 1.0,
      };
      const snellScale = computeHarmonicLensScale(cfg.refraction, cfg.ior ?? 1.52, cfg.edgeRefraction ?? 1.45, eqOpts);
      const refractMag = 1 + clamp((snellScale / Math.max(40, Math.min(lb.width, lb.height))) * 0.52, -0.30, 0.42);
      const lcx = lb.minX + lb.width * 0.5;
      const lcy = lb.minY + lb.height * 0.5;

      if (usePixelate) {
        // 1. Draw crisp unblurred backdrop first
        wctx.save();
        wctx.translate(lw * 0.5, lh * 0.5);
        wctx.scale(resScale * refractMag, resScale * refractMag);
        wctx.translate(-lcx, -lcy);
        wctx.transform(invA, invB, invC, invD, invE, invF);
        wctx.drawImage(
          activeBackdrop,
          activeBackdropRect.x,
          activeBackdropRect.y,
          activeBackdropRect.width,
          activeBackdropRect.height
        );
        wctx.restore();

        // 2. Mosaic downscale + nearest-neighbor upscale
        const cell = Math.max(1.5, pixPx * resScale);
        const mw = Math.max(1, Math.round(lw / cell));
        const mh = Math.max(1, Math.round(lh / cell));
        if (this.pixelBuf.width !== mw || this.pixelBuf.height !== mh) {
          this.pixelBuf.width = mw;
          this.pixelBuf.height = mh;
        }
        this.pixelBufCtx.clearRect(0, 0, mw, mh);
        this.pixelBufCtx.imageSmoothingEnabled = true;
        this.pixelBufCtx.drawImage(this.workCanvas, 0, 0, lw, lh, 0, 0, mw, mh);

        wctx.save();
        wctx.imageSmoothingEnabled = false;
        wctx.globalAlpha = pixOp;
        if (pixOp >= 0.995) wctx.clearRect(0, 0, lw, lh);
        wctx.drawImage(this.pixelBuf, 0, 0, mw, mh, 0, 0, lw, lh);
        wctx.restore();

        // 3. Apply blur/saturation/brightness over the pixelated backdrop
        if ('filter' in wctx && filterParts.length > 0) {
          this.refractBuf.width = lw;
          this.refractBuf.height = lh;
          this.refractBufCtx.clearRect(0, 0, lw, lh);
          this.refractBufCtx.drawImage(this.workCanvas, 0, 0);
          wctx.save();
          wctx.clearRect(0, 0, lw, lh);
          wctx.filter = filterParts.join(' ');
          wctx.drawImage(this.refractBuf, 0, 0);
          wctx.restore();
          wctx.filter = 'none';
        }
      } else {
        wctx.save();
        if ('filter' in wctx && filterParts.length > 0) {
          wctx.filter = filterParts.join(' ');
        }
        wctx.translate(lw * 0.5, lh * 0.5);
        wctx.scale(resScale * refractMag, resScale * refractMag);
        wctx.translate(-lcx, -lcy);
        wctx.transform(invA, invB, invC, invD, invE, invF);
        wctx.drawImage(
          activeBackdrop,
          activeBackdropRect.x,
          activeBackdropRect.y,
          activeBackdropRect.width,
          activeBackdropRect.height
        );
        wctx.restore();
        if ('filter' in wctx) wctx.filter = 'none';
      }

      // 1b. Per-pixel physical Snell slab refraction using shape-based normal field (Canvas 2D parity)
      const pixelCount = lw * lh;
      if (!lowComplexity && cfg.refraction > 0.5 && pixelCount >= 16 && pixelCount <= 140000 && this.refractBufCtx) {
        const field = buildGlassLensNormalField(entry.obj, doc, lb, {
          maxGrid: Math.min(64, Math.max(40, Math.round(cfg.refractionMapRes || 64))),
        });
        if (field && field.rgba) {
          if (this.refractBuf.width !== lw || this.refractBuf.height !== lh) {
            this.refractBuf.width = lw;
            this.refractBuf.height = lh;
          }
          const srcImg = wctx.getImageData(0, 0, lw, lh);
          const src = srcImg.data;
          const outImg = this.refractBufCtx.createImageData(lw, lh);
          const dst = outImg.data;
          const nRgba = field.rgba;
          const fw = field.width;
          const fh = field.height;
          const thickBase = Math.max(0.25, (snellScale * resScale) * (0.38 + (cfg.thickness ?? 1.0) * 0.34));
          const dispPx = clamp((cfg.dispersion ?? 0) * 3.8 * resScale, 0, 12.0);
          const n1 = cfg.iorIncident ?? 1.0;
          const n2 = cfg.ior ?? 1.52;
          const tir = cfg.tirStrength ?? 1.0;
          const absorb = cfg.absorption ?? 0.08;
          const tParsed = parseColorString(cfg.tintColor || '#FFFFFF') || { r: 255, g: 255, b: 255 };
          const tintNorm = [tParsed.r / 255, tParsed.g / 255, tParsed.b / 255];

          // Precompute normalized spectral line weights (up to 12 lines in Canvas 2D for speed)
          const specLines = dispPx > 0.35 ? Math.max(3, Math.min(12, Math.round(cfg.dispersionLines ?? 15))) : 1;
          const lineOffsets = new Float32Array(specLines);
          const lineWr = new Float32Array(specLines);
          const lineWg = new Float32Array(specLines);
          const lineWb = new Float32Array(specLines);
          let sumWr = 0, sumWg = 0, sumWb = 0;
          if (specLines > 1) {
            const rainbowSpreadMult = cfg.rainbowEnabled ? (1.1 + clamp(cfg.rainbowSpread ?? 1.8, 0.2, 4.0) * 0.55) : 1.0;
            for (let li = 0; li < specLines; li++) {
              const t = li / (specLines - 1);
              lineOffsets[li] = (t - 0.5) * dispPx * 2.0 * rainbowSpreadMult;
              const wc = cfg.rainbowEnabled
                ? sampleRainbowSpectrumRgb(t, cfg)
                : samplePhysicalSpectralLineRgb(t);
              const wr = Math.max(0.02, wc.r);
              const wg = Math.max(0.02, wc.g);
              const wb = Math.max(0.02, wc.b);
              lineWr[li] = wr; lineWg[li] = wg; lineWb[li] = wb;
              sumWr += wr; sumWg += wg; sumWb += wb;
            }
          }

          for (let y = 0; y < lh; y++) {
            const fy = Math.min(fh - 1, Math.floor((y / lh) * fh));
            for (let x = 0; x < lw; x++) {
              const fx = Math.min(fw - 1, Math.floor((x / lw) * fw));
              const ni = (fy * fw + fx) * 4;
              const nx = ((nRgba[ni] - 128) / 124) * 0.85;
              const ny = ((nRgba[ni + 1] - 128) / 124) * 0.85;
              const mh = nRgba[ni + 2] / 255;
              const slabT = thickBase * (0.42 + 0.82 * mh);
              const trace = traceTwoInterfaceSlabRefraction(nx, ny, slabT, n2, n1, tir);
              const bx = x + trace.dx;
              const by = y + trace.dy;

              const sxG = clamp(Math.round(bx), 0, lw - 1);
              const syG = clamp(Math.round(by), 0, lh - 1);
              const di = (y * lw + x) * 4;
              const siG = (syG * lw + sxG) * 4;

              let r = src[siG];
              let g = src[siG + 1];
              let b = src[siG + 2];
              const nSq = nx * nx + ny * ny;
              if (specLines > 1 && nSq > 0.002) {
                const nLen = Math.sqrt(nSq);
                const ux = nx / nLen;
                const uy = ny / nLen;
                let accR = 0, accG = 0, accB = 0;
                for (let li = 0; li < specLines; li++) {
                  const off = lineOffsets[li];
                  const sx = clamp(Math.round(bx + ux * off), 0, lw - 1);
                  const sy = clamp(Math.round(by + uy * off), 0, lh - 1);
                  const si = (sy * lw + sx) * 4;
                  accR += src[si] * lineWr[li];
                  accG += src[si + 1] * lineWg[li];
                  accB += src[si + 2] * lineWb[li];
                }
                r = accR / sumWr;
                g = accG / sumWg;
                b = accB / sumWb;
              }

              if (absorb > 0.01) {
                const tr = computeBeerLambertTransmission(tintNorm, Math.min(3, (0.4 + mh * 0.8) * (cfg.thickness ?? 1.0)), absorb);
                r *= tr[0];
                g *= tr[1];
                b *= tr[2];
              }

              // Subtle Fresnel sheen boost at grazing normal angles
              const fr = clamp(trace.fresnelR * 0.35 * (0.5 + (cfg.fresnel ?? 0.62) * 0.5), 0, 0.36);
              dst[di] = Math.round(r * (1 - fr) + 245 * fr);
              dst[di + 1] = Math.round(g * (1 - fr) + 248 * fr);
              dst[di + 2] = Math.round(b * (1 - fr) + 255 * fr);
              dst[di + 3] = src[siG + 3];
            }
          }
          wctx.putImageData(outImg, 0, 0);
        }
      }

      // 2. Optional keepObjectFill (solid)
      if (cfg.keepObjectFill && entry.obj.fill?.type === 'solid') {
        wctx.save();
        wctx.globalAlpha = entry.obj.fill.opacity ?? 1;
        wctx.fillStyle = entry.obj.fill.color || '#8B5CF6';
        wctx.fillRect(0, 0, lw, lh);
        wctx.restore();
      }

      // 3. Body tint
      if (cfg.tintOpacity > 0.005) {
        wctx.save();
        wctx.globalAlpha = cfg.tintOpacity;
        wctx.fillStyle = cfg.tintColor || '#FFFFFF';
        wctx.fillRect(0, 0, lw, lh);
        wctx.restore();
      }

      // 4. Dual-light directional specular sheen + secondary rim light
      if (cfg.specularIntensity > 0.01) {
        const rad = ((cfg.specularAngle || -42) * Math.PI) / 180;
        const dx = Math.cos(rad) * lw * 0.5;
        const dy = Math.sin(rad) * lh * 0.5;
        const grad = wctx.createLinearGradient(lw * 0.5 - dx, lh * 0.5 - dy, lw * 0.5 + dx, lh * 0.5 + dy);
        const si = cfg.specularIntensity;
        const snellLift = clamp(computeSnellGain(cfg.ior ?? 1.52), 0, 1.6);
        grad.addColorStop(0, `rgba(255,255,255,${(0.50 * si * (0.8 + 0.2 * snellLift)).toFixed(3)})`);
        grad.addColorStop(0.28, `rgba(255,255,255,${(0.12 * si).toFixed(3)})`);
        grad.addColorStop(0.55, 'rgba(255,255,255,0)');
        grad.addColorStop(1, `rgba(255,255,255,${(0.26 * si).toFixed(3)})`);
        wctx.save();
        wctx.globalCompositeOperation = 'screen';
        wctx.fillStyle = grad;
        wctx.fillRect(0, 0, lw, lh);
        wctx.restore();
      }
      if ((cfg.secondaryLightIntensity ?? 0.32) > 0.02) {
        const rad2 = (((cfg.secondaryLightAngle ?? 138) * Math.PI) / 180);
        const dx2 = Math.cos(rad2) * lw * 0.5;
        const dy2 = Math.sin(rad2) * lh * 0.5;
        const g2 = wctx.createLinearGradient(lw * 0.5 - dx2, lh * 0.5 - dy2, lw * 0.5 + dx2, lh * 0.5 + dy2);
        const s2 = cfg.secondaryLightIntensity ?? 0.32;
        g2.addColorStop(0, `rgba(220,240,255,${(0.32 * s2).toFixed(3)})`);
        g2.addColorStop(0.42, 'rgba(220,240,255,0)');
        wctx.save();
        wctx.globalCompositeOperation = 'screen';
        wctx.fillStyle = g2;
        wctx.fillRect(0, 0, lw, lh);
        wctx.restore();
      }

      // 4b. Optional rainbow refraction gamut gradient (3..100 color stops, wider band via rainbowSpread)
      if (cfg.rainbowEnabled && cfg.dispersion > 0.02) {
        const stops = generateRainbowSpectrumStops(cfg);
        const spread = clamp(Number(cfg.rainbowSpread) || 1.8, 0.2, 4.0);
        const rad = (((cfg.rainbowPhase || 0) - 42) * Math.PI) / 180;
        const halfSpan = 0.38 + spread * 0.24;
        const dx = Math.cos(rad) * lw * halfSpan;
        const dy = Math.sin(rad) * lh * halfSpan;
        const rg = wctx.createLinearGradient(lw * 0.5 - dx, lh * 0.5 - dy, lw * 0.5 + dx, lh * 0.5 + dy);
        stops.forEach((s) => rg.addColorStop(s.offset, s.hex));
        wctx.save();
        wctx.globalCompositeOperation = 'screen';
        wctx.globalAlpha = clamp(cfg.dispersion * (0.28 + spread * 0.14), 0.06, 0.78);
        wctx.fillStyle = rg;
        wctx.fillRect(0, 0, lw, lh);
        wctx.restore();
      }

      // 5. Refracted light lobes & caustic arcs
      if (!lowComplexity && cfg.lightRefraction > 0.02) {
        const rl = this._getRefractedLightsCached(entry, doc, lightSig);
        wctx.save();
        wctx.globalCompositeOperation = 'screen';
        wctx.scale(lw / lb.width, lh / lb.height);
        wctx.translate(-lb.minX, -lb.minY);
        (rl.lobes || []).forEach((lobe) => {
          wctx.save();
          wctx.translate(lobe.cx, lobe.cy);
          wctx.rotate(((lobe.angleDeg || 0) * Math.PI) / 180);
          wctx.scale(1, (lobe.ry || 18) / Math.max(4, lobe.rx || 24));
          const r = Math.max(4, lobe.rx || 24);
          const g = wctx.createRadialGradient(0, 0, 0, 0, 0, r);
          g.addColorStop(0, '#FFFFFF');
          g.addColorStop(0.5, lobe.outerHex || '#FFFFFF');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          wctx.globalAlpha = clamp(lobe.opacity || 0.3, 0, 0.72);
          wctx.fillStyle = g;
          wctx.beginPath();
          wctx.arc(0, 0, r, 0, Math.PI * 2);
          wctx.fill();
          wctx.restore();
        });
        (rl.causticArcs || []).forEach((arc) => {
          wctx.save();
          wctx.translate(arc.cx, arc.cy);
          wctx.rotate(((arc.angleDeg || 0) * Math.PI) / 180);
          wctx.scale(1, (arc.ry || 14) / Math.max(4, arc.rx || 22));
          const r = Math.max(4, arc.rx || 22);
          const g = wctx.createRadialGradient(0, 0, 0, 0, 0, r);
          g.addColorStop(0, '#FFFFFF');
          g.addColorStop(0.55, arc.edgeHex || '#FFFFFF');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          wctx.globalAlpha = clamp(arc.opacity || 0.35, 0, 0.85);
          wctx.fillStyle = g;
          wctx.beginPath();
          wctx.arc(0, 0, r, 0, Math.PI * 2);
          wctx.fill();
          wctx.restore();
        });
        wctx.restore();
      }

      // 6. Blackbody thermal glow & heat zones
      const thermalState = computeGlassThermalState(cfg.temperature ?? 20);
      if (thermalState.glowIntensity > 0.01) {
        wctx.save();
        wctx.globalCompositeOperation = 'screen';
        const r = Math.max(lw, lh) * 0.65;
        const g = wctx.createRadialGradient(lw * 0.5, lh * 0.5, 0, lw * 0.5, lh * 0.5, r);
        g.addColorStop(0, thermalState.coreHex);
        g.addColorStop(0.55, thermalState.midHex);
        g.addColorStop(1, thermalState.outerHex);
        wctx.globalAlpha = clamp(0.24 + thermalState.glowIntensity * 0.72, 0, 0.9);
        wctx.fillStyle = g;
        wctx.fillRect(0, 0, lw, lh);
        wctx.restore();
      }
      (cfg.heatZones || []).forEach((z) => {
        if ((z.temp || 0) < 505) return;
        const zs = computeGlassThermalState(z.temp);
        const zx = z.nx * lw;
        const zy = z.ny * lh;
        const zr = Math.max(8, z.radiusNorm * Math.max(lw, lh));
        wctx.save();
        wctx.globalCompositeOperation = 'screen';
        const g = wctx.createRadialGradient(zx, zy, 0, zx, zy, zr);
        g.addColorStop(0, zs.coreHex);
        g.addColorStop(0.45, zs.midHex);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        wctx.globalAlpha = clamp(0.28 + zs.glowIntensity * 0.68, 0, 0.92);
        wctx.fillStyle = g;
        wctx.beginPath();
        wctx.arc(zx, zy, zr, 0, Math.PI * 2);
        wctx.fill();
        wctx.restore();
      });

      // 7. Clip strictly to cached alpha silhouette mask
      wctx.save();
      wctx.globalCompositeOperation = 'destination-in';
      wctx.drawImage(maskEntry.canvas, 0, 0, lw, lh);
      wctx.restore();

      // Draw outer drop shadow + glass interior onto main canvas (and update backdropBuf for overlapping glass!)
      const drawTo = (targetCtx) => {
        targetCtx.save();
        targetCtx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * pan.x, dpr * pan.y);
        targetCtx.transform(ma, mb, mc, md, me, mf);
        targetCtx.globalAlpha = entry.obj.opacity ?? 1;
        if (cfg.shadowOpacity > 0.01) {
          targetCtx.save();
          targetCtx.shadowColor = `rgba(2,6,23,${cfg.shadowOpacity.toFixed(3)})`;
          targetCtx.shadowBlur = Math.min(64, Math.max(0, cfg.shadowBlur * zoom * dpr));
          targetCtx.shadowOffsetX = 0;
          targetCtx.shadowOffsetY = Math.max(-96, Math.min(96, cfg.shadowOffsetY * zoom * dpr));
          targetCtx.drawImage(wc, lb.minX, lb.minY, lb.width, lb.height);
          targetCtx.restore();
        } else {
          targetCtx.drawImage(wc, lb.minX, lb.minY, lb.width, lb.height);
        }
        targetCtx.restore();
      };

      drawTo(ctx);
      if (hasInterleaving) {
        drawTo(this.backdropBufCtx);
      }
      drawnBounds.push(entry.worldBounds);
      void pad;
    }

    return true;
  }

  destroy() {
    this.lightCache.clear();
  }
}
