import { useGoogleMaps } from '../lib/gmaps.js';
import { useMapLibre } from '../lib/maplibre.js';
import LocationPickerGoogle from './LocationPickerGoogle.jsx';
import LocationPickerLibre from './LocationPickerLibre.jsx';
import LocationPickerOsm from './LocationPickerOsm.jsx';

// Props: { value, onChange, defaultCenter, disabled, onPlaceDetails? }
// Thứ tự: Google Maps (có khoá) > MapLibre vector > Leaflet/OSM
export default function LocationPicker({ onPlaceDetails, ...props }) {
  const { status, google } = useGoogleMaps();
  const libre = useMapLibre(status === 'off');
  if (status === 'ready' && google) return <LocationPickerGoogle google={google} onPlaceDetails={onPlaceDetails} {...props} />;
  if (status === 'off') {
    if (libre.status === 'ready') return <LocationPickerLibre maplibregl={libre.maplibregl} {...props} />;
    if (libre.status === 'off') return <LocationPickerOsm {...props} />;
  }
  return (
    <div className="loc-picker">
      <div className="loc-picker__map">
        <div className="map" />
      </div>
    </div>
  );
}
