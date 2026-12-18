import {
  clampByte,
  clampNum,
  formatHex,
  hsvToRgb,
  rgbToHsl,
  rgbToHsv,
} from './colorEngine.js';

export const TWO_PI = Math.PI * 2;

export function normalizeAngleRad(rad) {
  const r = Number(rad) || 0;
  return ((r % TWO_PI) + TWO_PI) % TWO_PI;
}

/**
 * Converts a Cartesian coordinate `(px, py)` relative to wheel center `(cx, cy)`
 * into normalized polar coordinates `{ angleRad, radiusNorm, hueDeg }`.
 */
export function computePolarFromPoint(px, py, cx, cy, radius) {
  const dx = px - cx;
  const dy = py - cy;
  const rawDist = Math.hypot(dx, dy);
  const safeR = Math.max(1, radius);
  const radiusNorm = clampNum(rawDist / safeR, 0, 1);
  const angleRad = normalizeAngleRad(Math.atan2(dy, dx));
  const hueDeg = ((angleRad * 180) / Math.PI + 360) % 360;
  return { angleRad, radiusNorm, hueDeg };
}

/**
 * Computes exact 180-degree symmetric polar positions `(p1, p2)` with identical radial distance.
 * Toggling `swapped` inverts logical role assignment (`pointA` <-> `pointB`) without altering
 * indicator geometry `(p1, p2)` on the disc.
 */
export function computeSymmetricPairCoords({
  angleRad = 0,
  radiusNorm = 0.75,
  cx = 100,
  cy = 100,
  radius = 90,
  swapped = false,
}) {
  const a1 = normalizeAngleRad(angleRad);
  const a2 = normalizeAngleRad(a1 + Math.PI);
  const rNorm = clampNum(radiusNorm, 0, 1);
  const rPx = rNorm * Math.max(1, radius);

  const p1 = {
    x: cx + Math.cos(a1) * rPx,
    y: cy + Math.sin(a1) * rPx,
    angleRad: a1,
    angleDeg: Math.round(((a1 * 180) / Math.PI) % 360),
  };
  const p2 = {
    x: cx + Math.cos(a2) * rPx,
    y: cy + Math.sin(a2) * rPx,
    angleRad: a2,
    angleDeg: Math.round(((a2 * 180) / Math.PI) % 360),
  };

  const pointA = swapped ? p2 : p1;
  const pointB = swapped ? p1 : p2;

  return {
    p1,
    p2,
    pointA,
    pointB,
    swapped: Boolean(swapped),
    radiusNorm: rNorm,
    angleDegA: pointA.angleDeg,
    angleDegB: pointB.angleDeg,
  };
}

/**
 * Updates canonical polar state when dragging either physical handle (`'p1'` or `'p2'`),
 * keeping the dragged point directly under the pointer and its counterpart at exact 180°.
 */
export function dragHandleToPolar({ px, py, cx, cy, radius, draggedPointKey = 'p1' }) {
  const polar = computePolarFromPoint(px, py, cx, cy, radius);
  const nextAngle = draggedPointKey === 'p2' ? normalizeAngleRad(polar.angleRad + Math.PI) : polar.angleRad;
  return {
    angleRad: nextAngle,
    radiusNorm: polar.radiusNorm,
  };
}

/**
 * Derives wheel polar coordinates `{ angleRad, radiusNorm, brightnessPct }` from an RGBA color.
 */
export function polarFromRgba(rgba) {
  const hsv = rgbToHsv(rgba?.r ?? 139, rgba?.g ?? 92, rgba?.b ?? 246);
  return {
    angleRad: normalizeAngleRad((hsv.h * Math.PI) / 180),
    radiusNorm: clampNum(hsv.s / 100, 0, 1),
    brightnessPct: clampNum(hsv.v, 15, 100),
  };
}

/**
 * Builds the continuous 2D Canvas chromatic wheel ImageData buffer directly at backing resolution.
 * Angle maps continuously to Hue (0..360°) and radius maps continuously to Saturation (0..100%),
 * reaching full saturation just inside the anti-aliased edge so sampled rim pixels keep alpha 255.
 */
export function renderContinuousWheelBuffer(offscreenCanvas, diameterPx, brightnessPct = 100) {
  const size = Math.max(64, Math.round(diameterPx));
  offscreenCanvas.width = size;
  offscreenCanvas.height = size;
  const ctx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = Math.max(10, size / 2 - 4);
  const satR = Math.max(8, outerR - 1.5);
  const bright = clampNum(brightnessPct, 15, 100);

  for (let y = 0; y < size; y++) {
    const dy = y - cy;
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dist = Math.hypot(dx, dy);
      if (dist > outerR + 1.5) continue;

      const normR = Math.min(1, dist / satR);
      const angle = Math.atan2(dy, dx);
      const hueDeg = ((angle * 180) / Math.PI + 360) % 360;
      const rgb = hsvToRgb(hueDeg, normR * 100, bright);
      const alpha =
        dist <= outerR - 0.25
          ? 255
          : Math.max(0, Math.min(255, Math.round(((outerR + 1.5 - dist) / 1.75) * 255)));

      const idx = (y * size + x) * 4;
      data[idx] = rgb.r;
      data[idx + 1] = rgb.g;
      data[idx + 2] = rgb.b;
      data[idx + 3] = alpha;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return {
    imgData,
    size,
    cx,
    cy,
    outerR,
    satR,
  };
}

/**
 * Samples the real pixel color directly from the rendered Canvas 2D wheel buffer at `(targetX, targetY)`,
 * returning synced HEX, RGB, and HSL values.
 */
export function sampleWheelBufferColor(bufferMeta, targetX, targetY, { includeHash = true } = {}) {
  if (!bufferMeta?.imgData) {
    return buildColorSample({ r: 139, g: 92, b: 246, a: 1 }, includeHash);
  }
  const { imgData, size, cx, cy, outerR } = bufferMeta;
  const dx = targetX - cx;
  const dy = targetY - cy;
  const dist = Math.hypot(dx, dy);
  const safeMaxR = Math.max(1, outerR - 1);
  let sx = targetX;
  let sy = targetY;
  if (dist > safeMaxR && dist > 0) {
    const scale = safeMaxR / dist;
    sx = cx + dx * scale;
    sy = cy + dy * scale;
  }

  const px = Math.max(0, Math.min(size - 1, Math.round(sx)));
  const py = Math.max(0, Math.min(size - 1, Math.round(sy)));
  const idx = (py * size + px) * 4;
  const data = imgData.data;

  const rgba = {
    r: clampByte(data[idx]),
    g: clampByte(data[idx + 1]),
    b: clampByte(data[idx + 2]),
    a: 1,
  };

  return buildColorSample(rgba, includeHash);
}

export function buildColorSample(rgba, includeHash = true) {
  const r = clampByte(rgba?.r ?? 0);
  const g = clampByte(rgba?.g ?? 0);
  const b = clampByte(rgba?.b ?? 0);
  const a = 1;
  const hex = formatHex({ r, g, b, a }, { includeHash, includeAlpha: false });
  const hex6 = formatHex({ r, g, b, a }, { includeHash: true, includeAlpha: false });
  const hsl = rgbToHsl(r, g, b);
  return {
    rgba: { r, g, b, a },
    hex,
    hex6,
    rgbString: `rgb(${r}, ${g}, ${b})`,
    hsl,
    hslString: `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`,
  };
}

function getRelativeLuminance(rgb) {
  return (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
}

/**
 * Draws the continuous wheel buffer and symmetric 180° polar indicators (A and B) on the visible Canvas 2D.
 */
export function paintChromaticWheelOverlay(
  ctx,
  cssSize,
  dpr,
  wheelBufferCanvas,
  coords,
  colorA,
  colorB,
  activeRole = 'A'
) {
  if (!ctx || !wheelBufferCanvas) return;
  const backingSize = Math.round(cssSize * dpr);
  const cx = cssSize / 2;
  const cy = cssSize / 2;
  const outerRadius = cssSize / 2 - 4;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, backingSize, backingSize);
  ctx.drawImage(wheelBufferCanvas, 0, 0, backingSize, backingSize);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Crisp subtle outer boundary and polar radial guides
  ctx.beginPath();
  ctx.arc(cx, cy, outerRadius, 0, TWO_PI);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  [0.33, 0.66].forEach((frac) => {
    ctx.beginPath();
    ctx.arc(cx, cy, outerRadius * frac, 0, TWO_PI);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();
  });

  // 180-degree polar symmetry axis connecting A and B through center
  const { pointA, pointB } = coords;
  ctx.save();
  ctx.beginPath();
  ctx.setLineDash([4, 3]);
  ctx.moveTo(pointA.x, pointA.y);
  ctx.lineTo(pointB.x, pointB.y);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.setLineDash([4, 3]);
  ctx.moveTo(pointA.x, pointA.y);
  ctx.lineTo(pointB.x, pointB.y);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();

  // Center pivot crosshair
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, TWO_PI);
  ctx.fillStyle = '#0F172A';
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Draw indicator markers A and B (draw inactive first so active indicator stays crisp on top)
  const drawMarker = (pt, label, sample, isActive) => {
    const r = isActive ? 13 : 11.5;
    const rgb = sample?.rgba || { r: 255, g: 255, b: 255 };
    const isLight = getRelativeLuminance(rgb) > 0.62;

    ctx.save();
    if (isActive) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r + 3.5, 0, TWO_PI);
      ctx.strokeStyle = 'rgba(139, 92, 246, 0.72)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Dark outer contrast ring
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r + 1.4, 0, TWO_PI);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();

    // Bright white ring
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, TWO_PI);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    // Inner color swatch
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r - 2.3, 0, TWO_PI);
    ctx.fillStyle = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
    ctx.fill();

    // Crisp role badge (A or B)
    ctx.fillStyle = isLight ? '#0F172A' : '#FFFFFF';
    ctx.font = '700 10px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pt.x, pt.y + 0.5);
    ctx.restore();
  };

  if (activeRole === 'A') {
    drawMarker(pointB, 'B', colorB, false);
    drawMarker(pointA, 'A', colorA, true);
  } else {
    drawMarker(pointA, 'A', colorA, false);
    drawMarker(pointB, 'B', colorB, true);
  }

  ctx.restore();
}
