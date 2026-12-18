import { el } from '../core/dom.js';
import { formatHex, loadColorStore, subscribeColorStoreChanges } from './colorEngine.js';
import { icon } from '../ui/icons.js';

function toHex6(rgbaOrHex) {
  if (typeof rgbaOrHex === 'string') {
    const clean = rgbaOrHex.trim();
    if (/^#[0-9a-f]{6}$/i.test(clean)) return clean.toUpperCase();
    if (/^#[0-9a-f]{8}$/i.test(clean)) return clean.slice(0, 7).toUpperCase();
    if (/^#[0-9a-f]{3}$/i.test(clean)) {
      return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`.toUpperCase();
    }
  }
  if (rgbaOrHex && typeof rgbaOrHex === 'object') {
    return formatHex(rgbaOrHex, { includeHash: true, includeAlpha: false });
  }
  return '#8B5CF6';
}

function applyHexToColorInput(inputEl, hex6) {
  if (!inputEl || !inputEl.isConnected) return false;
  inputEl.value = hex6.toLowerCase();
  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

/**
 * Installs a lightweight universal saved-palette quick picker on EVERY `<input type="color">`
 * across the entire studio (properties, rich text, patterns, lighting, pen/brush, layers,
 * 3D, symbols, bottom dock, and modals).
 */
export function installUniversalColorPaletteAccess({ onNotify } = {}) {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return () => {};
  }
  if (window.__illustraSavedPalInstalled) {
    return () => {};
  }
  window.__illustraSavedPalInstalled = true;

  let colorStore = loadColorStore();
  let hoveredInput = null;
  let activeInput = null;
  let hideTriggerTimer = null;
  let popoverEl = null;
  let filterSavedOnly = false;

  const triggerBtn = el(
    'button',
    {
      type: 'button',
      className: 'saved-pal-trigger hidden',
      title: 'Escolher cor de uma paleta salva (ou clique direito no seletor)',
      'aria-label': 'Abrir paletas salvas',
    },
    icon('palette', 11)
  );
  document.body.appendChild(triggerBtn);

  function positionTrigger(inputEl) {
    if (!inputEl || !inputEl.isConnected) {
      triggerBtn.classList.add('hidden');
      return;
    }
    const r = inputEl.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      triggerBtn.classList.add('hidden');
      return;
    }
    const size = 18;
    const left = Math.min(window.innerWidth - size - 4, Math.max(4, r.right - size * 0.55));
    const top = Math.max(4, Math.min(window.innerHeight - size - 4, r.top - size * 0.42));
    triggerBtn.style.left = `${Math.round(left)}px`;
    triggerBtn.style.top = `${Math.round(top)}px`;
    triggerBtn.classList.remove('hidden');
  }

  function closePopover() {
    if (popoverEl) {
      popoverEl.remove();
      popoverEl = null;
    }
    activeInput = null;
  }

  function renderPopoverContent(pop) {
    pop.innerHTML = '';
    const savedPalettes = (colorStore.palettes || []).filter((p) => !p.isBuiltIn);
    const builtInPalettes = (colorStore.palettes || []).filter((p) => p.isBuiltIn);
    const visiblePalettes = filterSavedOnly ? savedPalettes : [...savedPalettes, ...builtInPalettes];

    const header = el('div', { className: 'saved-pal-pop-head' }, [
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '5px', fontWeight: '700', fontSize: '11.5px' } }, [
        icon('palette', 13),
        el('span', {}, 'Paletas Salvas'),
      ]),
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, [
        el(
          'button',
          {
            type: 'button',
            className: 'tab-btn',
            'data-active': String(filterSavedOnly),
            style: { padding: '2px 7px', fontSize: '10px' },
            title: 'Mostrar apenas paletas salvas manualmente',
            onClick: () => {
              filterSavedOnly = !filterSavedOnly;
              renderPopoverContent(pop);
            },
          },
          `Salvas (${savedPalettes.length})`
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            style: { width: '22px', height: '22px' },
            title: 'Fechar',
            onClick: closePopover,
          },
          icon('close', 12)
        ),
      ]),
    ]);
    pop.appendChild(header);

    const body = el('div', { className: 'saved-pal-pop-body' });

    if (colorStore.favorites?.length > 0 && !filterSavedOnly) {
      const favGrid = el('div', { className: 'saved-pal-pop-grid' });
      colorStore.favorites.slice(0, 12).forEach((sw) => {
        const hex6 = toHex6(sw.rgba || sw.hex);
        favGrid.appendChild(
          el('button', {
            type: 'button',
            className: 'saved-pal-pop-swatch',
            title: `Favorita · ${hex6}`,
            style: { background: hex6 },
            onClick: (ev) => {
              applyHexToColorInput(activeInput, hex6);
              if (!ev.shiftKey) closePopover();
            },
          })
        );
      });
      body.appendChild(el('div', { className: 'saved-pal-pop-group' }, [
        el('div', { className: 'saved-pal-pop-label' }, 'Favoritas'),
        favGrid,
      ]));
    }

    if (visiblePalettes.length === 0) {
      body.appendChild(
        el(
          'div',
          { className: 'saved-pal-pop-empty' },
          filterSavedOnly
            ? 'Nenhuma paleta salva ainda. Use "Identificar Cores" e clique em "Salvar paleta".'
            : 'Nenhuma paleta disponível.'
        )
      );
    } else {
      visiblePalettes.forEach((pal) => {
        const grid = el('div', { className: 'saved-pal-pop-grid' });
        (pal.colors || []).forEach((sw) => {
          const hex6 = toHex6(sw.rgba || sw.hex);
          grid.appendChild(
            el('button', {
              type: 'button',
              className: 'saved-pal-pop-swatch',
              title: `${pal.name} · ${hex6} (Shift mantém aberto)`,
              style: { background: hex6 },
              onClick: (ev) => {
                if (applyHexToColorInput(activeInput, hex6)) {
                  onNotify?.(`Cor ${hex6} aplicada da paleta "${pal.name}".`, 'info');
                }
                if (!ev.shiftKey) closePopover();
              },
            })
          );
        });
        body.appendChild(
          el('div', { className: 'saved-pal-pop-group' }, [
            el('div', { className: 'saved-pal-pop-label' }, [
              el('span', {}, pal.name),
              !pal.isBuiltIn ? el('span', { className: 'saved-pal-pop-badge' }, 'Salva') : null,
            ]),
            grid,
          ])
        );
      });
    }

    pop.appendChild(body);
  }

  function openPopoverForInput(inputEl) {
    if (!inputEl || !inputEl.isConnected) return;
    colorStore = loadColorStore();
    closePopover();
    activeInput = inputEl;
    // Default to "Salvas" tab if the user already has manually saved palettes!
    filterSavedOnly = false;

    const pop = el('div', {
      className: 'saved-pal-popover',
      'data-saved-palette-popover': 'true',
      role: 'dialog',
      'aria-label': 'Paletas de cores salvas',
    });
    renderPopoverContent(pop);
    document.body.appendChild(pop);
    popoverEl = pop;

    const r = inputEl.getBoundingClientRect();
    const pr = pop.getBoundingClientRect();
    let left = r.left;
    let top = r.bottom + 8;
    if (left + pr.width > window.innerWidth - 10) {
      left = Math.max(10, window.innerWidth - pr.width - 10);
    }
    if (top + pr.height > window.innerHeight - 10) {
      top = Math.max(10, r.top - pr.height - 8);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  const scheduleHideTrigger = () => {
    clearTimeout(hideTriggerTimer);
    hideTriggerTimer = setTimeout(() => {
      if (!hoveredInput && !popoverEl) {
        triggerBtn.classList.add('hidden');
      }
    }, 320);
  };

  const onPointerOver = (e) => {
    const t = e.target;
    if (t === triggerBtn || triggerBtn.contains(t)) {
      clearTimeout(hideTriggerTimer);
      return;
    }
    if (t instanceof HTMLInputElement && t.type === 'color') {
      clearTimeout(hideTriggerTimer);
      hoveredInput = t;
      positionTrigger(t);
    }
  };

  const onPointerOut = (e) => {
    const t = e.target;
    if (t === hoveredInput) {
      hoveredInput = null;
      scheduleHideTrigger();
    } else if (t === triggerBtn) {
      scheduleHideTrigger();
    }
  };

  const onFocusIn = (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type === 'color') {
      clearTimeout(hideTriggerTimer);
      hoveredInput = t;
      positionTrigger(t);
    }
  };

  const onContextMenu = (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type === 'color') {
      e.preventDefault();
      e.stopPropagation();
      openPopoverForInput(t);
    }
  };

  const onTriggerClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (hoveredInput) openPopoverForInput(hoveredInput);
  };

  const onDocPointerDown = (e) => {
    if (!popoverEl) return;
    if (popoverEl.contains(e.target) || e.target === triggerBtn || e.target === activeInput) return;
    closePopover();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && popoverEl) {
      closePopover();
    }
  };

  const unsubStore = subscribeColorStoreChanges((nextStore) => {
    colorStore = nextStore || loadColorStore();
    if (popoverEl) renderPopoverContent(popoverEl);
  });

  document.addEventListener('pointerover', onPointerOver, true);
  document.addEventListener('pointerout', onPointerOut, true);
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('contextmenu', onContextMenu, true);
  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  triggerBtn.addEventListener('click', onTriggerClick);

  return () => {
    clearTimeout(hideTriggerTimer);
    unsubStore();
    closePopover();
    triggerBtn.remove();
    document.removeEventListener('pointerover', onPointerOver, true);
    document.removeEventListener('pointerout', onPointerOut, true);
    document.removeEventListener('focusin', onFocusIn, true);
    document.removeEventListener('contextmenu', onContextMenu, true);
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    triggerBtn.removeEventListener('click', onTriggerClick);
    window.__illustraSavedPalInstalled = false;
  };
}
