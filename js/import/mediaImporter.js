import { createId } from '../core/id.js';
import { createDefaultFill, createDefaultStroke } from '../core/objectManager.js';

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Erro ao ler arquivo de mídia.'));
    reader.readAsDataURL(file);
  });
}

export async function importImageFile(file, artboardId, layerId, x, y) {
  const dataUrl = await fileToDataUrl(file);
  const dims = await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 400, h: img.naturalHeight || 300 });
    img.onerror = () => resolve({ w: 400, h: 300 });
    img.src = dataUrl;
  });

  const maxSide = 520;
  const scale = Math.min(1, maxSide / Math.max(dims.w, dims.h));
  const w = Math.round(dims.w * scale);
  const h = Math.round(dims.h * scale);

  return {
    id: createId('obj'),
    name: file.name.replace(/\.[^.]+$/, '') || 'Imagem',
    kind: 'image',
    src: dataUrl,
    naturalWidth: dims.w,
    naturalHeight: dims.h,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    artboardId,
    layerId,
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    transform: {
      x,
      y,
      width: w,
      height: h,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill('#000000', 'none'),
    stroke: createDefaultStroke('#000000', 0),
    effects: [],
  };
}

export async function importVideoFile(file, artboardId, layerId, x, y) {
  const dataUrl = await fileToDataUrl(file);
  const dims = await new Promise((resolve) => {
    const vid = document.createElement('video');
    vid.onloadedmetadata = () => resolve({ w: vid.videoWidth || 480, h: vid.videoHeight || 270 });
    vid.onerror = () => resolve({ w: 480, h: 270 });
    vid.src = dataUrl;
  });

  const maxSide = 520;
  const scale = Math.min(1, maxSide / Math.max(dims.w, dims.h));
  return {
    id: createId('obj'),
    name: file.name.replace(/\.[^.]+$/, '') || 'Vídeo',
    kind: 'video',
    src: dataUrl,
    naturalWidth: dims.w,
    naturalHeight: dims.h,
    playing: true,
    muted: true,
    loop: true,
    artboardId,
    layerId,
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    transform: {
      x,
      y,
      width: Math.round(dims.w * scale),
      height: Math.round(dims.h * scale),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill('#000000', 'none'),
    stroke: createDefaultStroke('#000000', 0),
    effects: [],
  };
}
