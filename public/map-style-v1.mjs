function resolveAssets(next, origin) {
  const absolute = url => url?.startsWith('/') ? origin + url : url;
  const sprite = Array.isArray(next.sprite) ? next.sprite.map(item => ({ ...item, url: absolute(item.url) })) : absolute(next.sprite);
  const sources = { ...next.sources };
  for (const [id, source] of Object.entries(sources)) {
    if (source.url?.startsWith('pmtiles:///')) sources[id] = { ...source, url: 'pmtiles://' + origin + source.url.slice(10) };
  }
  return { sources, sprite, glyphs: absolute(next.glyphs) };
}

function keepOverlay(layers, layer, aboveAerial, colors) {
  if (layer.id === 'wind-aerial') {
    const road = layers.findIndex(aboveAerial);
    layers.splice(road < 0 ? layers.length : road, 0, layer);
  } else if (layer.type === 'line') {
    const color = layer.id.endsWith('-casing') ? colors.routeCasing : colors.route;
    layers.push({ ...layer, paint: { ...layer.paint, 'line-color': color } });
  } else layers.push(layer);
}

// The renderer asks for a new style on theme changes. Keep application
// sources, feature state and overlays while replacing only the base map.
// Callers must re-snapshot aerialSaved via styleAerialOverlays() on style.load
// when aerial mode is active so the new theme's original paints are restored cleanly.
export function mergeMapStyle(previous, next, { origin, own, aboveAerial, hiddenPois, colors }) {
  // Keep glyph placeholders intact when resolving URLs for the worker.
  const { sources, sprite, glyphs } = resolveAssets(next, origin);
  const layers = next.layers.filter(layer => !own.has(layer.id)).map(layer =>
    hiddenPois.has(layer.id) ? { ...layer, layout: { ...layer.layout, visibility: 'none' } } : layer);
  // Preserve live geometry and opacity. The photo stays below roads, even after a theme switch.
  for (const id of own) if (previous?.sources?.[id]) sources[id] = previous.sources[id];
  for (const layer of previous?.layers ?? []) {
    if (own.has(layer.id)) keepOverlay(layers, layer, aboveAerial, colors);
  }
  return { ...next, sources, layers, sprite, glyphs, transition: { duration: 0, delay: 0 } };
}
