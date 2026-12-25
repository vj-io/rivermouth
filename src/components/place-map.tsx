'use client';
import { Marker, type Map } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { openMap } from './map';

/** A small map for marking one place: by click, or from the keyboard with the button. */
export function PlaceMap({ centre, point, onPick, className = '', zoom = 10 }: { centre: [number, number]; point: [number, number] | null; onPick: (p: [number, number]) => void; className?: string; zoom?: number }) {
  const box = useRef<HTMLDivElement>(null), map = useRef<Map | null>(null), marker = useRef<Marker | null>(null), pick = useRef(onPick);
  const [failed, setFailed] = useState(false);
  useEffect(() => { pick.current = onPick; }, [onPick]);
  useEffect(() => {
    try {
      const m = openMap(box.current!, { center: centre, zoom }, 'Map for marking a place. Arrow keys move it.');
      m.on('click', (e) => pick.current([e.lngLat.lng, e.lngLat.lat]));
      map.current = m;
    } catch { setFailed(true); }
    return () => { map.current?.remove(); map.current = null; marker.current = null; };
    // The map is opened once; a new centre moves it below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [lon, lat] = centre;
  useEffect(() => { map.current?.jumpTo({ center: [lon, lat] }); }, [lon, lat]);
  useEffect(() => {
    if (!map.current) return;
    if (!point) { marker.current?.remove(); marker.current = null; return; }
    marker.current ??= new Marker({ color: '#a3195b' }).setLngLat(point).addTo(map.current);
    marker.current.setLngLat(point);
    if (map.current.getZoom() < 7) map.current.jumpTo({ center: point, zoom: 9 });
  }, [point]);
  if (failed) return <p className="py-3 text-15">The map cannot start in this browser. Typing the place works just as well.</p>;
  return (
    <div>
      <div className={`relative ${className}`}>
        <div ref={box} className="h-full w-full bg-shoal" />
        {!point && <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-28 leading-none text-magenta">+</span>}
      </div>
      <button type="button" className="mt-1 cursor-pointer text-15 text-river underline underline-offset-2" onClick={() => { const c = map.current?.getCenter(); if (c) onPick([c.lng, c.lat]); }}>Mark the middle of the map</button>
      <span className="text-15 text-ink-soft"> or click the spot.</span>
    </div>
  );
}
