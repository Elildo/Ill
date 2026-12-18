import { createId } from '../core/id.js';
import {
  createDefaultFill,
  createDefaultStroke,
  createEmptyDocument,
  createShapeObject,
  createTextObject,
} from '../core/objectManager.js';

function makeStarterIllustration() {
  const doc = createEmptyDocument('Ilustração Geométrica', 1080, 1080);
  const art = doc.artboards[0];
  art.background = '#14151D';
  const layer = doc.layers[0];

  const bgGlow = createShapeObject('circle', art.id, layer.id, art.x + 190, art.y + 190, 700, 700, 'Aura Central');
  bgGlow.fill = createDefaultFill('#7C3AED', 'radial');
  bgGlow.fill.gradientStops = [
    { id: createId('s'), offset: 0, color: '#8B5CF6', opacity: 0.9 },
    { id: createId('s'), offset: 1, color: '#1E1B4B', opacity: 0 },
  ];

  const arch = createShapeObject('roundedRect', art.id, layer.id, art.x + 310, art.y + 220, 460, 620, 'Arco Editorial');
  arch.cornerRadius = 230;
  arch.fill = createDefaultFill('#242738', 'linear');
  arch.fill.gradientStops = [
    { id: createId('s'), offset: 0, color: '#312E81', opacity: 1 },
    { id: createId('s'), offset: 1, color: '#18181B', opacity: 1 },
  ];
  arch.stroke = createDefaultStroke('#A78BFA', 3);

  const sun = createShapeObject('circle', art.id, layer.id, art.x + 430, art.y + 320, 220, 220, 'Disco Solar');
  sun.fill = createDefaultFill('#F59E0B', 'linear');
  sun.fill.gradientStops = [
    { id: createId('s'), offset: 0, color: '#FDE047', opacity: 1 },
    { id: createId('s'), offset: 1, color: '#EA580C', opacity: 1 },
  ];

  const poly = createShapeObject('polygon', art.id, layer.id, art.x + 415, art.y + 580, 250, 250, 'Cristal');
  poly.sides = 6;
  poly.fill = createDefaultFill('#38BDF8', 'solid');
  poly.opacity = 0.85;

  const title = createTextObject(art.id, layer.id, art.x + 140, art.y + 890, 'HORIZONTE VETORIAL', 800, 72);
  title.text.fontSize = 44;
  title.text.align = 'center';
  title.text.letterSpacing = 6;

  [bgGlow, arch, sun, poly, title].forEach((o) => {
    doc.objects[o.id] = o;
    layer.objectIds.push(o.id);
  });

  return {
    id: 'tpl_illustration',
    name: 'Ilustração Geométrica',
    category: 'Ilustração',
    width: 1080,
    height: 1080,
    isBuiltIn: true,
    thumbnailSvg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><rect width="120" height="120" fill="#14151D"/><circle cx="60" cy="60" r="42" fill="#7C3AED" opacity="0.35"/><rect x="36" y="22" width="48" height="68" rx="24" fill="#312E81" stroke="#A78BFA" stroke-width="2"/><circle cx="60" cy="48" r="14" fill="#F59E0B"/></svg>`,
    documentData: doc,
  };
}

function makeStarterPoster() {
  const doc = createEmptyDocument('Cartaz Tipográfico', 1080, 1920);
  const art = doc.artboards[0];
  art.background = '#121318';
  const layer = doc.layers[0];

  const accentBar = createShapeObject('rect', art.id, layer.id, art.x + 90, art.y + 160, 180, 14, 'Barra Superior');
  accentBar.fill = createDefaultFill('#8B5CF6', 'solid');

  const headline = createTextObject(art.id, layer.id, art.x + 90, art.y + 240, 'DESIGN\nPRECISO\nEM VETOR', 900, 420);
  headline.text.fontFamily = 'Bricolage Grotesque';
  headline.text.fontSize = 112;
  headline.text.fontWeight = 700;
  headline.text.lineHeight = 1.05;
  headline.text.boxMode = 'fixed-width';

  const badge = createShapeObject('circle', art.id, layer.id, art.x + 620, art.y + 820, 340, 340, 'Esfera Violeta');
  badge.fill = createDefaultFill('#8B5CF6', 'linear');
  badge.fill.gradientStops = [
    { id: createId('s'), offset: 0, color: '#A78BFA', opacity: 1 },
    { id: createId('s'), offset: 1, color: '#4C1D95', opacity: 1 },
  ];

  const sub = createTextObject(art.id, layer.id, art.x + 90, art.y + 1540, 'EXPOSIÇÃO DE ARTES GRÁFICAS · SÃO PAULO', 900, 120);
  sub.text.fontSize = 28;
  sub.text.letterSpacing = 3;
  sub.text.color = '#A8AEBF';

  [accentBar, headline, badge, sub].forEach((o) => {
    doc.objects[o.id] = o;
    layer.objectIds.push(o.id);
  });

  return {
    id: 'tpl_poster',
    name: 'Cartaz Tipográfico',
    category: 'Cartazes',
    width: 1080,
    height: 1920,
    isBuiltIn: true,
    thumbnailSvg: `<svg viewBox="0 0 90 160" xmlns="http://www.w3.org/2000/svg"><rect width="90" height="160" fill="#121318"/><rect x="10" y="16" width="20" height="3" fill="#8B5CF6"/><rect x="10" y="28" width="56" height="10" rx="2" fill="#F8FAFC"/><rect x="10" y="42" width="44" height="10" rx="2" fill="#F8FAFC"/><circle cx="58" cy="95" r="20" fill="#8B5CF6"/></svg>`,
    documentData: doc,
  };
}

function makeStarterLogo() {
  const doc = createEmptyDocument('Logotipo Minimalista', 1080, 1080);
  const art = doc.artboards[0];
  art.background = '#F8FAFC';
  const layer = doc.layers[0];

  const hex = createShapeObject('polygon', art.id, layer.id, art.x + 360, art.y + 240, 360, 360, 'Hexágono Marca');
  hex.sides = 6;
  hex.fill = createDefaultFill('#7C3AED', 'linear');

  const ring = createShapeObject('circle', art.id, layer.id, art.x + 440, art.y + 320, 200, 200, 'Núcleo');
  ring.fill = createDefaultFill('#F8FAFC', 'solid');

  const brand = createTextObject(art.id, layer.id, art.x + 190, art.y + 660, 'ATELIER VÉRTICE', 700, 90);
  brand.text.fontFamily = 'Outfit';
  brand.text.fontSize = 54;
  brand.text.color = '#14161B';
  brand.text.align = 'center';
  brand.text.letterSpacing = 5;

  [hex, ring, brand].forEach((o) => {
    doc.objects[o.id] = o;
    layer.objectIds.push(o.id);
  });

  return {
    id: 'tpl_logo',
    name: 'Logotipo Minimalista',
    category: 'Logotipos',
    width: 1080,
    height: 1080,
    isBuiltIn: true,
    thumbnailSvg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><rect width="120" height="120" fill="#F8FAFC"/><polygon points="60,20 92,38 92,72 60,90 28,72 28,38" fill="#7C3AED"/><circle cx="60" cy="55" r="15" fill="#F8FAFC"/></svg>`,
    documentData: doc,
  };
}

function makeStarterSocial() {
  const doc = createEmptyDocument('Publicação Social', 1080, 1080);
  const art = doc.artboards[0];
  art.background = '#181A22';
  const layer = doc.layers[0];

  const card = createShapeObject('roundedRect', art.id, layer.id, art.x + 80, art.y + 80, 920, 920, 'Quadro Principal');
  card.cornerRadius = 48;
  card.fill = createDefaultFill('#222531', 'solid');
  card.stroke = createDefaultStroke('#8B5CF6', 2);

  const title = createTextObject(art.id, layer.id, art.x + 150, art.y + 340, 'Nova Coleção\nOutono / Inverno', 780, 260);
  title.text.fontFamily = 'Playfair Display';
  title.text.fontSize = 76;
  title.text.boxMode = 'fixed-width';
  title.text.lineHeight = 1.15;

  const cta = createShapeObject('roundedRect', art.id, layer.id, art.x + 150, art.y + 680, 320, 84, 'Botão Ação');
  cta.cornerRadius = 42;
  cta.fill = createDefaultFill('#8B5CF6', 'solid');

  const ctaTxt = createTextObject(art.id, layer.id, art.x + 150, art.y + 700, 'EXPLORAR AGORA', 320, 48);
  ctaTxt.text.fontSize = 22;
  ctaTxt.text.align = 'center';
  ctaTxt.text.letterSpacing = 2;

  [card, title, cta, ctaTxt].forEach((o) => {
    doc.objects[o.id] = o;
    layer.objectIds.push(o.id);
  });

  return {
    id: 'tpl_social',
    name: 'Publicação Social',
    category: 'Publicações',
    width: 1080,
    height: 1080,
    isBuiltIn: true,
    thumbnailSvg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><rect width="120" height="120" fill="#181A22"/><rect x="12" y="12" width="96" height="96" rx="10" fill="#222531" stroke="#8B5CF6"/><rect x="22" y="36" width="66" height="10" rx="2" fill="#F8FAFC"/><rect x="22" y="76" width="44" height="14" rx="7" fill="#8B5CF6"/></svg>`,
    documentData: doc,
  };
}

function makeStarterPresentation() {
  const doc = createEmptyDocument('Apresentação Gráfica', 1920, 1080);
  const art = doc.artboards[0];
  art.background = '#13141A';
  const layer = doc.layers[0];

  const panel = createShapeObject('roundedRect', art.id, layer.id, art.x + 1040, art.y + 120, 760, 840, 'Painel Visual');
  panel.cornerRadius = 32;
  panel.fill = createDefaultFill('#262938', 'linear');
  panel.fill.gradientStops = [
    { id: createId('s'), offset: 0, color: '#6D28D9', opacity: 0.9 },
    { id: createId('s'), offset: 1, color: '#1E1B4B', opacity: 1 },
  ];

  const slideTitle = createTextObject(art.id, layer.id, art.x + 120, art.y + 300, 'Identidade Visual\n& Sistema Vetorial', 820, 260);
  slideTitle.text.fontFamily = 'Plus Jakarta Sans';
  slideTitle.text.fontSize = 72;
  slideTitle.text.fontWeight = 700;
  slideTitle.text.boxMode = 'fixed-width';

  const slideSub = createTextObject(art.id, layer.id, art.x + 120, art.y + 600, 'Diretrizes de construção modular, proporção e tipografia aplicada.', 780, 120);
  slideSub.text.fontSize = 30;
  slideSub.text.color = '#A8AEBF';
  slideSub.text.boxMode = 'fixed-width';

  [panel, slideTitle, slideSub].forEach((o) => {
    doc.objects[o.id] = o;
    layer.objectIds.push(o.id);
  });

  return {
    id: 'tpl_presentation',
    name: 'Apresentação Gráfica',
    category: 'Apresentações',
    width: 1920,
    height: 1080,
    isBuiltIn: true,
    thumbnailSvg: `<svg viewBox="0 0 160 90" xmlns="http://www.w3.org/2000/svg"><rect width="160" height="90" fill="#13141A"/><rect x="88" y="10" width="60" height="70" rx="6" fill="#6D28D9"/><rect x="12" y="26" width="60" height="10" rx="2" fill="#F8FAFC"/><rect x="12" y="42" width="50" height="6" rx="2" fill="#A8AEBF"/></svg>`,
    documentData: doc,
  };
}

export function getBuiltInTemplates() {
  return [
    makeStarterIllustration(),
    makeStarterPoster(),
    makeStarterLogo(),
    makeStarterSocial(),
    makeStarterPresentation(),
  ];
}
