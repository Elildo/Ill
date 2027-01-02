import { getRunBounds, normalizeTextConfig } from './richTextEngine.js';

let _measureCtx = null;
function getMeasureCtx() {
  if (_measureCtx) return _measureCtx;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    _measureCtx = c.getContext('2d');
  }
  return _measureCtx;
}

export function hyphenateWordPt(word) {
  if (!word || word.length < 6) return [word];
  const vowels = /[aeiouáéíóúâêôãõ]/i;
  const parts = [];
  let start = 0;
  for (let i = 2; i < word.length - 2; i++) {
    if (vowels.test(word[i]) && !vowels.test(word[i + 1]) && vowels.test(word[i + 2])) {
      parts.push(word.slice(start, i + 1));
      start = i + 1;
    }
  }
  parts.push(word.slice(start));
  return parts.length > 1 ? parts : [word];
}

export function applyCaseTransform(str, mode) {
  if (!mode || mode === 'none') return str;
  if (mode === 'uppercase') return str.toUpperCase();
  if (mode === 'lowercase') return str.toLowerCase();
  if (mode === 'capitalize') {
    return str.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
  }
  return str;
}

export function resolveStyledSegments(text, scaleFactor = 1) {
  normalizeTextConfig(text);
  const bounds = getRunBounds(text);
  const subScale = Number.isFinite(Number(text.subScale)) ? Number(text.subScale) : 0.68;
  const supOffset = Number.isFinite(Number(text.supOffset)) ? Number(text.supOffset) : -0.35;
  const subOffset = Number.isFinite(Number(text.subOffset)) ? Number(text.subOffset) : 0.25;

  return bounds.map((b) => {
    const s = b.resolvedStyle;
    const rawText = b.text;
    const renderedText = applyCaseTransform(rawText, s.caseTransform);
    const fontSize = Math.max(4, (s.fontSize || 36) * scaleFactor);
    const scriptScale = s.script !== 'normal' ? subScale : 1;
    const scaleX = Number.isFinite(Number(s.scaleX)) ? Number(s.scaleX) : 100;
    const scaleY = Number.isFinite(Number(s.scaleY)) ? Number(s.scaleY) : 100;
    const baselineShift = (Number(s.baselineShift) || 0) * scaleFactor;
    const scriptDy =
      s.script === 'superscript'
        ? fontSize * supOffset
        : s.script === 'subscript'
        ? fontSize * subOffset
        : 0;

    return {
      runId: b.id,
      runIndex: b.index,
      startOffset: b.start,
      endOffset: b.end,
      rawText,
      text: renderedText,
      fontFamily: s.fontFamily,
      fontSize,
      effectiveFontSize: fontSize * scriptScale,
      fontWeight: s.bold ? Math.max(700, s.fontWeight || 700) : s.fontWeight || 400,
      fontStyle: s.fontStyle || (s.italic ? 'italic' : 'normal'),
      bold: Boolean(s.bold),
      italic: s.fontStyle === 'italic' || Boolean(s.italic),
      underline: Boolean(s.underline),
      strikethrough: Boolean(s.strikethrough),
      decorationStyle: s.decorationStyle || 'solid',
      decorationColor: s.decorationColor || null,
      color: s.color,
      fillType: s.fillType === 'gradient' ? 'gradient' : 'solid',
      gradientFrom: s.gradientFrom || '#A78BFA',
      gradientTo: s.gradientTo || '#38BDF8',
      gradientAngle: Number.isFinite(Number(s.gradientAngle)) ? Number(s.gradientAngle) : 0,
      backgroundColor: s.backgroundColor || null,
      backgroundPadding: (s.backgroundPadding !== undefined ? Number(s.backgroundPadding) : 3) * scaleFactor,
      backgroundRadius: (s.backgroundRadius !== undefined ? Number(s.backgroundRadius) : 3) * scaleFactor,
      backgroundAlignX: s.backgroundAlignX === 'left' || s.backgroundAlignX === 'right' ? s.backgroundAlignX : 'center',
      backgroundAlignY: s.backgroundAlignY === 'top' || s.backgroundAlignY === 'bottom' ? s.backgroundAlignY : 'middle',
      letterSpacing: (Number(s.letterSpacing) || 0) * scaleFactor,
      wordSpacing: (Number(s.wordSpacing) || 0) * scaleFactor,
      kerning: s.kerning ?? 'auto',
      scaleX,
      scaleY,
      skewX: Number.isFinite(Number(s.skewX)) ? Number(s.skewX) : 0,
      baselineShift,
      baselineDy: scriptDy - baselineShift,
      opacity: s.opacity !== undefined ? Number(s.opacity) : 1,
      strokeColor: s.strokeColor ?? '#000000',
      strokeWidth: (Number(s.strokeWidth) || 0) * scaleFactor,
      glowColor: s.glowColor || '#38BDF8',
      glowBlur: (Number(s.glowBlur) || 0) * scaleFactor,
      script: s.script || 'normal',
      caseTransform: s.caseTransform || 'none',
      smallCaps: Boolean(s.smallCaps),
      link: s.link || '',
    };
  });
}

function measureCharWidthFallback(ch, seg) {
  const fs = seg.effectiveFontSize * ((seg.scaleX || 100) / 100);
  if (ch === ' ') return fs * 0.28 + (seg.wordSpacing || 0) + (seg.letterSpacing || 0);
  let factor = 0.56;
  if (/[ilIjtfr.,;:'"!|]/.test(ch)) factor = 0.28;
  else if (/[mwMW@%]/.test(ch)) factor = 0.82;
  else if (/[A-Z0-9]/.test(ch)) factor = 0.64;
  if (seg.bold || seg.fontWeight >= 700) factor *= 1.04;
  return fs * factor + (seg.letterSpacing || 0);
}

export function measureStringWithAdvances(str, seg) {
  if (!str) return { width: 0, advances: [] };
  const ctx = getMeasureCtx();
  const sx = (seg.scaleX || 100) / 100;
  const effFs = seg.effectiveFontSize;
  const ls = seg.letterSpacing || 0;
  const ws = seg.wordSpacing || 0;

  if (!ctx) {
    const advances = [];
    let total = 0;
    for (let i = 0; i < str.length; i++) {
      const w = measureCharWidthFallback(str[i], seg);
      advances.push(w);
      total += w;
    }
    return { width: total, advances };
  }

  const styleKw = seg.fontStyle === 'oblique' ? 'oblique' : seg.fontStyle === 'italic' ? 'italic' : 'normal';
  const variantKw = seg.smallCaps ? 'small-caps ' : '';
  ctx.font = `${styleKw} ${variantKw}${seg.fontWeight || 400} ${effFs}px "${seg.fontFamily}", sans-serif`;

  const advances = new Array(str.length);
  let total = 0;
  let prevAccum = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    // Prefix delta captures Canvas kerning accurately!
    const accum = ctx.measureText(str.slice(0, i + 1)).width;
    let cw = Math.max(0, (accum - prevAccum) * sx);
    prevAccum = accum;
    if (ch === ' ') cw += ws;
    cw += ls;
    advances[i] = cw;
    total += cw;
  }
  return { width: total, advances };
}

function buildParagraphTokens(paraRuns) {
  const tokens = [];
  for (const r of paraRuns) {
    const pieces = r.text.match(/\S+|\s+/g) || [];
    let localPos = 0;
    for (const p of pieces) {
      const rawSlice = r.rawText.slice(localPos, localPos + p.length);
      const isSpace = /^\s+$/.test(p);
      const { width, advances } = measureStringWithAdvances(p, r);
      tokens.push({
        ...r,
        text: p,
        rawText: rawSlice,
        startOffset: r.startOffset + localPos,
        endOffset: r.startOffset + localPos + p.length,
        isSpace,
        width,
        advances,
      });
      localPos += p.length;
    }
  }
  return tokens;
}

export function layoutTextBox(text, boxWidth, boxHeight) {
  normalizeTextConfig(text);
  const cols = Math.max(1, text.columns || 1);
  const gap = cols > 1 ? text.columnGap || 20 : 0;
  const colW = Math.max(40, (boxWidth - gap * (cols - 1)) / cols);

  const attemptLayout = (scaleFactor) => {
    const segs = resolveStyledSegments(text, scaleFactor);
    const paragraphs = [];

    // Split segments by '\n' preserving exact character offsets across paragraphs
    let currentPara = { segs: [], startOffset: 0, endOffset: 0 };
    let globalCursor = 0;

    for (const seg of segs) {
      const parts = seg.text.split('\n');
      const rawParts = seg.rawText.split('\n');
      let segLocalStart = 0;
      parts.forEach((partText, idx) => {
        const partRaw = rawParts[idx] ?? partText;
        const partStart = seg.startOffset + segLocalStart;
        const partEnd = partStart + partText.length;

        if (partText.length > 0) {
          currentPara.segs.push({
            ...seg,
            text: partText,
            rawText: partRaw,
            startOffset: partStart,
            endOffset: partEnd,
          });
        }
        currentPara.endOffset = partEnd;
        globalCursor = partEnd;
        segLocalStart += partText.length;

        if (idx < parts.length - 1) {
          paragraphs.push(currentPara);
          globalCursor += 1; // newline char
          segLocalStart += 1;
          currentPara = { segs: [], startOffset: globalCursor, endOffset: globalCursor };
        }
      });
    }
    paragraphs.push(currentPara);

    const lines = [];
    const baseFontSize = (text.fontSize || 36) * scaleFactor;
    const baseLineH = text.lineHeight || 1.3;
    let curCol = 0;
    let curY = baseFontSize;

    for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
      const para = paragraphs[pIdx];
      const prefix =
        text.listType === 'bullet'
          ? '• '
          : text.listType === 'number' || text.listType === 'numbered'
          ? `${pIdx + 1}. `
          : text.listType === 'dash'
          ? '— '
          : '';
      const paraSegs = [...para.segs];
      const prefixSeg = prefix
        ? {
            ...(paraSegs[0] || resolveStyledSegments({ ...text, runs: undefined, content: '' }, scaleFactor)[0]),
            text: prefix,
            rawText: '',
            startOffset: para.startOffset,
            endOffset: para.startOffset,
            isPrefix: true,
          }
        : null;

      let tokens = buildParagraphTokens(paraSegs);
      if (prefixSeg) {
        const { width, advances } = measureStringWithAdvances(prefix, prefixSeg);
        tokens.unshift({
          ...prefixSeg,
          isSpace: false,
          width,
          advances,
        });
      }

      if (text.hyphenation) {
        const expanded = [];
        for (const tk of tokens) {
          if (!tk.isSpace && !tk.isPrefix && tk.width > colW * 0.8) {
            const parts = hyphenateWordPt(tk.text);
            if (parts.length > 1) {
              let off = 0;
              parts.forEach((pt, idx) => {
                const sub = idx < parts.length - 1 ? `${pt}-` : pt;
                const { width, advances } = measureStringWithAdvances(sub, tk);
                expanded.push({
                  ...tk,
                  text: sub,
                  rawText: tk.rawText.slice(off, off + pt.length),
                  startOffset: tk.startOffset + off,
                  endOffset: tk.startOffset + off + pt.length,
                  width,
                  advances,
                });
                off += pt.length;
              });
              continue;
            }
          }
          expanded.push(tk);
        }
        tokens = expanded;
      }

      let currentTokens = [];
      let currentWidth = 0;
      let isParaStart = true;

      const flushLine = (endOffsetForEmpty, isParagraphLastLine = false) => {
        const indent = isParaStart ? text.firstLineIndent || 0 : 0;
        const avail = colW - indent;

        // Compute visible content width (ignoring trailing whitespace tokens for center/right/justify)
        let lastNonSpaceIdx = currentTokens.length - 1;
        while (lastNonSpaceIdx >= 0 && currentTokens[lastNonSpaceIdx].isSpace && !currentTokens[lastNonSpaceIdx].isPrefix) {
          lastNonSpaceIdx--;
        }
        let trailingSpaceWidth = 0;
        for (let i = lastNonSpaceIdx + 1; i < currentTokens.length; i++) {
          trailingSpaceWidth += currentTokens[i].width;
        }
        let contentWidth = Math.max(0, currentWidth - trailingSpaceWidth);

        // Apply real typographic justification on wrapped lines with >= 2 words
        let isJustifiedLine = false;
        if (text.align === 'justify' && !isParagraphLastLine && lastNonSpaceIdx > 0) {
          const internalSpaceTokens = [];
          let totalSpaceChars = 0;
          for (let i = 0; i < lastNonSpaceIdx; i++) {
            const tk = currentTokens[i];
            if (tk.isSpace && !tk.isPrefix) {
              internalSpaceTokens.push(tk);
              totalSpaceChars += Math.max(1, tk.text.length);
            }
          }
          const extraSpace = avail - contentWidth;
          if (internalSpaceTokens.length > 0 && extraSpace > 0.5 && extraSpace < avail * 0.55) {
            const perCharAdd = extraSpace / totalSpaceChars;
            for (const st of internalSpaceTokens) {
              const cnt = Math.max(1, st.text.length);
              st.width += perCharAdd * cnt;
              st.advances = st.advances.map((a) => a + perCharAdd);
            }
            contentWidth += extraSpace;
            isJustifiedLine = true;
          }
        }

        const alignNeedsTrim = text.align === 'center' || text.align === 'right' || text.align === 'justify';
        const effectiveMeasureWidth = alignNeedsTrim ? contentWidth : currentWidth;

        let maxFs = baseFontSize;
        let maxScaleY = 100;
        let maxLiftUp = 0;
        let maxDropDown = 0;

        currentTokens.forEach((tk) => {
          const eff = tk.effectiveFontSize * ((tk.scaleY || 100) / 100);
          maxFs = Math.max(maxFs, eff);
          maxScaleY = Math.max(maxScaleY, tk.scaleY || 100);
          maxLiftUp = Math.max(maxLiftUp, Math.max(0, -tk.baselineDy) + eff * 0.85);
          maxDropDown = Math.max(maxDropDown, Math.max(0, tk.baselineDy) + eff * 0.25);
        });

        const lineHeightPx = Math.max(baseFontSize * baseLineH, maxFs * baseLineH);
        if (lines.length === 0) {
          curY = Math.max(baseFontSize, maxLiftUp * 1.05);
        } else if (cols > 1 && curY + lineHeightPx > boxHeight && curCol < cols - 1) {
          curCol++;
          curY = Math.max(baseFontSize, maxLiftUp * 1.05);
        }

        // Merge adjacent tokens sharing the same runId (skip space merge on justified lines so each word gets exact x)
        const mergedSegs = [];
        for (const tk of currentTokens) {
          const prev = mergedSegs[mergedSegs.length - 1];
          if (
            prev &&
            !isJustifiedLine &&
            !prev.isPrefix &&
            !tk.isPrefix &&
            prev.runId === tk.runId &&
            prev.endOffset === tk.startOffset
          ) {
            prev.text += tk.text;
            prev.rawText += tk.rawText;
            prev.endOffset = tk.endOffset;
            prev.width += tk.width;
            prev.advances.push(...tk.advances);
          } else {
            mergedSegs.push({
              ...tk,
              advances: [...tk.advances],
            });
          }
        }

        const colX = curCol * (colW + gap);
        let xStart = colX + indent;
        if (text.align === 'center') {
          xStart = colX + (colW - effectiveMeasureWidth) / 2;
        } else if (text.align === 'right') {
          xStart = colX + colW - effectiveMeasureWidth;
        }

        let segCursorX = xStart;
        mergedSegs.forEach((seg) => {
          seg.x = segCursorX;
          const eff = seg.effectiveFontSize * ((seg.scaleY || 100) / 100);
          seg.effectiveAscent = eff * 0.82;
          seg.effectiveDescent = eff * 0.22;
          segCursorX += seg.width;
        });

        const lineStartOffset =
          mergedSegs.find((s) => !s.isPrefix)?.startOffset ?? endOffsetForEmpty;
        const lineEndOffset =
          [...mergedSegs].reverse().find((s) => !s.isPrefix)?.endOffset ?? endOffsetForEmpty;

        lines.push({
          columnIndex: curCol,
          y: curY,
          xStart,
          width: effectiveMeasureWidth,
          availWidth: avail,
          lineHeight: lineHeightPx,
          ascent: Math.max(baseFontSize * 0.85, maxLiftUp),
          descent: Math.max(baseFontSize * 0.25, maxDropDown),
          isParagraphStart: isParaStart,
          isJustified: isJustifiedLine,
          startOffset: lineStartOffset,
          endOffset: lineEndOffset,
          segments: mergedSegs,
        });

        curY += lineHeightPx;
        currentTokens = [];
        currentWidth = 0;
        isParaStart = false;
      };

      if (tokens.length === 0) {
        flushLine(para.startOffset, true);
      } else {
        for (const tk of tokens) {
          const avail = colW - (isParaStart ? text.firstLineIndent || 0 : 0);
          if (!tk.isSpace && currentWidth + tk.width > avail && currentTokens.length > 0) {
            flushLine(tk.startOffset, false);
            if (tk.isSpace) continue;
          }
          currentTokens.push(tk);
          currentWidth += tk.width;
        }
        if (currentTokens.length > 0) {
          flushLine(para.endOffset, true);
        }
      }

      if (pIdx < paragraphs.length - 1) {
        curY += (text.paragraphSpacing ?? 8) * scaleFactor;
      }
    }

    const totalHeight = Math.max(
      baseFontSize * baseLineH,
      lines.length > 0 ? lines[lines.length - 1].y + lines[lines.length - 1].descent : baseFontSize
    );
    const maxLineWidth = lines.reduce((m, l) => Math.max(m, l.width), 0);
    return { lines, totalHeight, maxLineWidth, effectiveFontScale: scaleFactor };
  };

  if (text.boxMode === 'fixed-box') {
    let scale = 1;
    let res = attemptLayout(scale);
    const minScale = Math.max(0.2, (text.minFontSize || 12) / Math.max(12, text.fontSize || 36));
    while (res.totalHeight > boxHeight && scale > minScale) {
      scale = Math.max(minScale, scale - 0.08);
      res = attemptLayout(scale);
      if (scale <= minScale) break;
    }
    return res;
  }

  return attemptLayout(1);
}

const FONT_SIZE_MIN = 4;
const FONT_SIZE_MAX = 10000;

function round1(val) {
  return Math.round(val * 10) / 10;
}

/**
 * Tightly fits a text object's bounding box (`transform.width` / `transform.height`)
 * to its current font size and text content while preserving horizontal alignment anchor.
 * - `free`: fits both width and height to unwrapped natural lines (+ small padding).
 * - `fixed-width`: keeps width fixed and fits height (growing or shrinking).
 * - `fixed-box`: untouched unless `options.force === true`.
 */
export function fitTextObjectBounds(textObj, options = {}) {
  if (!textObj || textObj.kind !== 'text' || !textObj.text || !textObj.transform) return false;
  const text = textObj.text;
  if (text.textPathId || Math.abs(text.arcAmount || 0) > 1) return false;
  normalizeTextConfig(text);

  const mode = text.boxMode || 'free';
  if (mode === 'fixed-box' && !options.force) return false;

  const tr = textObj.transform;
  const padX = Number.isFinite(options.padX) ? options.padX : 8;
  const padY = Number.isFinite(options.padY) ? options.padY : 8;
  const cols = Math.max(1, text.columns || 1);
  const oldW = Math.max(1, Number(tr.width) || 80);
  const oldH = Math.max(1, Number(tr.height) || 40);
  const minW = Math.max(40, Math.ceil((Number(text.fontSize) || 36) * 0.6));
  const minH = Math.max(20, Math.ceil((Number(text.fontSize) || 36) * 1.1));

  if (mode === 'fixed-width' && !options.force) {
    const measured = layoutTextBox(text, Math.max(40, oldW), oldH);
    const nextH = Math.max(minH, Math.ceil(measured.totalHeight + padY));
    if (nextH === oldH) return false;
    tr.height = nextH;
    return true;
  }

  // `free` (or forced): measure natural unwrapped line widths when single-column
  const measureW = cols === 1 ? 100000 : Math.max(40, oldW);
  const measured = layoutTextBox(text, measureW, oldH);
  const nextW = cols === 1 ? Math.max(minW, Math.ceil(measured.maxLineWidth + padX)) : oldW;
  const nextH = Math.max(minH, Math.ceil(measured.totalHeight + padY));

  if (nextW === oldW && nextH === oldH) return false;
  if (cols === 1 && nextW !== oldW) {
    if (text.align === 'center') tr.x += (oldW - nextW) * 0.5;
    else if (text.align === 'right') tr.x += (oldW - nextW);
  }
  tr.width = nextW;
  tr.height = nextH;
  return true;
}

/**
 * Scales a text object's base font size, per-run font sizes, and related typographic
 * metrics losslessly from an initial resize snapshot.
 */
export function scaleTextObjectMetrics(targetObj, origSnap, rawScale) {
  if (!targetObj || targetObj.kind !== 'text' || !targetObj.text || !origSnap) return 1;
  const scale = Math.max(0.05, Math.min(1000, Number(rawScale) || 1));
  const origFs = Math.max(1, Number(origSnap.textFontSize) || Number(targetObj.text.fontSize) || 36);
  const nextFs = Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, round1(origFs * scale)));
  const effScale = nextFs / origFs;

  const nextText = {
    ...targetObj.text,
    fontSize: nextFs,
  };

  if (typeof origSnap.textParagraphSpacing === 'number') {
    nextText.paragraphSpacing = round1(origSnap.textParagraphSpacing * effScale);
  }
  if (typeof origSnap.textLetterSpacing === 'number' && origSnap.textLetterSpacing !== 0) {
    nextText.letterSpacing = round1(origSnap.textLetterSpacing * effScale);
  }
  if (typeof origSnap.textBaselineShift === 'number' && origSnap.textBaselineShift !== 0) {
    nextText.baselineShift = round1(origSnap.textBaselineShift * effScale);
  }
  if (typeof origSnap.textStrokeWidth === 'number' && origSnap.textStrokeWidth > 0) {
    nextText.strokeWidth = Math.max(0.2, round1(origSnap.textStrokeWidth * effScale));
  }

  if (Array.isArray(origSnap.textRuns)) {
    nextText.runs = origSnap.textRuns.map((run) => {
      if (!run?.style) return { ...run };
      const st = { ...run.style };
      if (typeof st.fontSize === 'number') {
        st.fontSize = Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, round1(st.fontSize * effScale)));
      }
      if (typeof st.letterSpacing === 'number' && st.letterSpacing !== 0) {
        st.letterSpacing = round1(st.letterSpacing * effScale);
      }
      if (typeof st.baselineShift === 'number' && st.baselineShift !== 0) {
        st.baselineShift = round1(st.baselineShift * effScale);
      }
      if (typeof st.strokeWidth === 'number' && st.strokeWidth > 0) {
        st.strokeWidth = Math.max(0.2, round1(st.strokeWidth * effScale));
      }
      return { ...run, style: st };
    });
  }

  targetObj.text = nextText;
  return effScale;
}

/**
 * Finds the exact character offset in `text.content` corresponding to local `(x, y)` coordinates.
 */
export function hitTestTextPosition(text, boxWidth, boxHeight, localX, localY) {
  normalizeTextConfig(text);
  const { lines } = layoutTextBox(text, boxWidth, boxHeight);
  if (lines.length === 0) return { offset: 0, lineIndex: 0, x: 0, y: text.fontSize || 36 };

  // Pick closest line vertically
  let lineIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const top = l.y - l.ascent;
    const bottom = l.y + l.descent;
    let d = 0;
    if (localY < top) d = top - localY;
    else if (localY > bottom) d = localY - bottom;
    if (d < bestDist) {
      bestDist = d;
      lineIdx = i;
    }
  }

  const line = lines[lineIdx];
  const editableSegs = line.segments.filter((s) => !s.isPrefix);
  if (editableSegs.length === 0) {
    return { offset: line.startOffset, lineIndex: lineIdx, x: line.xStart, y: line.y };
  }

  if (localX <= editableSegs[0].x) {
    return { offset: editableSegs[0].startOffset, lineIndex: lineIdx, x: editableSegs[0].x, y: line.y };
  }

  for (const seg of editableSegs) {
    const segEndX = seg.x + seg.width;
    if (localX <= segEndX) {
      let cx = seg.x;
      for (let i = 0; i < seg.advances.length; i++) {
        const adv = seg.advances[i];
        if (localX < cx + adv * 0.5) {
          return { offset: seg.startOffset + i, lineIndex: lineIdx, x: cx, y: line.y };
        }
        cx += adv;
      }
      return { offset: seg.endOffset, lineIndex: lineIdx, x: segEndX, y: line.y };
    }
  }

  const lastSeg = editableSegs[editableSegs.length - 1];
  return { offset: lastSeg.endOffset, lineIndex: lineIdx, x: lastSeg.x + lastSeg.width, y: line.y };
}

/**
 * Computes caret coordinates and selection highlight rectangles in text-local coordinates.
 */
export function getSelectionGeometry(text, boxWidth, boxHeight, selStart, selEnd) {
  normalizeTextConfig(text);
  const { lines } = layoutTextBox(text, boxWidth, boxHeight);
  const len = text.content.length;
  const s = Math.max(0, Math.min(len, Math.min(selStart, selEnd)));
  const e = Math.max(0, Math.min(len, Math.max(selStart, selEnd)));
  const caretOffset = Math.max(0, Math.min(len, selEnd));

  const locateOffsetOnLine = (line, offset) => {
    const editableSegs = line.segments.filter((seg) => !seg.isPrefix);
    if (editableSegs.length === 0) {
      if (offset === line.startOffset) {
        return {
          x: line.xStart,
          top: line.y - line.ascent,
          bottom: line.y + line.descent,
        };
      }
      return null;
    }

    for (const seg of editableSegs) {
      if (offset >= seg.startOffset && offset <= seg.endOffset) {
        const localIdx = offset - seg.startOffset;
        let dx = 0;
        for (let i = 0; i < localIdx && i < seg.advances.length; i++) {
          dx += seg.advances[i];
        }
        const top = line.y + seg.baselineDy - seg.effectiveAscent * 1.05;
        const bottom = line.y + seg.baselineDy + seg.effectiveDescent * 1.1;
        return { x: seg.x + dx, top, bottom };
      }
    }
    return null;
  };

  let caret = {
    x: 0,
    top: 4,
    bottom: (text.fontSize || 36) * 1.1,
    height: (text.fontSize || 36) * 1.05,
    lineIndex: 0,
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (caretOffset >= l.startOffset && caretOffset <= l.endOffset) {
      const loc = locateOffsetOnLine(l, caretOffset);
      if (loc) {
        caret = {
          x: loc.x,
          top: loc.top,
          bottom: loc.bottom,
          height: Math.max(10, loc.bottom - loc.top),
          lineIndex: i,
        };
        break;
      }
    }
  }

  const rects = [];
  if (e > s) {
    lines.forEach((l) => {
      const lineTop = l.y - l.ascent * 0.96;
      const lineH = Math.max(12, l.ascent * 0.96 + l.descent * 1.05);
      const editableSegs = l.segments.filter((seg) => !seg.isPrefix);

      if (editableSegs.length === 0) {
        if (s <= l.startOffset && e > l.startOffset) {
          rects.push({ x: l.xStart, y: lineTop, width: 8, height: lineH });
        }
        return;
      }

      let segMinX = Infinity;
      let segMaxX = -Infinity;
      editableSegs.forEach((seg) => {
        if (seg.endOffset <= s || seg.startOffset >= e) return;
        const a = Math.max(0, s - seg.startOffset);
        const b = Math.min(seg.advances.length, e - seg.startOffset);
        let x1 = seg.x;
        for (let i = 0; i < a; i++) x1 += seg.advances[i];
        let x2 = x1;
        for (let i = a; i < b; i++) x2 += seg.advances[i];
        segMinX = Math.min(segMinX, x1);
        segMaxX = Math.max(segMaxX, x2);
      });

      if (isFinite(segMinX) && segMaxX > segMinX) {
        rects.push({ x: segMinX, y: lineTop, width: segMaxX - segMinX, height: lineH });
      }
    });
  }

  return { caret, rects, lines };
}

/**
 * Computes highlight fill rectangle geometry around a segment, positioning the
 * highlight box so the text aligns inside it (left/center/right, top/middle/bottom).
 */
export function computeHighlightRectGeometry(seg, lineY) {
  const padX = Number.isFinite(Number(seg.backgroundPadding)) ? Math.max(0, Number(seg.backgroundPadding)) : 3;
  const padY = Math.max(1, Math.round(padX * 0.55));
  const rx = Number.isFinite(Number(seg.backgroundRadius)) ? Math.max(0, Number(seg.backgroundRadius)) : 3;
  const alignX = seg.backgroundAlignX === 'left' || seg.backgroundAlignX === 'right' ? seg.backgroundAlignX : 'center';
  const alignY = seg.backgroundAlignY === 'top' || seg.backgroundAlignY === 'bottom' ? seg.backgroundAlignY : 'middle';

  const totalPadX = padX * 2;
  const padLeft = alignX === 'left' ? 0 : alignX === 'right' ? totalPadX : padX;
  const padTop = alignY === 'top' ? 0 : alignY === 'bottom' ? padY : padY * 0.45;

  const baseTop = lineY + (seg.baselineDy || 0) - (seg.effectiveAscent || 0) * 1.04;
  const baseH = Math.max(4, ((seg.effectiveAscent || 0) + (seg.effectiveDescent || 0)) * 1.14);

  return {
    x: seg.x - padLeft,
    y: baseTop - padTop,
    width: seg.width + totalPadX,
    height: Math.max(4, baseH + padY),
    rx,
    padX,
    padY,
    padLeft,
    padTop,
    alignX,
    alignY,
  };
}

/**
 * Computes merged, padded, rounded highlight rectangles per line so adjacent runs
 * with identical background styles form a seamless typographic highlight chip.
 */
export function computeLineHighlightRects(line) {
  const rects = [];
  if (!line || !Array.isArray(line.segments)) return rects;
  for (const seg of line.segments) {
    if (!seg.backgroundColor || !(seg.width > 0)) continue;
    const g = computeHighlightRectGeometry(seg, line.y);
    const op = seg.opacity !== undefined && seg.opacity < 1 ? seg.opacity : undefined;

    const prev = rects[rects.length - 1];
    if (
      prev &&
      prev.fill === seg.backgroundColor &&
      prev.opacity === op &&
      prev.alignX === g.alignX &&
      prev.alignY === g.alignY &&
      Math.abs(prev.rx - g.rx) < 0.2 &&
      Math.abs(prev.y - g.y) < 1.2 &&
      Math.abs(prev.height - g.height) < 1.2 &&
      g.x <= prev.x + prev.width + 2
    ) {
      prev.width = Math.max(prev.x + prev.width, g.x + g.width) - prev.x;
    } else {
      rects.push({
        x: g.x,
        y: g.y,
        width: g.width,
        height: g.height,
        rx: g.rx,
        fill: seg.backgroundColor,
        opacity: op,
        alignX: g.alignX,
        alignY: g.alignY,
      });
    }
  }
  return rects;
}
