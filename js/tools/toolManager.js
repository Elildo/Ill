export const STUDIO_TOOLS = [
  { id: 'select', label: 'Seleção', shortcut: 'V', category: 'selection' },
  { id: 'direct', label: 'Edição de Vértices', shortcut: 'A', category: 'selection' },
  { id: 'lasso', label: 'Laço de Seleção', shortcut: 'Q', category: 'selection' },
  { id: 'pen', label: 'Caneta Bezier', shortcut: 'P', category: 'draw' },
  { id: 'segmentPen', label: 'Caneta de Segmentos e Contornos', shortcut: 'S', category: 'draw' },
  { id: 'pencil', label: 'Lápis Livre', shortcut: 'Shift+N', category: 'draw' },
  { id: 'knife', label: 'Estilete', shortcut: 'K', category: 'draw' },
  { id: 'objectCutter', label: 'Estilete por Objeto', shortcut: 'X', category: 'draw' },
  { id: 'pathfinder', label: 'Pathfinder Completo', shortcut: 'B', category: 'draw' },
  { id: 'shapeBuilder', label: 'Construtor de Formas', shortcut: 'E', category: 'draw' },
  { id: 'blend', label: 'Mesclar / Transição', shortcut: 'R', category: 'draw' },
  { id: 'envelopeDistort', label: 'Envelope Distort', shortcut: 'F', category: 'draw' },
  { id: 'pathEraser', label: 'Borracha', shortcut: 'Shift+E', category: 'draw' },
  { id: 'livePaint', label: 'Balde Live Paint', shortcut: '', category: 'draw' },
  { id: 'widthTool', label: 'Largura de Traço', shortcut: 'Shift+W', category: 'draw' },
  { id: 'livePattern', label: 'Pattern ao Vivo', shortcut: '', category: 'draw' },
  { id: 'objectsOnPath', label: 'Objetos no Caminho', shortcut: 'Shift+O', category: 'draw' },
  { id: 'symmetry', label: 'Simetria / Espelho', shortcut: 'Shift+Y', category: 'draw' },
  { id: 'rect', label: 'Retângulo', shortcut: 'M', category: 'shapes' },
  { id: 'roundedRect', label: 'Retângulo Arredondado', shortcut: 'U', category: 'shapes' },
  { id: 'ellipse', label: 'Elipse', shortcut: 'L', category: 'shapes' },
  { id: 'circle', label: 'Círculo', shortcut: 'C', category: 'shapes' },
  { id: 'polygon', label: 'Polígono', shortcut: 'Y', category: 'shapes' },
  { id: 'line', label: 'Linha', shortcut: '\\', category: 'shapes' },
  { id: 'compass', label: 'Compasso Profissional', shortcut: 'D', category: 'shapes' },
  { id: 'dimension', label: 'Cota Técnica (Dimension)', shortcut: 'Shift+D', category: 'shapes' },
  { id: 'text', label: 'Texto', shortcut: 'T', category: 'typography' },
  { id: 'textOnPath', label: 'Texto em Caminho', shortcut: '', category: 'typography' },
  { id: 'eyedropper', label: 'Conta-Gotas', shortcut: 'I', category: 'special' },
  { id: 'light2d', label: 'Iluminação 2D', shortcut: 'G', category: 'special' },
  { id: 'glassHeat', label: 'Aquecer Vidro (0–3000 °C)', shortcut: 'J', category: 'special' },
  { id: 'waterDrop', label: 'Water Drop (Gotas de Água)', shortcut: 'W', category: 'special' },
  { id: 'convert3d', label: 'Converter 2D → 3D', shortcut: '3', category: 'special' },
  { id: 'neuralShape', label: 'Identificar Formas (RN)', shortcut: 'N', category: 'special' },
  { id: 'artboard', label: 'Prancheta', shortcut: 'O', category: 'special' },
  { id: 'hand', label: 'Mover Canvas', shortcut: 'H', category: 'special' },
  { id: 'zoom', label: 'Zoom', shortcut: 'Z', category: 'special' },
];

export const SHORTCUT_TO_TOOL = {
  v: 'select',
  a: 'direct',
  q: 'lasso',
  p: 'pen',
  s: 'segmentPen',
  n: 'neuralShape',
  k: 'knife',
  x: 'objectCutter',
  b: 'pathfinder',
  e: 'shapeBuilder',
  r: 'blend',
  f: 'envelopeDistort',
  m: 'rect',
  u: 'roundedRect',
  l: 'ellipse',
  c: 'circle',
  y: 'polygon',
  '\\': 'line',
  d: 'compass',
  t: 'text',
  i: 'eyedropper',
  g: 'light2d',
  j: 'glassHeat',
  w: 'waterDrop',
  '3': 'convert3d',
  o: 'artboard',
  h: 'hand',
  z: 'zoom',
};

export const NODE_MODES = [
  { id: 'selectVertex', label: 'Selecionar vértice', shortLabel: 'Vértice', icon: 'nodeSelect' },
  { id: 'selectSegment', label: 'Selecionar segmento', shortLabel: 'Segmento', icon: 'segmentSelect' },
  { id: 'addVertex', label: 'Adicionar vértice', shortLabel: '+ Vértice', icon: 'nodeAdd' },
  { id: 'addEndpoint', label: 'Adicionar vértice nas pontas', shortLabel: '+ Pontas', icon: 'nodeEndpoint' },
  { id: 'removeVertex', label: 'Remover vértice', shortLabel: 'Remover', icon: 'nodeRemove' },
  { id: 'cornerRound', label: 'Arredondar cantos', shortLabel: 'Cantos', icon: 'cornerRound' },
];

export const KNIFE_DRAW_MODES = [
  { id: 'free', label: 'Corte livre', shortLabel: 'Livre', icon: 'pencil' },
  { id: 'straight', label: 'Linha reta', shortLabel: 'Reto', icon: 'line' },
  { id: 'multipoint', label: 'Multi-pontos', shortLabel: 'Pontos', icon: 'nodeAdd' },
];

export const KNIFE_TARGET_MODES = [
  { id: 'through', label: 'Todos (Incl. atrás)' },
  { id: 'visibleFront', label: 'Visíveis na frente' },
  { id: 'topmost', label: 'Somente superior' },
  { id: 'selected', label: 'Somente selecionados' },
];

export const OBJECT_CUTTER_MODES = [
  { id: 'subtract', label: 'Subtração', desc: 'Remove a área do cortador no alvo' },
  { id: 'divide', label: 'Divisão', desc: 'Separa o alvo em partes independentes' },
  { id: 'intersect', label: 'Interseção', desc: 'Mantém apenas a área sobreposta' },
];

export const EYEDROPPER_CAPTURE_MODES = [
  { id: 'visible', label: 'Cor visível (composta)' },
  { id: 'pixel', label: 'Pixel único (1×1)' },
  { id: 'average', label: 'Média de pixels (N×N)' },
  { id: 'area', label: 'Área selecionada (arrastar)' },
  { id: 'object', label: 'Propriedade do objeto vetorial' },
];

export const EYEDROPPER_SAMPLE_SIZES = [3, 5, 9, 15];

export const EYEDROPPER_LOUPE_ZOOMS = [4, 8, 12, 16];

export const EYEDROPPER_SMART_PROPS = [
  { id: 'auto', label: 'Automático' },
  { id: 'fill', label: 'Preenchimento' },
  { id: 'stroke', label: 'Contorno' },
  { id: 'both', label: 'Ambos (Fill + Contorno)' },
  { id: 'visual', label: 'Cor visual renderizada' },
];

export const EYEDROPPER_APPLY_TARGETS = [
  { id: 'fill', label: 'Preenchimento' },
  { id: 'stroke', label: 'Contorno' },
  { id: 'richText', label: 'Texto / Trecho' },
  { id: 'gradientStop', label: 'Parada do Gradiente' },
];

export const PEN_DRAW_MODES = [
  { id: 'bezier', label: 'Bézier (Curvas)', shortLabel: 'Bézier', icon: 'pen' },
  { id: 'segments', label: 'Segmentos Contínuos', shortLabel: 'Segmentos', icon: 'segmentPen' },
  { id: 'singleSegment', label: 'Segmentos Soltos (2 pts)', shortLabel: '2 Pontos', icon: 'line' },
];

export const DEFAULT_PEN_CONFIG = {
  drawMode: 'bezier', // 'bezier' | 'segments' | 'singleSegment'
  segmentSubMode: 'segments', // 'segments' | 'singleSegment' used by segmentPen
  outlineOnly: false,
  adaptToCurves: true,
  neuralVertexBridge: true,
  strokeColor: '#A78BFA',
  strokeWidth: 3,
  strokeCap: 'round',
  strokeJoin: 'miter',
  angleLock: false,
  showMeasurements: true,
};

export function resolvePenConfig(doc, activeTool = 'pen') {
  const base = { ...DEFAULT_PEN_CONFIG, ...(doc?.penConfig || {}) };
  const isSegmentTool = activeTool === 'segmentPen';
  const effectiveDrawMode = isSegmentTool
    ? (base.segmentSubMode === 'singleSegment' ? 'singleSegment' : 'segments')
    : (base.drawMode || 'bezier');
  return {
    ...base,
    isSegmentTool,
    effectiveDrawMode,
    isSegmentOnly: effectiveDrawMode !== 'bezier',
    effectiveOutlineOnly: isSegmentTool ? true : Boolean(base.outlineOnly),
  };
}

export const DEFAULT_LIGHT_TOOL_CONFIG = {
  emitterType: 'point', // 'point' | 'spot'
  color: '#FFE6B8',
  luminanceNits: 1000,
  luminanceCdM2: 1000,
  temperatureK: 4800,
  radius: 360,
  sourceSize: 12,
  falloffType: 'natural',
  ambientDarkness: 0.62,
  ambientColor: '#05070E',
  emitterMode: 'surface',
  emitterSyncColor: true,
  innerGlow: 72,
  objectEmitterPick: false,
  backlightEdgeOnly: false,
  backlightEdgeWidth: 12,
  deferLightingOnMove: true,
};

export const DEFAULT_GLASS_HEAT_TOOL_CONFIG = {
  mode: 'heat', // 'heat' | 'cool'
  applyScope: 'zone', // 'zone' | 'whole'
  targetTemperature: 1450, // 0 .. 3000 °C
  brushRadius: 68, // world px
  intensity: 0.75, // 0.15 .. 1.0
  autoEnableGlass: true,
};




