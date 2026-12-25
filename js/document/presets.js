export const DIMENSION_PRESETS = [
  // Social
  { id: 'portrait', label: 'Story / Reels (1080 × 1920)', shortLabel: '1080×1920', width: 1080, height: 1920, category: 'Social' },
  { id: 'square', label: 'Post Quadrado (1080 × 1080)', shortLabel: '1080×1080', width: 1080, height: 1080, category: 'Social' },
  { id: 'ig-portrait', label: 'Post Retrato (1080 × 1350)', shortLabel: '1080×1350', width: 1080, height: 1350, category: 'Social' },
  { id: 'social-banner', label: 'Banner / Capa (1500 × 500)', shortLabel: '1500×500', width: 1500, height: 500, category: 'Social' },
  { id: 'yt-thumb', label: 'Miniatura Vídeo (1280 × 720)', shortLabel: '1280×720', width: 1280, height: 720, category: 'Social' },
  // Tela & Apresentação
  { id: 'landscape', label: 'Full HD (1920 × 1080)', shortLabel: '1920×1080', width: 1920, height: 1080, category: 'Tela' },
  { id: '4k', label: '4K UHD (3840 × 2160)', shortLabel: '3840×2160', width: 3840, height: 2160, category: 'Tela' },
  { id: 'desktop-1440', label: 'Desktop (1440 × 900)', shortLabel: '1440×900', width: 1440, height: 900, category: 'Tela' },
  { id: 'mobile-390', label: 'Celular (390 × 844)', shortLabel: '390×844', width: 390, height: 844, category: 'Dispositivos' },
  { id: 'tablet-768', label: 'Tablet (768 × 1024)', shortLabel: '768×1024', width: 768, height: 1024, category: 'Dispositivos' },
  // Web & Ícones
  { id: 'web', label: 'Web Clássico (800 × 600)', shortLabel: '800×600', width: 800, height: 600, category: 'Web' },
  { id: 'icon-512', label: 'Ícone App (512 × 512)', shortLabel: '512×512', width: 512, height: 512, category: 'Ícones' },
  { id: 'icon-1024', label: 'Ícone HD (1024 × 1024)', shortLabel: '1024×1024', width: 1024, height: 1024, category: 'Ícones' },
  // Impressão (300 DPI)
  { id: 'a4', label: 'A4 300 DPI (2480 × 3508)', shortLabel: 'A4', width: 2480, height: 3508, category: 'Impressão' },
  { id: 'a5', label: 'A5 300 DPI (1748 × 2480)', shortLabel: 'A5', width: 1748, height: 2480, category: 'Impressão' },
  { id: 'card', label: 'Cartão Visita (1050 × 600)', shortLabel: 'Cartão', width: 1050, height: 600, category: 'Impressão' },
];

export function resizeArtboardWithOptionalScale(doc, artboardId, newWidth, newHeight, scaleObjects) {
  const next = JSON.parse(JSON.stringify(doc));
  const art = next.artboards.find((a) => a.id === artboardId);
  if (!art) return next;

  const oldX = art.x;
  const oldY = art.y;
  const oldW = Math.max(1, art.width);
  const oldH = Math.max(1, art.height);
  const targetW = Math.max(32, Math.round(newWidth));
  const targetH = Math.max(32, Math.round(newHeight));
  const sx = targetW / oldW;
  const sy = targetH / oldH;
  const uniScale = Math.min(sx, sy);

  art.width = targetW;
  art.height = targetH;

  if (scaleObjects) {
    scaleArtboardObjectsForRectChange(next, artboardId, { x: oldX, y: oldY, width: oldW, height: oldH }, { x: art.x, y: art.y, width: targetW, height: targetH }, sx, sy, uniScale);
  }
  next.updatedAt = Date.now();
  return next;
}

export function scaleObjectGeometry(obj, oldRect, newRect, sx, sy, uniScale) {
  if (!obj?.transform) return;
  const relX = obj.transform.x - oldRect.x;
  const relY = obj.transform.y - oldRect.y;
  obj.transform.x = newRect.x + relX * sx;
  obj.transform.y = newRect.y + relY * sy;
  obj.transform.width = Math.max(0.5, obj.transform.width * sx);
  obj.transform.height = Math.max(0.5, obj.transform.height * sy);

  if (obj.kind === 'path' && Array.isArray(obj.anchors)) {
    obj.anchors = obj.anchors.map((a) => ({
      ...a,
      x: a.x * sx,
      y: a.y * sy,
      inHandle: a.inHandle ? { x: a.inHandle.x * sx, y: a.inHandle.y * sy } : null,
      outHandle: a.outHandle ? { x: a.outHandle.x * sx, y: a.outHandle.y * sy } : null,
    }));
    if (Array.isArray(obj.subpaths)) {
      obj.subpaths = obj.subpaths.map((sp) => ({
        ...sp,
        anchors: (sp.anchors || []).map((a) => ({
          ...a,
          x: a.x * sx,
          y: a.y * sy,
          inHandle: a.inHandle ? { x: a.inHandle.x * sx, y: a.inHandle.y * sy } : null,
          outHandle: a.outHandle ? { x: a.outHandle.x * sx, y: a.outHandle.y * sy } : null,
        })),
      }));
    }
  } else if (obj.kind === 'text' && obj.text) {
    obj.text.fontSize = Math.max(4, Math.round((obj.text.fontSize || 16) * uniScale * 100) / 100);
    if (Array.isArray(obj.text.runs)) {
      obj.text.runs = obj.text.runs.map((r) =>
        r && typeof r.fontSize === 'number'
          ? { ...r, fontSize: Math.max(4, Math.round(r.fontSize * uniScale * 100) / 100) }
          : r
      );
    }
  }
  if (obj.stroke?.scaleMode === 'scale' && (obj.stroke.width || 0) > 0) {
    obj.stroke.width = Math.max(0.1, Math.round(obj.stroke.width * uniScale * 100) / 100);
    if (Array.isArray(obj.stroke.dashArray)) {
      obj.stroke.dashArray = obj.stroke.dashArray.map((v) => Math.max(0, Math.round(v * uniScale * 100) / 100));
    }
    if (typeof obj.stroke.dashOffset === 'number' && obj.stroke.dashOffset !== 0) {
      obj.stroke.dashOffset = Math.round(obj.stroke.dashOffset * uniScale * 100) / 100;
    }
  }
}

export function scaleArtboardObjectsForRectChange(doc, artboardId, oldRect, newRect, sx, sy, uniScale) {
  Object.values(doc.objects || {}).forEach((obj) => {
    if (!obj || obj.artboardId !== artboardId) return;
    scaleObjectGeometry(obj, oldRect, newRect, sx, sy, uniScale);
  });
}
