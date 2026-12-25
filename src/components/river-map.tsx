'use client';
import { LngLatBounds, Popup, type GeoJSONSource, type Map } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { useEffect, useRef, useState } from 'react';
import type { MapPayload } from '@/lib/types';
import { openMap } from './map';

export interface RiverMapProps { name: string; course: number[][] | null; map: Pick<MapPayload, 'gauges' | 'dischargers'> }

const points = (rows: { lon: number; lat: number; [k: string]: unknown }[]): FeatureCollection => ({
  type: 'FeatureCollection', features: rows.map(({ lon, lat, ...properties }) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties })),
});

export default function RiverMap({ name, course, map: data }: RiverMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    let m: Map;
    const bounds = new LngLatBounds();
    for (const g of [...data.gauges, ...data.dischargers]) bounds.extend([g.lon, g.lat]);
    if (course) bounds.extend(course.at(-1) as [number, number]);
    try {
      m = openMap(box.current!, { bounds, fitBoundsOptions: { padding: 40, maxZoom: 11 } }, `Map of the ${name}, its gauges and the permitted dischargers upstream`);
    } catch { setState('failed'); return; }
    m.on('load', () => {
      if (course) {
        m.addSource('course', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'LineString', coordinates: course }, properties: {} } });
        m.addLayer({ id: 'course-shoal', type: 'line', source: 'course', paint: { 'line-color': '#a9d2d7', 'line-width': 9, 'line-opacity': 0.8 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
        m.addLayer({ id: 'course', type: 'line', source: 'course', paint: { 'line-color': '#0b5563', 'line-width': 3 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
      }
      m.addSource('dischargers', { type: 'geojson', data: points(data.dischargers as never) });
      m.addLayer({
        id: 'dischargers', type: 'circle', source: 'dischargers',
        paint: { 'circle-radius': 5, 'circle-color': ['case', ['==', ['get', 'recentNonCompliance'], true], '#8a5a12', '#ffffff'], 'circle-stroke-color': '#8a5a12', 'circle-stroke-width': 2 },
      });
      m.addSource('gauges', { type: 'geojson', data: points(data.gauges as never) });
      m.addLayer({ id: 'gauges', type: 'circle', source: 'gauges', paint: { 'circle-radius': 8, 'circle-color': '#ffffff', 'circle-stroke-color': '#10262b', 'circle-stroke-width': 3 } });
      for (const layer of ['dischargers', 'gauges']) {
        m.on('mouseenter', layer, () => { m.getCanvas().style.cursor = 'pointer'; });
        m.on('mouseleave', layer, () => { m.getCanvas().style.cursor = ''; });
        m.on('click', layer, (e) => {
          const f = e.features![0], p = f.properties as { name: string; npdesId?: string; reportUrl?: string; recentNonCompliance?: boolean };
          const el = document.createElement('div');
          el.append(Object.assign(document.createElement('strong'), { textContent: p.name }));
          if (p.npdesId) {
            el.append(Object.assign(document.createElement('div'), { textContent: `Discharge permit ${p.npdesId}. ${p.recentNonCompliance === true ? 'EPA lists recent non-compliance.' : p.recentNonCompliance === false ? 'EPA lists no recent non-compliance.' : 'No compliance record at hand.'} Being on this map does not mean it caused anything.` }));
            el.append(Object.assign(document.createElement('a'), { textContent: 'EPA record', href: p.reportUrl ?? '#', target: '_blank', rel: 'noreferrer' }));
          }
          new Popup({ maxWidth: '260px' }).setLngLat((f.geometry as unknown as { coordinates: [number, number] }).coordinates).setDOMContent(el).addTo(m);
        });
      }
      (m.getSource('gauges') as GeoJSONSource | undefined) && setState('ready');
    });
    return () => m.remove();
  }, [name, course, data]);
  if (state === 'failed') return <p className="bg-shoal p-6">The map cannot start in this browser. The list beside it has the same places.</p>;
  return <div ref={box} data-map={state} className="h-[24rem] w-full bg-shoal md:h-[34rem]" />;
}
