import assert from 'node:assert/strict';
import test from 'node:test';
import { fitTextObjectBounds, scaleTextObjectMetrics } from './textRenderer.js';

function makeTextObj(content = 'Novo Texto', fontSize = 36, overrides = {}) {
  return {
    id: 'txt_1',
    kind: 'text',
    transform: { x: 100, y: 100, width: 320, height: 80, ...(overrides.transform || {}) },
    text: {
      content,
      fontSize,
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: 400,
      lineHeight: 1.3,
      align: 'left',
      boxMode: 'free',
      runs: [{ id: 'r1', text: content, style: {} }],
      ...(overrides.text || {}),
    },
  };
}

test('fitTextObjectBounds grows and shrinks free text box with font size and text length', () => {
  const obj = makeTextObj('Oi', 16, { transform: { x: 100, y: 100, width: 400, height: 200 } });
  assert.equal(fitTextObjectBounds(obj), true);
  const smallW = obj.transform.width;
  const smallH = obj.transform.height;
  assert.ok(smallW < 120, `expected compact width, got ${smallW}`);
  assert.ok(smallH < 60, `expected compact height, got ${smallH}`);

  obj.text.content = 'Texto bem mais comprido agora';
  obj.text.runs = [{ id: 'r1', text: obj.text.content, style: {} }];
  obj.text.fontSize = 64;
  fitTextObjectBounds(obj);
  assert.ok(obj.transform.width > smallW * 2);
  assert.ok(obj.transform.height > smallH * 2);

  obj.text.content = 'A';
  obj.text.runs = [{ id: 'r1', text: 'A', style: {} }];
  obj.text.fontSize = 18;
  fitTextObjectBounds(obj);
  assert.ok(obj.transform.width < smallW * 1.5);
  assert.ok(obj.transform.height < smallH * 1.5);
});

test('fitTextObjectBounds preserves horizontal anchor for center and right alignment', () => {
  const centered = makeTextObj('Curto', 32, {
    transform: { x: 100, y: 50, width: 400, height: 80 },
    text: { align: 'center' },
  });
  const oldCenter = centered.transform.x + centered.transform.width / 2;
  fitTextObjectBounds(centered);
  assert.ok(Math.abs((centered.transform.x + centered.transform.width / 2) - oldCenter) < 0.01);

  const right = makeTextObj('Curto', 32, {
    transform: { x: 100, y: 50, width: 400, height: 80 },
    text: { align: 'right' },
  });
  const oldRight = right.transform.x + right.transform.width;
  fitTextObjectBounds(right);
  assert.ok(Math.abs((right.transform.x + right.transform.width) - oldRight) < 0.01);
});

test('fitTextObjectBounds keeps width in fixed-width mode and skips fixed-box/curved text', () => {
  const fw = makeTextObj('Uma frase longa que quebra em varias linhas dentro da largura fixa', 24, {
    transform: { x: 0, y: 0, width: 220, height: 300 },
    text: { boxMode: 'fixed-width' },
  });
  fitTextObjectBounds(fw);
  assert.equal(fw.transform.width, 220);
  assert.ok(fw.transform.height < 300);

  const fb = makeTextObj('Fixo', 24, {
    transform: { x: 0, y: 0, width: 220, height: 140 },
    text: { boxMode: 'fixed-box' },
  });
  assert.equal(fitTextObjectBounds(fb), false);
  assert.equal(fb.transform.width, 220);
  assert.equal(fb.transform.height, 140);
});

test('scaleTextObjectMetrics scales base and rich-text run sizes proportionally and clamps bounds', () => {
  const obj = makeTextObj('Titulo Sub', 40, {
    text: {
      paragraphSpacing: 10,
      letterSpacing: 2,
      runs: [
        { id: 'r1', text: 'Titulo ', style: {} },
        { id: 'r2', text: 'Sub', style: { fontSize: 20, baselineShift: -4, strokeWidth: 2 } },
      ],
    },
  });
  const snap = {
    textFontSize: 40,
    textParagraphSpacing: 10,
    textLetterSpacing: 2,
    textBaselineShift: 0,
    textStrokeWidth: 0,
    textRuns: structuredClone(obj.text.runs),
  };

  scaleTextObjectMetrics(obj, snap, 1.5);
  assert.equal(obj.text.fontSize, 60);
  assert.equal(obj.text.runs[1].style.fontSize, 30);
  assert.equal(obj.text.paragraphSpacing, 15);
  assert.equal(obj.text.letterSpacing, 3);
  assert.equal(obj.text.runs[1].style.baselineShift, -6);
  assert.equal(obj.text.runs[1].style.strokeWidth, 3);

  scaleTextObjectMetrics(obj, snap, 0.01);
  assert.equal(obj.text.fontSize, 4);
  assert.equal(obj.text.runs[1].style.fontSize, 4);

  scaleTextObjectMetrics(obj, snap, 50);
  assert.equal(obj.text.fontSize, 2000);
  assert.equal(obj.text.runs[1].style.fontSize, 1000);

  scaleTextObjectMetrics(obj, snap, 500);
  assert.equal(obj.text.fontSize, 10000);
  assert.equal(obj.text.runs[1].style.fontSize, 5000);
});
