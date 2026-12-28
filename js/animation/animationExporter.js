/**
 * Exporters for Illustra Studio object animations:
 * - JSON timeline definition (lossless round-trip)
 * - CSS @keyframes snippet (transform, opacity, colors)
 * - SMIL <animate> / <animateTransform> preview snippet
 */

import { formatCssTimingFunction } from './animationEasings.js';
import { getValueAtPath, normalizeArtboardAnimation } from './animationSchema.js';
import { sampleTrackAtTime } from './animationEngine.js';

function sanitizeIdent(str, fallback = 'obj') {
  const clean = String(str || fallback)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || fallback;
}

export function exportAnimationToJson(doc, artboard, anim) {
  const clean = normalizeArtboardAnimation(anim, artboard?.id);
  const payload = {
    format: 'illustra-animation-v1',
    documentName: doc?.name || 'Documento',
    artboard: {
      id: artboard?.id,
      name: artboard?.name || 'Prancheta',
      width: artboard?.width || 1080,
      height: artboard?.height || 1080,
    },
    animation: clean,
  };
  return JSON.stringify(payload, null, 2);
}

export function exportAnimationToCss(doc, artboard, anim) {
  const clean = normalizeArtboardAnimation(anim, artboard?.id);
  const durSec = (clean.durationMs / 1000).toFixed(2);
  const blocks = [];

  Object.entries(clean.tracks).forEach(([objId, objTracks]) => {
    const obj = doc?.objects?.[objId];
    if (!obj) return;
    const kfName = `anim-${sanitizeIdent(obj.name, objId)}`;
    const percents = new Set([0, 100]);

    Object.values(objTracks).forEach((trk) => {
      (trk.keyframes || []).forEach((k) => {
        percents.add(Number(((k.timeMs / clean.durationMs) * 100).toFixed(1)));
      });
    });

    const sortedPct = Array.from(percents).sort((a, b) => a - b);
    const baseX = Number(getValueAtPath(obj, 'transform.x', 0));
    const baseY = Number(getValueAtPath(obj, 'transform.y', 0));
    const basePivotX = Number(getValueAtPath(obj, 'transform.pivotX', 0.5));
    const basePivotY = Number(getValueAtPath(obj, 'transform.pivotY', 0.5));
    const hasPivotAnim = Boolean(
      objTracks['transform.pivotX']?.keyframes?.length ||
      objTracks['transform.pivotY']?.keyframes?.length
    );

    const frames = sortedPct.map((pct) => {
      const tMs = (pct / 100) * clean.durationMs;
      const decls = [];
      const x = sampleTrackAtTime(objTracks['transform.x'], tMs, { type: 'number', step: 1 });
      const y = sampleTrackAtTime(objTracks['transform.y'], tMs, { type: 'number', step: 1 });
      const rot = sampleTrackAtTime(objTracks['transform.rotation'], tMs, { type: 'number', step: 1 });
      const sx = sampleTrackAtTime(objTracks['transform.scaleX'], tMs, { type: 'number', step: 0.01 });
      const sy = sampleTrackAtTime(objTracks['transform.scaleY'], tMs, { type: 'number', step: 0.01 });
      const skx = sampleTrackAtTime(objTracks['transform.skewX'], tMs, { type: 'number', step: 1 });
      const sky = sampleTrackAtTime(objTracks['transform.skewY'], tMs, { type: 'number', step: 1 });
      const pvx = sampleTrackAtTime(objTracks['transform.pivotX'], tMs, { type: 'number', step: 0.01 });
      const pvy = sampleTrackAtTime(objTracks['transform.pivotY'], tMs, { type: 'number', step: 0.01 });

      const tParts = [];
      if (x.active || y.active) {
        const dx = (x.active ? x.value : baseX) - baseX;
        const dy = (y.active ? y.value : baseY) - baseY;
        tParts.push(`translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`);
      }
      if (rot.active) tParts.push(`rotate(${rot.value}deg)`);
      if (sx.active || sy.active) {
        tParts.push(`scale(${sx.active ? sx.value : 1}, ${sy.active ? sy.value : 1})`);
      }
      if (skx.active) tParts.push(`skewX(${skx.value}deg)`);
      if (sky.active) tParts.push(`skewY(${sky.value}deg)`);
      if (tParts.length > 0) decls.push(`transform: ${tParts.join(' ')};`);
      if (pvx.active || pvy.active) {
        const ox = ((pvx.active ? pvx.value : basePivotX) * 100).toFixed(1);
        const oy = ((pvy.active ? pvy.value : basePivotY) * 100).toFixed(1);
        decls.push(`transform-origin: ${ox}% ${oy}%;`);
      }

      const op = sampleTrackAtTime(objTracks.opacity, tMs, { type: 'number', step: 0.01 });
      if (op.active) decls.push(`opacity: ${op.value};`);

      const fc = sampleTrackAtTime(objTracks['fill.color'], tMs, { type: 'color' });
      if (fc.active) decls.push(`fill: ${fc.value};`);

      const sc = sampleTrackAtTime(objTracks['stroke.color'], tMs, { type: 'color' });
      if (sc.active) decls.push(`stroke: ${sc.value};`);

      const sw = sampleTrackAtTime(objTracks['stroke.width'], tMs, { type: 'number', step: 0.5 });
      if (sw.active) decls.push(`stroke-width: ${sw.value}px;`);

      if (decls.length === 0) return null;
      return `  ${pct}% { ${decls.join(' ')} }`;
    }).filter(Boolean);

    if (frames.length === 0) return;

    const firstTrack = Object.values(objTracks)[0];
    const easing = formatCssTimingFunction(firstTrack?.keyframes?.[0]?.easing || 'easeInOut', firstTrack?.keyframes?.[0]?.bezier);
    const iter = clean.loop ? 'infinite' : '1';
    const dir = clean.pingPong ? 'alternate' : 'normal';
    const staticOriginDecl = !hasPivotAnim && (Math.abs(basePivotX - 0.5) > 0.001 || Math.abs(basePivotY - 0.5) > 0.001)
      ? `  transform-origin: ${(basePivotX * 100).toFixed(1)}% ${(basePivotY * 100).toFixed(1)}%;\n`
      : '';

    blocks.push(
      `/* ${obj.name || objId} */\n@keyframes ${kfName} {\n${frames.join('\n')}\n}\n.${kfName} {\n${staticOriginDecl}  animation: ${kfName} ${durSec}s ${easing} ${iter} ${dir} both;\n}`
    );
  });

  if (blocks.length === 0) {
    return '/* Adicione keyframes aos objetos para gerar o CSS @keyframes. */';
  }
  return blocks.join('\n\n');
}

export function exportAnimationToSmilSnippet(doc, artboard, anim) {
  const clean = normalizeArtboardAnimation(anim, artboard?.id);
  const durSec = (clean.durationMs / 1000).toFixed(2);
  const repeat = clean.loop ? 'indefinite' : '1';
  const lines = [];

  Object.entries(clean.tracks).forEach(([objId, objTracks]) => {
    const obj = doc?.objects?.[objId];
    if (!obj) return;
    lines.push(`<!-- ${obj.name || objId} (${objId}) -->`);

    const opTrack = objTracks.opacity;
    if (opTrack?.keyframes?.length >= 2) {
      const vals = opTrack.keyframes.map((k) => k.value).join(';');
      const times = opTrack.keyframes.map((k) => (k.timeMs / clean.durationMs).toFixed(3)).join(';');
      lines.push(`  <animate attributeName="opacity" dur="${durSec}s" repeatCount="${repeat}" values="${vals}" keyTimes="${times}" />`);
    }

    const fillTrack = objTracks['fill.color'];
    if (fillTrack?.keyframes?.length >= 2) {
      const vals = fillTrack.keyframes.map((k) => k.value).join(';');
      const times = fillTrack.keyframes.map((k) => (k.timeMs / clean.durationMs).toFixed(3)).join(';');
      lines.push(`  <animate attributeName="fill" dur="${durSec}s" repeatCount="${repeat}" values="${vals}" keyTimes="${times}" />`);
    }

    const rotTrack = objTracks['transform.rotation'];
    if (rotTrack?.keyframes?.length >= 2) {
      const cx = ((obj.transform?.width || 0) * (obj.transform?.pivotX ?? 0.5)).toFixed(1);
      const cy = ((obj.transform?.height || 0) * (obj.transform?.pivotY ?? 0.5)).toFixed(1);
      const vals = rotTrack.keyframes.map((k) => `${k.value} ${cx} ${cy}`).join(';');
      const times = rotTrack.keyframes.map((k) => (k.timeMs / clean.durationMs).toFixed(3)).join(';');
      lines.push(`  <animateTransform attributeName="transform" type="rotate" additive="sum" dur="${durSec}s" repeatCount="${repeat}" values="${vals}" keyTimes="${times}" />`);
    }

    const dTrack = objTracks.pathD;
    if (dTrack?.keyframes?.length >= 2) {
      const vals = dTrack.keyframes.map((k) => String(k.value ?? '').trim()).join(';');
      const times = dTrack.keyframes.map((k) => (k.timeMs / clean.durationMs).toFixed(3)).join(';');
      lines.push(`  <animate attributeName="d" dur="${durSec}s" repeatCount="${repeat}" values="${vals}" keyTimes="${times}" />`);
    }
  });

  if (lines.length === 0) {
    return '<!-- Nenhum track compatível com SMIL encontrado ainda. -->';
  }
  return lines.join('\n');
}
