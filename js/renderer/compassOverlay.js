import { svgEl } from '../core/dom.js';
import {
  arcToBezierAnchors,
  computeCompassGeometry,
  formatCompassLength,
  getCompassDashArray,
} from '../geometry/compassEngine.js';
import { anchorsToSvgPath } from '../geometry/pathParser.js';

function makePreviewPath(cx, cy, r, startDeg, sweepDeg, clockwise, closeMode) {
  const { anchors, closed } = arcToBezierAnchors(cx, cy, r, startDeg, sweepDeg, {
    clockwise,
    closeMode,
    idPrefix: 'pv',
  });
  return anchorsToSvgPath(anchors, closed);
}

/**
 * Renders the professional drafting compass instrument, protractor, construction guides,
 * live vector preview, interactive handles, and precision telemetry HUD onto the SVG overlay.
 */
export function renderCompassOverlay(parentG, config, opts = {}) {
  const {
    zoom = 1,
    activePart = null, // 'pivot' | 'lead' | 'end' | 'radius' | 'sweep' | null
    hoverPart = null,
    sweepPreview = null, // optional live sweep magnitude during drag
    isTouchLayout = false,
    isPinnedOverlay = false,
  } = opts;

  if (!parentG || !config) return;
  const z = Math.max(0.05, Number(zoom) || 1);
  const invZ = 1 / z;
  const effCfg = sweepPreview !== null
    ? { ...config, sweepAngle: sweepPreview }
    : config;
  const geom = computeCompassGeometry(effCfg);
  const { cfg, cx, cy, r, startRad, endRad, startDeg, endDeg, sweepDeg, leadPt, endPt, midPt, hingePt } = geom;

  const rootG = svgEl('g', {
    class: 'compass-overlay',
    'data-compass-overlay': 'true',
    'data-compass-pinned': cfg.pinned ? 'true' : 'false',
    opacity: isPinnedOverlay ? 0.62 : 1,
    'pointer-events': 'none',
  });

  // 1. Subtle 360° Protractor Degree Ring & Ticks
  if (cfg.showProtractor && r >= 16) {
    const protG = svgEl('g', { opacity: 0.72 });
    const outerR = Math.max(r + 16 * invZ, 44 * invZ);

    // Protractor faint ring
    protG.appendChild(svgEl('circle', {
      cx,
      cy,
      r,
      fill: 'none',
      stroke: '#38BDF8',
      'stroke-width': 0.85 * invZ,
      'stroke-dasharray': `${3.5 * invZ} ${3.5 * invZ}`,
      opacity: 0.42,
    }));
    protG.appendChild(svgEl('circle', {
      cx,
      cy,
      r: outerR,
      fill: 'none',
      stroke: 'rgba(148, 163, 184, 0.35)',
      'stroke-width': 0.8 * invZ,
    }));

    // Degree ticks (5°, 15°, 45°, 90°)
    const tickPath = [];
    for (let deg = 0; deg < 360; deg += 5) {
      const isMajor = deg % 90 === 0;
      const isMid = !isMajor && deg % 45 === 0;
      const isMed = !isMajor && !isMid && deg % 15 === 0;
      const len = (isMajor ? 10 : isMid ? 7.5 : isMed ? 5 : 2.8) * invZ;
      const rad = (deg * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      tickPath.push(
        `M${(cx + c * (outerR - len)).toFixed(2)} ${(cy + s * (outerR - len)).toFixed(2)}` +
        `L${(cx + c * outerR).toFixed(2)} ${(cy + s * outerR).toFixed(2)}`
      );
    }
    protG.appendChild(svgEl('path', {
      d: tickPath.join(''),
      fill: 'none',
      stroke: '#94A3B8',
      'stroke-width': 0.85 * invZ,
      opacity: 0.65,
    }));

    // Cardinal degree labels (0°, 90°, 180°, 270°)
    const labels = [
      [0, '0°'],
      [90, '90°'],
      [180, '180°'],
      [270, '270°'],
    ];
    labels.forEach(([deg, text]) => {
      const rad = (deg * Math.PI) / 180;
      const lx = cx + Math.cos(rad) * (outerR + 12 * invZ);
      const ly = cy + Math.sin(rad) * (outerR + 12 * invZ) + 3 * invZ;
      const t = svgEl('text', {
        x: lx,
        y: ly,
        'text-anchor': 'middle',
        fill: '#94A3B8',
        'font-family': 'JetBrains Mono, monospace',
        'font-size': 9.5 * invZ,
        'font-weight': '600',
        opacity: 0.85,
      });
      t.textContent = text;
      protG.appendChild(t);
    });

    rootG.appendChild(protG);
  }

  // 2. Construction Guides (center crosshair, angle rays, chord guide)
  if (cfg.showGuides) {
    const ch = Math.max(12 * invZ, Math.min(28 * invZ, r * 0.25));
    const guidesG = svgEl('g', { opacity: 0.78 });
    guidesG.appendChild(svgEl('path', {
      d: `M${cx - ch} ${cy}H${cx + ch}M${cx} ${cy - ch}V${cy + ch}`,
      fill: 'none',
      stroke: '#38BDF8',
      'stroke-width': 1 * invZ,
    }));

    // Start angle ray (pivot -> lead)
    guidesG.appendChild(svgEl('line', {
      x1: cx,
      y1: cy,
      x2: leadPt.x,
      y2: leadPt.y,
      stroke: '#38BDF8',
      'stroke-width': 1 * invZ,
      'stroke-dasharray': `${4 * invZ} ${3 * invZ}`,
    }));

    // End angle ray (if partial arc / sector / chord)
    if (cfg.mode !== 'circle' && sweepDeg < 359.5) {
      guidesG.appendChild(svgEl('line', {
        x1: cx,
        y1: cy,
        x2: endPt.x,
        y2: endPt.y,
        stroke: '#F59E0B',
        'stroke-width': 1 * invZ,
        'stroke-dasharray': `${4 * invZ} ${3 * invZ}`,
        opacity: 0.75,
      }));
      // Small sweep angle indicator arc near center
      const indicatorR = Math.min(Math.max(16 * invZ, r * 0.24), 46 * invZ);
      if (indicatorR < r * 0.85) {
        const indPath = makePreviewPath(cx, cy, indicatorR, startDeg, sweepDeg, cfg.clockwise, 'none');
        guidesG.appendChild(svgEl('path', {
          d: indPath,
          fill: 'none',
          stroke: '#F59E0B',
          'stroke-width': 1.4 * invZ,
          opacity: 0.9,
        }));
      }
      // Subtle chord helper line
      if (cfg.mode === 'chord' || activePart === 'sweep' || activePart === 'end') {
        guidesG.appendChild(svgEl('line', {
          x1: leadPt.x,
          y1: leadPt.y,
          x2: endPt.x,
          y2: endPt.y,
          stroke: '#A78BFA',
          'stroke-width': 0.9 * invZ,
          'stroke-dasharray': `${3 * invZ} ${3 * invZ}`,
          opacity: 0.65,
        }));
      }
    }

    rootG.appendChild(guidesG);
  }

  // 3. Live Vector Geometry Preview (matches committed Bezier path exactly!)
  const dashArr = getCompassDashArray(cfg.dashStyle, cfg.strokeWidth);
  const dashAttr = dashArr.length > 0 ? dashArr.join(' ') : undefined;
  const pvG = svgEl('g', { opacity: activePart === 'sweep' ? 0.98 : 0.82 });

  if (cfg.mode === 'concentric') {
    geom.concentricRadii.forEach((cr, idx) => {
      const closeMode = sweepDeg >= 359.5 ? 'circle' : 'none';
      const d = makePreviewPath(cx, cy, cr, startDeg, sweepDeg, cfg.clockwise, closeMode);
      pvG.appendChild(svgEl('path', {
        d,
        fill: 'none',
        stroke: cfg.strokeColor,
        'stroke-width': cfg.strokeWidth,
        'stroke-dasharray': dashAttr,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        opacity: idx === 0 ? 1 : 0.72,
      }));
    });
  } else if (cfg.mode === 'ticks') {
    // Faint guide circle + bold radial division marks
    pvG.appendChild(svgEl('circle', {
      cx,
      cy,
      r,
      fill: 'none',
      stroke: '#38BDF8',
      'stroke-width': 0.75 * invZ,
      'stroke-dasharray': `${2.5 * invZ} ${3 * invZ}`,
      opacity: 0.45,
    }));
    geom.ticks.forEach((tk) => {
      pvG.appendChild(svgEl('line', {
        x1: tk.x1,
        y1: tk.y1,
        x2: tk.x2,
        y2: tk.y2,
        stroke: cfg.strokeColor,
        'stroke-width': cfg.strokeWidth,
        'stroke-linecap': 'round',
      }));
    });
  } else {
    const closeMode = cfg.mode === 'circle'
      ? 'circle'
      : cfg.mode === 'sector'
      ? 'sector'
      : cfg.mode === 'chord'
      ? 'chord'
      : 'none';
    const d = makePreviewPath(cx, cy, r, startDeg, sweepDeg, cfg.clockwise, closeMode);
    const fillAllowed = closeMode === 'circle' || closeMode === 'sector' || closeMode === 'chord';
    pvG.appendChild(svgEl('path', {
      d,
      fill: fillAllowed && cfg.enableSectorFill ? cfg.fillSectorColor : 'none',
      'fill-opacity': fillAllowed && cfg.enableSectorFill ? cfg.fillSectorOpacity : 0,
      stroke: cfg.strokeColor,
      'stroke-width': cfg.strokeWidth,
      'stroke-dasharray': dashAttr,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }));
    // Highlight crisp glowing trace line while actively sweeping
    if (activePart === 'sweep') {
      pvG.appendChild(svgEl('path', {
        d,
        fill: 'none',
        stroke: '#38BDF8',
        'stroke-width': 1.2 * invZ,
        opacity: 0.5,
      }));
    }
  }
  rootG.appendChild(pvG);

  // 4. Articulated Precision Metallic Drafting Compass Instrument
  const compG = svgEl('g', {
    class: 'compass-instrument',
    opacity: activePart === 'sweep' ? 0.92 : 0.88,
  });

  // Compute subtle leg base geometry for tapered brushed-steel arms
  const buildLegPolygon = (tipPt, basePt, baseHalfW, tipHalfW) => {
    const dx = tipPt.x - basePt.x;
    const dy = tipPt.y - basePt.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const px = -dy / len;
    const py = dx / len;
    const p1 = `${(basePt.x + px * baseHalfW).toFixed(2)},${(basePt.y + py * baseHalfW).toFixed(2)}`;
    const p2 = `${(basePt.x - px * baseHalfW).toFixed(2)},${(basePt.y - py * baseHalfW).toFixed(2)}`;
    const p3 = `${(tipPt.x - px * tipHalfW).toFixed(2)},${(tipPt.y - py * tipHalfW).toFixed(2)}`;
    const p4 = `${(tipPt.x + px * tipHalfW).toFixed(2)},${(tipPt.y + py * tipHalfW).toFixed(2)}`;
    return `${p1} ${p2} ${p3} ${p4}`;
  };

  // Soft instrument shadow for depth separation over artboard
  compG.appendChild(svgEl('line', {
    x1: hingePt.x + 2 * invZ,
    y1: hingePt.y + 4 * invZ,
    x2: cx + 2 * invZ,
    y2: cy + 4 * invZ,
    stroke: 'rgba(2, 6, 23, 0.38)',
    'stroke-width': 6.5 * invZ,
    'stroke-linecap': 'round',
  }));
  compG.appendChild(svgEl('line', {
    x1: hingePt.x + 2 * invZ,
    y1: hingePt.y + 4 * invZ,
    x2: leadPt.x + 2 * invZ,
    y2: leadPt.y + 4 * invZ,
    stroke: 'rgba(2, 6, 23, 0.38)',
    'stroke-width': 6.5 * invZ,
    'stroke-linecap': 'round',
  }));

  // Bowed adjustment screw bar linking both legs at 48% down from hinge
  const screwT = 0.48;
  const sL = { x: hingePt.x + (cx - hingePt.x) * screwT, y: hingePt.y + (cy - hingePt.y) * screwT };
  const sR = { x: hingePt.x + (leadPt.x - hingePt.x) * screwT, y: hingePt.y + (leadPt.y - hingePt.y) * screwT };
  const sMid = { x: (sL.x + sR.x) * 0.5, y: (sL.y + sR.y) * 0.5 };
  compG.appendChild(svgEl('line', {
    x1: sL.x,
    y1: sL.y,
    x2: sR.x,
    y2: sR.y,
    stroke: '#64748B',
    'stroke-width': 2.6 * invZ,
    'stroke-linecap': 'round',
  }));
  compG.appendChild(svgEl('line', {
    x1: sL.x,
    y1: sL.y,
    x2: sR.x,
    y2: sR.y,
    stroke: '#E2E8F0',
    'stroke-width': 0.9 * invZ,
    'stroke-dasharray': `${2 * invZ} ${2 * invZ}`,
  }));
  // Knurled brass center wheel on screw bar
  compG.appendChild(svgEl('rect', {
    x: sMid.x - 4 * invZ,
    y: sMid.y - 6.5 * invZ,
    width: 8 * invZ,
    height: 13 * invZ,
    rx: 2 * invZ,
    fill: '#D97706',
    stroke: '#FEF3C7',
    'stroke-width': 0.9 * invZ,
    transform: `rotate(${(Math.atan2(sR.y - sL.y, sR.x - sL.x) * 180) / Math.PI} ${sMid.x} ${sMid.y})`,
  }));

  // Tapered Needle Leg (Pivot -> Hinge)
  const pivotTip = { x: cx, y: cy };
  compG.appendChild(svgEl('polygon', {
    points: buildLegPolygon(pivotTip, hingePt, 5.2 * invZ, 1.0 * invZ),
    fill: '#CBD5E1',
    stroke: '#1E293B',
    'stroke-width': 1 * invZ,
  }));
  // Metallic collar near needle tip
  const needleCollar = {
    x: cx + (hingePt.x - cx) * 0.14,
    y: cy + (hingePt.y - cy) * 0.14,
  };
  compG.appendChild(svgEl('circle', {
    cx: needleCollar.x,
    cy: needleCollar.y,
    r: 2.8 * invZ,
    fill: '#334155',
    stroke: '#E2E8F0',
    'stroke-width': 0.8 * invZ,
  }));

  // Tapered Lead / Stylus Leg (Lead -> Hinge)
  compG.appendChild(svgEl('polygon', {
    points: buildLegPolygon(leadPt, hingePt, 5.2 * invZ, 1.7 * invZ),
    fill: '#94A3B8',
    stroke: '#1E293B',
    'stroke-width': 1 * invZ,
  }));
  // Colored stylus ferrule near tip matching active strokeColor
  const leadCollar = {
    x: leadPt.x + (hingePt.x - leadPt.x) * 0.16,
    y: leadPt.y + (hingePt.y - leadPt.y) * 0.16,
  };
  compG.appendChild(svgEl('line', {
    x1: leadPt.x,
    y1: leadPt.y,
    x2: leadCollar.x,
    y2: leadCollar.y,
    stroke: cfg.strokeColor || '#38BDF8',
    'stroke-width': 3.4 * invZ,
    'stroke-linecap': 'round',
  }));

  // Top knurled stem & pivot hinge wheel
  const hDx = hingePt.x - midPt.x;
  const hDy = hingePt.y - midPt.y;
  const hLen = Math.max(1, Math.hypot(hDx, hDy));
  const stemTop = {
    x: hingePt.x + (hDx / hLen) * 20 * invZ,
    y: hingePt.y + (hDy / hLen) * 20 * invZ,
  };
  compG.appendChild(svgEl('line', {
    x1: hingePt.x,
    y1: hingePt.y,
    x2: stemTop.x,
    y2: stemTop.y,
    stroke: '#475569',
    'stroke-width': 6 * invZ,
    'stroke-linecap': 'round',
  }));
  compG.appendChild(svgEl('line', {
    x1: hingePt.x,
    y1: hingePt.y,
    x2: stemTop.x,
    y2: stemTop.y,
    stroke: '#E2E8F0',
    'stroke-width': 1.2 * invZ,
    'stroke-dasharray': `${2 * invZ} ${2 * invZ}`,
  }));
  compG.appendChild(svgEl('circle', {
    cx: hingePt.x,
    cy: hingePt.y,
    r: 8.5 * invZ,
    fill: '#1E293B',
    stroke: '#F59E0B',
    'stroke-width': 1.8 * invZ,
  }));
  compG.appendChild(svgEl('circle', {
    cx: hingePt.x,
    cy: hingePt.y,
    r: 3.4 * invZ,
    fill: '#FDE68A',
  }));

  rootG.appendChild(compG);

  // 5. Interactive Precision Handles (Pivot, Lead/Sweep, End Sweep, Mid-Radius)
  const hR = (isTouchLayout ? 11.5 : 8) * invZ;
  const makeHandle = (pt, part, color, badgeText) => {
    const isAct = activePart === part || (part === 'lead' && activePart === 'sweep');
    const isHov = hoverPart === part;
    const g = svgEl('g');
    if (isAct || isHov) {
      g.appendChild(svgEl('circle', {
        cx: pt.x,
        cy: pt.y,
        r: hR * 1.9,
        fill: color,
        opacity: isAct ? 0.24 : 0.14,
      }));
    }
    g.appendChild(svgEl('circle', {
      cx: pt.x,
      cy: pt.y,
      r: hR * (isAct ? 1.18 : 1),
      fill: 'rgba(15, 23, 42, 0.92)',
      stroke: color,
      'stroke-width': (isAct ? 2.4 : 1.7) * invZ,
    }));
    g.appendChild(svgEl('circle', {
      cx: pt.x,
      cy: pt.y,
      r: Math.max(1.8 * invZ, hR * 0.34),
      fill: color,
    }));
    if (isHov || isAct) {
      const label = badgeText;
      const bw = (label.length * 6.1 + 12) * invZ;
      const bh = 16.5 * invZ;
      const bx = pt.x - bw * 0.5;
      const by = pt.y + hR + 7 * invZ;
      g.appendChild(svgEl('rect', {
        x: bx,
        y: by,
        width: bw,
        height: bh,
        rx: 4 * invZ,
        fill: 'rgba(10, 14, 23, 0.92)',
        stroke: color,
        'stroke-width': 0.9 * invZ,
      }));
      const txt = svgEl('text', {
        x: pt.x,
        y: by + bh * 0.72,
        'text-anchor': 'middle',
        fill: '#F8FAFC',
        'font-family': 'Inter, system-ui, sans-serif',
        'font-size': 9.5 * invZ,
        'font-weight': '600',
      });
      txt.textContent = label;
      g.appendChild(txt);
    }
    return g;
  };

  // Visual locked needle ring when pinned
  if (cfg.pinned) {
    rootG.appendChild(svgEl('circle', {
      cx,
      cy,
      r: hR * 1.65,
      fill: 'none',
      stroke: '#F59E0B',
      'stroke-width': 1.6 * invZ,
      'stroke-dasharray': `${3 * invZ} ${2 * invZ}`,
      opacity: 0.92,
    }));
  }

  if (!isPinnedOverlay) {
    rootG.appendChild(makeHandle({ x: cx, y: cy }, 'pivot', cfg.pinned ? '#F59E0B' : '#38BDF8', cfg.pinned ? 'Pivô Fixado' : 'Pivô (Arrastar)'));
    rootG.appendChild(makeHandle(midPt, 'radius', cfg.pinned ? '#64748B' : '#CBD5E1', cfg.pinned ? `Raio Fixo: ${formatCompassLength(r, cfg.unit)}` : `Raio: ${formatCompassLength(r, cfg.unit)}`));
    rootG.appendChild(makeHandle(leadPt, 'lead', '#22D3EE', cfg.dragAction === 'sweep' ? 'Grafite (Traçar)' : (cfg.pinned ? 'Grafite Fixado' : 'Grafite (Raio/Ângulo)')));
    if (cfg.mode !== 'circle') {
      rootG.appendChild(makeHandle(endPt, 'end', '#F59E0B', `Fim: ${Math.round(endDeg)}°`));
    }
  }

  // 6. Floating Precision Telemetry HUD above the compass hinge
  const hudParts = [
    ...(cfg.pinned ? ['FIXADO'] : []),
    `r ${formatCompassLength(r, cfg.unit)}`,
    cfg.mode === 'circle'
      ? '360°'
      : `θ ${Math.round(startDeg)}° → ${Math.round(endDeg)}° (Δ ${Math.round(sweepDeg)}°)`,
  ];
  if (cfg.mode === 'arc' || cfg.mode === 'sector' || cfg.mode === 'chord') {
    hudParts.push(`L ${formatCompassLength(geom.arcLength, cfg.unit)}`);
  } else if (cfg.mode === 'concentric') {
    hudParts.push(`${cfg.concentricCount}×`);
  } else if (cfg.mode === 'ticks') {
    hudParts.push(`${cfg.divisionsCount} div.`);
  }
  const hudText = hudParts.join('  ·  ');
  const hudW = (hudText.length * 6.0 + 18) * invZ;
  const hudH = 20 * invZ;
  const hudX = stemTop.x - hudW * 0.5;
  const hudY = stemTop.y - hudH - 8 * invZ;

  rootG.appendChild(svgEl('rect', {
    x: hudX,
    y: hudY,
    width: hudW,
    height: hudH,
    rx: 6 * invZ,
    fill: 'rgba(10, 14, 24, 0.90)',
    stroke: cfg.pinned ? 'rgba(245, 158, 11, 0.78)' : 'rgba(56, 189, 248, 0.55)',
    'stroke-width': 1 * invZ,
  }));
  const hudLabel = svgEl('text', {
    x: stemTop.x,
    y: hudY + hudH * 0.69,
    'text-anchor': 'middle',
    fill: '#E2E8F0',
    'font-family': 'JetBrains Mono, monospace',
    'font-size': 10 * invZ,
    'font-weight': '600',
  });
  hudLabel.textContent = hudText;
  rootG.appendChild(hudLabel);

  // Subtle hint inside active compass when idle
  if (!activePart && startRad === endRad && cfg.mode !== 'circle') {
    // noop
  }

  parentG.appendChild(rootG);
}
