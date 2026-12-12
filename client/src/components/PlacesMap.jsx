import { useGoogleMaps } from '../lib/gmaps.js';
import PlacesMapGoogle from './PlacesMapGoogle.jsx';
import PlacesMapOsm from './PlacesMapOsm.jsx';

// Google Maps khi có khoá, ngược lại OSM/Leaflet
export default function PlacesMap(props) {
  const { status, google } = useGoogleMaps();
  if (status === 'ready' && google) return <PlacesMapGoogle google={google} {...props} />;
  if (status === 'off') return <PlacesMapOsm {...props} />;
  return <div className="map" />;
}
