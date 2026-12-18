export const DIMENSION_PRESETS = [
  { id: 'portrait', label: 'Retrato 1080 × 1920', width: 1080, height: 1920, category: 'Social' },
  { id: 'landscape', label: 'Paisagem 1920 × 1080', width: 1920, height: 1080, category: 'Tela' },
  { id: 'square', label: 'Quadrado 1080 × 1080', width: 1080, height: 1080, category: 'Social' },
  { id: 'a4', label: 'A4 em 300 DPI', width: 2480, height: 3508, category: 'Impressão' },
  { id: '4k', label: '4K 3840 × 2160', width: 3840, height: 2160, category: 'Tela' },
  { id: 'web', label: 'Web 800 × 600', width: 800, height: 600, category: 'Web' },
];

export function resizeArtboardWithOptionalScale(doc, artboardId, newWidth, newHeight, scaleObjects) {
  const next = JSON.parse(JSON.stringify(doc));
  const art = next.artboards.find((a) => a.id === artboardId);
  if (!art) return next;

  const oldW = Math.max(1, art.width);
  const oldH = Math.max(1, art.height);
  const sx = newWidth / oldW;
  const sy = newHeight / oldH;
  const uniScale = Math.min(sx, sy);

  art.width = Math.max(32, Math.round(newWidth));
  art.height = Math.max(32, Math.round(newHeight));

  if (scaleObjects) {
    Object.values(next.objects).forEach((obj) => {
      if (obj.artboardId !== artboardId) return;
      const relX = obj.transform.x - art.x;
      const relY = obj.transform.y - art.y;
      obj.transform.x = art.x + relX * sx;
      obj.transform.y = art.y + relY * sy;
      obj.transform.width *= sx;
      obj.transform.height *= sy;

      if (obj.kind === 'path') {
        obj.anchors = obj.anchors.map((a) => ({
          ...a,
          x: a.x * sx,
          y: a.y * sy,
          inHandle: a.inHandle ? { x: a.inHandle.x * sx, y: a.inHandle.y * sy } : null,
          outHandle: a.outHandle ? { x: a.outHandle.x * sx, y: a.outHandle.y * sy } : null,
        }));
      } else if (obj.kind === 'text') {
        obj.text.fontSize = Math.max(6, Math.round(obj.text.fontSize * uniScale));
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
    });
  }
  next.updatedAt = Date.now();
  return next;
}
