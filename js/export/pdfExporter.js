import { getResolvedSubpaths, shapeToAnchors } from '../geometry/pathParser.js';
import { layoutTextBox } from '../typography/textRenderer.js';
import { decodeBlobToCanvasSource } from '../platform/WebViewCompatibility.js';
import { exportArtboardToPngBlob } from './pngExporter.js';

function hexToRgbNorm(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return [isNaN(r) ? 0.5 : r, isNaN(g) ? 0.5 : g, isNaN(b) ? 0.5 : b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return [isNaN(r) ? 0.5 : r, isNaN(g) ? 0.5 : g, isNaN(b) ? 0.5 : b];
  }
  return [0.5, 0.5, 0.5];
}

function escapePdfText(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function isPureVectorCompatible(obj) {
  if ((obj.effects || []).some((e) => e.visible)) return false;
  if (obj.blendMode && obj.blendMode !== 'normal') return false;
  if (obj.hasClipMask || obj.hasOpacityMask) return false;
  if ((obj.opacity ?? 1) < 1) return false;
  if (obj.fill?.type === 'linear' || obj.fill?.type === 'radial' || obj.fill?.type === 'pattern') return false;
  if (obj.kind === 'image' || obj.kind === 'video' || obj.kind === 'symbolInstance' || obj.kind === 'smartObject') return false;
  if (obj.kind === 'text') {
    const t = obj.text || {};
    if (t.fillMode === 'gradient' || t.shadowEnabled || t.arcAmount !== 0 || t.textPathId) return false;
    if ((t.runs && t.runs.length > 1) || t.backgroundColor || t.underline || t.strikethrough) return false;
    if ((t.scaleX && t.scaleX !== 100) || (t.scaleY && t.scaleY !== 100) || (t.strokeWidth || 0) > 0) return false;
    if (/[^\x20-\x7E]/.test(t.content || '')) return false;
  }
  return true;
}

function anchorsToPdfOps(anchors, closed, ox, oy, artH) {
  if (!anchors || anchors.length === 0) return '';
  const py = (y) => artH - (oy + y);
  const px = (x) => ox + x;
  const ops = [`${px(anchors[0].x).toFixed(2)} ${py(anchors[0].y).toFixed(2)} m`];
  const segCount = closed ? anchors.length : anchors.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    if (!a.outHandle && !b.inHandle) {
      ops.push(`${px(b.x).toFixed(2)} ${py(b.y).toFixed(2)} l`);
    } else {
      const c1 = a.outHandle || a;
      const c2 = b.inHandle || b;
      ops.push(`${px(c1.x).toFixed(2)} ${py(c1.y).toFixed(2)} ${px(c2.x).toFixed(2)} ${py(c2.y).toFixed(2)} ${px(b.x).toFixed(2)} ${py(b.y).toFixed(2)} c`);
    }
  }
  if (closed) ops.push('h');
  return ops.join('\n');
}

export async function exportArtboardsToPdfBlob(doc, artboards, options = {}) {
  const pdfObjects = [];
  const addObj = (body) => {
    pdfObjects.push(body);
    return pdfObjects.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds = [];

  for (const art of artboards) {
    const w = art.width;
    const h = art.height;
    const streamCmds = [];
    const xObjectRefs = [];

    if (!options.transparent) {
      const [r, g, b] = hexToRgbNorm(options.customBackground ?? art.background);
      streamCmds.push(`q ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 0 0 ${w} ${h} re f Q`);
    }

    const artObjs = [];
    let hasLayerBlendOrOpacity = false;
    const layerMap = new Map((doc.layers || []).map((l) => [l.id, l]));
    const collectLayerObjs = (layer) => {
      if (!layer || !layer.visible || layer.exportable === false || layer.layerRole === 'template') return;
      if ((layer.blendMode && layer.blendMode !== 'normal') || (layer.opacity !== undefined && layer.opacity < 1)) {
        hasLayerBlendOrOpacity = true;
      }
      (layer.objectIds || []).forEach((oid) => {
        const o = doc.objects[oid];
        if (o && o.visible && o.exportable !== false && o.parentId === null) artObjs.push(o);
      });
      (layer.childLayerIds || []).forEach((cid) => collectLayerObjs(layerMap.get(cid)));
    };
    (doc.layers || [])
      .filter((l) => !l.parentLayerId && (l.scope === 'global' || l.artboardId === art.id))
      .forEach(collectLayerObjs);

    const hasIncompatible = hasLayerBlendOrOpacity || artObjs.some((o) => !isPureVectorCompatible(o));

    if (hasIncompatible) {
      const pngBlob = await exportArtboardToPngBlob(doc, art, {
        scale: 2,
        transparent: options.transparent,
        customBackground: options.customBackground,
      });
      const decoded = await decodeBlobToCanvasSource(pngBlob);
      try {
        const c = document.createElement('canvas');
        c.width = decoded.width;
        c.height = decoded.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(decoded.source, 0, 0);
        const jpegDataUrl = c.toDataURL('image/jpeg', 0.92);
        const binStr = atob(jpegDataUrl.split(',')[1]);
        const imgObjId = addObj(
          `<< /Type /XObject /Subtype /Image /Width ${decoded.width} /Height ${decoded.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${binStr.length} >>\nstream\n${binStr}\nendstream`
        );
        xObjectRefs.push(`/Im${art.id.slice(-4)} ${imgObjId} 0 R`);
        streamCmds.push(`q ${w} 0 0 ${h} 0 0 cm /Im${art.id.slice(-4)} Do Q`);
      } finally {
        decoded.close();
      }
    } else {
      const emitVector = (obj) => {
        if (!obj.visible) return;
        if (obj.kind === 'group') {
          obj.childIds.forEach((cid) => {
            const c = doc.objects[cid];
            if (c) emitVector(c);
          });
          return;
        }
        const ox = obj.transform.x - art.x;
        const oy = obj.transform.y - art.y;

        if (obj.kind === 'shape' || obj.kind === 'path') {
          const subs = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
          const pathOps = subs
            .map((sp) => anchorsToPdfOps(sp.anchors, sp.closed, ox, oy, h))
            .filter(Boolean)
            .join('\n');
          if (!pathOps) return;

          const [fr, fg, fb] = hexToRgbNorm(obj.fill.color);
          const [sr, sg, sb] = hexToRgbNorm(obj.stroke.color);
          const hasFill = obj.fill.type === 'solid';
          const hasStroke = obj.stroke.width > 0;

          streamCmds.push('q');
          if (hasFill) streamCmds.push(`${fr.toFixed(3)} ${fg.toFixed(3)} ${fb.toFixed(3)} rg`);
          if (hasStroke) {
            streamCmds.push(`${sr.toFixed(3)} ${sg.toFixed(3)} ${sb.toFixed(3)} RG`);
            streamCmds.push(`${obj.stroke.width.toFixed(2)} w`);
          }
          streamCmds.push(pathOps);
          if (hasFill && hasStroke) streamCmds.push('B');
          else if (hasFill) streamCmds.push('f');
          else if (hasStroke) streamCmds.push('S');
          else streamCmds.push('n');
          streamCmds.push('Q');
        } else if (obj.kind === 'text') {
          const { lines } = layoutTextBox(obj.text, obj.transform.width, obj.transform.height);
          const [tr, tg, tb] = hexToRgbNorm(obj.text.color);
          streamCmds.push('q');
          streamCmds.push(`${tr.toFixed(3)} ${tg.toFixed(3)} ${tb.toFixed(3)} rg`);
          lines.forEach((line) => {
            const lineTxt = line.segments.map((s) => s.text).join('');
            const pdfY = h - (oy + line.y);
            streamCmds.push(`BT /F1 ${obj.text.fontSize.toFixed(1)} Tf ${ox.toFixed(1)} ${pdfY.toFixed(1)} Td (${escapePdfText(lineTxt)}) Tj ET`);
          });
          streamCmds.push('Q');
        }
      };
      artObjs.forEach(emitVector);
    }

    const contentStr = streamCmds.join('\n');
    const contentId = addObj(`<< /Length ${contentStr.length} >>\nstream\n${contentStr}\nendstream`);
    const xObjDict = xObjectRefs.length > 0 ? `/XObject << ${xObjectRefs.join(' ')} >>` : '';
    const pageId = addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 ${fontId} 0 R >> ${xObjDict} >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  }

  pdfObjects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  pdfObjects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  let currentOffset = chunks[0].length;

  pdfObjects.forEach((body, idx) => {
    offsets.push(currentOffset);
    const entry = `${idx + 1} 0 obj\n${body}\nendobj\n`;
    chunks.push(entry);
    currentOffset += entry.length;
  });

  const xrefOffset = currentOffset;
  let xref = `xref\n0 ${pdfObjects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= pdfObjects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${pdfObjects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  chunks.push(xref, trailer);

  const full = chunks.join('');
  const bytes = new Uint8Array(full.length);
  for (let i = 0; i < full.length; i++) {
    bytes[i] = full.charCodeAt(i) & 0xff;
  }
  return new Blob([bytes], { type: 'application/pdf' });
}
