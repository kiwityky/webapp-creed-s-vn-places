import { useGoogleMaps } from '../lib/gmaps.js';
import { useMapLibre } from '../lib/maplibre.js';
import PlacesMapGoogle from './PlacesMapGoogle.jsx';
import PlacesMapLibre from './PlacesMapLibre.jsx';
import PlacesMapOsm from './PlacesMapOsm.jsx';

// Thứ tự: Google Maps (có khoá) > MapLibre vector (có WebGL, style tải được) > Leaflet/OSM
export default function PlacesMap(props) {
  const { status, google } = useGoogleMaps();
  const libre = useMapLibre(status === 'off');
  if (status === 'ready' && google) return <PlacesMapGoogle google={google} {...props} />;
  if (status === 'off') {
    if (libre.status === 'ready') return <PlacesMapLibre maplibregl={libre.maplibregl} {...props} />;
    if (libre.status === 'off') return <PlacesMapOsm {...props} />;
  }
  return <div className="map" />;
}
