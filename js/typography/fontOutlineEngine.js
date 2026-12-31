import { createId } from '../core/id.js';

/**
 * Pure Vanilla JS SFNT (TTF / OTF / CFF / WOFF1) Font Binary Parser & Glyph Outline Extractor.
 * Zero external libraries. Uses native DataView + DecompressionStream('deflate') (with Node zlib fallback).
 */

const parsedFontCache = new Map(); // cacheKey -> { font, error, ... }
const rawBufferCache = new Map(); // cacheKey -> ArrayBuffer
const customFontRegistry = new Map(); // familyLower -> [{ weight, style, font }]

const FONT_SOURCE_URLS = {
  'plus jakarta sans': {
    300: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-300-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-300-italic.woff'] },
    400: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-400-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-400-italic.woff'] },
    500: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-500-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-500-italic.woff'] },
    600: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-600-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-600-italic.woff'] },
    700: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-700-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-700-italic.woff'] },
    800: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-800-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-all-800-italic.woff'] },
  },
  'dm sans': {
    400: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/dm-sans/files/dm-sans-all-400-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/dm-sans/files/dm-sans-all-400-italic.woff'] },
    500: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/dm-sans/files/dm-sans-all-500-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/dm-sans/files/dm-sans-all-500-italic.woff'] },
    700: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/dm-sans/files/dm-sans-all-700-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/dm-sans/files/dm-sans-all-700-italic.woff'] },
  },
  'outfit': {
    300: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/outfit/files/outfit-all-300-normal.woff'] },
    400: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/outfit/files/outfit-all-400-normal.woff'] },
    500: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/outfit/files/outfit-all-500-normal.woff'] },
    600: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/outfit/files/outfit-all-600-normal.woff'] },
    700: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/outfit/files/outfit-all-700-normal.woff'] },
    800: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/outfit/files/outfit-all-800-normal.woff'] },
  },
  'bricolage grotesque': {
    300: {
      normal: [
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-300-normal.woff',
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-ext-300-normal.woff',
      ],
    },
    400: {
      normal: [
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-400-normal.woff',
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-ext-400-normal.woff',
      ],
    },
    500: {
      normal: [
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-500-normal.woff',
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-ext-500-normal.woff',
      ],
    },
    600: {
      normal: [
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-600-normal.woff',
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-ext-600-normal.woff',
      ],
    },
    700: {
      normal: [
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-700-normal.woff',
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-ext-700-normal.woff',
      ],
    },
    800: {
      normal: [
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-800-normal.woff',
        'https://cdn.jsdelivr.net/npm/@fontsource/bricolage-grotesque@5.2.5/files/bricolage-grotesque-latin-ext-800-normal.woff',
      ],
    },
  },
  'playfair display': {
    400: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-400-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-400-italic.woff'] },
    500: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-500-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-500-italic.woff'] },
    600: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-600-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-600-italic.woff'] },
    700: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-700-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-700-italic.woff'] },
    800: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-800-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/playfair-display/files/playfair-display-all-800-italic.woff'] },
  },
  'cormorant garamond': {
    300: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-300-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-300-italic.woff'] },
    400: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-400-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-400-italic.woff'] },
    500: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-500-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-500-italic.woff'] },
    600: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-600-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-600-italic.woff'] },
    700: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-700-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond/files/cormorant-garamond-all-700-italic.woff'] },
  },
  'jetbrains mono': {
    300: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-300-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-300-italic.woff'] },
    400: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-400-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-400-italic.woff'] },
    500: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-500-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-500-italic.woff'] },
    600: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-600-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-600-italic.woff'] },
    700: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-700-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-700-italic.woff'] },
    800: { normal: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-800-normal.woff'], italic: ['https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono/files/jetbrains-mono-all-800-italic.woff'] },
  },
};

function readTag(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

async function inflateDeflateBytes(compressedBytes) {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  if (typeof process !== 'undefined' && process.versions?.node) {
    const { inflateSync } = await import('zlib');
    return new Uint8Array(inflateSync(compressedBytes));
  }
  throw new Error('Descompressão WOFF (deflate) indisponível neste navegador.');
}

async function extractTablesFromFontBuffer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 12) throw new Error('Arquivo de fonte inválido ou truncado.');

  const magic = view.getUint32(0, false);
  const tag0 = readTag(view, 0);

  if (tag0 === 'wOF2') {
    throw new Error('Formato WOFF2 detectado; forneça TTF, OTF ou WOFF1.');
  }

  // WOFF1 container
  if (tag0 === 'wOFF') {
    const flavor = view.getUint32(4, false);
    const numTables = view.getUint16(12, false);
    const tables = {};
    let pos = 44;
    for (let i = 0; i < numTables; i++) {
      const tag = readTag(view, pos);
      const offset = view.getUint32(pos + 4, false);
      const compLength = view.getUint32(pos + 8, false);
      const origLength = view.getUint32(pos + 12, false);
      pos += 20;
      const slice = bytes.subarray(offset, offset + compLength);
      let tableBytes;
      if (compLength < origLength) {
        tableBytes = await inflateDeflateBytes(slice);
      } else {
        tableBytes = slice.slice();
      }
      tables[tag] = new DataView(tableBytes.buffer, tableBytes.byteOffset, tableBytes.byteLength);
    }
    return { flavor, tables, format: flavor === 0x4F54544F ? 'otf-cff' : 'ttf' };
  }

  // TrueType Collection (TTC) -> take first font header
  let sfntOffset = 0;
  if (tag0 === 'ttcf') {
    sfntOffset = view.getUint32(12, false);
  }

  const sfntTag = readTag(view, sfntOffset);
  const sfntMagic = view.getUint32(sfntOffset, false);
  if (
    sfntMagic !== 0x00010000 &&
    sfntTag !== 'OTTO' &&
    sfntTag !== 'true' &&
    sfntTag !== 'typ1'
  ) {
    throw new Error(`Cabeçalho SFNT não suportado (${sfntTag}).`);
  }

  const numTables = view.getUint16(sfntOffset + 4, false);
  const tables = {};
  let rec = sfntOffset + 12;
  for (let i = 0; i < numTables; i++) {
    const tag = readTag(view, rec);
    const offset = view.getUint32(rec + 8, false);
    const length = view.getUint32(rec + 12, false);
    rec += 16;
    if (offset + length <= bytes.byteLength) {
      tables[tag] = new DataView(bytes.buffer, bytes.byteOffset + offset, length);
    }
  }
  return { flavor: sfntMagic, tables, format: sfntTag === 'OTTO' ? 'otf-cff' : 'ttf' };
}

function parseCmapTable(cmapView) {
  const numTables = cmapView.getUint16(2, false);
  const subtables = [];
  for (let i = 0; i < numTables; i++) {
    const p = 4 + i * 8;
    const platformId = cmapView.getUint16(p, false);
    const encodingId = cmapView.getUint16(p + 2, false);
    const offset = cmapView.getUint32(p + 4, false);
    const format = cmapView.getUint16(offset, false);
    subtables.push({ platformId, encodingId, offset, format });
  }

  // Prefer Format 12 Unicode (3/10 or 0/4), then Format 4 Unicode (3/1 or 0/*), then Format 6 / 0
  const ranked = [...subtables].sort((a, b) => {
    const score = (s) => {
      if (s.format === 12 && (s.platformId === 3 || s.platformId === 0)) return 100;
      if (s.format === 4 && s.platformId === 3 && s.encodingId === 1) return 90;
      if (s.format === 4 && s.platformId === 0) return 85;
      if (s.format === 4) return 70;
      if (s.format === 6) return 40;
      if (s.format === 0) return 20;
      return 0;
    };
    return score(b) - score(a);
  });

  const codeToGlyph = new Map();

  for (const sub of ranked) {
    if (sub.format === 12) {
      const nGroups = cmapView.getUint32(sub.offset + 12, false);
      let pos = sub.offset + 16;
      for (let g = 0; g < nGroups; g++) {
        const startCode = cmapView.getUint32(pos, false);
        const endCode = cmapView.getUint32(pos + 4, false);
        const startGlyphId = cmapView.getUint32(pos + 8, false);
        pos += 12;
        const limit = Math.min(endCode, startCode + 0x20000);
        for (let cp = startCode; cp <= limit; cp++) {
          if (!codeToGlyph.has(cp)) {
            codeToGlyph.set(cp, startGlyphId + (cp - startCode));
          }
        }
      }
      if (codeToGlyph.size > 0) break;
    } else if (sub.format === 4) {
      const segCount = cmapView.getUint16(sub.offset + 6, false) / 2;
      const endCodeOff = sub.offset + 14;
      const startCodeOff = endCodeOff + segCount * 2 + 2;
      const idDeltaOff = startCodeOff + segCount * 2;
      const idRangeOffsetOff = idDeltaOff + segCount * 2;

      for (let i = 0; i < segCount; i++) {
        const endCode = cmapView.getUint16(endCodeOff + i * 2, false);
        const startCode = cmapView.getUint16(startCodeOff + i * 2, false);
        const idDelta = cmapView.getInt16(idDeltaOff + i * 2, false);
        const idRangeOffset = cmapView.getUint16(idRangeOffsetOff + i * 2, false);
        if (startCode === 0xffff) continue;

        for (let cp = startCode; cp <= endCode; cp++) {
          let gid = 0;
          if (idRangeOffset === 0) {
            gid = (cp + idDelta) & 0xffff;
          } else {
            const addr = idRangeOffsetOff + i * 2 + idRangeOffset + (cp - startCode) * 2;
            if (addr + 2 <= cmapView.byteLength) {
              const raw = cmapView.getUint16(addr, false);
              gid = raw !== 0 ? (raw + idDelta) & 0xffff : 0;
            }
          }
          if (gid !== 0 && !codeToGlyph.has(cp)) {
            codeToGlyph.set(cp, gid);
          }
        }
      }
      if (codeToGlyph.size > 0) break;
    } else if (sub.format === 6) {
      const firstCode = cmapView.getUint16(sub.offset + 6, false);
      const entryCount = cmapView.getUint16(sub.offset + 8, false);
      for (let i = 0; i < entryCount; i++) {
        const gid = cmapView.getUint16(sub.offset + 10 + i * 2, false);
        if (gid !== 0 && !codeToGlyph.has(firstCode + i)) codeToGlyph.set(firstCode + i, gid);
      }
    } else if (sub.format === 0) {
      for (let cp = 0; cp < 256; cp++) {
        const gid = cmapView.getUint8(sub.offset + 6 + cp);
        if (gid !== 0 && !codeToGlyph.has(cp)) codeToGlyph.set(cp, gid);
      }
    }
  }

  return codeToGlyph;
}

function getF2Dot14(view, off) {
  return view.getInt16(off, false) / 16384;
}

/**
 * Converts a TrueType contour (list of { x, y, onCurve }) into IllustraApp cubic Bézier anchors.
 * Font coordinates are Y-up (flipped later during glyph placement).
 */
function ttContourToCubicAnchors(pts) {
  if (!pts || pts.length < 2) return null;

  // Normalize contour so index 0 is guaranteed to be on-curve
  const expanded = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    expanded.push(curr);
    if (!curr.onCurve && !next.onCurve) {
      expanded.push({
        x: (curr.x + next.x) / 2,
        y: (curr.y + next.y) / 2,
        onCurve: true,
      });
    }
  }

  // Rotate so first element is on-curve
  let firstOn = expanded.findIndex((p) => p.onCurve);
  if (firstOn < 0) {
    // All off-curve points (rare); synthesize midpoints
    const startPt = {
      x: (expanded[0].x + expanded[expanded.length - 1].x) / 2,
      y: (expanded[0].y + expanded[expanded.length - 1].y) / 2,
      onCurve: true,
    };
    expanded.unshift(startPt);
    firstOn = 0;
  }

  const ordered = expanded.slice(firstOn).concat(expanded.slice(0, firstOn));
  const anchors = [];
  const pushAnchor = (x, y, inH = null, outH = null, type = 'corner') => {
    anchors.push({
      id: createId('vtx'),
      x,
      y,
      inHandle: inH,
      outHandle: outH,
      type,
    });
  };

  pushAnchor(ordered[0].x, ordered[0].y, null, null, 'corner');

  let i = 1;
  while (i < ordered.length) {
    const curr = ordered[i];
    if (curr.onCurve) {
      // Straight segment from prev anchor -> curr
      pushAnchor(curr.x, curr.y, null, null, 'corner');
      i += 1;
    } else {
      // Quadratic Bézier with off-curve control point `curr` to next on-curve point (or ordered[0])
      const prevA = anchors[anchors.length - 1];
      const nextOn = i + 1 < ordered.length ? ordered[i + 1] : ordered[0];
      const c1 = {
        x: prevA.x + (2 / 3) * (curr.x - prevA.x),
        y: prevA.y + (2 / 3) * (curr.y - prevA.y),
      };
      const c2 = {
        x: nextOn.x + (2 / 3) * (curr.x - nextOn.x),
        y: nextOn.y + (2 / 3) * (curr.y - nextOn.y),
      };
      prevA.outHandle = c1;
      if (i + 1 < ordered.length) {
        pushAnchor(nextOn.x, nextOn.y, c2, null, 'smooth');
      } else {
        // Closing segment back to anchors[0]
        anchors[0].inHandle = c2;
      }
      i += 2;
    }
  }

  // Collapse duplicate closing vertex if last == first
  if (anchors.length > 2) {
    const first = anchors[0];
    const last = anchors[anchors.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-4) {
      if (last.inHandle && !first.inHandle) first.inHandle = last.inHandle;
      anchors.pop();
    }
  }

  if (anchors.length < 2) return null;
  return { id: createId('sub'), closed: true, anchors };
}

function getGlyfOffsetPair(locaView, indexToLocFormat, glyphId) {
  if (indexToLocFormat === 0) {
    const o1 = locaView.getUint16(glyphId * 2, false) * 2;
    const o2 = locaView.getUint16((glyphId + 1) * 2, false) * 2;
    return [o1, o2];
  }
  const o1 = locaView.getUint32(glyphId * 4, false);
  const o2 = locaView.getUint32((glyphId + 1) * 4, false);
  return [o1, o2];
}

function extractGlyfRawContours(tables, indexToLocFormat, numGlyphs, glyphId, depth = 0) {
  if (depth > 8 || glyphId < 0 || glyphId >= numGlyphs) return [];
  const locaView = tables.loca;
  const glyfView = tables.glyf;
  if (!locaView || !glyfView) return [];

  const [startOff, endOff] = getGlyfOffsetPair(locaView, indexToLocFormat, glyphId);
  if (endOff <= startOff || endOff > glyfView.byteLength) return [];

  const numContours = glyfView.getInt16(startOff, false);
  let pos = startOff + 10;

  if (numContours >= 0) {
    if (numContours === 0) return [];
    const endPts = [];
    for (let i = 0; i < numContours; i++) {
      endPts.push(glyfView.getUint16(pos, false));
      pos += 2;
    }
    const totalPts = endPts[endPts.length - 1] + 1;
    const instrLen = glyfView.getUint16(pos, false);
    pos += 2 + instrLen;

    const flags = new Uint8Array(totalPts);
    for (let i = 0; i < totalPts; i++) {
      const f = glyfView.getUint8(pos++);
      flags[i] = f;
      if (f & 8) {
        const rep = glyfView.getUint8(pos++);
        for (let r = 0; r < rep && i + 1 < totalPts; r++) {
          flags[++i] = f;
        }
      }
    }

    const xs = new Array(totalPts);
    let x = 0;
    for (let i = 0; i < totalPts; i++) {
      const f = flags[i];
      if (f & 2) {
        const dx = glyfView.getUint8(pos++);
        x += (f & 16) ? dx : -dx;
      } else if (!(f & 16)) {
        x += glyfView.getInt16(pos, false);
        pos += 2;
      }
      xs[i] = x;
    }

    const ys = new Array(totalPts);
    let y = 0;
    for (let i = 0; i < totalPts; i++) {
      const f = flags[i];
      if (f & 4) {
        const dy = glyfView.getUint8(pos++);
        y += (f & 32) ? dy : -dy;
      } else if (!(f & 32)) {
        y += glyfView.getInt16(pos, false);
        pos += 2;
      }
      ys[i] = y;
    }

    const contours = [];
    let startIdx = 0;
    for (let c = 0; c < numContours; c++) {
      const endIdx = endPts[c];
      const pts = [];
      for (let k = startIdx; k <= endIdx; k++) {
        pts.push({ x: xs[k], y: ys[k], onCurve: Boolean(flags[k] & 1) });
      }
      contours.push(pts);
      startIdx = endIdx + 1;
    }
    return contours;
  }

  // Composite glyph (accented characters, ligatures, etc.)
  const contours = [];
  const ARG_1_AND_2_ARE_WORDS = 0x0001;
  const ARGS_ARE_XY_VALUES = 0x0002;
  const WE_HAVE_A_SCALE = 0x0008;
  const MORE_COMPONENTS = 0x0020;
  const WE_HAVE_AN_X_AND_Y_SCALE = 0x0040;
  const WE_HAVE_A_TWO_BY_TWO = 0x0080;

  let hasMore = true;
  while (hasMore && pos + 4 <= endOff) {
    const flags = glyfView.getUint16(pos, false);
    const subGlyphId = glyfView.getUint16(pos + 2, false);
    pos += 4;

    let arg1, arg2;
    if (flags & ARG_1_AND_2_ARE_WORDS) {
      if (flags & ARGS_ARE_XY_VALUES) {
        arg1 = glyfView.getInt16(pos, false);
        arg2 = glyfView.getInt16(pos + 2, false);
      } else {
        arg1 = glyfView.getUint16(pos, false);
        arg2 = glyfView.getUint16(pos + 2, false);
      }
      pos += 4;
    } else {
      if (flags & ARGS_ARE_XY_VALUES) {
        arg1 = glyfView.getInt8(pos);
        arg2 = glyfView.getInt8(pos + 1);
      } else {
        arg1 = glyfView.getUint8(pos);
        arg2 = glyfView.getUint8(pos + 1);
      }
      pos += 2;
    }

    let a = 1, b = 0, c = 0, d = 1;
    if (flags & WE_HAVE_A_SCALE) {
      a = d = getF2Dot14(glyfView, pos);
      pos += 2;
    } else if (flags & WE_HAVE_AN_X_AND_Y_SCALE) {
      a = getF2Dot14(glyfView, pos);
      d = getF2Dot14(glyfView, pos + 2);
      pos += 4;
    } else if (flags & WE_HAVE_A_TWO_BY_TWO) {
      a = getF2Dot14(glyfView, pos);
      b = getF2Dot14(glyfView, pos + 2);
      c = getF2Dot14(glyfView, pos + 4);
      d = getF2Dot14(glyfView, pos + 6);
      pos += 8;
    }

    const childContours = extractGlyfRawContours(tables, indexToLocFormat, numGlyphs, subGlyphId, depth + 1);
    let dx = 0;
    let dy = 0;
    if (flags & ARGS_ARE_XY_VALUES) {
      dx = arg1;
      dy = arg2;
    } else {
      // Matched anchor point offset
      const basePts = contours.flat();
      const childPts = childContours.flat();
      const pBase = basePts[arg1];
      const pChild = childPts[arg2];
      if (pBase && pChild) {
        const cx = a * pChild.x + c * pChild.y;
        const cy = b * pChild.x + d * pChild.y;
        dx = pBase.x - cx;
        dy = pBase.y - cy;
      }
    }

    for (const chContour of childContours) {
      contours.push(
        chContour.map((pt) => ({
          x: a * pt.x + c * pt.y + dx,
          y: b * pt.x + d * pt.y + dy,
          onCurve: pt.onCurve,
        }))
      );
    }

    hasMore = Boolean(flags & MORE_COMPONENTS);
  }

  return contours;
}

/* ==================== CFF (PostScript Type 2) Outlines Support ==================== */

function readCffOffset(view, off, offSize) {
  let v = 0;
  for (let i = 0; i < offSize; i++) v = (v << 8) | view.getUint8(off + i);
  return v;
}

function parseCffIndex(view, offset) {
  if (offset + 2 > view.byteLength) return { items: [], endOffset: offset };
  const count = view.getUint16(offset, false);
  if (count === 0) return { items: [], endOffset: offset + 2 };
  const offSize = view.getUint8(offset + 2);
  const offsetsStart = offset + 3;
  const dataStart = offsetsStart + (count + 1) * offSize - 1;
  const offsets = [];
  for (let i = 0; i <= count; i++) {
    offsets.push(readCffOffset(view, offsetsStart + i * offSize, offSize));
  }
  const items = [];
  for (let i = 0; i < count; i++) {
    const s = dataStart + offsets[i];
    const e = dataStart + offsets[i + 1];
    items.push(new DataView(view.buffer, view.byteOffset + s, Math.max(0, e - s)));
  }
  return { items, endOffset: dataStart + offsets[count] };
}

function parseCffDict(dictView) {
  const dict = {};
  const stack = [];
  let i = 0;
  while (i < dictView.byteLength) {
    const b0 = dictView.getUint8(i++);
    if (b0 === 28) {
      stack.push(dictView.getInt16(i, false));
      i += 2;
    } else if (b0 === 29) {
      stack.push(dictView.getInt32(i, false));
      i += 4;
    } else if (b0 === 30) {
      let s = '';
      const nibs = '0123456789.EE -';
      let done = false;
      while (!done && i < dictView.byteLength) {
        const byte = dictView.getUint8(i++);
        for (const nib of [byte >> 4, byte & 0xf]) {
          if (nib === 0xf) { done = true; break; }
          if (nib === 0xc) s += 'E-';
          else if (nib < nibs.length) s += nibs[nib];
        }
      }
      stack.push(parseFloat(s) || 0);
    } else if (b0 >= 32 && b0 <= 246) {
      stack.push(b0 - 139);
    } else if (b0 >= 247 && b0 <= 250) {
      const b1 = dictView.getUint8(i++);
      stack.push((b0 - 247) * 256 + b1 + 108);
    } else if (b0 >= 251 && b0 <= 254) {
      const b1 = dictView.getUint8(i++);
      stack.push(-(b0 - 251) * 256 - b1 - 108);
    } else {
      let op = b0;
      if (b0 === 12) op = 1200 + dictView.getUint8(i++);
      dict[op] = [...stack];
      stack.length = 0;
    }
  }
  return dict;
}

function parseCffTable(cffView) {
  const hdrSize = cffView.getUint8(2);
  const nameIdx = parseCffIndex(cffView, hdrSize);
  const topDictIdx = parseCffIndex(cffView, nameIdx.endOffset);
  const strIdx = parseCffIndex(cffView, topDictIdx.endOffset);
  const globalSubrs = parseCffIndex(cffView, strIdx.endOffset).items;

  const topDict = topDictIdx.items[0] ? parseCffDict(topDictIdx.items[0]) : {};
  const charStringsOff = topDict[17]?.[0] || 0;
  const charStrings = charStringsOff ? parseCffIndex(cffView, charStringsOff).items : [];

  let localSubrs = [];
  if (topDict[18] && topDict[18].length >= 2) {
    const privSize = topDict[18][0];
    const privOff = topDict[18][1];
    if (privSize > 0 && privOff + privSize <= cffView.byteLength) {
      const privView = new DataView(cffView.buffer, cffView.byteOffset + privOff, privSize);
      const privDict = parseCffDict(privView);
      if (privDict[19]?.[0]) {
        localSubrs = parseCffIndex(cffView, privOff + privDict[19][0]).items;
      }
    }
  }

  return { charStrings, globalSubrs, localSubrs };
}

function extractCffGlyphSubpaths(cff, glyphId) {
  const cs = cff.charStrings[glyphId];
  if (!cs) return [];

  const subpaths = [];
  let curSub = null;
  let x = 0;
  let y = 0;
  let haveWidth = false;
  let nStems = 0;
  const stack = [];

  const ensureSub = () => {
    if (!curSub) {
      curSub = { id: createId('sub'), closed: true, anchors: [] };
      subpaths.push(curSub);
    }
    return curSub;
  };

  const closeCurrent = () => {
    if (curSub && curSub.anchors.length > 2) {
      const first = curSub.anchors[0];
      const last = curSub.anchors[curSub.anchors.length - 1];
      if (Math.hypot(first.x - last.x, first.y - last.y) < 0.05) {
        if (last.inHandle && !first.inHandle) first.inHandle = last.inHandle;
        curSub.anchors.pop();
      }
    }
    curSub = null;
  };

  const moveTo = (nx, ny) => {
    closeCurrent();
    x = nx;
    y = ny;
    const sub = ensureSub();
    sub.anchors.push({ id: createId('vtx'), x, y, inHandle: null, outHandle: null, type: 'corner' });
  };

  const lineTo = (nx, ny) => {
    const sub = ensureSub();
    x = nx;
    y = ny;
    sub.anchors.push({ id: createId('vtx'), x, y, inHandle: null, outHandle: null, type: 'corner' });
  };

  const curveTo = (dx1, dy1, dx2, dy2, dx3, dy3) => {
    const sub = ensureSub();
    const x1 = x + dx1, y1 = y + dy1;
    const x2 = x1 + dx2, y2 = y1 + dy2;
    x = x2 + dx3;
    y = y2 + dy3;
    if (sub.anchors.length > 0) sub.anchors[sub.anchors.length - 1].outHandle = { x: x1, y: y1 };
    sub.anchors.push({ id: createId('vtx'), x, y, inHandle: { x: x2, y: y2 }, outHandle: null, type: 'smooth' });
  };

  const calcSubrBias = (count) => (count < 1240 ? 107 : count < 33900 ? 1131 : 32768);

  const checkWidth = (oddArgMeansWidth) => {
    if (!haveWidth) {
      if (oddArgMeansWidth ? stack.length % 2 === 1 : stack.length % 2 === 0) {
        if (stack.length > 0) stack.shift();
      }
      haveWidth = true;
    }
  };

  const run = (view, depth = 0) => {
    if (depth > 16) return;
    let i = 0;
    while (i < view.byteLength) {
      const b0 = view.getUint8(i++);
      if (b0 >= 32 && b0 <= 246) {
        stack.push(b0 - 139);
      } else if (b0 >= 247 && b0 <= 250) {
        stack.push((b0 - 247) * 256 + view.getUint8(i++) + 108);
      } else if (b0 >= 251 && b0 <= 254) {
        stack.push(-(b0 - 251) * 256 - view.getUint8(i++) - 108);
      } else if (b0 === 28) {
        stack.push(view.getInt16(i, false));
        i += 2;
      } else if (b0 === 255) {
        stack.push(view.getInt32(i, false) / 65536);
        i += 4;
      } else if (b0 === 12) {
        const b1 = view.getUint8(i++);
        switch (b1) {
          case 34: { // hflex
            const [dx1, dx2, dy2, dx3, dx4, dx5, dx6] = stack.splice(0, 7);
            curveTo(dx1, 0, dx2, dy2, dx3, 0);
            curveTo(dx4, 0, dx5, -dy2, dx6, 0);
            stack.length = 0;
            break;
          }
          case 35: { // flex
            const args = stack.splice(0, 13);
            curveTo(args[0], args[1], args[2], args[3], args[4], args[5]);
            curveTo(args[6], args[7], args[8], args[9], args[10], args[11]);
            stack.length = 0;
            break;
          }
          case 36: { // hflex1
            const [dx1, dy1, dx2, dy2, dx3, dx4, dx5, dy5, dx6] = stack.splice(0, 9);
            curveTo(dx1, dy1, dx2, dy2, dx3, 0);
            curveTo(dx4, 0, dx5, dy5, dx6, -(dy1 + dy2 + dy5));
            stack.length = 0;
            break;
          }
          case 37: { // flex1
            const args = stack.splice(0, 11);
            const sumDx = args[0] + args[2] + args[4] + args[6] + args[8];
            const sumDy = args[1] + args[3] + args[5] + args[7] + args[9];
            const isHoriz = Math.abs(sumDx) > Math.abs(sumDy);
            const dx6 = isHoriz ? args[10] : -sumDx;
            const dy6 = isHoriz ? -sumDy : args[10];
            curveTo(args[0], args[1], args[2], args[3], args[4], args[5]);
            curveTo(args[6], args[7], args[8], args[9], dx6, dy6);
            stack.length = 0;
            break;
          }
          default:
            stack.length = 0;
            break;
        }
      } else {
        switch (b0) {
          case 1: case 3: case 18: case 23: // hstem / vstem / hstemhm / vstemhm
            if (!haveWidth && stack.length % 2 === 1) stack.shift();
            haveWidth = true;
            nStems += Math.floor(stack.length / 2);
            stack.length = 0;
            break;
          case 19: case 20: // hintmask / cntrmask
            if (!haveWidth && stack.length % 2 === 1) stack.shift();
            haveWidth = true;
            nStems += Math.floor(stack.length / 2);
            stack.length = 0;
            i += Math.ceil(nStems / 8);
            break;
          case 4: // vmoveto
            checkWidth(false);
            if (stack.length >= 1) moveTo(x, y + stack[0]);
            stack.length = 0;
            break;
          case 21: // rmoveto
            checkWidth(true);
            if (stack.length >= 2) moveTo(x + stack[0], y + stack[1]);
            stack.length = 0;
            break;
          case 22: // hmoveto
            checkWidth(false);
            if (stack.length >= 1) moveTo(x + stack[0], y);
            stack.length = 0;
            break;
          case 5: // rlineto
            for (let k = 0; k + 1 < stack.length; k += 2) lineTo(x + stack[k], y + stack[k + 1]);
            stack.length = 0;
            break;
          case 6: { // hlineto
            let horiz = true;
            for (let k = 0; k < stack.length; k++, horiz = !horiz) {
              lineTo(horiz ? x + stack[k] : x, horiz ? y : y + stack[k]);
            }
            stack.length = 0;
            break;
          }
          case 7: { // vlineto
            let vert = true;
            for (let k = 0; k < stack.length; k++, vert = !vert) {
              lineTo(vert ? x : x + stack[k], vert ? y + stack[k] : y);
            }
            stack.length = 0;
            break;
          }
          case 8: // rrcurveto
            for (let k = 0; k + 5 < stack.length; k += 6) {
              curveTo(stack[k], stack[k + 1], stack[k + 2], stack[k + 3], stack[k + 4], stack[k + 5]);
            }
            stack.length = 0;
            break;
          case 24: { // rcurveline
            let k = 0;
            for (; k + 7 < stack.length; k += 6) {
              curveTo(stack[k], stack[k + 1], stack[k + 2], stack[k + 3], stack[k + 4], stack[k + 5]);
            }
            if (k + 1 < stack.length) lineTo(x + stack[k], y + stack[k + 1]);
            stack.length = 0;
            break;
          }
          case 25: { // rlinecurve
            let k = 0;
            for (; k + 7 < stack.length; k += 2) lineTo(x + stack[k], y + stack[k + 1]);
            if (k + 5 < stack.length) {
              curveTo(stack[k], stack[k + 1], stack[k + 2], stack[k + 3], stack[k + 4], stack[k + 5]);
            }
            stack.length = 0;
            break;
          }
          case 26: { // vvcurveto
            let k = 0;
            let dx1 = 0;
            if (stack.length % 4 === 1) dx1 = stack[k++];
            for (; k + 3 < stack.length; k += 4) {
              curveTo(dx1, stack[k], stack[k + 1], stack[k + 2], 0, stack[k + 3]);
              dx1 = 0;
            }
            stack.length = 0;
            break;
          }
          case 27: { // hhcurveto
            let k = 0;
            let dy1 = 0;
            if (stack.length % 4 === 1) dy1 = stack[k++];
            for (; k + 3 < stack.length; k += 4) {
              curveTo(stack[k], dy1, stack[k + 1], stack[k + 2], stack[k + 3], 0);
              dy1 = 0;
            }
            stack.length = 0;
            break;
          }
          case 30: { // vhcurveto
            let k = 0;
            let vertStart = true;
            while (k + 3 < stack.length) {
              const lastIsFive = stack.length - k === 5;
              if (vertStart) {
                curveTo(0, stack[k], stack[k + 1], stack[k + 2], stack[k + 3], lastIsFive ? stack[k + 4] : 0);
                k += lastIsFive ? 5 : 4;
              } else {
                curveTo(stack[k], 0, stack[k + 1], stack[k + 2], lastIsFive ? stack[k + 4] : 0, stack[k + 3]);
                k += lastIsFive ? 5 : 4;
              }
              vertStart = !vertStart;
            }
            stack.length = 0;
            break;
          }
          case 31: { // hvcurveto
            let k = 0;
            let horizStart = true;
            while (k + 3 < stack.length) {
              const lastIsFive = stack.length - k === 5;
              if (horizStart) {
                curveTo(stack[k], 0, stack[k + 1], stack[k + 2], lastIsFive ? stack[k + 4] : 0, stack[k + 3]);
                k += lastIsFive ? 5 : 4;
              } else {
                curveTo(0, stack[k], stack[k + 1], stack[k + 2], stack[k + 3], lastIsFive ? stack[k + 4] : 0);
                k += lastIsFive ? 5 : 4;
              }
              horizStart = !horizStart;
            }
            stack.length = 0;
            break;
          }
          case 10: { // callsubr
            const idx = (stack.pop() ?? 0) + calcSubrBias(cff.localSubrs.length);
            if (cff.localSubrs[idx]) run(cff.localSubrs[idx], depth + 1);
            break;
          }
          case 29: { // callgsubr
            const idx = (stack.pop() ?? 0) + calcSubrBias(cff.globalSubrs.length);
            if (cff.globalSubrs[idx]) run(cff.globalSubrs[idx], depth + 1);
            break;
          }
          case 11: // return
            return;
          case 14: // endchar
            closeCurrent();
            return;
          default:
            stack.length = 0;
            break;
        }
      }
    }
  };

  run(cs, 0);
  closeCurrent();
  return subpaths.filter((sp) => sp.anchors.length >= 2);
}

/**
 * Parses an ArrayBuffer containing TTF, OTF, or WOFF1 font bytes into an outline-extractable Font object.
 */
export async function parseFontBuffer(arrayBuffer, meta = {}) {
  const { tables, format } = await extractTablesFromFontBuffer(arrayBuffer);
  if (!tables.head || !tables.cmap) {
    throw new Error('Tabela head ou cmap ausente no arquivo da fonte.');
  }

  const head = tables.head;
  const unitsPerEm = head.getUint16(18, false) || 1000;
  const indexToLocFormat = head.getInt16(50, false);
  const numGlyphs = tables.maxp ? tables.maxp.getUint16(4, false) : 0;
  const codeToGlyph = parseCmapTable(tables.cmap);

  const hheaAscent = tables.hhea ? tables.hhea.getInt16(4, false) : Math.round(unitsPerEm * 0.8);
  const hheaDescent = tables.hhea ? tables.hhea.getInt16(6, false) : -Math.round(unitsPerEm * 0.2);
  const numHMetrics = tables.hhea ? tables.hhea.getUint16(34, false) : 0;

  let strikeoutPos = Math.round(unitsPerEm * 0.28);
  let strikeoutSize = Math.max(20, Math.round(unitsPerEm * 0.055));
  if (tables['OS/2'] && tables['OS/2'].byteLength >= 30) {
    strikeoutSize = tables['OS/2'].getInt16(26, false) || strikeoutSize;
    strikeoutPos = tables['OS/2'].getInt16(28, false) || strikeoutPos;
  }

  let underlinePos = -Math.round(unitsPerEm * 0.12);
  let underlineThickness = Math.max(20, Math.round(unitsPerEm * 0.055));
  if (tables.post && tables.post.byteLength >= 12) {
    underlinePos = tables.post.getInt16(8, false) || underlinePos;
    underlineThickness = tables.post.getInt16(10, false) || underlineThickness;
  }

  const hmtx = tables.hmtx;
  const getAdvanceUnits = (gid) => {
    if (!hmtx || numHMetrics === 0) return unitsPerEm * 0.5;
    if (gid < numHMetrics) return hmtx.getUint16(gid * 4, false);
    return hmtx.getUint16((numHMetrics - 1) * 4, false);
  };

  const cff = tables['CFF '] ? parseCffTable(tables['CFF ']) : null;
  const hasOutlines = Boolean((tables.glyf && tables.loca) || cff);
  if (!hasOutlines) {
    throw new Error('Fonte sem tabelas de contorno vetorial (glyf/CFF).');
  }

  const glyphCache = new Map();

  const getGlyphId = (charOrCodePoint) => {
    const cp = typeof charOrCodePoint === 'number'
      ? charOrCodePoint
      : charOrCodePoint.codePointAt(0);
    if (cp === undefined) return 0;
    let gid = codeToGlyph.get(cp) || 0;
    if (gid === 0 && typeof charOrCodePoint === 'string') {
      const nfc = charOrCodePoint.normalize('NFC').codePointAt(0);
      if (nfc && nfc !== cp) gid = codeToGlyph.get(nfc) || 0;
    }
    return gid;
  };

  const getGlyphSubpaths = (charOrCodePoint) => {
    const cp = typeof charOrCodePoint === 'number'
      ? charOrCodePoint
      : charOrCodePoint.codePointAt(0);
    const gid = getGlyphId(charOrCodePoint);
    if (!gid) return { gid: 0, subpaths: [], advanceUnits: getAdvanceUnits(0) };
    if (glyphCache.has(gid)) return glyphCache.get(gid);

    let subpaths = [];
    if (tables.glyf && tables.loca) {
      const rawContours = extractGlyfRawContours(tables, indexToLocFormat, numGlyphs, gid);
      subpaths = rawContours.map(ttContourToCubicAnchors).filter(Boolean);
    } else if (cff) {
      subpaths = extractCffGlyphSubpaths(cff, gid);
    }

    const res = {
      gid,
      codePoint: cp,
      subpaths,
      advanceUnits: getAdvanceUnits(gid),
    };
    glyphCache.set(gid, res);
    return res;
  };

  return {
    format,
    family: meta.family || '',
    weight: meta.weight || 400,
    style: meta.style || 'normal',
    isItalic: meta.isItalic ?? (meta.style === 'italic' || meta.style === 'oblique'),
    unitsPerEm,
    ascender: hheaAscent,
    descender: hheaDescent,
    underlinePos,
    underlineThickness,
    strikeoutPos,
    strikeoutSize,
    glyphCount: numGlyphs,
    cmapSize: codeToGlyph.size,
    hasGlyph: (ch) => getGlyphId(ch) > 0,
    getGlyphSubpaths,
    mergeWith: null,
  };
}

/**
 * Registers a user-supplied or externally fetched font buffer (TTF / OTF / WOFF1) for vectorization.
 */
export async function registerCustomFontBuffer(family, weight = 400, style = 'normal', arrayBuffer) {
  const font = await parseFontBuffer(arrayBuffer, {
    family,
    weight: Number(weight) || 400,
    style,
    isItalic: style === 'italic' || style === 'oblique',
  });
  const key = (family || 'custom').trim().toLowerCase();
  const list = customFontRegistry.get(key) || [];
  list.unshift({ weight: Number(weight) || 400, style, font });
  customFontRegistry.set(key, list);
  parsedFontCache.set(`${key}|${Number(weight) || 400}|${style}`, { font, error: null });
  return font;
}

/**
 * Requests browser Local Font Access (Chrome/Edge) on explicit user gesture to resolve OS system fonts
 * like Arial, Georgia, Times New Roman, etc.
 */
export async function requestLocalFontsForFamilies(families = []) {
  if (typeof window === 'undefined' || typeof window.queryLocalFonts !== 'function') {
    return { supported: false, loaded: [], error: 'API queryLocalFonts não suportada neste navegador.' };
  }
  try {
    const wanted = new Set(families.map((f) => f.trim().toLowerCase()));
    const allLocal = await window.queryLocalFonts();
    const loaded = [];
    for (const fd of allLocal) {
      const fam = (fd.family || '').trim().toLowerCase();
      if (wanted.size > 0 && !wanted.has(fam)) continue;
      const stLower = (fd.style || '').toLowerCase();
      const isItalic = stLower.includes('italic') || stLower.includes('oblique');
      const weight = stLower.includes('black') ? 900
        : stLower.includes('extrabold') ? 800
        : stLower.includes('bold') && !stLower.includes('semi') ? 700
        : stLower.includes('semibold') || stLower.includes('demi') ? 600
        : stLower.includes('medium') ? 500
        : stLower.includes('light') ? 300
        : 400;
      const style = isItalic ? 'italic' : 'normal';
      const blob = await fd.blob();
      const ab = await blob.arrayBuffer();
      await registerCustomFontBuffer(fd.family, weight, style, ab);
      loaded.push(`${fd.family} (${fd.style})`);
    }
    return { supported: true, loaded, error: null };
  } catch (err) {
    return { supported: true, loaded: [], error: err?.message || 'Permissão negada para fontes locais.' };
  }
}

function findMatchingDocumentStyleSheetFontUrl(family, weight, style) {
  if (typeof document === 'undefined') return null;
  const famLower = family.trim().toLowerCase();
  const targetStyle = style === 'italic' || style === 'oblique' ? 'italic' : 'normal';
  const candidates = [];

  for (const sheet of Array.from(document.styleSheets || [])) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    for (const rule of Array.from(rules)) {
      if (rule.type !== 5 /* CSSRule.FONT_FACE_RULE */) continue;
      const rf = (rule.style.getPropertyValue('font-family') || '').replace(/['"]/g, '').trim().toLowerCase();
      if (rf !== famLower) continue;
      const rStyle = (rule.style.getPropertyValue('font-style') || 'normal').trim().toLowerCase();
      const rWeightStr = rule.style.getPropertyValue('font-weight') || '400';
      const rWeight = Number(rWeightStr) || (rWeightStr === 'bold' ? 700 : 400);
      const src = rule.style.getPropertyValue('src') || '';
      // Prefer TTF / OTF / WOFF1 URLs (skip WOFF2 since browser DecompressionStream doesn't decode Brotli)
      const matches = [...src.matchAll(/url\(["']?([^"')]+)["']?\)/gi)];
      for (const m of matches) {
        const u = m[1];
        if (/\.(ttf|otf|woff)(\?|$)/i.test(u) || /^data:font\/(ttf|otf|woff)/i.test(u)) {
          const score =
            (rStyle === targetStyle ? 100 : 0) - Math.abs(rWeight - weight);
          candidates.push({ url: u, weight: rWeight, style: rStyle, score });
        }
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] || null;
}

async function fetchUrlAsArrayBuffer(url) {
  if (rawBufferCache.has(url)) return rawBufferCache.get(url);
  const raw = String(url || '').trim();
  const isDataFont = /^data:font\/(ttf|otf|woff)(?:;[^,]*)?,/i.test(raw);
  if (!isDataFont) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error('URL de fonte inválida.');
    }
    if (parsed.protocol !== 'https:') {
      throw new Error('Somente URLs de fonte HTTPS são permitidas.');
    }
  }
  const resp = await fetch(raw, { mode: 'cors' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} ao baixar fonte.`);
  const ab = await resp.arrayBuffer();
  rawBufferCache.set(url, ab);
  return ab;
}

/**
 * Resolves a real vector Font object for `(fontFamily, weight, style)`.
 * Returns `{ font, fallbackUsed, weightDiff, fauxItalic, warning }`.
 */
export async function resolveFontForVectorization(fontFamily, weight = 400, style = 'normal') {
  const family = (fontFamily || 'Plus Jakarta Sans').trim();
  const famLower = family.toLowerCase();
  const reqWeight = Number(weight) || 400;
  const wantItalic = style === 'italic' || style === 'oblique';
  const reqStyle = wantItalic ? 'italic' : 'normal';

  // 1. Check custom / local-font-api registered fonts first
  const customList = customFontRegistry.get(famLower);
  if (customList && customList.length > 0) {
    const sorted = [...customList].sort((a, b) => {
      const sa = (a.style === reqStyle ? 1000 : 0) - Math.abs(a.weight - reqWeight);
      const sb = (b.style === reqStyle ? 1000 : 0) - Math.abs(b.weight - reqWeight);
      return sb - sa;
    });
    const best = sorted[0];
    return {
      font: best.font,
      fallbackUsed: false,
      fauxItalic: wantItalic && !best.font.isItalic,
      weightDiff: Math.abs(best.weight - reqWeight),
      warning: wantItalic && !best.font.isItalic
        ? `A fonte "${family}" não possui itálico nativo carregado; aplicada inclinação oblíqua vetorial.`
        : null,
    };
  }

  // 2. Check cached resolution
  const cacheKey = `${famLower}|${reqWeight}|${reqStyle}`;
  if (parsedFontCache.has(cacheKey)) {
    const cached = parsedFontCache.get(cacheKey);
    if (cached.font) {
      return {
        font: cached.font,
        fallbackUsed: false,
        fauxItalic: wantItalic && !cached.font.isItalic,
        weightDiff: cached.weightDiff || 0,
        warning: cached.warning || null,
      };
    }
  }

  // 3. Try local CSS @font-face (if TTF/OTF/WOFF1)
  const cssCandidate = findMatchingDocumentStyleSheetFontUrl(family, reqWeight, reqStyle);
  if (cssCandidate) {
    try {
      const ab = await fetchUrlAsArrayBuffer(cssCandidate.url);
      const font = await parseFontBuffer(ab, {
        family,
        weight: cssCandidate.weight,
        style: cssCandidate.style,
        isItalic: cssCandidate.style === 'italic',
      });
      const fauxItalic = wantItalic && !font.isItalic;
      parsedFontCache.set(cacheKey, { font, weightDiff: Math.abs(cssCandidate.weight - reqWeight), warning: null });
      return { font, fallbackUsed: false, fauxItalic, weightDiff: Math.abs(cssCandidate.weight - reqWeight), warning: null };
    } catch {
      // Continue to CDN registry
    }
  }

  // 4. Built-in CORS WOFF1 registry for IllustraApp's Google Fonts
  const familyEntry = FONT_SOURCE_URLS[famLower];
  if (familyEntry) {
    const availWeights = Object.keys(familyEntry)
      .map(Number)
      .sort((a, b) => {
        const da = Math.abs(a - reqWeight);
        const db = Math.abs(b - reqWeight);
        return da !== db ? da - db : b - a;
      });

    let lastErr = null;
    for (const candidateWeight of availWeights) {
      const weightObj = familyEntry[candidateWeight];
      const hasNativeItalic = Boolean(wantItalic && weightObj.italic?.length);
      const urls = hasNativeItalic ? weightObj.italic : weightObj.normal;
      if (!urls || urls.length === 0) continue;

      const fontsLoaded = [];
      for (const u of urls) {
        try {
          const ab = await fetchUrlAsArrayBuffer(u);
          const f = await parseFontBuffer(ab, {
            family,
            weight: candidateWeight,
            style: hasNativeItalic ? 'italic' : 'normal',
            isItalic: hasNativeItalic,
          });
          fontsLoaded.push(f);
        } catch (err) {
          lastErr = err;
        }
      }

      if (fontsLoaded.length > 0) {
        const primaryFont = fontsLoaded[0];
        const extraFonts = fontsLoaded.slice(1);
        const composedFont = extraFonts.length === 0
          ? primaryFont
          : {
              ...primaryFont,
              hasGlyph: (ch) => fontsLoaded.some((f) => f.hasGlyph(ch)),
              getGlyphSubpaths: (ch) => {
                for (const f of fontsLoaded) {
                  if (f.hasGlyph(ch)) return f.getGlyphSubpaths(ch);
                }
                return primaryFont.getGlyphSubpaths(ch);
              },
            };

        const fauxItalic = wantItalic && !hasNativeItalic;
        const weightDiff = Math.abs(candidateWeight - reqWeight);
        const warns = [];
        if (fauxItalic) {
          warns.push(`A fonte "${family}" não possui variante itálica dedicada; aplicada inclinação oblíqua (14°) nos contornos.`);
        }
        if (weightDiff >= 150) {
          warns.push(`Peso ${reqWeight} de "${family}" aproximado para ${candidateWeight}.`);
        }
        const warn = warns.length > 0 ? warns.join(' ') : null;
        parsedFontCache.set(cacheKey, { font: composedFont, weightDiff, warning: warn });
        return { font: composedFont, fallbackUsed: false, fauxItalic, weightDiff, warning: warn };
      }
    }

    return {
      font: null,
      fallbackUsed: false,
      fauxItalic: false,
      weightDiff: 0,
      warning: `Não foi possível baixar os contornos da fonte "${family}" (${lastErr?.message || 'sem conexão'}). Carregue o arquivo .TTF/.OTF/.WOFF ou utilize Rasterizar.`,
    };
  }

  // 5. System / OS fonts (Arial, Georgia, Times New Roman, etc.) — cannot read OS binary silently without user action
  return {
    font: null,
    fallbackUsed: false,
    fauxItalic: false,
    weightDiff: 0,
    warning: `A fonte do sistema "${family}" requer acesso às fontes locais ou envio do arquivo (.ttf/.otf/.woff) para extrair contornos reais.`,
  };
}

// --- OpenType Features Catalog & Feature Detection ---

export const OPENTYPE_FEATURES = [
  { tag: 'liga', label: 'Ligaduras padrão', group: 'ligatures' },
  { tag: 'dlig', label: 'Ligaduras discricionárias', group: 'ligatures' },
  { tag: 'calt', label: 'Alternativas contextuais', group: 'ligatures' },
  { tag: 'onum', label: 'Números old-style', group: 'figures' },
  { tag: 'lnum', label: 'Números lining', group: 'figures' },
  { tag: 'tnum', label: 'Números tabulares', group: 'figures' },
  { tag: 'zero', label: 'Zero cortado', group: 'figures' },
  { tag: 'smcp', label: 'Versalete (Small Caps)', group: 'caps' },
  { tag: 'swsh', label: 'Swashes (floreios)', group: 'stylistic' },
  { tag: 'ss01', label: 'Variante estilística 1', group: 'stylistic' },
  { tag: 'ss02', label: 'Variante estilística 2', group: 'stylistic' },
];

/**
 * Formats an OpenType features toggle map (`{ liga: true, onum: true }`) into a valid CSS `font-feature-settings` string.
 */
export function buildFontFeatureSettingsCss(featuresMap) {
  if (!featuresMap || typeof featuresMap !== 'object') return '';
  const parts = [];
  for (const feat of OPENTYPE_FEATURES) {
    if (featuresMap[feat.tag] === true) parts.push(`"${feat.tag}" 1`);
    else if (featuresMap[feat.tag] === false) parts.push(`"${feat.tag}" 0`);
  }
  return parts.join(', ');
}

/**
 * Scans raw TTF/OTF/WOFF1 binary bytes for OpenType feature tags inside GSUB/GPOS tables.
 */
export function detectOpenTypeFeaturesFromBuffer(arrayBuffer) {
  const knownTags = new Set(OPENTYPE_FEATURES.map((f) => f.tag));
  const found = new Set();
  if (!arrayBuffer || arrayBuffer.byteLength < 12) return [];
  try {
    const view = new DataView(arrayBuffer);
    const numTables = view.getUint16(4, false);
    const tableOffsets = [];
    for (let i = 0; i < Math.min(numTables, 64); i++) {
      const base = 12 + i * 16;
      if (base + 16 > arrayBuffer.byteLength) break;
      const tag = String.fromCharCode(
        view.getUint8(base),
        view.getUint8(base + 1),
        view.getUint8(base + 2),
        view.getUint8(base + 3)
      );
      if (tag === 'GSUB' || tag === 'GPOS') {
        const offset = view.getUint32(base + 8, false);
        const length = view.getUint32(base + 12, false);
        if (offset + 10 <= arrayBuffer.byteLength && length > 10) {
          tableOffsets.push(offset);
        }
      }
    }

    for (const tblOff of tableOffsets) {
      const featListRel = view.getUint16(tblOff + 6, false);
      const featListOff = tblOff + featListRel;
      if (featListOff + 2 > arrayBuffer.byteLength) continue;
      const featCount = view.getUint16(featListOff, false);
      for (let j = 0; j < Math.min(featCount, 256); j++) {
        const recOff = featListOff + 2 + j * 6;
        if (recOff + 6 > arrayBuffer.byteLength) break;
        const fTag = String.fromCharCode(
          view.getUint8(recOff),
          view.getUint8(recOff + 1),
          view.getUint8(recOff + 2),
          view.getUint8(recOff + 3)
        );
        if (knownTags.has(fTag)) found.add(fTag);
      }
    }
  } catch {
    return [];
  }
  return Array.from(found);
}

const openTypeFeatureCache = new Map();

/**
 * Returns supported OpenType feature tags for a font family.
 * Uses binary GSUB/GPOS inspection if cached or loaded; falls back to standard supported set when unverified.
 */
export function getCachedOpenTypeFeatures(fontFamily) {
  const key = (fontFamily || '').trim().toLowerCase();
  if (!key) return { tags: ['liga', 'calt', 'onum', 'lnum', 'tnum', 'smcp'], verified: false };
  if (openTypeFeatureCache.has(key)) return openTypeFeatureCache.get(key);
  // Check if any rawBufferCache entry matches family name hint
  for (const [url, buf] of rawBufferCache.entries()) {
    if (url.toLowerCase().includes(key.replace(/\s+/g, ''))) {
      const tags = detectOpenTypeFeaturesFromBuffer(buf);
      if (tags.length > 0) {
        const entry = { tags, verified: true };
        openTypeFeatureCache.set(key, entry);
        return entry;
      }
    }
  }
  return { tags: ['liga', 'dlig', 'calt', 'onum', 'lnum', 'tnum', 'zero', 'smcp', 'ss01', 'ss02'], verified: false };
}

export async function probeOpenTypeFeaturesForFont(fontFamily, weight = 400, style = 'normal') {
  const key = (fontFamily || '').trim().toLowerCase();
  if (!key) return { tags: [], verified: false };
  if (openTypeFeatureCache.has(key)) return openTypeFeatureCache.get(key);
  try {
    await resolveFontForVectorization(fontFamily, weight, style);
    const res = getCachedOpenTypeFeatures(fontFamily);
    openTypeFeatureCache.set(key, res);
    return res;
  } catch {
    return { tags: ['liga', 'calt', 'lnum', 'onum', 'tnum', 'smcp'], verified: false };
  }
}

