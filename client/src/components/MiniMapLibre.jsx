import { useEffect, useRef } from 'react';
import { categoryMarkerContent } from '../lib/gmaps.js';
import { createLibreMap } from '../lib/maplibre.js';

// Bản đồ nhỏ ở trang chi tiết bằng MapLibre: không cuộn-zoom; trên màn hình cảm ứng không kéo để trang cuộn được.
export default function MiniMapLibre({ maplibregl, lat, lng, category }) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  useEffect(() => {
    const map = createLibreMap(maplibregl, elRef.current, { center: [lng, lat], zoom: 16 });
    map.scrollZoom.disable();
    if ('ontouchstart' in window) map.dragPan.disable();
    mapRef.current = map;
    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maplibregl]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markerRef.current?.remove();
    markerRef.current = new maplibregl.Marker({ element: categoryMarkerContent(category, { active: true }), anchor: 'bottom' })
      .setLngLat([lng, lat])
      .addTo(map);
    map.setCenter([lng, lat]);
  }, [lat, lng, category?.color, category?.icon, maplibregl]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={elRef} className="map map--libre" />;
}
