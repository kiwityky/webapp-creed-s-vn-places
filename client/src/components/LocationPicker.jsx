import { useGoogleMaps } from '../lib/gmaps.js';
import LocationPickerGoogle from './LocationPickerGoogle.jsx';
import LocationPickerOsm from './LocationPickerOsm.jsx';

// Props: { value, onChange, defaultCenter, disabled, onPlaceDetails? }
export default function LocationPicker({ onPlaceDetails, ...props }) {
  const { status, google } = useGoogleMaps();
  if (status === 'ready' && google) return <LocationPickerGoogle google={google} onPlaceDetails={onPlaceDetails} {...props} />;
  if (status === 'off') return <LocationPickerOsm {...props} />;
  return (
    <div className="loc-picker">
      <div className="loc-picker__map">
        <div className="map" />
      </div>
    </div>
  );
}
