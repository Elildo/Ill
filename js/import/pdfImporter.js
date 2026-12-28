import { inflateSync as fflateInflateSync, unzlibSync as fflateUnzlibSync } from 'fflate';
import { createId } from '../core/id.js';
import { createDefaultFill, createDefaultStroke, createPathObject, createTextObject } from '../core/objectManager.js';
import { normalizePathObjectWorld } from '../geometry/nodeEngine.js';

function rgbFloatToHex(r, g, b) {
  const toByte = (v) => Math.max(0, Math.min(255, Math.round((Number(v) || 0) * 255)));
  return `#${[toByte(r), toByte(g), toByte(b)].map((n) => n.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function grayFloatToHex(g) {
  return rgbFloatToHex(g, g, g);
}

function cmykFloatToHex(c, m, y, k) {
  const r = (1 - c) * (1 - k);
  const g = (1 - m) * (1 - k);
  const b = (1 - y) * (1 - k);
  return rgbFloatToHex(r, g, b);
}

function applyMat(m, x, y) {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function mulMat(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function finalizeSubpathToObject(subpaths, state, pageHeight) {
  if (!subpaths.length) return null;
  const flipY = (p) => ({ x: p.x, y: pageHeight - p.y });
  const mappedSubs = subpaths
    .filter((sp) => sp.anchors && sp.anchors.length >= 2)
    .map((sp) => ({
      id: createId('sub'),
      closed: Boolean(sp.closed),
      anchors: sp.anchors.map((a) => {
        const pt = flipY(a);
        return {
          id: createId('vtx'),
          x: pt.x,
          y: pt.y,
          inHandle: a.inHandle ? flipY(a.inHandle) : null,
          outHandle: a.outHandle ? flipY(a.outHandle) : null,
          type: a.inHandle || a.outHandle ? 'smooth' : 'corner',
        };
      }),
    }));

  if (mappedSubs.length === 0) return null;
  const first = mappedSubs[0];
  const base = createPathObject(first.anchors, first.closed, state.artboardId || 'ab_1', state.layerId || 'layer_1', 'Vetor PDF/EPS');
  base.fill = state.doFill ? { ...createDefaultFill('solid'), color: state.fillColor, opacity: 1 } : createDefaultFill('none');
  base.stroke = state.doStroke
    ? { ...createDefaultStroke(), color: state.strokeColor, width: Math.max(0.5, state.strokeWidth), opacity: 1 }
    : { ...createDefaultStroke(), width: 0 };
  if (mappedSubs.length > 1) base.subpaths = mappedSubs;
  return normalizePathObjectWorld(base);
}

/**
 * Parses PDF vector content stream operators (m, l, c, re, h, f, S, B, rg, RG, g, G, k, K, w, q, Q, cm, BT/ET/Tj).
 */
export function parsePdfContentStreamToObjects(streamText, pageHeight = 792) {
  const objects = [];
  const stateStack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let fillColor = '#000000';
  let strokeColor = '#000000';
  let strokeWidth = 1;
  let fontSize = 14;
  let textMatrix = [1, 0, 0, 1, 0, 0];

  let currentSubs = [];
  let curAnchors = [];
  let curClosed = false;

  const flushSub = () => {
    if (curAnchors.length >= 2) {
      currentSubs.push({ closed: curClosed, anchors: curAnchors });
    }
    curAnchors = [];
    curClosed = false;
  };

  // Extract string tokens (...) and normal whitespace-delimited tokens
  const tokenRegex = /\((?:\\.|[^\\)])*\)|\[[^\]]*\]|[^\s]+/g;
  const tokens = String(streamText || '').match(tokenRegex) || [];
  const args = [];

  for (const tok of tokens) {
    if (tok === 'q') {
      stateStack.push({ ctm: ctm.slice(), fillColor, strokeColor, strokeWidth, fontSize });
      args.length = 0;
    } else if (tok === 'Q') {
      const prev = stateStack.pop();
      if (prev) ({ ctm, fillColor, strokeColor, strokeWidth, fontSize } = prev);
      args.length = 0;
    } else if (tok === 'cm' && args.length >= 6) {
      const m = args.slice(-6).map(Number);
      if (m.every(Number.isFinite)) ctm = mulMat(ctm, m);
      args.length = 0;
    } else if (tok === 'rg' && args.length >= 3) {
      fillColor = rgbFloatToHex(args[args.length - 3], args[args.length - 2], args[args.length - 1]);
      args.length = 0;
    } else if (tok === 'RG' && args.length >= 3) {
      strokeColor = rgbFloatToHex(args[args.length - 3], args[args.length - 2], args[args.length - 1]);
      args.length = 0;
    } else if (tok === 'g' && args.length >= 1) {
      fillColor = grayFloatToHex(args[args.length - 1]);
      args.length = 0;
    } else if (tok === 'G' && args.length >= 1) {
      strokeColor = grayFloatToHex(args[args.length - 1]);
      args.length = 0;
    } else if (tok === 'k' && args.length >= 4) {
      fillColor = cmykFloatToHex(...args.slice(-4).map(Number));
      args.length = 0;
    } else if (tok === 'K' && args.length >= 4) {
      strokeColor = cmykFloatToHex(...args.slice(-4).map(Number));
      args.length = 0;
    } else if (tok === 'w' && args.length >= 1) {
      strokeWidth = Math.max(0.25, Number(args[args.length - 1]) || 1);
      args.length = 0;
    } else if (tok === 'm' && args.length >= 2) {
      flushSub();
      const pt = applyMat(ctm, Number(args[args.length - 2]), Number(args[args.length - 1]));
      curAnchors.push({ x: pt.x, y: pt.y, inHandle: null, outHandle: null });
      args.length = 0;
    } else if (tok === 'l' && args.length >= 2) {
      const pt = applyMat(ctm, Number(args[args.length - 2]), Number(args[args.length - 1]));
      curAnchors.push({ x: pt.x, y: pt.y, inHandle: null, outHandle: null });
      args.length = 0;
    } else if (tok === 'c' && args.length >= 6) {
      const [x1, y1, x2, y2, x3, y3] = args.slice(-6).map(Number);
      const p1 = applyMat(ctm, x1, y1);
      const p2 = applyMat(ctm, x2, y2);
      const p3 = applyMat(ctm, x3, y3);
      if (curAnchors.length > 0) curAnchors[curAnchors.length - 1].outHandle = p1;
      curAnchors.push({ x: p3.x, y: p3.y, inHandle: p2, outHandle: null });
      args.length = 0;
    } else if (tok === 're' && args.length >= 4) {
      flushSub();
      const [x, y, w, h] = args.slice(-4).map(Number);
      const pts = [
        applyMat(ctm, x, y),
        applyMat(ctm, x + w, y),
        applyMat(ctm, x + w, y + h),
        applyMat(ctm, x, y + h),
      ];
      curAnchors = pts.map((p) => ({ x: p.x, y: p.y, inHandle: null, outHandle: null }));
      curClosed = true;
      flushSub();
      args.length = 0;
    } else if (tok === 'h') {
      curClosed = true;
      flushSub();
      args.length = 0;
    } else if (['f', 'F', 'f*', 'S', 's', 'B', 'B*', 'b', 'b*', 'n'].includes(tok)) {
      if (['s', 'b', 'b*'].includes(tok)) curClosed = true;
      flushSub();
      if (tok !== 'n' && currentSubs.length > 0) {
        const doFill = ['f', 'F', 'f*', 'B', 'B*', 'b', 'b*'].includes(tok);
        const doStroke = ['S', 's', 'B', 'B*', 'b', 'b*'].includes(tok);
        const built = finalizeSubpathToObject(currentSubs, { doFill, doStroke, fillColor, strokeColor, strokeWidth }, pageHeight);
        if (built) objects.push(built);
      }
      currentSubs = [];
      args.length = 0;
    } else if (tok === 'BT') {
      textMatrix = [1, 0, 0, 1, 0, 0];
      args.length = 0;
    } else if (tok === 'Tf' && args.length >= 1) {
      fontSize = Math.max(4, Number(args[args.length - 1]) || 14);
      args.length = 0;
    } else if (tok === 'Td' && args.length >= 2) {
      const tx = Number(args[args.length - 2]) || 0;
      const ty = Number(args[args.length - 1]) || 0;
      textMatrix = mulMat(textMatrix, [1, 0, 0, 1, tx, ty]);
      args.length = 0;
    } else if (tok === 'Tm' && args.length >= 6) {
      textMatrix = args.slice(-6).map(Number);
      args.length = 0;
    } else if (tok === 'Tj' && args.length >= 1) {
      const raw = args[args.length - 1];
      if (raw && raw.startsWith('(') && raw.endsWith(')')) {
        const text = raw.slice(1, -1).replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\');
        if (text.trim()) {
          const p = applyMat(ctm, textMatrix[4], textMatrix[5]);
          const tObj = createTextObject(
            'ab_1',
            'layer_1',
            p.x,
            Math.max(0, pageHeight - p.y - fontSize),
            text,
            Math.max(40, text.length * fontSize * 0.65),
            Math.max(24, fontSize * 1.4)
          );
          tObj.text.fontSize = fontSize;
          tObj.text.color = fillColor;
          objects.push(tObj);
        }
      }
      args.length = 0;
    } else {
      args.push(tok);
    }
  }

  return objects;
}

/**
 * Parses PostScript EPS vector operators (moveto, lineto, curveto, closepath, fill, stroke, setrgbcolor, setlinewidth).
 */
export function parseEpsToObjects(epsText) {
  const txt = String(epsText || '');
  const bboxMatch = txt.match(/%%BoundingBox:\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/);
  const pageHeight = bboxMatch ? Math.max(100, Number(bboxMatch[4]) - Number(bboxMatch[2])) : 600;
  const normalized = txt
    .replace(/\bmoveto\b/g, 'm')
    .replace(/\blineto\b/g, 'l')
    .replace(/\bcurveto\b/g, 'c')
    .replace(/\bclosepath\b/g, 'h')
    .replace(/\bstroke\b/g, 'S')
    .replace(/\bfill\b/g, 'f')
    .replace(/\bsetrgbcolor\b/g, 'rg')
    .replace(/\bsetgray\b/g, 'g')
    .replace(/\bsetlinewidth\b/g, 'w')
    .replace(/\bgsave\b/g, 'q')
    .replace(/\bgrestore\b/g, 'Q')
    .replace(/^%.*$/gm, '');
  return parsePdfContentStreamToObjects(normalized, pageHeight);
}

async function tryInflateStream(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate');
      const writer = ds.writable.getWriter();
      writer.write(u8);
      writer.close();
      const out = await new Response(ds.readable).arrayBuffer();
      return new TextDecoder('latin1').decode(out);
    } catch {
      /* Fall back to fflate below */
    }
  }
  try {
    return new TextDecoder('latin1').decode(fflateUnzlibSync(u8));
  } catch {
    try {
      return new TextDecoder('latin1').decode(fflateInflateSync(u8));
    } catch {
      return null;
    }
  }
}

/**
 * Imports vector objects from a PDF or EPS ArrayBuffer/string without rasterizing.
 */
export async function importPdfOrEpsBuffer(buffer, fileName = 'arquivo.pdf') {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.eps') || lower.endsWith('.ps')) {
    const text = typeof buffer === 'string' ? buffer : new TextDecoder('latin1').decode(buffer);
    const objects = parseEpsToObjects(text);
    return {
      ok: objects.length > 0,
      format: 'eps',
      objects,
      message: objects.length > 0 ? `${objects.length} objeto(s) vetorial(is) importado(s) do EPS.` : 'Nenhum caminho vetorial encontrado no EPS.',
    };
  }

  const bytes = buffer instanceof Uint8Array
    ? buffer
    : buffer instanceof ArrayBuffer
    ? new Uint8Array(buffer)
    : new TextEncoder().encode(String(buffer || ''));

  const rawText = new TextDecoder('latin1').decode(bytes);
  const mediaMatch = rawText.match(/\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/);
  const pageHeight = mediaMatch ? Math.max(100, Number(mediaMatch[4]) - Number(mediaMatch[2])) : 792;

  const objects = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(rawText)) !== null) {
    const startIdx = match.index + match[0].indexOf(match[1]);
    const contentRaw = match[1];
    // Look backward for /FlateDecode
    const headerSlice = rawText.slice(Math.max(0, match.index - 220), match.index);
    let streamText = contentRaw;
    if (/\/FlateDecode/.test(headerSlice)) {
      const subBytes = bytes.slice(startIdx, startIdx + contentRaw.length);
      try {
        const inflated = await tryInflateStream(subBytes);
        if (inflated) streamText = inflated;
      } catch {
        continue;
      }
    }
    const parsed = parsePdfContentStreamToObjects(streamText, pageHeight);
    objects.push(...parsed);
  }

  // Fallback: if PDF had inline operators without stream wrapper
  if (objects.length === 0) {
    const parsedDirect = parsePdfContentStreamToObjects(rawText, pageHeight);
    objects.push(...parsedDirect);
  }

  return {
    ok: objects.length > 0,
    format: 'pdf',
    pageHeight,
    objects,
    message: objects.length > 0
      ? `${objects.length} vetor(es)/texto(s) extraído(s) do PDF.`
      : 'Não foi possível extrair vetores deste PDF (verifique se não é um PDF apenas rasterizado).',
  };
}
