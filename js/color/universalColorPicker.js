/**
 * Universal Modern Custom Color Picker Panel for EVERY <input type="color"> in Illustra Studio.
 * - Intercepts native OS color dialogs across all panels, toolbars, modals, and the Animator.
 * - Features:
 *   • Live 2D Saturation/Brightness canvas + Rainbow Hue slider
 *   • RGB / HSL / HSV interactive gradient sliders + numeric inputs
 *   • HEX input with live validation, copy button, EyeDropper (when supported), Before/After compare
 *   • Global synchronized Color History (shared with main studio color store)
 *   • Favorites toggle & quick grid + built-in and user-saved Palettes + "+ Salvar na paleta"
 *   • Dynamic Harmonies (Complementar, Análogas, Tríade) & Tints/Shades ramp
 *   • Adaptive layout: Floating Popover on Desktop (>=640px) · Bottom Sheet on Mobile (<640px)
 *   • Adaptive surface: Light Liquid Glass inside Animator/light themes · Dark Glass in studio
 */

import { el } from '../core/dom.js';
import { createId } from '../core/id.js';
import { icon } from '../ui/icons.js';
import {
  clampByte,
  clampNum,
  createSwatchEntry,
  formatHex,
  hslToRgb,
  hsvToRgb,
  loadColorStore,
  parseHex,
  pushColorHistory,
  rgbToHsl,
  rgbToHsv,
  saveColorStore,
  subscribeColorStoreChanges,
} from './colorEngine.js';

const nativeColorValueSetter =
  typeof HTMLInputElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    : null;

function setInputHexValue(inputEl, hex6) {
  if (!inputEl) return;
  const clean = String(hex6 || '#8B5CF6').toLowerCase();
  if (nativeColorValueSetter) {
    nativeColorValueSetter.call(inputEl, clean);
  } else {
    inputEl.value = clean;
  }
}

function normalizeHex6(raw, fallback = '#8B5CF6') {
  const res = parseHex(String(raw || ''));
  return res.ok ? res.hex6 : fallback;
}

function emitLiveInput(inputEl, hex6) {
  if (!inputEl || !inputEl.isConnected) return false;
  const norm = normalizeHex6(hex6);
  setInputHexValue(inputEl, norm);
  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

function emitCommitChange(inputEl, hex6) {
  if (!inputEl || !inputEl.isConnected) return false;
  const norm = normalizeHex6(hex6);
  setInputHexValue(inputEl, norm);
  inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function contrastTextColor(r, g, b) {
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.56 ? '#0F172A' : '#FFFFFF';
}

function wrapHue(h) {
  return ((Math.round(h) % 360) + 360) % 360;
}

function computeHarmonies(r, g, b) {
  const { h, s, l } = rgbToHsl(r, g, b);
  const sat = Math.max(20, s);
  const lum = clampNum(l, 18, 82);
  const toHex = (hh, ss, ll) => formatHex(hslToRgb(wrapHue(hh), ss, ll), { includeHash: true });
  return {
    complementary: [toHex(h, sat, lum), toHex(h + 180, sat, lum)],
    analogous: [toHex(h - 30, sat, lum), toHex(h, sat, lum), toHex(h + 30, sat, lum)],
    triadic: [toHex(h, sat, lum), toHex(h + 120, sat, lum), toHex(h + 240, sat, lum)],
    splitComp: [toHex(h, sat, lum), toHex(h + 150, sat, lum), toHex(h + 210, sat, lum)],
    shades: [90, 76, 62, 48, 34, 20].map((ll) => toHex(h, sat, ll)),
  };
}

function detectLightContext(inputEl) {
  if (!inputEl) return false;
  if (inputEl.closest?.('.anim-page-overlay')) return true;
  const html = document.documentElement;
  if (!html) return false;
  if (html.classList.contains('light') || !html.classList.contains('dark')) return true;
  return false;
}

function isMobileViewport() {
  return typeof window !== 'undefined' && window.innerWidth < 640;
}

export function installUniversalColorPicker({ onNotify } = {}) {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return () => {};
  }
  if (window.__illustraUniversalColorPickerInstalled) {
    return () => {};
  }
  window.__illustraUniversalColorPickerInstalled = true;

  let colorStore = loadColorStore();
  let activeInput = null;
  let initialHex = '#8B5CF6';
  let curRgb = { r: 139, g: 92, b: 246 };
  let curHsv = rgbToHsv(curRgb.r, curRgb.g, curRgb.b);
  let activeTab = 'picker'; // 'picker' | 'history' | 'palettes'
  let sliderMode = 'rgb'; // 'rgb' | 'hsl' | 'hsv'
  let paletteFilter = 'all'; // 'all' | 'saved' | palette.id
  let creatingPalette = false;
  let isLightMode = false;
  let scrimEl = null;
  let panelEl = null;
  let svCanvasRef = null;
  let svCursorRef = null;
  let hueThumbRef = null;
  let hexInputRef = null;
  let afterSwatchRef = null;
  let favBtnRef = null;
  let channelsHostRef = null;
  let tabBodyRef = null;
  let copyTimer = null;
  let lastDispatchedHex = '';
  let userDragged = false;

  const currentHex = () => formatHex(curRgb, { includeHash: true, includeAlpha: false });

  function isFavorite(hex6) {
    const target = hex6.toUpperCase();
    return (colorStore.favorites || []).some((sw) => String(sw.hex || '').slice(0, 7).toUpperCase() === target);
  }

  function applyColor(rgb, { fromSv = false, fromHue = false, updateHexField = true, notifyInput = true, immediate = true } = {}) {
    curRgb = { r: clampByte(rgb.r), g: clampByte(rgb.g), b: clampByte(rgb.b) };
    if (!fromSv && !fromHue) {
      const nextHsv = rgbToHsv(curRgb.r, curRgb.g, curRgb.b);
      // Preserve hue when color goes pure black/white/gray
      if (nextHsv.s === 0 || nextHsv.v === 0) {
        curHsv = { h: curHsv.h, s: nextHsv.s, v: nextHsv.v };
      } else {
        curHsv = nextHsv;
      }
    }
    const hex6 = currentHex();
    if (afterSwatchRef) afterSwatchRef.style.background = hex6;
    if (hexInputRef && updateHexField && document.activeElement !== hexInputRef) {
      hexInputRef.value = hex6;
      hexInputRef.classList.remove('is-invalid');
    }
    if (favBtnRef) {
      const fav = isFavorite(hex6);
      favBtnRef.classList.toggle('is-active', fav);
      favBtnRef.title = fav ? 'Remover das favoritas' : 'Adicionar às favoritas';
    }
    drawSvAndCursors();
    syncSliderVisuals();
    if (notifyInput && immediate && activeInput && hex6 !== lastDispatchedHex) {
      lastDispatchedHex = hex6;
      emitLiveInput(activeInput, hex6);
    }
  }

  function applyHex(hex6, opts = {}) {
    const parsed = parseHex(hex6);
    if (!parsed.ok) return false;
    userDragged = true;
    applyColor(parsed, opts);
    return true;
  }

  function drawSvAndCursors() {
    if (svCanvasRef) {
      const ctx = svCanvasRef.getContext('2d');
      if (ctx) {
        const w = svCanvasRef.width;
        const h = svCanvasRef.height;
        const pure = hsvToRgb(curHsv.h, 100, 100);
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = `rgb(${pure.r}, ${pure.g}, ${pure.b})`;
        ctx.fillRect(0, 0, w, h);

        const whiteGrad = ctx.createLinearGradient(0, 0, w, 0);
        whiteGrad.addColorStop(0, 'rgba(255,255,255,1)');
        whiteGrad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = whiteGrad;
        ctx.fillRect(0, 0, w, h);

        const blackGrad = ctx.createLinearGradient(0, 0, 0, h);
        blackGrad.addColorStop(0, 'rgba(0,0,0,0)');
        blackGrad.addColorStop(1, 'rgba(0,0,0,1)');
        ctx.fillStyle = blackGrad;
        ctx.fillRect(0, 0, w, h);
      }
    }
    if (svCursorRef) {
      svCursorRef.style.left = `${clampNum(curHsv.s, 0, 100)}%`;
      svCursorRef.style.top = `${clampNum(100 - curHsv.v, 0, 100)}%`;
      svCursorRef.style.background = currentHex();
    }
    if (hueThumbRef) {
      const pure = hsvToRgb(curHsv.h, 100, 100);
      hueThumbRef.style.left = `${clampNum((curHsv.h / 360) * 100, 0, 100)}%`;
      hueThumbRef.style.background = `rgb(${pure.r}, ${pure.g}, ${pure.b})`;
    }
  }

  function getChannelSpecs() {
    if (sliderMode === 'hsl') {
      const hsl = rgbToHsl(curRgb.r, curRgb.g, curRgb.b);
      return [
        {
          key: 'h', label: 'H', min: 0, max: 360, unit: '°', val: hsl.h,
          bg: 'linear-gradient(90deg,#ff0000,#ffff00,#00ff00,#00ffff,#0000ff,#ff00ff,#ff0000)',
          onSet: (v) => {
            curHsv.h = wrapHue(v);
            applyColor(hslToRgb(v, hsl.s, hsl.l), { fromHue: true });
          },
        },
        {
          key: 's', label: 'S', min: 0, max: 100, unit: '%', val: hsl.s,
          bg: `linear-gradient(90deg,${formatHex(hslToRgb(hsl.h, 0, hsl.l))},${formatHex(hslToRgb(hsl.h, 100, hsl.l))})`,
          onSet: (v) => applyColor(hslToRgb(hsl.h, v, hsl.l)),
        },
        {
          key: 'l', label: 'L', min: 0, max: 100, unit: '%', val: hsl.l,
          bg: `linear-gradient(90deg,#000000,${formatHex(hslToRgb(hsl.h, hsl.s, 50))},#FFFFFF)`,
          onSet: (v) => applyColor(hslToRgb(hsl.h, hsl.s, v)),
        },
      ];
    }
    if (sliderMode === 'hsv') {
      return [
        {
          key: 'h', label: 'H', min: 0, max: 360, unit: '°', val: Math.round(curHsv.h),
          bg: 'linear-gradient(90deg,#ff0000,#ffff00,#00ff00,#00ffff,#0000ff,#ff00ff,#ff0000)',
          onSet: (v) => {
            curHsv.h = wrapHue(v);
            applyColor(hsvToRgb(curHsv.h, curHsv.s, curHsv.v), { fromHue: true });
          },
        },
        {
          key: 's', label: 'S', min: 0, max: 100, unit: '%', val: Math.round(curHsv.s),
          bg: `linear-gradient(90deg,${formatHex(hsvToRgb(curHsv.h, 0, curHsv.v))},${formatHex(hsvToRgb(curHsv.h, 100, curHsv.v))})`,
          onSet: (v) => {
            curHsv.s = clampNum(v, 0, 100);
            applyColor(hsvToRgb(curHsv.h, curHsv.s, curHsv.v), { fromSv: true });
          },
        },
        {
          key: 'v', label: 'V', min: 0, max: 100, unit: '%', val: Math.round(curHsv.v),
          bg: `linear-gradient(90deg,#000000,${formatHex(hsvToRgb(curHsv.h, curHsv.s, 100))})`,
          onSet: (v) => {
            curHsv.v = clampNum(v, 0, 100);
            applyColor(hsvToRgb(curHsv.h, curHsv.s, curHsv.v), { fromSv: true });
          },
        },
      ];
    }
    return [
      {
        key: 'r', label: 'R', min: 0, max: 255, unit: '', val: curRgb.r,
        bg: `linear-gradient(90deg,rgb(0,${curRgb.g},${curRgb.b}),rgb(255,${curRgb.g},${curRgb.b}))`,
        onSet: (v) => applyColor({ ...curRgb, r: clampByte(v) }),
      },
      {
        key: 'g', label: 'G', min: 0, max: 255, unit: '', val: curRgb.g,
        bg: `linear-gradient(90deg,rgb(${curRgb.r},0,${curRgb.b}),rgb(${curRgb.r},255,${curRgb.b}))`,
        onSet: (v) => applyColor({ ...curRgb, g: clampByte(v) }),
      },
      {
        key: 'b', label: 'B', min: 0, max: 255, unit: '', val: curRgb.b,
        bg: `linear-gradient(90deg,rgb(${curRgb.r},${curRgb.g},0),rgb(${curRgb.r},${curRgb.g},255))`,
        onSet: (v) => applyColor({ ...curRgb, b: clampByte(v) }),
      },
    ];
  }

  let channelDomMap = new Map();
  function syncSliderVisuals() {
    if (!channelsHostRef || channelDomMap.size === 0) return;
    getChannelSpecs().forEach((spec) => {
      const refs = channelDomMap.get(spec.key);
      if (!refs) return;
      refs.fillTrack.style.background = spec.bg;
      refs.slider.value = String(spec.val);
      if (document.activeElement !== refs.num) refs.num.value = String(spec.val);
    });
  }

  function buildChannelSliders() {
    if (!channelsHostRef) return;
    channelsHostRef.innerHTML = '';
    channelDomMap = new Map();
    getChannelSpecs().forEach((spec) => {
      const fillTrack = el('div', { className: 'ucp-ch-track', style: { background: spec.bg } });
      const slider = el('input', {
        type: 'range',
        className: 'ucp-ch-range',
        min: String(spec.min),
        max: String(spec.max),
        step: '1',
        value: String(spec.val),
        'aria-label': `Canal ${spec.label}`,
        onInput: () => {
          userDragged = true;
          spec.onSet(Number(slider.value));
        },
      });
      const num = el('input', {
        type: 'number',
        className: 'ucp-ch-num',
        min: String(spec.min),
        max: String(spec.max),
        value: String(spec.val),
        'aria-label': `Valor ${spec.label}`,
        onInput: () => {
          const n = Number(num.value);
          if (Number.isFinite(n)) {
            userDragged = true;
            spec.onSet(clampNum(n, spec.min, spec.max));
          }
        },
      });
      fillTrack.appendChild(slider);
      channelsHostRef.appendChild(
        el('div', { className: 'ucp-ch-row' }, [
          el('span', { className: 'ucp-ch-label' }, spec.label),
          fillTrack,
          num,
        ])
      );
      channelDomMap.set(spec.key, { fillTrack, slider, num });
    });
  }

  function makeSwatchBtn(hex6, { title = '', active = false, onPick, onRemove = null } = {}) {
    const clean = normalizeHex6(hex6);
    const wrap = el('div', { className: 'ucp-sw-wrap' });
    const btn = el('button', {
      type: 'button',
      className: `ucp-swatch${active ? ' is-active' : ''}`,
      title: title || clean,
      'aria-label': title || `Cor ${clean}`,
      style: { background: clean },
      onClick: (e) => {
        e.stopPropagation();
        onPick?.(clean, e);
      },
    });
    if (active) {
      const p = parseHex(clean);
      btn.appendChild(
        el('span', {
          className: 'ucp-swatch-dot',
          style: { background: p.ok ? contrastTextColor(p.r, p.g, p.b) : '#FFFFFF' },
        })
      );
    }
    wrap.appendChild(btn);
    if (onRemove) {
      wrap.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'ucp-sw-rm',
            title: 'Remover',
            'aria-label': 'Remover cor',
            onClick: (e) => {
              e.stopPropagation();
              onRemove();
            },
          },
          '×'
        )
      );
    }
    return wrap;
  }

  function toggleFavorite(hex6) {
    const target = normalizeHex6(hex6).toUpperCase();
    const exists = isFavorite(target);
    const nextFavs = exists
      ? (colorStore.favorites || []).filter((sw) => String(sw.hex || '').slice(0, 7).toUpperCase() !== target)
      : [createSwatchEntry(target), ...(colorStore.favorites || [])].slice(0, 48);
    colorStore = { ...colorStore, favorites: nextFavs };
    saveColorStore(colorStore);
    if (favBtnRef) {
      favBtnRef.classList.toggle('is-active', !exists);
      favBtnRef.title = !exists ? 'Remover das favoritas' : 'Adicionar às favoritas';
    }
    onNotify?.(!exists ? `${target} adicionada às favoritas.` : `${target} removida das favoritas.`, 'info');
    if (activeTab === 'history') renderTabBody();
  }

  function saveColorToPalette(palId, hex6) {
    const clean = normalizeHex6(hex6);
    const nextPalettes = (colorStore.palettes || []).map((p) => {
      if (p.id !== palId) return p;
      if ((p.colors || []).some((c) => String(c.hex || '').slice(0, 7).toUpperCase() === clean)) return p;
      return { ...p, colors: [...(p.colors || []), createSwatchEntry(clean)] };
    });
    colorStore = { ...colorStore, palettes: nextPalettes };
    saveColorStore(colorStore);
    onNotify?.(`Cor ${clean} salva na paleta.`, 'success');
    renderTabBody();
  }

  function renderPickerTab(host) {
    // 2D SV Canvas
    const svCanvas = el('canvas', { className: 'ucp-sv-canvas', width: '260', height: '148' });
    const svCursor = el('div', { className: 'ucp-sv-cursor' });
    const svWrap = el('div', { className: 'ucp-sv-wrap' }, [svCanvas, svCursor]);
    svCanvasRef = svCanvas;
    svCursorRef = svCursor;

    const pickSvFromEvent = (e) => {
      const rect = svWrap.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const sx = clampNum((e.clientX - rect.left) / rect.width, 0, 1);
      const sy = clampNum((e.clientY - rect.top) / rect.height, 0, 1);
      curHsv.s = sx * 100;
      curHsv.v = (1 - sy) * 100;
      userDragged = true;
      applyColor(hsvToRgb(curHsv.h, curHsv.s, curHsv.v), { fromSv: true });
    };
    let svDragging = false;
    svWrap.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      svDragging = true;
      try { svWrap.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
      pickSvFromEvent(e);
    });
    svWrap.addEventListener('pointermove', (e) => {
      if (svDragging) pickSvFromEvent(e);
    });
    const stopSv = (e) => {
      if (!svDragging) return;
      svDragging = false;
      try { svWrap.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
    };
    svWrap.addEventListener('pointerup', stopSv);
    svWrap.addEventListener('pointercancel', stopSv);

    // Rainbow Hue slider
    const hueThumb = el('div', { className: 'ucp-hue-thumb' });
    const hueTrack = el('div', { className: 'ucp-hue-track', role: 'slider', 'aria-label': 'Matiz' }, [hueThumb]);
    hueThumbRef = hueThumb;

    const pickHueFromEvent = (e) => {
      const rect = hueTrack.getBoundingClientRect();
      if (rect.width <= 0) return;
      const r = clampNum((e.clientX - rect.left) / rect.width, 0, 1);
      curHsv.h = r * 360;
      userDragged = true;
      applyColor(hsvToRgb(curHsv.h, curHsv.s, curHsv.v), { fromHue: true });
    };
    let hueDragging = false;
    hueTrack.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      hueDragging = true;
      try { hueTrack.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
      pickHueFromEvent(e);
    });
    hueTrack.addEventListener('pointermove', (e) => {
      if (hueDragging) pickHueFromEvent(e);
    });
    const stopHue = (e) => {
      if (!hueDragging) return;
      hueDragging = false;
      try { hueTrack.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
    };
    hueTrack.addEventListener('pointerup', stopHue);
    hueTrack.addEventListener('pointercancel', stopHue);

    // Mode toggle (RGB / HSL / HSV)
    const modeRow = el('div', { className: 'ucp-mode-row' }, [
      el('div', { className: 'ucp-mode-tabs' },
        ['rgb', 'hsl', 'hsv'].map((m) =>
          el(
            'button',
            {
              type: 'button',
              className: `ucp-mode-btn${sliderMode === m ? ' is-active' : ''}`,
              onClick: () => {
                sliderMode = m;
                modeRow.querySelectorAll('.ucp-mode-btn').forEach((b) => {
                  b.classList.toggle('is-active', b.textContent.toLowerCase() === m);
                });
                buildChannelSliders();
              },
            },
            m.toUpperCase()
          )
        )
      ),
    ]);

    const channelsHost = el('div', { className: 'ucp-channels' });
    channelsHostRef = channelsHost;
    buildChannelSliders();

    host.append(svWrap, hueTrack, modeRow, channelsHost);

    // Quick History Strip directly inside Picker tab for 1-tap reuse
    const hist = colorStore.history || [];
    if (hist.length > 0) {
      const hexNow = currentHex().toUpperCase();
      const row = el('div', { className: 'ucp-quick-strip' },
        hist.slice(0, 9).map((sw) => {
          const hx = normalizeHex6(sw.hex);
          return makeSwatchBtn(hx, {
            title: `Recente · ${hx}`,
            active: hx === hexNow,
            onPick: (c) => applyHex(c),
          });
        })
      );
      host.appendChild(
        el('div', { className: 'ucp-mini-section' }, [
          el('div', { className: 'ucp-mini-head' }, [
            el('span', {}, 'Recentes'),
            el(
              'button',
              {
                type: 'button',
                className: 'ucp-link-btn',
                onClick: () => switchTab('history'),
              },
              `Ver todos (${hist.length})`
            ),
          ]),
          row,
        ])
      );
    }

    drawSvAndCursors();
  }

  function renderHistoryTab(host) {
    const hexNow = currentHex().toUpperCase();
    const hist = colorStore.history || [];
    const favs = colorStore.favorites || [];

    // 1. History
    const histHead = el('div', { className: 'ucp-sec-head' }, [
      el('span', { className: 'ucp-sec-title' }, [icon('history', 13), el('span', {}, `Histórico (${hist.length})`)]),
      hist.length > 0
        ? el(
            'button',
            {
              type: 'button',
              className: 'ucp-link-btn is-danger',
              onClick: () => {
                colorStore = { ...colorStore, history: [] };
                saveColorStore(colorStore);
                renderTabBody();
              },
            },
            'Limpar'
          )
        : null,
    ]);
    const histGrid = el('div', { className: 'ucp-grid' });
    if (hist.length === 0) {
      histGrid.appendChild(el('div', { className: 'ucp-empty' }, 'Nenhuma cor usada recentemente ainda.'));
    } else {
      hist.forEach((sw) => {
        const hx = normalizeHex6(sw.hex);
        histGrid.appendChild(
          makeSwatchBtn(hx, {
            title: `${hx} · toque para aplicar`,
            active: hx === hexNow,
            onPick: (c) => {
              applyHex(c);
              renderTabBody();
            },
          })
        );
      });
    }

    // 2. Favorites
    const favHead = el('div', { className: 'ucp-sec-head' }, [
      el('span', { className: 'ucp-sec-title' }, [icon('star', 13), el('span', {}, `Favoritas (${favs.length})`)]),
      el(
        'button',
        {
          type: 'button',
          className: 'ucp-link-btn',
          onClick: () => toggleFavorite(hexNow),
        },
        isFavorite(hexNow) ? 'Remover atual' : '+ Salvar atual'
      ),
    ]);
    const favGrid = el('div', { className: 'ucp-grid' });
    if (favs.length === 0) {
      favGrid.appendChild(el('div', { className: 'ucp-empty' }, 'Salve suas cores favoritas para acesso rápido em qualquer tela.'));
    } else {
      favs.forEach((sw) => {
        const hx = normalizeHex6(sw.hex);
        favGrid.appendChild(
          makeSwatchBtn(hx, {
            title: `Favorita · ${hx}`,
            active: hx === hexNow,
            onPick: (c) => {
              applyHex(c);
              renderTabBody();
            },
            onRemove: () => toggleFavorite(hx),
          })
        );
      });
    }

    // 3. Dynamic Harmonies & Tonal Ramp
    const harms = computeHarmonies(curRgb.r, curRgb.g, curRgb.b);
    const harmBlock = el('div', { className: 'ucp-harm-wrap' }, [
      el('div', { className: 'ucp-sec-title ucp-sec-gap' }, [icon('sparkles', 13), el('span', {}, 'Harmônias e Escala Tonal')]),
      el('div', { className: 'ucp-harm-grid' }, [
        el('div', { className: 'ucp-harm-item' }, [
          el('span', { className: 'ucp-harm-label' }, 'Complementar'),
          el('div', { className: 'ucp-harm-row' }, harms.complementary.map((c) => makeSwatchBtn(c, { onPick: (x) => applyHex(x) }))),
        ]),
        el('div', { className: 'ucp-harm-item' }, [
          el('span', { className: 'ucp-harm-label' }, 'Análogas'),
          el('div', { className: 'ucp-harm-row' }, harms.analogous.map((c) => makeSwatchBtn(c, { onPick: (x) => applyHex(x) }))),
        ]),
        el('div', { className: 'ucp-harm-item' }, [
          el('span', { className: 'ucp-harm-label' }, 'Tríade'),
          el('div', { className: 'ucp-harm-row' }, harms.triadic.map((c) => makeSwatchBtn(c, { onPick: (x) => applyHex(x) }))),
        ]),
        el('div', { className: 'ucp-harm-item' }, [
          el('span', { className: 'ucp-harm-label' }, 'Dividida'),
          el('div', { className: 'ucp-harm-row' }, harms.splitComp.map((c) => makeSwatchBtn(c, { onPick: (x) => applyHex(x) }))),
        ]),
      ]),
      el('div', { className: 'ucp-harm-label' }, 'Escala (claro → escuro)'),
      el('div', { className: 'ucp-ramp' },
        harms.shades.map((c) =>
          el('button', {
            type: 'button',
            className: 'ucp-ramp-step',
            style: { background: c },
            title: c,
            onClick: () => applyHex(c),
          })
        )
      ),
    ]);

    host.append(histHead, histGrid, favHead, favGrid, harmBlock);
  }

  function renderPalettesTab(host) {
    const hexNow = currentHex().toUpperCase();
    const allPals = colorStore.palettes || [];
    const savedPals = allPals.filter((p) => !p.isBuiltIn);
    const filterChips = el('div', { className: 'ucp-filter-bar' }, [
      el(
        'button',
        {
          type: 'button',
          className: `ucp-chip${paletteFilter === 'all' ? ' is-active' : ''}`,
          onClick: () => {
            paletteFilter = 'all';
            renderTabBody();
          },
        },
        'Todas'
      ),
      el(
        'button',
        {
          type: 'button',
          className: `ucp-chip${paletteFilter === 'saved' ? ' is-active' : ''}`,
          onClick: () => {
            paletteFilter = 'saved';
            renderTabBody();
          },
        },
        `Minhas (${savedPals.length})`
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'ucp-chip is-add',
          onClick: () => {
            creatingPalette = !creatingPalette;
            renderTabBody();
          },
        },
        '+ Nova paleta'
      ),
    ]);
    host.appendChild(filterChips);

    if (creatingPalette) {
      const nameInput = el('input', {
        type: 'text',
        className: 'ucp-inline-input',
        placeholder: 'Nome da paleta...',
        maxLength: 36,
      });
      const createRow = el('div', { className: 'ucp-create-pal-row' }, [
        nameInput,
        el(
          'button',
          {
            type: 'button',
            className: 'ucp-btn is-primary ucp-btn-sm',
            onClick: () => {
              const name = nameInput.value.trim() || `Paleta ${savedPals.length + 1}`;
              const created = {
                id: createId('pal'),
                name,
                isBuiltIn: false,
                colors: [createSwatchEntry(hexNow)],
              };
              colorStore = {
                ...colorStore,
                palettes: [created, ...allPals],
              };
              saveColorStore(colorStore);
              creatingPalette = false;
              paletteFilter = 'saved';
              onNotify?.(`Paleta "${name}" criada com ${hexNow}.`, 'success');
              renderTabBody();
            },
          },
          'Criar'
        ),
      ]);
      host.appendChild(createRow);
      window.setTimeout(() => nameInput.focus(), 20);
    }

    const shown = paletteFilter === 'saved' ? savedPals : allPals;
    if (shown.length === 0) {
      host.appendChild(el('div', { className: 'ucp-empty' }, 'Nenhuma paleta criada ainda. Clique em "+ Nova paleta" acima!'));
      return;
    }

    const list = el('div', { className: 'ucp-pal-list' });
    shown.forEach((pal) => {
      const grid = el('div', { className: 'ucp-grid' });
      (pal.colors || []).forEach((sw) => {
        const hx = normalizeHex6(sw.hex);
        grid.appendChild(
          makeSwatchBtn(hx, {
            title: `${pal.name} · ${hx}`,
            active: hx === hexNow,
            onPick: (c) => applyHex(c),
          })
        );
      });
      const headRight = !pal.isBuiltIn
        ? el(
            'button',
            {
              type: 'button',
              className: 'ucp-link-btn',
              title: `Salvar ${hexNow} em "${pal.name}"`,
              onClick: () => saveColorToPalette(pal.id, hexNow),
            },
            '+ Cor atual'
          )
        : null;
      list.appendChild(
        el('div', { className: 'ucp-pal-group' }, [
          el('div', { className: 'ucp-sec-head' }, [
            el('span', { className: 'ucp-pal-name' }, [
              el('span', {}, pal.name),
              !pal.isBuiltIn ? el('span', { className: 'ucp-badge' }, 'Salva') : null,
            ]),
            headRight,
          ]),
          grid,
        ])
      );
    });
    host.appendChild(list);
  }

  function renderTabBody() {
    if (!tabBodyRef) return;
    tabBodyRef.innerHTML = '';
    svCanvasRef = null;
    svCursorRef = null;
    hueThumbRef = null;
    channelsHostRef = null;
    if (activeTab === 'picker') {
      renderPickerTab(tabBodyRef);
    } else if (activeTab === 'history') {
      renderHistoryTab(tabBodyRef);
    } else {
      renderPalettesTab(tabBodyRef);
    }
  }

  function switchTab(next) {
    activeTab = next;
    if (panelEl) {
      panelEl.querySelectorAll('.ucp-tab-btn').forEach((btn) => {
        const isAct = btn.dataset.tab === next;
        btn.classList.toggle('is-active', isAct);
        btn.setAttribute('aria-selected', String(isAct));
      });
    }
    renderTabBody();
  }

  function positionPanel(inputEl) {
    if (!panelEl) return;
    if (isMobileViewport()) {
      panelEl.classList.add('is-sheet');
      panelEl.style.left = '';
      panelEl.style.top = '';
      return;
    }
    panelEl.classList.remove('is-sheet');
    if (!inputEl || !inputEl.isConnected) return;
    const r = inputEl.getBoundingClientRect();
    const pr = panelEl.getBoundingClientRect();
    const pw = pr.width || 308;
    const ph = pr.height || 440;
    const margin = 10;

    let left = r.right + 10;
    if (left + pw > window.innerWidth - margin) {
      left = r.left - pw - 10;
    }
    if (left < margin) {
      left = Math.max(margin, Math.min(window.innerWidth - pw - margin, r.left));
    }

    let top = r.top - 16;
    if (top + ph > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - ph - margin);
    }
    if (top < margin) top = margin;

    panelEl.style.left = `${Math.round(left)}px`;
    panelEl.style.top = `${Math.round(top)}px`;
  }

  function closePicker({ commit = false, revert = false } = {}) {
    if (!panelEl) return;
    const target = activeInput;
    const finalHex = currentHex();
    if (target && target.isConnected) {
      if (revert) {
        if (lastDispatchedHex && lastDispatchedHex !== initialHex) {
          emitLiveInput(target, initialHex);
        }
      } else if (commit || userDragged) {
        colorStore = pushColorHistory(colorStore, finalHex);
        emitLiveInput(target, finalHex);
        emitCommitChange(target, finalHex);
      }
    } else if ((commit || userDragged) && !revert) {
      colorStore = pushColorHistory(colorStore, finalHex);
    }

    window.clearTimeout(copyTimer);
    if (scrimEl) {
      scrimEl.remove();
      scrimEl = null;
    }
    panelEl.remove();
    panelEl = null;
    activeInput = null;
    svCanvasRef = null;
    svCursorRef = null;
    hueThumbRef = null;
    hexInputRef = null;
    afterSwatchRef = null;
    favBtnRef = null;
    channelsHostRef = null;
    tabBodyRef = null;
  }

  function openForInput(inputEl) {
    if (!inputEl || !inputEl.isConnected || inputEl.disabled) return;
    if (activeInput === inputEl && panelEl) {
      closePicker({ commit: true });
      return;
    }
    if (panelEl) closePicker({ commit: true });

    colorStore = loadColorStore();
    activeInput = inputEl;
    initialHex = normalizeHex6(inputEl.value, '#8B5CF6');
    const parsed = parseHex(initialHex);
    curRgb = parsed.ok ? { r: parsed.r, g: parsed.g, b: parsed.b } : { r: 139, g: 92, b: 246 };
    curHsv = rgbToHsv(curRgb.r, curRgb.g, curRgb.b);
    lastDispatchedHex = initialHex;
    userDragged = false;
    creatingPalette = false;
    isLightMode = detectLightContext(inputEl);

    const scrim = el('div', {
      className: `ucp-scrim${isMobileViewport() ? ' is-visible' : ''}`,
      onPointerDown: (e) => {
        e.preventDefault();
        closePicker({ commit: true });
      },
    });

    const beforeSw = el('button', {
      type: 'button',
      className: 'ucp-split-before',
      title: `Original: ${initialHex} (toque para restaurar)`,
      style: { background: initialHex },
      onClick: () => applyHex(initialHex),
    });
    const afterSw = el('div', {
      className: 'ucp-split-after',
      style: { background: initialHex },
    });
    afterSwatchRef = afterSw;

    const hexInput = el('input', {
      type: 'text',
      className: 'ucp-hex-input',
      value: initialHex,
      maxLength: 7,
      spellcheck: 'false',
      'aria-label': 'Código hexadecimal',
      onInput: () => {
        const res = parseHex(hexInput.value.trim());
        if (res.ok) {
          hexInput.classList.remove('is-invalid');
          userDragged = true;
          applyColor(res, { updateHexField: false });
        } else {
          hexInput.classList.add('is-invalid');
        }
      },
      onKeyDown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const res = parseHex(hexInput.value.trim());
          if (res.ok) {
            userDragged = true;
            applyColor(res);
          }
          closePicker({ commit: true });
        }
      },
      onBlur: () => {
        hexInput.value = currentHex();
        hexInput.classList.remove('is-invalid');
      },
    });
    hexInputRef = hexInput;

    const copyBtn = el(
      'button',
      {
        type: 'button',
        className: 'ucp-icon-btn',
        title: 'Copiar HEX',
        'aria-label': 'Copiar código HEX',
        onClick: () => {
          const hx = currentHex();
          try {
            navigator.clipboard?.writeText(hx);
          } catch { /* ignore */ }
          copyBtn.replaceChildren(icon('check', 13));
          copyBtn.classList.add('is-active');
          onNotify?.(`Cor ${hx} copiada!`, 'info');
          window.clearTimeout(copyTimer);
          copyTimer = window.setTimeout(() => {
            copyBtn.replaceChildren(icon('copy', 13));
            copyBtn.classList.remove('is-active');
          }, 1100);
        },
      },
      icon('copy', 13)
    );

    const eyeBtn = typeof window.EyeDropper === 'function'
      ? el(
          'button',
          {
            type: 'button',
            className: 'ucp-icon-btn',
            title: 'Conta-gotas (capturar cor da tela)',
            'aria-label': 'Capturar cor da tela',
            onClick: async () => {
              try {
                const ed = new window.EyeDropper();
                const res = await ed.open();
                if (res?.sRGBHex) applyHex(res.sRGBHex);
              } catch {
                /* user cancelled */
              }
            },
          },
          icon('eyedropper', 13)
        )
      : null;

    const favBtn = el(
      'button',
      {
        type: 'button',
        className: `ucp-icon-btn${isFavorite(initialHex) ? ' is-active' : ''}`,
        title: isFavorite(initialHex) ? 'Remover das favoritas' : 'Adicionar às favoritas',
        'aria-label': 'Favoritar cor',
        onClick: () => toggleFavorite(currentHex()),
      },
      icon('star', 13)
    );
    favBtnRef = favBtn;

    const closeBtn = el(
      'button',
      {
        type: 'button',
        className: 'ucp-icon-btn',
        title: 'Fechar',
        'aria-label': 'Fechar seletor de cor',
        onClick: () => closePicker({ commit: true }),
      },
      icon('close', 14)
    );

    const handleGrip = el('div', { className: 'ucp-sheet-grip', 'aria-hidden': 'true' });

    const head = el('div', { className: 'ucp-head' }, [
      el('div', { className: 'ucp-split-box' }, [beforeSw, afterSw]),
      hexInput,
      el('div', { className: 'ucp-head-actions' }, [eyeBtn, copyBtn, favBtn, closeBtn].filter(Boolean)),
    ]);

    const tabs = el('div', { className: 'ucp-tabs', role: 'tablist' }, [
      ['picker', 'Seletor', 'eyedropper'],
      ['history', 'Histórico', 'history'],
      ['palettes', 'Paletas', 'palette'],
    ].map(([id, label, ic]) =>
      el(
        'button',
        {
          type: 'button',
          className: `ucp-tab-btn${activeTab === id ? ' is-active' : ''}`,
          role: 'tab',
          'data-tab': id,
          'aria-selected': String(activeTab === id),
          onClick: () => switchTab(id),
        },
        [icon(ic, 12), el('span', {}, label)]
      )
    ));

    const tabBody = el('div', { className: 'ucp-body' });
    tabBodyRef = tabBody;

    const footer = el('div', { className: 'ucp-footer' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'ucp-btn is-ghost',
          onClick: () => closePicker({ revert: true }),
        },
        'Cancelar'
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'ucp-btn is-primary',
          onClick: () => closePicker({ commit: true }),
        },
        [icon('check', 13), el('span', {}, 'Aplicar')]
      ),
    ]);

    const panel = el(
      'div',
      {
        className: `ucp-panel${isLightMode ? ' is-light' : ''}`,
        role: 'dialog',
        'aria-label': 'Seletor de cor personalizado',
        onPointerDown: (e) => e.stopPropagation(),
        onClick: (e) => e.stopPropagation(),
      },
      [handleGrip, head, tabs, tabBody, footer]
    );

    panelEl = panel;
    scrimEl = scrim;
    document.body.append(scrim, panel);
    renderTabBody();
    positionPanel(inputEl);
  }

  function isInterceptableColorInput(target) {
    return (
      target instanceof HTMLInputElement &&
      target.type === 'color' &&
      !target.disabled &&
      target.dataset.nativeColorPicker !== 'true'
    );
  }

  const onClickCapture = (e) => {
    if (!isInterceptableColorInput(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    openForInput(e.target);
  };

  const onContextMenuCapture = (e) => {
    if (!isInterceptableColorInput(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    activeTab = 'palettes';
    openForInput(e.target);
  };

  const onKeyDownCapture = (e) => {
    if (panelEl && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePicker({ revert: true });
      return;
    }
    if (isInterceptableColorInput(e.target) && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      e.stopPropagation();
      openForInput(e.target);
    }
  };

  const onResize = () => {
    if (!panelEl) return;
    if (scrimEl) scrimEl.classList.toggle('is-visible', isMobileViewport());
    positionPanel(activeInput);
  };

  const unsubStore = subscribeColorStoreChanges((next) => {
    colorStore = next || loadColorStore();
    if (panelEl && activeTab !== 'picker') {
      renderTabBody();
    }
  });

  document.addEventListener('click', onClickCapture, true);
  document.addEventListener('contextmenu', onContextMenuCapture, true);
  document.addEventListener('keydown', onKeyDownCapture, true);
  window.addEventListener('resize', onResize);

  return () => {
    unsubStore();
    closePicker({ revert: false });
    document.removeEventListener('click', onClickCapture, true);
    document.removeEventListener('contextmenu', onContextMenuCapture, true);
    document.removeEventListener('keydown', onKeyDownCapture, true);
    window.removeEventListener('resize', onResize);
    window.__illustraUniversalColorPickerInstalled = false;
  };
}
