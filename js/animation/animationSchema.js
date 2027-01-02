/**
 * Canonical parameter registry and document animation schema.
 * Recycles existing Illustra Studio registries (BLEND_MODES, EFFECT_TYPE_LABELS,
 * DEFAULT_LIQUID_GLASS_CONFIG, DEFAULT_WATER_DROP_CONFIG, DEFAULT_LIGHT_CONFIG).
 */

import { BLEND_MODES } from '../layers/layerEngine.js';
import { EFFECT_TYPE_LABELS } from '../renderer/svgFilterEngine.js';
import { canObjectUseLiquidGlass, DEFAULT_LIQUID_GLASS_CONFIG } from '../geometry/liquidGlassEngine.js';
import { canObjectUseWaterDrop, DEFAULT_WATER_DROP_CONFIG } from '../geometry/waterDropEngine.js';
import { DEFAULT_LIGHT_CONFIG } from '../core/objectManager.js';
import { clamp } from '../geometry/math.js';
import { formatPathDReadable } from '../geometry/pathParser.js';
import { DEFAULT_ADGS_PARAMS, normalizeAdgsConfig } from '../adgs/adgsColorField.js';
import {
  mergeOopConfig,
  OOP_ALIGNMENT_MODES,
  OOP_CORNER_MODES,
  OOP_DEFAULT_CONFIG,
  OOP_DISTRIBUTION_MODES,
  OOP_ORIENTATION_MODES,
  OOP_SCALE_CURVES,
  OOP_SPACING_MODES,
} from '../geometry/objectsOnPathEngine.js';

export const DEFAULT_ANIM_DURATION_MS = 4000;
export const DEFAULT_ANIM_FPS = 30;
export const MIN_ANIM_DURATION_MS = 500;
export const MAX_ANIM_DURATION_MS = 30000;
export const ANIM_FPS_OPTIONS = [12, 24, 30, 60];

const BLEND_MODE_OPTIONS = BLEND_MODES.map((m) => ({ value: m.id, label: m.label.split(' (')[0] }));
const FILL_TYPE_OPTIONS = [
  { value: 'none', label: 'Nenhum' },
  { value: 'solid', label: 'Sólido' },
  { value: 'linear', label: 'Gradiente Linear' },
  { value: 'radial', label: 'Gradiente Radial' },
  { value: 'deformable', label: 'Gradiente Deformável' },
  { value: 'pattern', label: 'Padrão' },
];
const DASH_STYLE_OPTIONS = [
  { value: 'solid', label: 'Contínuo' },
  { value: 'dashed', label: 'Tracejado' },
  { value: 'dotted', label: 'Pontilhado' },
];
const LINE_CAP_OPTIONS = [
  { value: 'round', label: 'Arredondada' },
  { value: 'butt', label: 'Reta' },
  { value: 'square', label: 'Quadrada' },
];
const LINE_JOIN_OPTIONS = [
  { value: 'round', label: 'Arredondada' },
  { value: 'miter', label: 'Pontiaguda (Miter)' },
  { value: 'bevel', label: 'Chanfrada' },
];
const CORNER_STYLE_OPTIONS = [
  { value: 'round', label: 'Arredondado' },
  { value: 'chamfer', label: 'Chanfrado' },
  { value: 'concave', label: 'Côncavo' },
  { value: 'convex', label: 'Convexo' },
  { value: 'asymmetric', label: 'Assimétrico' },
];
const TEXT_ALIGN_OPTIONS = [
  { value: 'left', label: 'Esquerda' },
  { value: 'center', label: 'Centro' },
  { value: 'right', label: 'Direita' },
  { value: 'justify', label: 'Justificado' },
];
const TEXT_CASE_OPTIONS = [
  { value: 'none', label: 'Normal' },
  { value: 'uppercase', label: 'MAIÚSCULAS' },
  { value: 'lowercase', label: 'minúsculas' },
  { value: 'capitalize', label: 'Iniciais Maiúsculas' },
];
const TEXT_FILL_TYPE_OPTIONS = [
  { value: 'solid', label: 'Cor Sólida' },
  { value: 'gradient', label: 'Gradiente Linear' },
];
const TEXT_REVEAL_MODE_OPTIONS = [
  { value: 'none', label: 'Desativado' },
  { value: 'chars', label: 'Letra por Letra' },
  { value: 'words', label: 'Palavra por Palavra' },
  { value: 'lines', label: 'Linha por Linha' },
];
const TEXT_DECO_STYLE_OPTIONS = [
  { value: 'solid', label: 'Contínuo' },
  { value: 'double', label: 'Duplo' },
  { value: 'dotted', label: 'Pontilhado' },
  { value: 'dashed', label: 'Tracejado' },
  { value: 'wavy', label: 'Ondulado' },
];
const SNELL_MODE_OPTIONS = [
  { value: 'snell', label: 'Snell Exato' },
  { value: 'paraxial', label: 'Paraxial' },
  { value: 'hyperbolic', label: 'Hiperbólico' },
];
const LIGHT_EMITTER_OPTIONS = [
  { value: 'point', label: 'Pontual' },
  { value: 'spot', label: 'Holofote' },
];
const FALLOFF_OPTIONS = [
  { value: 'natural', label: 'Natural' },
  { value: 'smooth', label: 'Suave' },
  { value: 'inverseSq', label: 'Inverso²' },
  { value: 'linear', label: 'Linear' },
];

export const ANIM_CATEGORIES = [
  { id: 'transform', label: 'Transformação', shortLabel: 'Transform' },
  { id: 'appearance', label: 'Aparência', shortLabel: 'Aparência' },
  { id: 'shape', label: 'Forma', shortLabel: 'Forma' },
  { id: 'fill', label: 'Preenchimento', shortLabel: 'Fill' },
  { id: 'stroke', label: 'Contorno', shortLabel: 'Stroke' },
  { id: 'text', label: 'Texto', shortLabel: 'Texto' },
  { id: 'light', label: 'Luz 2D', shortLabel: 'Luz' },
  { id: 'liquidGlass', label: 'Liquid Glass', shortLabel: 'Glass' },
  { id: 'waterDrop', label: 'Gota d’água', shortLabel: 'Gota' },
  { id: 'effects', label: 'Efeitos SVG', shortLabel: 'Efeitos' },
  { id: 'deformable', label: 'Gradiente Deformável', shortLabel: 'Deform.' },
  { id: 'objectsOnPath', label: 'Objetos no Caminho', shortLabel: 'Caminho' },
];

function p(path, label, type, extra = {}) {
  return { path, label, type, ...extra };
}

const OOP_DIST_MODE_OPTIONS = OOP_DISTRIBUTION_MODES.map((m) => ({ value: m.id, label: m.label }));
const OOP_SPACING_MODE_OPTIONS = OOP_SPACING_MODES.map((m) => ({ value: m.id, label: m.label }));
const OOP_ORIENT_MODE_OPTIONS = OOP_ORIENTATION_MODES.map((m) => ({ value: m.id, label: m.label }));
const OOP_ALIGN_MODE_OPTIONS = OOP_ALIGNMENT_MODES.map((m) => ({ value: m.id, label: m.label }));
const OOP_CORNER_MODE_OPTIONS = OOP_CORNER_MODES.map((m) => ({ value: m.id, label: m.label }));
const OOP_SCALE_CURVE_OPTIONS = OOP_SCALE_CURVES.map((m) => ({ value: m.id, label: m.label }));

const OBJECTS_ON_PATH_PARAMS = [
  // Distribuição
  p('objectsOnPathMeta.config.distribution.mode', 'Modo de Distribuição', 'select', { options: OOP_DIST_MODE_OPTIONS, defaultVal: OOP_DEFAULT_CONFIG.distribution.mode }),
  p('objectsOnPathMeta.config.distribution.startPosition', 'Posição no Loop (%)', 'number', { min: -200, max: 200, step: 0.5, unit: '%', defaultVal: OOP_DEFAULT_CONFIG.distribution.startPosition }),
  p('objectsOnPathMeta.config.distribution.count', 'Quantidade', 'number', { min: 1, max: 120, step: 1, unit: '×', defaultVal: OOP_DEFAULT_CONFIG.distribution.count }),
  p('objectsOnPathMeta.config.distribution.spacing', 'Espaçamento', 'number', { min: 4, max: 500, step: 1, unit: 'px', defaultVal: OOP_DEFAULT_CONFIG.distribution.spacing }),
  p('objectsOnPathMeta.config.distribution.spacingMode', 'Base do Espaço', 'select', { options: OOP_SPACING_MODE_OPTIONS, defaultVal: OOP_DEFAULT_CONFIG.distribution.spacingMode }),
  p('objectsOnPathMeta.config.distribution.startOffset', 'Offset Inicial', 'number', { min: 0, max: 2000, step: 1, unit: 'px', defaultVal: OOP_DEFAULT_CONFIG.distribution.startOffset }),
  p('objectsOnPathMeta.config.distribution.endOffset', 'Offset Final', 'number', { min: 0, max: 2000, step: 1, unit: 'px', defaultVal: OOP_DEFAULT_CONFIG.distribution.endOffset }),
  p('objectsOnPathMeta.config.distribution.closedLoop', 'Loop Fechado', 'boolean', { defaultVal: OOP_DEFAULT_CONFIG.distribution.closedLoop }),
  p('objectsOnPathMeta.config.distribution.reversePath', 'Inverter Caminho', 'boolean', { defaultVal: OOP_DEFAULT_CONFIG.distribution.reversePath }),
  // Orientação
  p('objectsOnPathMeta.config.orientation.mode', 'Orientação', 'select', { options: OOP_ORIENT_MODE_OPTIONS, defaultVal: OOP_DEFAULT_CONFIG.orientation.mode }),
  p('objectsOnPathMeta.config.orientation.rotationOffset', 'Rotação Extra', 'number', { min: -720, max: 720, step: 1, unit: '°', defaultVal: OOP_DEFAULT_CONFIG.orientation.rotationOffset }),
  p('objectsOnPathMeta.config.orientation.reverseOrientation', 'Inverter Orientação (+180°)', 'boolean', { defaultVal: OOP_DEFAULT_CONFIG.orientation.reverseOrientation }),
  p('objectsOnPathMeta.config.orientation.alignment', 'Alinhamento', 'select', { options: OOP_ALIGN_MODE_OPTIONS, defaultVal: OOP_DEFAULT_CONFIG.orientation.alignment }),
  p('objectsOnPathMeta.config.orientation.refX', 'Âncora Ref. X', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: OOP_DEFAULT_CONFIG.orientation.refX }),
  p('objectsOnPathMeta.config.orientation.refY', 'Âncora Ref. Y', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: OOP_DEFAULT_CONFIG.orientation.refY }),
  p('objectsOnPathMeta.config.orientation.cornerMode', 'Modo em Cantos', 'select', { options: OOP_CORNER_MODE_OPTIONS, defaultVal: OOP_DEFAULT_CONFIG.orientation.cornerMode }),
  // Escala e deslocamentos
  p('objectsOnPathMeta.config.transform.scaleStart', 'Escala Inicial', 'number', { min: 0.05, max: 5, step: 0.02, unit: '×', defaultVal: OOP_DEFAULT_CONFIG.transform.scaleStart }),
  p('objectsOnPathMeta.config.transform.scaleEnd', 'Escala Final', 'number', { min: 0.05, max: 5, step: 0.02, unit: '×', defaultVal: OOP_DEFAULT_CONFIG.transform.scaleEnd }),
  p('objectsOnPathMeta.config.transform.scaleCurve', 'Curva de Escala', 'select', { options: OOP_SCALE_CURVE_OPTIONS, defaultVal: OOP_DEFAULT_CONFIG.transform.scaleCurve }),
  p('objectsOnPathMeta.config.transform.scaleX', 'Escala X', 'number', { min: 0.05, max: 5, step: 0.02, unit: '×', defaultVal: OOP_DEFAULT_CONFIG.transform.scaleX }),
  p('objectsOnPathMeta.config.transform.scaleY', 'Escala Y', 'number', { min: 0.05, max: 5, step: 0.02, unit: '×', defaultVal: OOP_DEFAULT_CONFIG.transform.scaleY }),
  p('objectsOnPathMeta.config.transform.normalOffset', 'Offset Lateral', 'number', { min: -500, max: 500, step: 1, unit: 'px', defaultVal: OOP_DEFAULT_CONFIG.transform.normalOffset }),
  p('objectsOnPathMeta.config.transform.tangentOffset', 'Offset Longitudinal', 'number', { min: -500, max: 500, step: 1, unit: 'px', defaultVal: OOP_DEFAULT_CONFIG.transform.tangentOffset }),
  // Variação (modo variável)
  p('objectsOnPathMeta.config.distribution.seed', 'Semente Aleatória', 'number', { min: 1, max: 99999, step: 1, unit: '', defaultVal: OOP_DEFAULT_CONFIG.distribution.seed }),
  p('objectsOnPathMeta.config.distribution.spacingJitter', 'Variação Espaço', 'number', { min: 0, max: 0.8, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: OOP_DEFAULT_CONFIG.distribution.spacingJitter }),
  p('objectsOnPathMeta.config.distribution.scaleJitter', 'Variação Escala', 'number', { min: 0, max: 0.8, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: OOP_DEFAULT_CONFIG.distribution.scaleJitter }),
  p('objectsOnPathMeta.config.distribution.rotationJitter', 'Variação Rotação', 'number', { min: 0, max: 180, step: 1, unit: '°', defaultVal: OOP_DEFAULT_CONFIG.distribution.rotationJitter }),
  p('objectsOnPathMeta.config.distribution.normalJitter', 'Variação Lateral', 'number', { min: 0, max: 200, step: 1, unit: 'px', defaultVal: OOP_DEFAULT_CONFIG.distribution.normalJitter }),
  p('objectsOnPathMeta.config.distribution.tangentJitter', 'Variação Longitudinal', 'number', { min: 0, max: 200, step: 1, unit: 'px', defaultVal: OOP_DEFAULT_CONFIG.distribution.tangentJitter }),
];

const TRANSFORM_PARAMS = [
  p('transform.x', 'Posição X', 'number', { min: -2000, max: 4000, step: 1, unit: 'px', defaultVal: 0 }),
  p('transform.y', 'Posição Y', 'number', { min: -2000, max: 4000, step: 1, unit: 'px', defaultVal: 0 }),
  p('transform.width', 'Largura', 'number', { min: 2, max: 4000, step: 1, unit: 'px', defaultVal: 100 }),
  p('transform.height', 'Altura', 'number', { min: 0, max: 4000, step: 1, unit: 'px', defaultVal: 100 }),
  p('transform.rotation', 'Rotação', 'number', { min: -720, max: 720, step: 1, unit: '°', defaultVal: 0 }),
  p('transform.scaleX', 'Escala X', 'number', { min: 0.05, max: 5, step: 0.02, unit: '×', defaultVal: 1 }),
  p('transform.scaleY', 'Escala Y', 'number', { min: 0.05, max: 5, step: 0.02, unit: '×', defaultVal: 1 }),
  p('transform.skewX', 'Inclinação X', 'number', { min: -75, max: 75, step: 1, unit: '°', defaultVal: 0 }),
  p('transform.skewY', 'Inclinação Y', 'number', { min: -75, max: 75, step: 1, unit: '°', defaultVal: 0 }),
  p('transform.pivotX', 'Pivô X', 'number', { min: -2, max: 3, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 0.5 }),
  p('transform.pivotY', 'Pivô Y', 'number', { min: -2, max: 3, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 0.5 }),
  p('transform.flipX', 'Espelhar Horizontal', 'boolean', { defaultVal: false }),
  p('transform.flipY', 'Espelhar Vertical', 'boolean', { defaultVal: false }),
];

const APPEARANCE_PARAMS = [
  p('opacity', 'Opacidade', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 1 }),
  p('blendMode', 'Modo de Mesclagem', 'select', { options: BLEND_MODE_OPTIONS, defaultVal: 'normal' }),
  p('visible', 'Visibilidade', 'boolean', { defaultVal: true }),
];

const PATH_D_PARAM = p('pathD', 'Path SVG (d)', 'pathD', { defaultVal: '' });

const PATH_CORNER_PARAMS = [
  p('cornerStyle.radius', 'Raio dos Cantos', 'number', { min: 0, max: 400, step: 1, unit: 'px', defaultVal: 0 }),
  p('cornerStyle.radius2', 'Raio Secundário', 'number', { min: 0, max: 400, step: 1, unit: 'px', defaultVal: 0 }),
  p('cornerStyle.style', 'Estilo do Canto', 'select', { options: CORNER_STYLE_OPTIONS, defaultVal: 'round' }),
];

const WIDTH_PROFILE_PARAM = p('widthProfile', 'Largura Variável (Perfil)', 'widthProfile', { defaultVal: [] });

const SHAPE_PARAMS = [
  p('cornerRadius', 'Raio dos Cantos', 'number', { min: 0, max: 400, step: 1, unit: 'px', defaultVal: 0 }),
  p('sides', 'Número de Lados', 'number', { min: 3, max: 24, step: 1, unit: '', defaultVal: 6 }),
  p('innerRadiusRatio', 'Proporção Interna', 'number', { min: 0.1, max: 0.95, step: 0.02, unit: '', defaultVal: 0.5 }),
  PATH_D_PARAM,
];

const FILL_PARAMS = [
  p('fill.type', 'Tipo de Preenchimento', 'select', { options: FILL_TYPE_OPTIONS, defaultVal: 'solid' }),
  p('fill.color', 'Cor de Preenchimento', 'color', { defaultVal: '#8B5CF6' }),
  p('fill.opacity', 'Opacidade do Fill', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 1 }),
  p('fill.gradientAngle', 'Ângulo do Gradiente', 'number', { min: -360, max: 360, step: 1, unit: '°', defaultVal: 45 }),
  p('fill.patternScale', 'Escala do Padrão', 'number', { min: 2, max: 200, step: 1, unit: 'px', defaultVal: 16 }),
  p('fill.patternInstance.scaleX', 'Padrão Escala X', 'number', { min: 0.1, max: 5, step: 0.05, unit: '×', defaultVal: 1 }),
  p('fill.patternInstance.scaleY', 'Padrão Escala Y', 'number', { min: 0.1, max: 5, step: 0.05, unit: '×', defaultVal: 1 }),
  p('fill.patternInstance.rotation', 'Padrão Rotação', 'number', { min: -360, max: 360, step: 1, unit: '°', defaultVal: 0 }),
  p('fill.patternInstance.offsetX', 'Padrão Offset X', 'number', { min: -500, max: 500, step: 1, unit: 'px', defaultVal: 0 }),
  p('fill.patternInstance.offsetY', 'Padrão Offset Y', 'number', { min: -500, max: 500, step: 1, unit: 'px', defaultVal: 0 }),
  p('fill.patternInstance.opacity', 'Padrão Opacidade', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 1 }),
];

const STROKE_PARAMS = [
  p('stroke.color', 'Cor do Contorno', 'color', { defaultVal: '#E2E8F0' }),
  p('stroke.width', 'Espessura', 'number', { min: 0, max: 200, step: 0.5, unit: 'px', defaultVal: 0 }),
  WIDTH_PROFILE_PARAM,
  p('stroke.opacity', 'Opacidade do Traço', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 1 }),
  p('stroke.dashStyle', 'Estilo do Traço', 'select', { options: DASH_STYLE_OPTIONS, defaultVal: 'solid' }),
  p('stroke.dashOffset', 'Offset do Tracejado', 'number', { min: -400, max: 400, step: 1, unit: 'px', defaultVal: 0 }),
  p('stroke.lineCap', 'Ponta do Traço', 'select', { options: LINE_CAP_OPTIONS, defaultVal: 'round' }),
  p('stroke.lineJoin', 'Junção do Traço', 'select', { options: LINE_JOIN_OPTIONS, defaultVal: 'round' }),
  p('stroke.miterLimit', 'Limite Miter', 'number', { min: 1, max: 20, step: 0.5, unit: '', defaultVal: 4 }),
  p('stroke.markerScale', 'Escala das Pontas', 'number', { min: 0.2, max: 5, step: 0.1, unit: '×', defaultVal: 1 }),
  p('stroke.trimStart', 'Recorte Inicial', 'number', { min: 0, max: 100, step: 1, unit: '%', defaultVal: 0 }),
  p('stroke.trimEnd', 'Recorte Final', 'number', { min: 0, max: 100, step: 1, unit: '%', defaultVal: 100 }),
  p('stroke.trimOffset', 'Offset do Recorte', 'number', { min: -100, max: 100, step: 1, unit: '%', defaultVal: 0 }),
];

const TEXT_PARAMS = [
  // Revelação / Typewriter (não destrutiva no palco e vídeo)
  p('text.revealMode', 'Modo de Revelação', 'select', { options: TEXT_REVEAL_MODE_OPTIONS, defaultVal: 'none' }),
  p('text.revealProgress', 'Progresso da Revelação', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 1 }),
  p('text.revealCursor', 'Cursor na Revelação (|)', 'boolean', { defaultVal: false }),
  // Tipografia e estilo
  p('text.fontSize', 'Tamanho da Fonte', 'number', { min: 4, max: 10000, step: 1, unit: 'px', defaultVal: 36 }),
  p('text.fontWeight', 'Peso da Fonte', 'number', { min: 100, max: 900, step: 100, unit: '', defaultVal: 600 }),
  p('text.italic', 'Itálico', 'boolean', { defaultVal: false }),
  p('text.skewX', 'Inclinação (Skew X)', 'number', { min: -35, max: 35, step: 0.5, unit: '°', defaultVal: 0 }),
  p('text.caseTransform', 'Caixa do Texto', 'select', { options: TEXT_CASE_OPTIONS, defaultVal: 'none' }),
  p('text.smallCaps', 'Versalete (Small Caps)', 'boolean', { defaultVal: false }),
  p('text.underline', 'Sublinhado', 'boolean', { defaultVal: false }),
  p('text.strikethrough', 'Tachado', 'boolean', { defaultVal: false }),
  p('text.decorationStyle', 'Estilo da Linha', 'select', { options: TEXT_DECO_STYLE_OPTIONS, defaultVal: 'solid' }),
  // Cor, gradiente e brilho
  p('text.fillType', 'Tipo de Cor', 'select', { options: TEXT_FILL_TYPE_OPTIONS, defaultVal: 'solid' }),
  p('text.color', 'Cor do Texto', 'color', { defaultVal: '#F8FAFC' }),
  p('text.gradientFrom', 'Gradiente Início', 'color', { defaultVal: '#A78BFA' }),
  p('text.gradientTo', 'Gradiente Fim', 'color', { defaultVal: '#38BDF8' }),
  p('text.gradientAngle', 'Ângulo Gradiente', 'number', { min: -360, max: 360, step: 1, unit: '°', defaultVal: 45 }),
  p('text.opacity', 'Opacidade do Texto', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 1 }),
  p('text.glowColor', 'Cor do Brilho (Glow)', 'color', { defaultVal: '#38BDF8' }),
  p('text.glowBlur', 'Raio do Brilho (Glow)', 'number', { min: 0, max: 24, step: 0.5, unit: 'px', defaultVal: 0 }),
  // Fundo / Destaque
  p('text.backgroundEnabled', 'Destaque (Fundo)', 'boolean', { defaultVal: false }),
  p('text.backgroundColor', 'Cor do Destaque', 'color', { defaultVal: '#2563EB' }),
  p('text.backgroundPadding', 'Margem do Destaque', 'number', { min: 0, max: 1000, step: 0.5, unit: 'px', defaultVal: 3 }),
  p('text.backgroundRadius', 'Raio do Destaque', 'number', { min: 0, max: 20, step: 0.5, unit: 'px', defaultVal: 3 }),
  p('text.backgroundAlignX', 'Alinh. Horizontal Destaque', 'select', {
    options: [
      { value: 'left', label: 'Esquerda' },
      { value: 'center', label: 'Centro' },
      { value: 'right', label: 'Direita' },
    ],
    defaultVal: 'center',
  }),
  p('text.backgroundAlignY', 'Alinh. Vertical Destaque', 'select', {
    options: [
      { value: 'top', label: 'Topo' },
      { value: 'middle', label: 'Meio' },
      { value: 'bottom', label: 'Baixo' },
    ],
    defaultVal: 'middle',
  }),
  // Espaçamento e layout
  p('text.align', 'Alinhamento', 'select', { options: TEXT_ALIGN_OPTIONS, defaultVal: 'left' }),
  p('text.letterSpacing', 'Espaçamento Letras', 'number', { min: -20, max: 120, step: 0.5, unit: 'px', defaultVal: 0 }),
  p('text.wordSpacing', 'Espaçamento Palavras', 'number', { min: -20, max: 120, step: 0.5, unit: 'px', defaultVal: 0 }),
  p('text.lineHeight', 'Altura da Linha', 'number', { min: 0.6, max: 4, step: 0.05, unit: '×', defaultVal: 1.3 }),
  p('text.paragraphSpacing', 'Espaço Parágrafo', 'number', { min: 0, max: 200, step: 1, unit: 'px', defaultVal: 8 }),
  p('text.firstLineIndent', 'Recuo 1ª Linha', 'number', { min: 0, max: 200, step: 1, unit: 'px', defaultVal: 0 }),
  p('text.columns', 'Colunas', 'number', { min: 1, max: 4, step: 1, unit: '', defaultVal: 1 }),
  p('text.columnGap', 'Espaço entre Colunas', 'number', { min: 0, max: 120, step: 1, unit: 'px', defaultVal: 20 }),
  // Escala e deformação
  p('text.scaleX', 'Escala Texto X', 'number', { min: 20, max: 300, step: 1, unit: '%', defaultVal: 100 }),
  p('text.scaleY', 'Escala Texto Y', 'number', { min: 20, max: 300, step: 1, unit: '%', defaultVal: 100 }),
  p('text.baselineShift', 'Linha de Base', 'number', { min: -200, max: 200, step: 1, unit: 'px', defaultVal: 0 }),
  p('text.arcAmount', 'Curvatura (Arco)', 'number', { min: -100, max: 100, step: 1, unit: '%', defaultVal: 0 }),
  p('text.textPathOffset', 'Posição no Caminho', 'number', { min: 0, max: 100, step: 1, unit: '%', defaultVal: 0 }),
  // Contorno e sombra
  p('text.strokeColor', 'Cor Contorno Texto', 'color', { defaultVal: '#000000' }),
  p('text.strokeWidth', 'Espessura Contorno', 'number', { min: 0, max: 40, step: 0.5, unit: 'px', defaultVal: 0 }),
  p('text.shadowEnabled', 'Sombra Ativa', 'boolean', { defaultVal: false }),
  p('text.shadowColor', 'Cor da Sombra', 'color', { defaultVal: '#000000' }),
  p('text.shadowBlur', 'Sombra Desfoque', 'number', { min: 0, max: 80, step: 1, unit: 'px', defaultVal: 8 }),
  p('text.shadowOffsetX', 'Sombra Offset X', 'number', { min: -120, max: 120, step: 1, unit: 'px', defaultVal: 2 }),
  p('text.shadowOffsetY', 'Sombra Offset Y', 'number', { min: -120, max: 120, step: 1, unit: 'px', defaultVal: 4 }),
  p('text.shadowOpacity', 'Sombra Opacidade', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 0.45 }),
];

const LIGHT_PARAMS = [
  p('light.emitterType', 'Tipo de Emissor', 'select', { options: LIGHT_EMITTER_OPTIONS, defaultVal: DEFAULT_LIGHT_CONFIG.emitterType }),
  p('light.falloffType', 'Decaimento', 'select', { options: FALLOFF_OPTIONS, defaultVal: DEFAULT_LIGHT_CONFIG.falloffType }),
  p('light.color', 'Cor da Luz', 'color', { defaultVal: DEFAULT_LIGHT_CONFIG.color }),
  p('light.temperatureK', 'Temperatura (K)', 'number', { min: 1800, max: 12000, step: 50, unit: 'K', defaultVal: DEFAULT_LIGHT_CONFIG.temperatureK }),
  p('light.intensity', 'Intensidade', 'number', { min: 0, max: 300, step: 1, unit: '%', defaultVal: DEFAULT_LIGHT_CONFIG.intensity }),
  p('light.radius', 'Raio de Alcance', 'number', { min: 24, max: 4000, step: 4, unit: 'px', defaultVal: DEFAULT_LIGHT_CONFIG.radius }),
  p('light.sourceSize', 'Abertura da Fonte', 'number', { min: 0, max: 80, step: 1, unit: 'px', defaultVal: DEFAULT_LIGHT_CONFIG.sourceSize }),
  p('light.angle', 'Ângulo do Feixe', 'number', { min: -360, max: 360, step: 1, unit: '°', defaultVal: DEFAULT_LIGHT_CONFIG.angle }),
  p('light.coneAngle', 'Abertura do Cone', 'number', { min: 8, max: 172, step: 1, unit: '°', defaultVal: DEFAULT_LIGHT_CONFIG.coneAngle }),
  p('light.dispersion', 'Dispersão', 'number', { min: 0, max: 100, step: 1, unit: '%', defaultVal: DEFAULT_LIGHT_CONFIG.dispersion }),
  p('light.opacity', 'Opacidade da Luz', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIGHT_CONFIG.opacity }),
  p('light.ambientDarkness', 'Escuridão Ambiente', 'number', { min: 0, max: 0.96, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIGHT_CONFIG.ambientDarkness }),
  p('light.innerGlow', 'Brilho Interno', 'number', { min: 0, max: 100, step: 1, unit: '%', defaultVal: DEFAULT_LIGHT_CONFIG.innerGlow }),
  p('light.shadow.intensity', 'Sombra Intensidade', 'number', { min: 0, max: 100, step: 1, unit: '%', defaultVal: DEFAULT_LIGHT_CONFIG.shadow.intensity }),
  p('light.shadow.softness', 'Sombra Suavidade', 'number', { min: 0, max: 100, step: 1, unit: '%', defaultVal: DEFAULT_LIGHT_CONFIG.shadow.softness }),
  p('light.shadow.color', 'Sombra Cor', 'color', { defaultVal: DEFAULT_LIGHT_CONFIG.shadow.color }),
  p('light.reflection.intensity', 'Reflexo Intensidade', 'number', { min: 0, max: 100, step: 1, unit: '%', defaultVal: DEFAULT_LIGHT_CONFIG.reflection.intensity }),
  p('light.reflection.range', 'Reflexo Alcance', 'number', { min: 5, max: 100, step: 1, unit: '%', defaultVal: DEFAULT_LIGHT_CONFIG.reflection.range }),
  p('light.reflection.rimIntensity', 'Reflexo Borda', 'number', { min: 0, max: 100, step: 1, unit: '%', defaultVal: DEFAULT_LIGHT_CONFIG.reflection.rimIntensity }),
];

const LIQUID_GLASS_PARAMS = [
  p('liquidGlass.enabled', 'Ativar Liquid Glass', 'boolean', { defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.enabled }),
  p('liquidGlass.refraction', 'Intensidade da Refração', 'number', { min: 0, max: 200, step: 1, unit: '', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.refraction }),
  p('liquidGlass.blur', 'Desfoque (Blur)', 'number', { min: 0, max: 60, step: 0.5, unit: 'px', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.blur }),
  p('liquidGlass.ior', 'IOR (n₂)', 'number', { min: 0, max: 8, step: 0.02, unit: 'n', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.ior }),
  p('liquidGlass.iorIncident', 'IOR Incidente (n₁)', 'number', { min: 0, max: 8, step: 0.02, unit: 'n', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.iorIncident }),
  p('liquidGlass.snellMode', 'Modo Snell', 'select', { options: SNELL_MODE_OPTIONS, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.snellMode }),
  p('liquidGlass.snellThetaDeg', 'Ângulo Incidência', 'number', { min: 0, max: 89, step: 1, unit: '°', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.snellThetaDeg }),
  p('liquidGlass.snellGainScale', 'Ganho de Desvio', 'number', { min: 0, max: 4, step: 0.05, unit: '×', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.snellGainScale }),
  p('liquidGlass.distortion', 'Distorção Óptica', 'number', { min: 0, max: 2.5, step: 0.05, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.distortion }),
  p('liquidGlass.dispersion', 'Dispersão Cromática', 'number', { min: 0, max: 2.5, step: 0.05, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.dispersion }),
  p('liquidGlass.dispersionLines', 'Linhas Espectrais', 'number', { min: 3, max: 256, step: 1, unit: '', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.dispersionLines }),
  p('liquidGlass.cauchyB', 'Cauchy B', 'number', { min: 0, max: 0.25, step: 0.005, unit: '', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.cauchyB }),
  p('liquidGlass.fresnel', 'Reflexo Fresnel', 'number', { min: 0, max: 2, step: 0.02, unit: '', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.fresnel }),
  p('liquidGlass.fresnelPower', 'Expoente Fresnel', 'number', { min: 0.5, max: 12, step: 0.1, unit: '', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.fresnelPower }),
  p('liquidGlass.tirStrength', 'Reflexão Total (TIR)', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.tirStrength }),
  p('liquidGlass.lightRefraction', 'Refração de Luz', 'number', { min: 0, max: 2.5, step: 0.05, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.lightRefraction }),
  p('liquidGlass.saturation', 'Saturação', 'number', { min: 0.4, max: 3, step: 0.05, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.saturation }),
  p('liquidGlass.brightness', 'Brilho', 'number', { min: 0.5, max: 1.8, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.brightness }),
  p('liquidGlass.tintColor', 'Cor da Tonalidade', 'color', { defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.tintColor }),
  p('liquidGlass.tintOpacity', 'Opacidade Tonalidade', 'number', { min: 0, max: 0.9, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.tintOpacity }),
  p('liquidGlass.specularIntensity', 'Especular', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.specularIntensity }),
  p('liquidGlass.specularAngle', 'Ângulo Especular', 'number', { min: -180, max: 180, step: 1, unit: '°', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.specularAngle }),
  p('liquidGlass.innerGlow', 'Brilho Interno', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.innerGlow }),
  p('liquidGlass.frostGrain', 'Textura Fosca', 'number', { min: 0, max: 0.5, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.frostGrain }),
  p('liquidGlass.pixelate', 'Pixelização', 'number', { min: 0, max: 64, step: 1, unit: 'px', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.pixelate }),
  p('liquidGlass.edgeRefraction', 'Refração de Borda', 'number', { min: 0.2, max: 4, step: 0.05, unit: '×', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.edgeRefraction }),
  p('liquidGlass.edgeThickness', 'Espessura Borda', 'number', { min: 0, max: 16, step: 0.2, unit: 'px', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.edgeThickness }),
  p('liquidGlass.edgeColor', 'Cor da Borda', 'color', { defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.edgeColor }),
  p('liquidGlass.edgeOpacity', 'Opacidade Borda', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.edgeOpacity }),
  p('liquidGlass.thickness', 'Espessura Óptica', 'number', { min: 0.1, max: 4, step: 0.05, unit: '×', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.thickness }),
  p('liquidGlass.bevel', 'Bisel', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.bevel }),
  p('liquidGlass.convexity', 'Convexidade', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.convexity }),
  p('liquidGlass.concavity', 'Concavidade', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.concavity }),
  p('liquidGlass.curvature', 'Curvatura', 'number', { min: 0, max: 2, step: 0.02, unit: '', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.curvature }),
  p('liquidGlass.volume', 'Volume', 'number', { min: 0, max: 2, step: 0.05, unit: '', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.volume }),
  p('liquidGlass.absorption', 'Absorção', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.absorption }),
  p('liquidGlass.temperature', 'Temperatura (°C)', 'number', { min: 0, max: 3000, step: 10, unit: '°C', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.temperature }),
  p('liquidGlass.rainbowPhase', 'Fase Arco-Íris', 'number', { min: 0, max: 360, step: 2, unit: '°', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.rainbowPhase }),
  p('liquidGlass.rainbowSpread', 'Amplitude Arco-Íris', 'number', { min: 0.2, max: 4, step: 0.05, unit: '', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.rainbowSpread }),
  p('liquidGlass.shadowBlur', 'Sombra Desfoque', 'number', { min: 0, max: 80, step: 1, unit: 'px', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.shadowBlur }),
  p('liquidGlass.shadowOffsetY', 'Sombra Offset Y', 'number', { min: -80, max: 80, step: 1, unit: 'px', defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.shadowOffsetY }),
  p('liquidGlass.shadowOpacity', 'Sombra Opacidade', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_LIQUID_GLASS_CONFIG.shadowOpacity }),
];

const WATER_DROP_PARAMS = [
  p('waterDrop.enabled', 'Ativar Gota d’água', 'boolean', { defaultVal: DEFAULT_WATER_DROP_CONFIG.enabled }),
  p('waterDrop.volume', 'Volume', 'number', { min: 0, max: 2, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.volume }),
  p('waterDrop.curvature', 'Curvatura', 'number', { min: 0, max: 2, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.curvature }),
  p('waterDrop.surfaceTension', 'Tensão Superficial', 'number', { min: 0, max: 1.5, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.surfaceTension }),
  p('waterDrop.baseFlattening', 'Achatamento Base', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_WATER_DROP_CONFIG.baseFlattening }),
  p('waterDrop.heightScale', 'Escala Vertical', 'number', { min: 0.35, max: 1.85, step: 0.02, unit: '×', defaultVal: DEFAULT_WATER_DROP_CONFIG.heightScale }),
  p('waterDrop.widthScale', 'Escala Horizontal', 'number', { min: 0.35, max: 1.85, step: 0.02, unit: '×', defaultVal: DEFAULT_WATER_DROP_CONFIG.widthScale }),
  p('waterDrop.asymmetry', 'Assimetria', 'number', { min: -1, max: 1, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.asymmetry }),
  p('waterDrop.ior', 'IOR', 'number', { min: 0, max: 8, step: 0.02, unit: 'n', defaultVal: DEFAULT_WATER_DROP_CONFIG.ior }),
  p('waterDrop.refractionIntensity', 'Refração', 'number', { min: 0, max: 2.5, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.refractionIntensity }),
  p('waterDrop.internalDistortion', 'Distorção Interna', 'number', { min: 0, max: 2.5, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.internalDistortion }),
  p('waterDrop.transparency', 'Transparência', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_WATER_DROP_CONFIG.transparency }),
  p('waterDrop.density', 'Densidade', 'number', { min: 0, max: 1.5, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.density }),
  p('waterDrop.tintColor', 'Cor da Água', 'color', { defaultVal: DEFAULT_WATER_DROP_CONFIG.tintColor }),
  p('waterDrop.dispersion', 'Dispersão', 'number', { min: 0, max: 2.5, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.dispersion }),
  p('waterDrop.chromaticAberration', 'Aberração Cromática', 'number', { min: 0, max: 2.5, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.chromaticAberration }),
  p('waterDrop.reflectionIntensity', 'Reflexo', 'number', { min: 0, max: 2, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.reflectionIntensity }),
  p('waterDrop.lightAngle', 'Ângulo da Luz', 'number', { min: -180, max: 180, step: 1, unit: '°', defaultVal: DEFAULT_WATER_DROP_CONFIG.lightAngle }),
  p('waterDrop.lightElevation', 'Elevação da Luz', 'number', { min: 0.15, max: 1, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.lightElevation }),
  p('waterDrop.specular', 'Especular', 'number', { min: 0, max: 2, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.specular }),
  p('waterDrop.shadowIntensity', 'Sombra Intensidade', 'number', { min: 0, max: 2, step: 0.02, unit: '', defaultVal: DEFAULT_WATER_DROP_CONFIG.shadowIntensity }),
  p('waterDrop.shadowDistance', 'Sombra Distância', 'number', { min: 0, max: 80, step: 1, unit: 'px', defaultVal: DEFAULT_WATER_DROP_CONFIG.shadowDistance }),
  p('waterDrop.shadowBlur', 'Sombra Desfoque', 'number', { min: 0, max: 60, step: 1, unit: 'px', defaultVal: DEFAULT_WATER_DROP_CONFIG.shadowBlur }),
  p('waterDrop.shadowOpacity', 'Sombra Opacidade', 'number', { min: 0, max: 1, step: 0.02, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_WATER_DROP_CONFIG.shadowOpacity }),
];

/**
 * Generates dynamic parameter descriptors for every SVG filter effect currently on an object.
 */
function buildEffectParams(obj) {
  const effects = Array.isArray(obj?.effects) ? obj.effects : [];
  const out = [];
  effects.forEach((fx, idx) => {
    if (!fx || typeof fx !== 'object') return;
    const prefix = `effects.${idx}`;
    const typeName = EFFECT_TYPE_LABELS[fx.type] || fx.type || `Efeito ${idx + 1}`;
    const tag = `${typeName} #${idx + 1}`;
    out.push(p(`${prefix}.visible`, `${tag} · Ativo`, 'boolean', { defaultVal: true }));
    if ('offsetX' in fx) out.push(p(`${prefix}.offsetX`, `${tag} · Offset X`, 'number', { min: -200, max: 200, step: 1, unit: 'px', defaultVal: 0 }));
    if ('offsetY' in fx) out.push(p(`${prefix}.offsetY`, `${tag} · Offset Y`, 'number', { min: -200, max: 200, step: 1, unit: 'px', defaultVal: 0 }));
    if ('blur' in fx) out.push(p(`${prefix}.blur`, `${tag} · Desfoque`, 'number', { min: 0, max: 100, step: 0.5, unit: 'px', defaultVal: 8 }));
    if ('color' in fx) out.push(p(`${prefix}.color`, `${tag} · Cor`, 'color', { defaultVal: '#000000' }));
    if ('opacity' in fx) out.push(p(`${prefix}.opacity`, `${tag} · Opacidade`, 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: 0.5 }));
    if ('brightness' in fx) out.push(p(`${prefix}.brightness`, `${tag} · Brilho`, 'number', { min: 0, max: 3, step: 0.02, unit: '×', defaultVal: 1 }));
    if ('contrast' in fx) out.push(p(`${prefix}.contrast`, `${tag} · Contraste`, 'number', { min: 0, max: 3, step: 0.02, unit: '×', defaultVal: 1 }));
    if ('gamma' in fx) out.push(p(`${prefix}.gamma`, `${tag} · Gama`, 'number', { min: 0.2, max: 3, step: 0.02, unit: '', defaultVal: 1 }));
    if ('scale' in fx) out.push(p(`${prefix}.scale`, `${tag} · Escala`, 'number', { min: 0, max: 100, step: 1, unit: 'px', defaultVal: 8 }));
    if ('radius' in fx) out.push(p(`${prefix}.radius`, `${tag} · Raio`, 'number', { min: 0, max: 40, step: 0.5, unit: 'px', defaultVal: 2 }));
    if ('azimuth' in fx) out.push(p(`${prefix}.azimuth`, `${tag} · Azimute`, 'number', { min: 0, max: 360, step: 1, unit: '°', defaultVal: 45 }));
    if ('elevation' in fx) out.push(p(`${prefix}.elevation`, `${tag} · Elevação`, 'number', { min: 0, max: 90, step: 1, unit: '°', defaultVal: 55 }));
    if ('surfaceScale' in fx) out.push(p(`${prefix}.surfaceScale`, `${tag} · Relevo`, 'number', { min: 0, max: 20, step: 0.2, unit: '', defaultVal: 3 }));
  });
  return out;
}

function readPathCornerStyle(obj) {
  const subs = [];
  if (Array.isArray(obj?.subpaths) && obj.subpaths.length > 0) subs.push(...obj.subpaths);
  else if (Array.isArray(obj?.anchors) && obj.anchors.length > 0) subs.push({ anchors: obj.anchors });
  for (const sp of subs) {
    for (const a of sp.anchors || []) {
      if (a?.corner && Number.isFinite(Number(a.corner.radius))) {
        return {
          radius: Number(a.corner.radius) || 0,
          radius2: Number(a.corner.radius2 ?? a.corner.radius) || 0,
          style: a.corner.style || 'round',
        };
      }
    }
  }
  return { radius: 0, radius2: 0, style: 'round' };
}

function buildDeformableGradientParams(obj) {
  if (!obj || obj.fill?.type !== 'deformable') return [];
  const cfg = normalizeAdgsConfig(obj.fill?.adgs, obj.fill?.gradientStops);
  const out = [
    p('fill.adgs.enabled', 'Ativar ADGS', 'boolean', { defaultVal: DEFAULT_ADGS_PARAMS.enabled }),
    p('fill.adgs.baseMode', 'Modo Base', 'select', {
      options: [
        { value: 'linear', label: 'Base Linear' },
        { value: 'radial', label: 'Base Radial' },
      ],
      defaultVal: DEFAULT_ADGS_PARAMS.baseMode,
    }),
    p('fill.adgs.angle', 'Ângulo do Campo', 'number', { min: -180, max: 180, step: 1, unit: '°', defaultVal: DEFAULT_ADGS_PARAMS.angle }),
    p('fill.adgs.influence', 'Influência', 'number', { min: 0.05, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.influence }),
    p('fill.adgs.elasticity', 'Elasticidade', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.elasticity }),
    p('fill.adgs.smoothness', 'Suavidade', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.smoothness }),
    p('fill.adgs.stiffness', 'Rigidez', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.stiffness }),
    p('fill.adgs.precision', 'Precisão', 'number', { min: 0.1, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.precision }),
    p('fill.adgs.propagation', 'Propagação', 'number', { min: 0, max: 1.5, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.propagation }),
    p('fill.adgs.tension', 'Tensão', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.tension }),
    p('fill.adgs.preserveColors', 'Preservar Cores', 'boolean', { defaultVal: DEFAULT_ADGS_PARAMS.preserveColors }),
    p('fill.adgs.showMesh', 'Visualizar Malha', 'boolean', { defaultVal: DEFAULT_ADGS_PARAMS.showMesh }),
    p('fill.adgs.blockAverage', 'Cor Média por Bloco', 'boolean', { defaultVal: DEFAULT_ADGS_PARAMS.blockAverage }),
    p('fill.adgs.blockLiquidGlass', 'Liquid Glass por Bloco', 'boolean', { defaultVal: DEFAULT_ADGS_PARAMS.blockLiquidGlass }),
    p('fill.adgs.blockGlassIntensity', 'Vidro · Intensidade', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.blockGlassIntensity }),
    p('fill.adgs.blockGlassBevel', 'Vidro · Bisel', 'number', { min: 0.05, max: 0.6, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.blockGlassBevel }),
    p('fill.adgs.blockGlassSpecular', 'Vidro · Especular', 'number', { min: 0, max: 1.5, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.blockGlassSpecular }),
    p('fill.adgs.blockGlassRefraction', 'Vidro · Refração', 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: DEFAULT_ADGS_PARAMS.blockGlassRefraction }),
    p('fill.adgs.blockGlassLightAngle', 'Vidro · Ângulo da Luz', 'number', { min: -180, max: 180, step: 1, unit: '°', defaultVal: DEFAULT_ADGS_PARAMS.blockGlassLightAngle }),
  ];
  (cfg.stops || []).forEach((st, idx) => {
    const tag = `Parada #${idx + 1}`;
    out.push(p(`fill.adgs.stops.${idx}.color`, `${tag} · Cor`, 'color', { defaultVal: st.color || '#8752FC' }));
    out.push(p(`fill.adgs.stops.${idx}.offset`, `${tag} · Posição`, 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: st.offset ?? (idx / Math.max(1, cfg.stops.length - 1)) }));
    out.push(p(`fill.adgs.stops.${idx}.opacity`, `${tag} · Opacidade`, 'number', { min: 0, max: 1, step: 0.01, unit: '%', scaleDisplay: 100, defaultVal: st.opacity ?? 1 }));
  });
  return out;
}

/**
 * Returns every animatable parameter descriptor available for a specific object, grouped by category.
 */
export function getObjectParameterGroups(obj) {
  if (!obj) return [];
  const groups = [
    { ...ANIM_CATEGORIES[0], params: TRANSFORM_PARAMS },
    { ...ANIM_CATEGORIES[1], params: APPEARANCE_PARAMS },
  ];

  if (obj.kind === 'shape') {
    const shapeParams = SHAPE_PARAMS.filter((sp) => {
      if (sp.path === 'cornerRadius') return obj.shapeKind === 'rect' || obj.shapeKind === 'roundedRect';
      if (sp.path === 'sides') return obj.shapeKind === 'polygon' || obj.shapeKind === 'star';
      if (sp.path === 'innerRadiusRatio') return obj.shapeKind === 'star';
      return true;
    });
    if (shapeParams.length > 0) groups.push({ ...ANIM_CATEGORIES[2], params: shapeParams });
  } else if (obj.kind === 'path') {
    groups.push({ ...ANIM_CATEGORIES[2], label: 'Caminho SVG & Cantos', shortLabel: 'Path (d)', params: [PATH_D_PARAM, ...PATH_CORNER_PARAMS] });
  }

  if (obj.kind === 'shape' || obj.kind === 'path' || obj.kind === 'group') {
    groups.push({ ...ANIM_CATEGORIES[3], params: FILL_PARAMS });
    if (obj.fill?.type === 'deformable') {
      const adgsParams = buildDeformableGradientParams(obj);
      if (adgsParams.length > 0) {
        groups.push({ ...ANIM_CATEGORIES[10], params: adgsParams });
      }
    }
    const strokeParams = obj.kind === 'group'
      ? STROKE_PARAMS.filter((sp) => sp.path !== 'widthProfile')
      : STROKE_PARAMS;
    groups.push({ ...ANIM_CATEGORIES[4], params: strokeParams });
  }

  if (obj.kind === 'text') {
    groups.push({ ...ANIM_CATEGORIES[5], params: TEXT_PARAMS });
  }

  if (obj.kind === 'light') {
    groups.push({ ...ANIM_CATEGORIES[6], params: LIGHT_PARAMS });
  }

  if (canObjectUseLiquidGlass(obj)) {
    groups.push({ ...ANIM_CATEGORIES[7], params: LIQUID_GLASS_PARAMS });
  }

  if (canObjectUseWaterDrop(obj)) {
    groups.push({ ...ANIM_CATEGORIES[8], params: WATER_DROP_PARAMS });
  }

  if (obj.objectsOnPathMeta?.live) {
    groups.push({ ...ANIM_CATEGORIES[11], params: OBJECTS_ON_PATH_PARAMS });
  }

  const fxParams = buildEffectParams(obj);
  if (fxParams.length > 0) {
    groups.push({ ...ANIM_CATEGORIES[9], params: fxParams });
  }

  return groups;
}

export function findParamDescriptor(obj, propPath) {
  const groups = getObjectParameterGroups(obj);
  for (const g of groups) {
    const found = g.params.find((item) => item.path === propPath);
    if (found) return found;
  }
  return null;
}

export function getValueAtPath(obj, path, fallback = undefined) {
  if (!obj || !path) return fallback;
  if (path === 'pathD') {
    if (obj.kind === 'path' || obj.kind === 'shape') {
      return formatPathDReadable(obj, { precision: 2, worldCoords: false, multiline: false });
    }
    return fallback ?? '';
  }
  if (path === 'widthProfile') {
    const baseHalf = Math.max(0.5, (Number(obj.stroke?.width) || 4) * 0.5);
    return Array.isArray(obj.widthProfile)
      ? obj.widthProfile.map((pt) => ({
          t: clamp(Number(pt.t) || 0, 0, 1),
          widthLeft: Math.max(0, Number(pt.widthLeft ?? baseHalf)),
          widthRight: Math.max(0, Number(pt.widthRight ?? baseHalf)),
        }))
      : [];
  }
  if (path.startsWith('cornerStyle.')) {
    const key = path.slice('cornerStyle.'.length);
    const cs = readPathCornerStyle(obj);
    return cs[key] !== undefined ? cs[key] : fallback;
  }
  const parts = String(path).split('.');
  let cur = obj;
  for (const key of parts) {
    if (cur === null || cur === undefined) {
      cur = undefined;
      break;
    }
    cur = cur[key];
  }
  if (cur === undefined && path.startsWith('fill.adgs.') && obj.fill?.type === 'deformable') {
    const normAdgs = normalizeAdgsConfig(obj.fill?.adgs, obj.fill?.gradientStops);
    const subParts = path.slice('fill.adgs.'.length).split('.');
    let adgsCur = normAdgs;
    for (const k of subParts) {
      if (adgsCur === null || adgsCur === undefined) return fallback;
      adgsCur = adgsCur[k];
    }
    return adgsCur === undefined ? fallback : adgsCur;
  }
  if (cur === undefined && path.startsWith('objectsOnPathMeta.config.') && obj.objectsOnPathMeta?.live) {
    const normCfg = mergeOopConfig(OOP_DEFAULT_CONFIG, obj.objectsOnPathMeta?.config || {});
    const subParts = path.slice('objectsOnPathMeta.config.'.length).split('.');
    let oopCur = normCfg;
    for (const k of subParts) {
      if (oopCur === null || oopCur === undefined) return fallback;
      oopCur = oopCur[k];
    }
    return oopCur === undefined ? fallback : oopCur;
  }
  return cur === undefined ? fallback : cur;
}

export function setValueAtPath(obj, path, value) {
  if (!obj || !path) return obj;
  const parts = String(path).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    const nextKey = parts[i + 1];
    if (cur[key] === null || cur[key] === undefined || typeof cur[key] !== 'object') {
      cur[key] = /^\d+$/.test(nextKey) ? [] : {};
    }
    cur = cur[key];
  }
  cur[parts[parts.length - 1]] = value;
  return obj;
}

export function coerceParamValue(desc, raw) {
  if (!desc) return raw;
  if (desc.type === 'boolean') return Boolean(raw);
  if (desc.type === 'pathD') return typeof raw === 'string' ? raw.trim() : String(raw ?? '').trim();
  if (desc.type === 'widthProfile') {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((pt) => pt && typeof pt === 'object')
      .map((pt) => ({
        t: Number(clamp(Number(pt.t) || 0, 0, 1).toFixed(3)),
        widthLeft: Number(Math.max(0, Math.min(200, Number(pt.widthLeft ?? 0))).toFixed(2)),
        widthRight: Number(Math.max(0, Math.min(200, Number(pt.widthRight ?? 0))).toFixed(2)),
      }))
      .sort((a, b) => a.t - b.t);
  }
  if (desc.type === 'color') return typeof raw === 'string' && raw.trim() ? raw.trim() : (desc.defaultVal || '#000000');
  if (desc.type === 'select') return raw ?? desc.defaultVal ?? '';
  const n = Number(raw);
  if (!Number.isFinite(n)) return desc.defaultVal ?? 0;
  const lo = Number.isFinite(desc.min) ? desc.min : -Infinity;
  const hi = Number.isFinite(desc.max) ? desc.max : Infinity;
  return clamp(n, lo, hi);
}

export function createEmptyArtboardAnimation(artboardId) {
  return {
    artboardId,
    durationMs: DEFAULT_ANIM_DURATION_MS,
    fps: DEFAULT_ANIM_FPS,
    loop: true,
    pingPong: false,
    workAreaEnabled: false,
    workAreaStartMs: 0,
    workAreaEndMs: DEFAULT_ANIM_DURATION_MS,
    tracks: {},
  };
}

export function normalizeArtboardAnimation(raw, artboardId) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const durationMs = clamp(
    Math.round(Number(src.durationMs) || DEFAULT_ANIM_DURATION_MS),
    MIN_ANIM_DURATION_MS,
    MAX_ANIM_DURATION_MS
  );
  const fpsRaw = Number(src.fps) || DEFAULT_ANIM_FPS;
  const fps = ANIM_FPS_OPTIONS.includes(fpsRaw) ? fpsRaw : DEFAULT_ANIM_FPS;
  const rawWorkStart = Number(src.workAreaStartMs);
  const rawWorkEnd = Number(src.workAreaEndMs);
  const minSpan = Math.min(100, durationMs);
  let workAreaStartMs = Number.isFinite(rawWorkStart) ? clamp(Math.round(rawWorkStart), 0, Math.max(0, durationMs - minSpan)) : 0;
  let workAreaEndMs = Number.isFinite(rawWorkEnd) ? clamp(Math.round(rawWorkEnd), minSpan, durationMs) : durationMs;
  if (workAreaEndMs - workAreaStartMs < minSpan) {
    workAreaEndMs = Math.min(durationMs, workAreaStartMs + minSpan);
    workAreaStartMs = Math.max(0, workAreaEndMs - minSpan);
  }
  const tracks = {};

  if (src.tracks && typeof src.tracks === 'object') {
    Object.entries(src.tracks).forEach(([objId, objTracks]) => {
      if (!objTracks || typeof objTracks !== 'object') return;
      const cleanObjTracks = {};
      Object.entries(objTracks).forEach(([propPath, trk]) => {
        if (!trk || !Array.isArray(trk.keyframes) || trk.keyframes.length === 0) return;
        const kfs = trk.keyframes
          .filter((k) => k && Number.isFinite(Number(k.timeMs)))
          .map((k, idx) => ({
            id: typeof k.id === 'string' && k.id ? k.id : `kf_${objId}_${idx}_${Math.round(k.timeMs)}`,
            timeMs: clamp(Math.round(Number(k.timeMs)), 0, durationMs),
            value: k.value,
            easing: typeof k.easing === 'string' && k.easing ? k.easing : 'easeInOut',
            bezier: Array.isArray(k.bezier) && k.bezier.length === 4 ? k.bezier.map(Number) : null,
          }))
          .sort((a, b) => a.timeMs - b.timeMs);
        if (kfs.length > 0) {
          cleanObjTracks[propPath] = {
            enabled: trk.enabled !== false,
            keyframes: kfs,
          };
        }
      });
      if (Object.keys(cleanObjTracks).length > 0) {
        tracks[objId] = cleanObjTracks;
      }
    });
  }

  return {
    artboardId: artboardId || src.artboardId || null,
    durationMs,
    fps,
    loop: src.loop !== false,
    pingPong: Boolean(src.pingPong),
    workAreaEnabled: Boolean(src.workAreaEnabled),
    workAreaStartMs,
    workAreaEndMs,
    tracks,
  };
}

export const ANIMATION_PRESETS = [
  {
    id: 'fadeIn',
    name: 'Aparecer (Fade)',
    description: 'Opacidade suave de 0% até 100%.',
    build(obj, durationMs) {
      const endOp = Number(getValueAtPath(obj, 'opacity', 1));
      return {
        opacity: [
          { t: 0, v: 0, e: 'easeOut' },
          { t: Math.round(durationMs * 0.35), v: endOp, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'slideUp',
    name: 'Deslizar para Cima',
    description: 'Sobe 90px com desaceleração e fade.',
    build(obj, durationMs) {
      const y = Number(getValueAtPath(obj, 'transform.y', 0));
      const op = Number(getValueAtPath(obj, 'opacity', 1));
      return {
        'transform.y': [
          { t: 0, v: y + 90, e: 'easeOutCubic' },
          { t: Math.round(durationMs * 0.4), v: y, e: 'linear' },
        ],
        opacity: [
          { t: 0, v: 0, e: 'easeOut' },
          { t: Math.round(durationMs * 0.3), v: op, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'popScale',
    name: 'Pop com Elástico',
    description: 'Entrada dinâmica escalando de 0.4× para 1×.',
    build(obj, durationMs) {
      const sx = Number(getValueAtPath(obj, 'transform.scaleX', 1));
      const sy = Number(getValueAtPath(obj, 'transform.scaleY', 1));
      return {
        'transform.scaleX': [
          { t: 0, v: Number((sx * 0.35).toFixed(2)), e: 'easeOutBack' },
          { t: Math.round(durationMs * 0.35), v: sx, e: 'linear' },
        ],
        'transform.scaleY': [
          { t: 0, v: Number((sy * 0.35).toFixed(2)), e: 'easeOutBack' },
          { t: Math.round(durationMs * 0.35), v: sy, e: 'linear' },
        ],
        opacity: [
          { t: 0, v: 0, e: 'easeOut' },
          { t: Math.round(durationMs * 0.18), v: 1, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'floatLoop',
    name: 'Flutuar Contínuo',
    description: 'Movimento vertical suave de ida e volta.',
    build(obj, durationMs) {
      const y = Number(getValueAtPath(obj, 'transform.y', 0));
      return {
        'transform.y': [
          { t: 0, v: y, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: y - 28, e: 'easeInOut' },
          { t: durationMs, v: y, e: 'easeInOut' },
        ],
      };
    },
  },
  {
    id: 'spin360',
    name: 'Giro Completo',
    description: 'Rotação linear contínua de 360°.',
    build(obj, durationMs) {
      const rot = Number(getValueAtPath(obj, 'transform.rotation', 0));
      return {
        'transform.rotation': [
          { t: 0, v: rot, e: 'linear' },
          { t: durationMs, v: rot + 360, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'pulseScale',
    name: 'Pulsar',
    description: 'Respiração sutil em escala e opacidade.',
    build(obj, durationMs) {
      const sx = Number(getValueAtPath(obj, 'transform.scaleX', 1));
      const sy = Number(getValueAtPath(obj, 'transform.scaleY', 1));
      return {
        'transform.scaleX': [
          { t: 0, v: sx, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: Number((sx * 1.12).toFixed(2)), e: 'easeInOut' },
          { t: durationMs, v: sx, e: 'easeInOut' },
        ],
        'transform.scaleY': [
          { t: 0, v: sy, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: Number((sy * 1.12).toFixed(2)), e: 'easeInOut' },
          { t: durationMs, v: sy, e: 'easeInOut' },
        ],
      };
    },
  },
  {
    id: 'drawStroke',
    name: 'Desenhar Contorno',
    description: 'Revela o contorno via recorte de traço.',
    build(obj, durationMs) {
      const sw = Math.max(2, Number(getValueAtPath(obj, 'stroke.width', 3)) || 3);
      return {
        'stroke.width': [
          { t: 0, v: sw, e: 'linear' },
          { t: durationMs, v: sw, e: 'linear' },
        ],
        'stroke.trimStart': [
          { t: 0, v: 0, e: 'linear' },
          { t: durationMs, v: 0, e: 'linear' },
        ],
        'stroke.trimEnd': [
          { t: 0, v: 0, e: 'easeInOutCubic' },
          { t: Math.round(durationMs * 0.65), v: 100, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'glassShimmer',
    name: 'Onda Liquid Glass',
    description: 'Oscila refração e ângulo especular.',
    build(obj, durationMs) {
      const refr = Number(getValueAtPath(obj, 'liquidGlass.refraction', 24));
      return {
        'liquidGlass.enabled': [{ t: 0, v: true, e: 'step' }],
        'liquidGlass.refraction': [
          { t: 0, v: Math.max(8, refr * 0.5), e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: Math.min(200, Math.max(48, refr * 1.8)), e: 'easeInOut' },
          { t: durationMs, v: Math.max(8, refr * 0.5), e: 'easeInOut' },
        ],
        'liquidGlass.specularAngle': [
          { t: 0, v: -120, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: 60, e: 'easeInOut' },
          { t: durationMs, v: -120, e: 'easeInOut' },
        ],
      };
    },
  },
  {
    id: 'cornerPulse',
    name: 'Pulso de Cantos',
    description: 'Anima suavemente o raio dos cantos.',
    build(obj, durationMs) {
      if (obj.kind === 'path') {
        const base = Number(getValueAtPath(obj, 'cornerStyle.radius', 0)) || 0;
        const peak = Math.min(200, Math.max(28, base + 28));
        return {
          'cornerStyle.radius': [
            { t: 0, v: base, e: 'easeInOut' },
            { t: Math.round(durationMs * 0.5), v: peak, e: 'easeInOut' },
            { t: durationMs, v: base, e: 'easeInOut' },
          ],
        };
      }
      const base = Number(getValueAtPath(obj, 'cornerRadius', 0)) || 0;
      const maxR = Math.min(200, Math.round(Math.min(obj.transform?.width || 120, obj.transform?.height || 120) * 0.5));
      return {
        cornerRadius: [
          { t: 0, v: base, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: Math.max(16, maxR), e: 'easeInOut' },
          { t: durationMs, v: base, e: 'easeInOut' },
        ],
      };
    },
  },
  {
    id: 'strokePulse',
    name: 'Pulso de Traço',
    description: 'Respira a espessura e perfil do contorno.',
    build(obj, durationMs) {
      const base = Math.max(2, Number(getValueAtPath(obj, 'stroke.width', 4)) || 4);
      return {
        'stroke.width': [
          { t: 0, v: base, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: Math.min(200, Number((base * 2.4).toFixed(1))), e: 'easeInOut' },
          { t: durationMs, v: base, e: 'easeInOut' },
        ],
      };
    },
  },
  {
    id: 'deformFlow',
    name: 'Fluxo Deformável',
    description: 'Gira o ângulo e pulsa a propagação ADGS.',
    build(obj, durationMs) {
      const angle = Number(getValueAtPath(obj, 'fill.adgs.angle', 90)) || 90;
      const prop = Number(getValueAtPath(obj, 'fill.adgs.propagation', 1)) || 1;
      return {
        'fill.type': [{ t: 0, v: 'deformable', e: 'step' }],
        'fill.adgs.angle': [
          { t: 0, v: angle, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: angle >= 0 ? angle - 120 : angle + 120, e: 'easeInOut' },
          { t: durationMs, v: angle, e: 'easeInOut' },
        ],
        'fill.adgs.propagation': [
          { t: 0, v: prop, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: Math.min(1.5, Number((prop * 1.35).toFixed(2))), e: 'easeInOut' },
          { t: durationMs, v: prop, e: 'easeInOut' },
        ],
      };
    },
  },
  {
    id: 'oopOrbit',
    name: 'Órbita no Caminho',
    description: 'Desloca todas as instâncias 0% → 100% em loop.',
    onlyFor: 'objectsOnPath',
    build(obj, durationMs) {
      const start = Number(getValueAtPath(obj, 'objectsOnPathMeta.config.distribution.startPosition', 0)) || 0;
      return {
        'objectsOnPathMeta.config.distribution.closedLoop': [{ t: 0, v: true, e: 'step' }],
        'objectsOnPathMeta.config.distribution.startPosition': [
          { t: 0, v: start, e: 'linear' },
          { t: durationMs, v: start + 100, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'oopTravel',
    name: 'Percorrer Caminho',
    description: 'Avança os objetos ao longo do traço aberto.',
    onlyFor: 'objectsOnPath',
    build(obj, durationMs) {
      const totalLen = Math.max(80, Number(obj?.objectsOnPathMeta?.totalLength) || 320);
      const maxSlide = Math.min(1800, Math.round(totalLen * 0.65));
      return {
        'objectsOnPathMeta.config.distribution.startOffset': [
          { t: 0, v: 0, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: maxSlide, e: 'easeInOut' },
          { t: durationMs, v: 0, e: 'easeInOut' },
        ],
        'objectsOnPathMeta.config.orientation.rotationOffset': [
          { t: 0, v: 0, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: 180, e: 'easeInOut' },
          { t: durationMs, v: 360, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'oopWaveScale',
    name: 'Onda no Caminho',
    description: 'Oscila escala e afastamento lateral dos objetos.',
    onlyFor: 'objectsOnPath',
    build(obj, durationMs) {
      const norm = Number(getValueAtPath(obj, 'objectsOnPathMeta.config.transform.normalOffset', 0)) || 0;
      return {
        'objectsOnPathMeta.config.transform.scaleCurve': [{ t: 0, v: 'wave', e: 'step' }],
        'objectsOnPathMeta.config.transform.scaleStart': [
          { t: 0, v: 0.7, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: 1.35, e: 'easeInOut' },
          { t: durationMs, v: 0.7, e: 'easeInOut' },
        ],
        'objectsOnPathMeta.config.transform.scaleEnd': [
          { t: 0, v: 1.35, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: 0.7, e: 'easeInOut' },
          { t: durationMs, v: 1.35, e: 'easeInOut' },
        ],
        'objectsOnPathMeta.config.transform.normalOffset': [
          { t: 0, v: norm, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: norm + 28, e: 'easeInOut' },
          { t: durationMs, v: norm, e: 'easeInOut' },
        ],
      };
    },
  },
  {
    id: 'textTypewriter',
    name: 'Máquina de Escrever',
    description: 'Revela o texto letra por letra com cursor.',
    onlyFor: 'text',
    build(_obj, durationMs) {
      return {
        'text.revealMode': [{ t: 0, v: 'chars', e: 'step' }],
        'text.revealCursor': [{ t: 0, v: true, e: 'step' }],
        'text.revealProgress': [
          { t: 0, v: 0, e: 'linear' },
          { t: Math.round(durationMs * 0.78), v: 1, e: 'linear' },
          { t: durationMs, v: 1, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'textWordsReveal',
    name: 'Revelar Palavras',
    description: 'Aparece palavra por palavra com fade suave.',
    onlyFor: 'text',
    build(_obj, durationMs) {
      return {
        'text.revealMode': [{ t: 0, v: 'words', e: 'step' }],
        'text.revealCursor': [{ t: 0, v: false, e: 'step' }],
        'text.revealProgress': [
          { t: 0, v: 0, e: 'easeOut' },
          { t: Math.round(durationMs * 0.75), v: 1, e: 'linear' },
        ],
        opacity: [
          { t: 0, v: 0.15, e: 'easeOut' },
          { t: Math.round(durationMs * 0.3), v: 1, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'textTrackingExpand',
    name: 'Abertura de Letras',
    description: 'Expande o espaçamento entre letras ao surgir.',
    onlyFor: 'text',
    build(obj, durationMs) {
      const endLs = Number(getValueAtPath(obj, 'text.letterSpacing', 0)) || 0;
      return {
        'text.letterSpacing': [
          { t: 0, v: Math.max(-16, endLs - 8), e: 'easeOutCubic' },
          { t: Math.round(durationMs * 0.55), v: Math.min(120, endLs + 14), e: 'easeInOut' },
          { t: durationMs, v: endLs, e: 'linear' },
        ],
        opacity: [
          { t: 0, v: 0, e: 'easeOut' },
          { t: Math.round(durationMs * 0.25), v: 1, e: 'linear' },
        ],
      };
    },
  },
  {
    id: 'textNeonGlow',
    name: 'Brilho Neon',
    description: 'Pulsa o glow e inclina suavemente o texto.',
    onlyFor: 'text',
    build(obj, durationMs) {
      const glowC = getValueAtPath(obj, 'text.glowColor', '#38BDF8') || '#38BDF8';
      return {
        'text.glowColor': [{ t: 0, v: glowC, e: 'step' }],
        'text.glowBlur': [
          { t: 0, v: 2, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: 20, e: 'easeInOut' },
          { t: durationMs, v: 2, e: 'easeInOut' },
        ],
        'text.skewX': [
          { t: 0, v: 0, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: 8, e: 'easeInOut' },
          { t: durationMs, v: 0, e: 'easeInOut' },
        ],
      };
    },
  },
  {
    id: 'textArcWave',
    name: 'Onda em Arco',
    description: 'Curva o texto em arco de cima para baixo.',
    onlyFor: 'text',
    build(_obj, durationMs) {
      return {
        'text.arcAmount': [
          { t: 0, v: -45, e: 'easeInOut' },
          { t: Math.round(durationMs * 0.5), v: 45, e: 'easeInOut' },
          { t: durationMs, v: -45, e: 'easeInOut' },
        ],
      };
    },
  },
];
