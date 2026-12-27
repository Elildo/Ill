import { createId } from '../core/id.js';
import { cloneDeep, formatTextLayerName } from '../core/objectManager.js';
import { extractRunsSlice, normalizeTextConfig } from '../typography/richTextEngine.js';
import { layoutTextBox } from '../typography/textRenderer.js';
import { clamp } from './math.js';
import { localToWorld, worldToLocal } from './nodeEngine.js';

function segmentIntersect(a1, a2, b1, b2) {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-9) return null;
  const dx = b1.x - a1.x;
  const dy = b1.y - a1.y;
  const ta = (dx * dby - dy * dbx) / denom;
  const tb = (dx * day - dy * dax) / denom;
  if (ta >= -1e-4 && ta <= 1 + 1e-4 && tb >= -1e-4 && tb <= 1 + 1e-4) {
    const tA = clamp(ta, 0, 1);
    const tB = clamp(tb, 0, 1);
    return {
      ta: tA,
      tb: tB,
      pt: { x: a1.x + tA * dax, y: a1.y + tA * day },
    };
  }
  return null;
}

/**
 * Builds an ordered list of glyph cells and interior character split boundaries
 * for a single laid-out text line.
 */
function buildLineCharMetrics(line) {
  const chars = [];
  for (const seg of line.segments || []) {
    if (seg.isPrefix || !seg.text) continue;
    let cx = seg.x;
    const len = seg.text.length;
    for (let i = 0; i < len; i++) {
      const adv = seg.advances?.[i] ?? 0;
      const ch = seg.text[i];
      const startOff = seg.startOffset + i;
      const endOff = startOff + 1;
      chars.push({
        ch,
        isSpace: /\s/.test(ch),
        startOffset: startOff,
        endOffset: endOff,
        x0: cx,
        x1: cx + adv,
        adv,
      });
      cx += adv;
    }
  }

  // Interior boundaries between adjacent characters (i between chars[i-1] and chars[i])
  const boundaries = [];
  for (let i = 1; i < chars.length; i++) {
    boundaries.push({
      index: i,
      offset: chars[i].startOffset,
      prevEndOffset: chars[i - 1].endOffset,
      x: chars[i].x0,
      prevIsSpace: chars[i - 1].isSpace,
      nextIsSpace: chars[i].isSpace,
    });
  }

  const yTop = line.y - Math.max(line.ascent || 12, 8);
  const yBottom = line.y + Math.max(line.descent || 4, 4);

  return {
    chars,
    boundaries,
    yTop,
    yBottom,
    yMid: (yTop + yBottom) * 0.5,
    xMin: chars.length > 0 ? chars[0].x0 : line.xStart,
    xMax: chars.length > 0 ? chars[chars.length - 1].x1 : line.xStart,
  };
}

/**
 * Finds the nearest interior character boundary on a line for a given local X coordinate.
 */
function findNearestBoundaryForX(metrics, localX) {
  const { chars, boundaries } = metrics;
  if (chars.length < 2 || boundaries.length === 0) return null;

  // Reject hits well outside the visible character span of the line
  const pad = Math.max(6, (chars[0]?.adv || 8) * 0.35);
  if (localX < metrics.xMin - pad || localX > metrics.xMax + pad) {
    return null;
  }

  let best = boundaries[0];
  let bestDist = Math.abs(localX - best.x);
  for (let i = 1; i < boundaries.length; i++) {
    const d = Math.abs(localX - boundaries[i].x);
    if (d < bestDist) {
      bestDist = d;
      best = boundaries[i];
    }
  }
  return best;
}

/**
 * Checks whether a knife segment `(la, lb)` crosses a character line and returns
 * the snapped boundary hit(s) along that segment.
 */
function findLineSplitHitsForSegment(metrics, la, lb) {
  const { boundaries, yTop, yBottom, yMid, chars } = metrics;
  if (chars.length < 2 || boundaries.length === 0) return [];

  const hitMap = new Map();

  // 1. Direct intersection against every vertical inter-character gap line
  for (const b of boundaries) {
    const res = segmentIntersect(la, lb, { x: b.x, y: yTop }, { x: b.x, y: yBottom });
    if (res) {
      if (!hitMap.has(b.offset)) {
        hitMap.set(b.offset, { boundary: b, hitPt: res.pt });
      }
    }
  }

  // 2. If the segment crossed diagonally through the middle of a letter (or started/ended near midline),
  //    intersect with the horizontal midline and snap to the closest letter gap
  if (hitMap.size === 0) {
    const midRes = segmentIntersect(la, lb, { x: metrics.xMin - 4, y: yMid }, { x: metrics.xMax + 4, y: yMid });
    if (midRes) {
      const nearest = findNearestBoundaryForX(metrics, midRes.pt.x);
      if (nearest) {
        hitMap.set(nearest.offset, {
          boundary: nearest,
          hitPt: { x: nearest.x, y: yMid },
        });
      }
    }
  }

  // 3. Handle nearly-vertical short strokes whose endpoints sit strictly inside the line's vertical band
  if (hitMap.size === 0) {
    const minY = Math.min(la.y, lb.y);
    const maxY = Math.max(la.y, lb.y);
    const bandH = Math.max(1, yBottom - yTop);
    const overlapY = Math.min(maxY, yBottom) - Math.max(minY, yTop);
    if (overlapY >= bandH * 0.35) {
      const avgX = (la.x + lb.x) * 0.5;
      const nearest = findNearestBoundaryForX(metrics, avgX);
      if (nearest) {
        const hitY = clamp((la.y + lb.y) * 0.5, yTop, yBottom);
        hitMap.set(nearest.offset, {
          boundary: nearest,
          hitPt: { x: nearest.x, y: hitY },
        });
      }
    }
  }

  return Array.from(hitMap.values());
}

/**
 * Checks whether a knife segment cuts horizontally between two adjacent lines.
 */
function findBetweenLineHorizontalCut(topMetrics, bottomMetrics, la, lb) {
  const yMid = (topMetrics.yBottom + bottomMetrics.yTop) * 0.5;
  const xMin = Math.min(topMetrics.xMin, bottomMetrics.xMin) - 8;
  const xMax = Math.max(topMetrics.xMax, bottomMetrics.xMax) + 8;

  const bandTop = Math.min(topMetrics.yBottom, bottomMetrics.yTop) - 2;
  const bandBot = Math.max(topMetrics.yBottom, bottomMetrics.yTop) + 2;

  // Accept segments that stay mostly horizontal across the inter-line gap
  const dy = Math.abs(lb.y - la.y);
  const dx = Math.abs(lb.x - la.x);
  if (dx < 8 || dy > dx * 0.65) return null;

  const segMinX = Math.min(la.x, lb.x);
  const segMaxX = Math.max(la.x, lb.x);
  const segMidY = (la.y + lb.y) * 0.5;

  const overlapsHorizontally = Math.min(segMaxX, xMax) - Math.max(segMinX, xMin) > 8;
  if (!overlapsHorizontally) return null;

  if (segMidY >= bandTop && segMidY <= bandBot) {
    const cx = clamp((Math.max(segMinX, xMin) + Math.min(segMaxX, xMax)) * 0.5, xMin, xMax);
    return { x: cx, y: yMid, xStart: xMin + 8, xEnd: xMax - 8 };
  }

  // Or segment crosses vertical center of the gap
  const hit = segmentIntersect(la, lb, { x: xMin, y: yMid }, { x: xMax, y: yMid });
  if (hit) {
    return { x: hit.pt.x, y: yMid, xStart: xMin + 8, xEnd: xMax - 8 };
  }
  return null;
}

/**
 * Scales fontSize and run fontSize/spacing metrics by a factor (used when splitting auto-fit fixed-box text).
 */
function scaleTextMetricsUniform(text, factor) {
  if (!factor || Math.abs(factor - 1) < 1e-3) return text;
  const round1 = (v) => Math.round(v * 10) / 10;
  text.fontSize = Math.max(4, round1((text.fontSize || 36) * factor));
  if (typeof text.letterSpacing === 'number' && text.letterSpacing !== 0) {
    text.letterSpacing = round1(text.letterSpacing * factor);
  }
  if (typeof text.paragraphSpacing === 'number' && text.paragraphSpacing !== 0) {
    text.paragraphSpacing = round1(text.paragraphSpacing * factor);
  }
  if (typeof text.baselineShift === 'number' && text.baselineShift !== 0) {
    text.baselineShift = round1(text.baselineShift * factor);
  }
  if (typeof text.strokeWidth === 'number' && text.strokeWidth > 0) {
    text.strokeWidth = Math.max(0.2, round1(text.strokeWidth * factor));
  }
  if (Array.isArray(text.runs)) {
    text.runs = text.runs.map((r) => {
      if (!r?.style) return r;
      const st = { ...r.style };
      if (typeof st.fontSize === 'number') st.fontSize = Math.max(4, round1(st.fontSize * factor));
      if (typeof st.letterSpacing === 'number' && st.letterSpacing !== 0) {
        st.letterSpacing = round1(st.letterSpacing * factor);
      }
      if (typeof st.baselineShift === 'number' && st.baselineShift !== 0) {
        st.baselineShift = round1(st.baselineShift * factor);
      }
      if (typeof st.strokeWidth === 'number' && st.strokeWidth > 0) {
        st.strokeWidth = Math.max(0.2, round1(st.strokeWidth * factor));
      }
      return { ...r, style: st };
    });
  }
  return text;
}

/**
 * Builds a single standalone text object preserving exact visual world placement,
 * rich-text run styles, rotation, opacity, effects, layer, and group hierarchy.
 */
function createTextPieceObject(origObj, sliceText, localStartX, targetBaselineY, estimatedWidth, targetHeight, effectiveFontScale = 1) {
  const pieceObj = cloneDeep(origObj);
  pieceObj.id = createId('obj');
  pieceObj.name = formatTextLayerName(sliceText.content);
  pieceObj.hasCustomName = false;

  const t = pieceObj.text;
  t.content = sliceText.content;
  t.runs = sliceText.runs;
  t.boxMode = 'free';
  t.align = 'left';
  t.columns = 1;
  t.firstLineIndent = 0;
  t.listType = 'none';
  if (effectiveFontScale && Math.abs(effectiveFontScale - 1) > 1e-3) {
    scaleTextMetricsUniform(t, effectiveFontScale);
  }
  normalizeTextConfig(t);

  // Measure the piece as a standalone box to align its baseline and width precisely
  const pieceW = Math.max(12, Math.ceil(estimatedWidth + 8));
  const pieceH = Math.max(16, Math.ceil(targetHeight + 6));
  const laid = layoutTextBox(t, 100000, pieceH);
  const firstLine = laid.lines[0];
  const naturalW = Math.max(12, Math.ceil((laid.maxLineWidth || estimatedWidth) + 6));
  const naturalH = Math.max(16, Math.ceil((laid.totalHeight || targetHeight) + 4));
  const finalW = Math.max(pieceW, naturalW);
  const finalH = naturalH;

  // Align the new box's first baseline exactly with the original line's baseline Y
  const newBaselineY = firstLine ? firstLine.y : (t.fontSize || 36);
  const localTopLeftX = localStartX;
  const localTopLeftY = targetBaselineY - newBaselineY;

  // Preserve exact visual placement under rotation/skew/flip via world center mapping
  const worldCenter = localToWorld(origObj, {
    x: localTopLeftX + finalW * 0.5,
    y: localTopLeftY + finalH * 0.5,
  });

  pieceObj.transform = {
    ...origObj.transform,
    x: worldCenter.x - finalW * 0.5,
    y: worldCenter.y - finalH * 0.5,
    width: finalW,
    height: finalH,
    pivotX: 0.5,
    pivotY: 0.5,
  };

  return pieceObj;
}

/**
 * Cuts a text object into multiple independent editable text boxes wherever knife
 * strokes cross between characters (supports free, straight, multipoint, and multi-cut).
 * Also supports horizontal cuts separating lines inside multi-line text boxes.
 */
export function cutTextObjectWithStrokes(origObj, strokes) {
  const noOp = { modified: false, objects: [origObj], intersections: [], affectedSegments: [] };
  if (!origObj || origObj.kind !== 'text' || !origObj.text || !strokes || strokes.length === 0) {
    return noOp;
  }

  const origText = cloneDeep(origObj.text);
  normalizeTextConfig(origText);

  // Skip curved/path text where glyph positions don't live on linear box baselines
  if (origText.textPathId || Math.abs(origText.arcAmount || 0) > 1) {
    return noOp;
  }
  if (!origText.content || origText.content.length < 2) {
    return noOp;
  }

  const tr = origObj.transform || { x: 0, y: 0, width: 200, height: 60 };
  const boxW = Math.max(10, Number(tr.width) || 200);
  const boxH = Math.max(10, Number(tr.height) || 60);
  const layout = layoutTextBox(origText, boxW, boxH);
  const lines = layout.lines || [];
  if (lines.length === 0) return noOp;

  const lineMetrics = lines.map((line) => buildLineCharMetrics(line));

  // Transform all knife stroke segments into local text box coordinates
  const localSegments = [];
  for (const stroke of strokes) {
    if (!Array.isArray(stroke) || stroke.length < 2) continue;
    for (let i = 0; i < stroke.length - 1; i++) {
      const a = stroke[i];
      const b = stroke[i + 1];
      if (!a || !b) continue;
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5) continue;
      localSegments.push({
        la: worldToLocal(origObj, a),
        lb: worldToLocal(origObj, b),
      });
    }
  }
  if (localSegments.length === 0) return noOp;

  // 1. Collect per-line character split boundaries
  const splitsByLine = lines.map(() => new Map()); // offset -> boundary
  const intersections = [];
  const affectedSegments = [];

  for (let lIdx = 0; lIdx < lineMetrics.length; lIdx++) {
    const m = lineMetrics[lIdx];
    for (const seg of localSegments) {
      const hits = findLineSplitHitsForSegment(m, seg.la, seg.lb);
      for (const h of hits) {
        const b = h.boundary;
        if (!splitsByLine[lIdx].has(b.offset)) {
          splitsByLine[lIdx].set(b.offset, b);
          const worldPt = localToWorld(origObj, h.hitPt);
          const wp0 = localToWorld(origObj, { x: b.x, y: m.yTop });
          const wp3 = localToWorld(origObj, { x: b.x, y: m.yBottom });
          intersections.push(worldPt);
          affectedSegments.push({ isCurved: false, p0: wp0, p3: wp3 });
        }
      }
    }
  }

  // 2. Collect horizontal cuts between consecutive lines
  const lineGapCuts = new Set(); // index i means cut between line i and line i+1
  for (let lIdx = 0; lIdx < lineMetrics.length - 1; lIdx++) {
    const topM = lineMetrics[lIdx];
    const botM = lineMetrics[lIdx + 1];
    for (const seg of localSegments) {
      const hCut = findBetweenLineHorizontalCut(topM, botM, seg.la, seg.lb);
      if (hCut && !lineGapCuts.has(lIdx)) {
        lineGapCuts.add(lIdx);
        intersections.push(localToWorld(origObj, { x: hCut.x, y: hCut.y }));
        affectedSegments.push({
          isCurved: false,
          p0: localToWorld(origObj, { x: hCut.xStart, y: hCut.y }),
          p3: localToWorld(origObj, { x: hCut.xEnd, y: hCut.y }),
        });
      }
    }
  }

  const hasAnyCharSplit = splitsByLine.some((map) => map.size > 0);
  const hasAnyLineSplit = lineGapCuts.size > 0;
  if (!hasAnyCharSplit && !hasAnyLineSplit) {
    return noOp;
  }

  // 3. Build resulting text pieces in visual reading order (top-to-bottom, left-to-right)
  const newObjects = [];
  const effScale = layout.effectiveFontScale || 1;

  // Group consecutive uncut lines into intact multi-line blocks when there is no cut inside or between them
  let lIdx = 0;
  while (lIdx < lines.length) {
    if (splitsByLine[lIdx].size > 0) {
      // Split this line into multiple independent text boxes based on sorted cut indices
      const line = lines[lIdx];
      const m = lineMetrics[lIdx];
      const sortedCuts = Array.from(splitsByLine[lIdx].values()).sort((a, b) => a.index - b.index);
      const cutIndices = [0, ...sortedCuts.map((b) => b.index), m.chars.length];

      for (let s = 0; s < cutIndices.length - 1; s++) {
        let idxA = cutIndices[s];
        let idxB = cutIndices[s + 1];
        // Trim pure leading/trailing whitespace so split word boxes sit cleanly at their exact visual X
        while (idxA < idxB && m.chars[idxA].isSpace) idxA++;
        while (idxB > idxA && m.chars[idxB - 1].isSpace) idxB--;
        if (idxA >= idxB) continue;

        const firstChar = m.chars[idxA];
        const lastChar = m.chars[idxB - 1];
        const sliceStart = firstChar.startOffset;
        const sliceEnd = lastChar.endOffset;
        const contentSlice = origText.content.slice(sliceStart, sliceEnd);
        if (!contentSlice) continue;

        const runsSlice = extractRunsSlice(origText, sliceStart, sliceEnd);
        const estW = Math.max(4, lastChar.x1 - firstChar.x0);
        const estH = Math.max(12, m.yBottom - m.yTop);

        newObjects.push(
          createTextPieceObject(
            origObj,
            { content: contentSlice, runs: runsSlice },
            firstChar.x0,
            line.y,
            estW,
            estH,
            effScale
          )
        );
      }
      lIdx++;
      continue;
    }

    // Collect contiguous uncut lines until a cut line or horizontal gap cut
    const groupStart = lIdx;
    while (
      lIdx + 1 < lines.length &&
      splitsByLine[lIdx + 1].size === 0 &&
      !lineGapCuts.has(lIdx)
    ) {
      lIdx++;
    }
    const groupEnd = lIdx;

    const firstLine = lines[groupStart];
    const lastLine = lines[groupEnd];
    const sliceStart = firstLine.startOffset;
    const sliceEnd = lastLine.endOffset;
    const contentSlice = origText.content.slice(sliceStart, sliceEnd);

    if (contentSlice.length > 0) {
      const runsSlice = extractRunsSlice(origText, sliceStart, sliceEnd);
      if (groupStart === groupEnd) {
        // Single uncut line — place tightly at its exact laid-out x/y
        const m = lineMetrics[groupStart];
        const nonSpaceChars = m.chars.filter((c) => !c.isSpace);
        if (nonSpaceChars.length > 0) {
          const x0 = nonSpaceChars[0].x0;
          const x1 = nonSpaceChars[nonSpaceChars.length - 1].x1;
          const sOff = nonSpaceChars[0].startOffset;
          const eOff = nonSpaceChars[nonSpaceChars.length - 1].endOffset;
          newObjects.push(
            createTextPieceObject(
              origObj,
              {
                content: origText.content.slice(sOff, eOff),
                runs: extractRunsSlice(origText, sOff, eOff),
              },
              x0,
              firstLine.y,
              Math.max(4, x1 - x0),
              Math.max(12, m.yBottom - m.yTop),
              effScale
            )
          );
        }
      } else {
        // Multi-line uncut block — preserve original width, alignment, and vertical baseline
        const pieceObj = cloneDeep(origObj);
        pieceObj.id = createId('obj');
        pieceObj.name = formatTextLayerName(contentSlice);
        pieceObj.hasCustomName = false;
        pieceObj.text.content = contentSlice;
        pieceObj.text.runs = runsSlice;
        if (effScale && Math.abs(effScale - 1) > 1e-3) {
          pieceObj.text.boxMode = 'fixed-width';
          scaleTextMetricsUniform(pieceObj.text, effScale);
        }
        normalizeTextConfig(pieceObj.text);
        const testLayout = layoutTextBox(pieceObj.text, boxW, boxH);
        const newBaseY = testLayout.lines[0]?.y ?? firstLine.y;
        const localTopY = firstLine.y - newBaseY;
        const finalH = Math.max(20, Math.ceil((lastLine.y + lastLine.descent) - (firstLine.y - firstLine.ascent) + 8));
        const worldCenter = localToWorld(origObj, {
          x: boxW * 0.5,
          y: localTopY + finalH * 0.5,
        });
        pieceObj.transform = {
          ...origObj.transform,
          x: worldCenter.x - boxW * 0.5,
          y: worldCenter.y - finalH * 0.5,
          width: boxW,
          height: finalH,
          pivotX: 0.5,
          pivotY: 0.5,
        };
        newObjects.push(pieceObj);
      }
    }

    lIdx++;
  }

  if (newObjects.length < 2) {
    return noOp;
  }

  return {
    modified: true,
    objects: newObjects,
    intersections,
    affectedSegments,
  };
}
