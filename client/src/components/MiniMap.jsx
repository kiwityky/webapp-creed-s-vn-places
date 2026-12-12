import { useEffect, useRef } from 'react';
import { MapContainer, Marker, TileLayer } from 'react-leaflet';
import { categoryIcon, TILE_ATTR, TILE_URL } from '../lib/leaflet.js';
import { categoryMarkerContent, useGoogleMaps } from '../lib/gmaps.js';
import { useMapLibre } from '../lib/maplibre.js';
import MiniMapLibre from './MiniMapLibre.jsx';

function MiniMapGoogle({ google, lat, lng, category }) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  useEffect(() => {
    const gm = google.maps;
    const opts = {
      center: { lat, lng },
      zoom: 16,
      mapId: 'DEMO_MAP_ID',
      gestureHandling: 'cooperative',
      disableDefaultUI: true,
      zoomControl: true,
      clickableIcons: false,
    };
    if (gm.ColorScheme && gm.ColorScheme.FOLLOW_SYSTEM) opts.colorScheme = gm.ColorScheme.FOLLOW_SYSTEM;
    const map = new gm.Map(elRef.current, opts);
    mapRef.current = map;
    markerRef.current = new gm.marker.AdvancedMarkerElement({ map, position: { lat, lng } });
    return () => {
      if (markerRef.current) markerRef.current.map = null;
      markerRef.current = null;
      gm.event.clearInstanceListeners(map);
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google]);

  useEffect(() => {
    const map = mapRef.current;
    const m = markerRef.current;
    if (!map || !m) return;
    m.position = { lat, lng };
    m.content = categoryMarkerContent(category, { active: true });
    map.setCenter({ lat, lng });
  }, [lat, lng, category?.color, category?.icon]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={elRef} className="map map--google" />;
}

// Bản đồ nhỏ ở trang chi tiết (điện thoại): Google nếu có, rồi MapLibre, cuối cùng Leaflet
export default function MiniMap({ lat, lng, category }) {
  const { status, google } = useGoogleMaps();
  const libre = useMapLibre(status === 'off');
  if (status === 'ready' && google) return <MiniMapGoogle google={google} lat={lat} lng={lng} category={category} />;
  if (status !== 'off') return <div className="map" />;
  if (libre.status === 'ready') return <MiniMapLibre maplibregl={libre.maplibregl} lat={lat} lng={lng} category={category} />;
  if (libre.status !== 'off') return <div className="map" />;
  return (
    <MapContainer
      center={[lat, lng]}
      zoom={16}
      className="map"
      scrollWheelZoom={false}
      dragging={!('ontouchstart' in window)}
      attributionControl
    >
      <TileLayer url={TILE_URL} attribution={TILE_ATTR} />
      <Marker position={[lat, lng]} icon={categoryIcon(category, { active: true })} />
    </MapContainer>
  );
}
