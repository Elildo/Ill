import { createId } from '../core/id.js';
import { getLayerDescendantIds, normalizeLayerTree } from '../layers/layerEngine.js';

export function serializeIllustraFile(doc) {
  const normalized = normalizeLayerTree(JSON.parse(JSON.stringify(doc)));
  return JSON.stringify(
    {
      format: 'illustra-studio',
      version: '1.1.0',
      exportedAt: Date.now(),
      document: normalized,
    },
    null,
    2
  );
}

export function parseAndValidateIllustraFile(raw) {
  try {
    const data = JSON.parse(raw);
    const doc = data.format === 'illustra-studio' && data.document ? data.document : data;
    if (!doc || typeof doc !== 'object') return { ok: false, error: 'Estrutura JSON inválida.' };
    if (!Array.isArray(doc.artboards) || doc.artboards.length === 0) {
      return { ok: false, error: 'O arquivo .illustra não contém pranchetas válidas.' };
    }
    if (!Array.isArray(doc.layers) || doc.layers.length === 0) {
      return { ok: false, error: 'O arquivo .illustra não contém camadas válidas.' };
    }
    if (!doc.objects || typeof doc.objects !== 'object') {
      return { ok: false, error: 'O arquivo .illustra não contém objetos válidos.' };
    }
    for (const art of doc.artboards) {
      if (typeof art.width !== 'number' || typeof art.height !== 'number' || art.width <= 0 || art.height <= 0) {
        return { ok: false, error: `Prancheta "${art.name || art.id}" possui dimensões inválidas.` };
      }
    }
    const normalized = normalizeLayerTree({
      ...doc,
      id: doc.id || createId('doc'),
      name: doc.name || 'Documento Importado',
      symbols: doc.symbols || {},
      patterns: doc.patterns || {},
      guides: doc.guides || [],
      palette: doc.palette || ['#8B5CF6', '#F8FAFC'],
      variables: doc.variables || [],
    });
    return {
      ok: true,
      document: normalized,
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Falha ao ler arquivo .illustra.' };
  }
}

export function serializeIllayerFile(doc, layerId) {
  const rootLayer = doc.layers.find((l) => l.id === layerId);
  if (!rootLayer) return null;

  const subLayerIds = getLayerDescendantIds(doc, layerId, true);
  const exportedLayers = [];
  const collected = {};
  const collectedSymbols = {};

  const gatherObj = (id) => {
    const obj = doc.objects[id];
    if (!obj) return;
    collected[id] = JSON.parse(JSON.stringify(obj));
    if (obj.kind === 'symbolInstance' && obj.symbolId && doc.symbols?.[obj.symbolId]) {
      collectedSymbols[obj.symbolId] = JSON.parse(JSON.stringify(doc.symbols[obj.symbolId]));
    }
    if (obj.kind === 'group') obj.childIds.forEach(gatherObj);
  };

  subLayerIds.forEach((lid) => {
    const l = doc.layers.find((item) => item.id === lid);
    if (!l) return;
    exportedLayers.push(JSON.parse(JSON.stringify(l)));
    l.objectIds.forEach(gatherObj);
  });

  return JSON.stringify(
    {
      format: 'illustra-layer',
      version: '1.1.0',
      exportedAt: Date.now(),
      rootLayerId: layerId,
      layer: JSON.parse(JSON.stringify(rootLayer)),
      layers: exportedLayers,
      objects: collected,
      symbols: collectedSymbols,
    },
    null,
    2
  );
}

export function parseAndValidateIllayerFile(raw, targetArtboardId) {
  try {
    const data = JSON.parse(raw);
    if (data.format !== 'illustra-layer' || (!data.layer && !Array.isArray(data.layers)) || !data.objects) {
      return { ok: false, error: 'Arquivo .illayer inválido ou corrompido.' };
    }

    const srcLayers = Array.isArray(data.layers) && data.layers.length > 0 ? data.layers : [data.layer];
    const rootOldId = data.rootLayerId || srcLayers[0].id;

    const layerIdMap = new Map();
    srcLayers.forEach((l) => layerIdMap.set(l.id, createId('lyr')));

    const objIdMap = new Map();
    Object.keys(data.objects).forEach((oldId) => objIdMap.set(oldId, createId('obj')));

    const remappedObjects = {};
    Object.entries(data.objects).forEach(([oldId, orig]) => {
      const newId = objIdMap.get(oldId);
      const cloned = JSON.parse(JSON.stringify(orig));
      cloned.id = newId;
      cloned.layerId = layerIdMap.get(orig.layerId) || layerIdMap.get(rootOldId);
      cloned.artboardId = targetArtboardId;
      cloned.parentId = cloned.parentId ? objIdMap.get(cloned.parentId) || null : null;
      if (cloned.text?.textPathId && objIdMap.has(cloned.text.textPathId)) {
        cloned.text.textPathId = objIdMap.get(cloned.text.textPathId);
      }
      if (cloned.kind === 'group') {
        cloned.childIds = (cloned.childIds || []).map((cid) => objIdMap.get(cid)).filter(Boolean);
      }
      remappedObjects[newId] = cloned;
    });

    const remappedLayers = srcLayers.map((srcL) => ({
      ...JSON.parse(JSON.stringify(srcL)),
      id: layerIdMap.get(srcL.id),
      artboardId: targetArtboardId,
      parentLayerId: srcL.id === rootOldId ? null : (layerIdMap.get(srcL.parentLayerId) || null),
      childLayerIds: (srcL.childLayerIds || []).map((cid) => layerIdMap.get(cid)).filter(Boolean),
      objectIds: (srcL.objectIds || []).map((oid) => objIdMap.get(oid)).filter(Boolean),
    }));

    return {
      ok: true,
      layer: remappedLayers[0],
      layers: remappedLayers,
      objects: remappedObjects,
      symbols: data.symbols || {},
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Erro ao importar camada .illayer.' };
  }
}

export function applyIllayerImport(doc, parsed, mode = 'append', mergeTargetLayerId = null) {
  const next = normalizeLayerTree(JSON.parse(JSON.stringify(doc)));
  const artId = next.activeArtboardId || next.artboards[0]?.id;

  // Remap symbols on ID collision
  if (parsed.symbols) {
    if (!next.symbols) next.symbols = {};
    Object.entries(parsed.symbols).forEach(([sid, sym]) => {
      if (!next.symbols[sid]) next.symbols[sid] = JSON.parse(JSON.stringify(sym));
    });
  }

  const layers = parsed.layers && parsed.layers.length > 0 ? parsed.layers : [parsed.layer];

  if (mode === 'replace') {
    const removedLayerIds = new Set(
      next.layers.filter((l) => l.artboardId === artId && l.scope !== 'global').map((l) => l.id)
    );
    Object.values(next.objects).forEach((o) => {
      if (removedLayerIds.has(o.layerId)) delete next.objects[o.id];
    });
    next.layers = next.layers.filter((l) => !removedLayerIds.has(l.id));
    Object.assign(next.objects, parsed.objects);
    layers.forEach((l) => next.layers.push(l));
    next.activeLayerId = layers[0].id;
    return { nextDoc: normalizeLayerTree(next), label: `Substituir camadas com "${layers[0].name}"` };
  }

  if (mode === 'merge') {
    const destId = mergeTargetLayerId || next.activeLayerId || next.layers[0]?.id;
    const destLayer = next.layers.find((l) => l.id === destId);
    if (!destLayer) return applyIllayerImport(doc, parsed, 'append');
    const rootImported = layers[0];
    Object.entries(parsed.objects).forEach(([oid, obj]) => {
      const cloned = JSON.parse(JSON.stringify(obj));
      if (cloned.layerId === rootImported.id) {
        cloned.layerId = destLayer.id;
        cloned.artboardId = destLayer.artboardId;
        if (cloned.parentId === null) destLayer.objectIds.push(oid);
      }
      next.objects[oid] = cloned;
    });
    // Sublayers attach under destLayer
    layers.slice(1).forEach((sub) => {
      const clonedSub = JSON.parse(JSON.stringify(sub));
      if (clonedSub.parentLayerId === rootImported.id) {
        clonedSub.parentLayerId = destLayer.id;
        destLayer.childLayerIds.push(clonedSub.id);
      }
      clonedSub.artboardId = destLayer.artboardId;
      next.layers.push(clonedSub);
    });
    return { nextDoc: normalizeLayerTree(next), label: `Mesclar "${rootImported.name}" em "${destLayer.name}"` };
  }

  // Default: 'append' as new layer(s)
  Object.assign(next.objects, parsed.objects);
  layers.forEach((l) => next.layers.push(l));
  next.activeLayerId = layers[0].id;
  return { nextDoc: normalizeLayerTree(next), label: `Importar camada "${layers[0].name}"` };
}
