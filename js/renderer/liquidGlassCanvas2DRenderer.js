import {
  computeGlassThermalState,
  computeHarmonicLensScale,
  computeRefractedBackgroundLights,
  computeSnellGain,
} from '../geometry/liquidGlassEngine.js';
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

      wctx.save();
      const blurPx = (lowComplexity ? cfg.blur * 0.42 : cfg.blur * 0.62) * resScale;
      const filterParts = [];
      if (blurPx > 0.4) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
      if (Math.abs(cfg.saturation - 1) > 0.02) filterParts.push(`saturate(${cfg.saturation.toFixed(2)})`);
      if (Math.abs(cfg.brightness - 1) > 0.02) filterParts.push(`brightness(${cfg.brightness.toFixed(2)})`);
      if ('filter' in wctx && filterParts.length > 0) {
        wctx.filter = filterParts.join(' ');
      }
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

      // 4. Directional specular sheen + subtle Schlick Fresnel rim lift
      if (cfg.specularIntensity > 0.01) {
        const rad = ((cfg.specularAngle || -42) * Math.PI) / 180;
        const dx = Math.cos(rad) * lw * 0.5;
        const dy = Math.sin(rad) * lh * 0.5;
        const grad = wctx.createLinearGradient(lw * 0.5 - dx, lh * 0.5 - dy, lw * 0.5 + dx, lh * 0.5 + dy);
        const si = cfg.specularIntensity;
        const snellLift = clamp(computeSnellGain(cfg.ior ?? 1.52), 0, 1.6);
        grad.addColorStop(0, `rgba(255,255,255,${(0.48 * si * (0.8 + 0.2 * snellLift)).toFixed(3)})`);
        grad.addColorStop(0.28, `rgba(255,255,255,${(0.12 * si).toFixed(3)})`);
        grad.addColorStop(0.55, 'rgba(255,255,255,0)');
        grad.addColorStop(1, `rgba(255,255,255,${(0.24 * si).toFixed(3)})`);
        wctx.save();
        wctx.globalCompositeOperation = 'screen';
        wctx.fillStyle = grad;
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
          targetCtx.shadowBlur = Math.max(0, cfg.shadowBlur * zoom * dpr);
          targetCtx.shadowOffsetX = 0;
          targetCtx.shadowOffsetY = cfg.shadowOffsetY * zoom * dpr;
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
