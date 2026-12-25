import 'maplibre-gl/dist/maplibre-gl.css';
import { AttributionControl, Map, NavigationControl, setWorkerUrl, type MapOptions } from 'maplibre-gl';

// The bundler rewrites import.meta.url, so MapLibre cannot find its own worker. This names it.
setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href);

export const STYLE = 'https://tiles.openfreemap.org/styles/positron';

/** Throws when the browser has no WebGL. */
export function openMap(container: HTMLElement, options: Partial<MapOptions>, label: string): Map {
  const map = new Map({ container, style: STYLE, attributionControl: false, cooperativeGestures: true, dragRotate: false, pitchWithRotate: false, ...options });
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new AttributionControl({ compact: false }));
  map.getCanvas().setAttribute('aria-label', label);
  // Without the background map our own rivers and gauges are still drawn, on plain water.
  let styled = false;
  map.on('style.load', () => { styled = true; });
  map.on('error', (e) => {
    console.warn('map:', e.error?.message);
    if (styled) return;
    styled = true;
    map.addControl(new AttributionControl({ compact: false, customAttribution: 'The background map is unavailable right now' }));
    map.setStyle({ version: 8, sources: {}, layers: [{ id: 'plain', type: 'background', paint: { 'background-color': '#eef6f7' } }] });
  });
  return map;
}
