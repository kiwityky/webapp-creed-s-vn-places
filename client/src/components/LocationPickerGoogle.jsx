import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import { pickerMarkerContent } from '../lib/gmaps.js';

const VN = { lat: 16.0, lng: 106.0 };
const VN_ZOOM = 6;
const round = (n) => Math.round(n * 1e6) / 1e6;

function toLiteral(pos) {
  if (!pos) return null;
  if (typeof pos.lat === 'function') return { lat: pos.lat(), lng: pos.lng() };
  return { lat: Number(pos.lat), lng: Number(pos.lng) };
}

export default function LocationPickerGoogle({ google, value, onChange, defaultCenter, disabled, onPlaceDetails }) {
  const toast = useToast();
  const mapElRef = useRef(null);
  const acHostRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const [searchMode, setSearchMode] = useState('pending'); // 'pending' | 'google' | 'nominatim'
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);

  // Luôn dùng props mới nhất trong các listener của Google
  const latest = useRef({});
  latest.current = { onChange, onPlaceDetails, disabled, toast };

  const recenter = (pt, zoom) => {
    const map = mapRef.current;
    if (!map) return;
    map.panTo(pt);
    map.setZoom(zoom || Math.max(map.getZoom() || 0, 16));
  };

  const pick = (p, { recenter: rc = false } = {}) => {
    const pt = { lat: round(p.lat), lng: round(p.lng) };
    latest.current.onChange(pt);
    if (rc) recenter(pt, 17);
  };
  const pickRef = useRef(pick);
  pickRef.current = pick;

  // Khởi tạo bản đồ
  useEffect(() => {
    const gm = google.maps;
    let center = VN;
    let zoom = VN_ZOOM;
    if (value) {
      center = { lat: value.lat, lng: value.lng };
      zoom = 16;
    } else if (defaultCenter) {
      center = { lat: defaultCenter.lat, lng: defaultCenter.lng };
      zoom = 11;
    }
    const opts = {
      center,
      zoom,
      mapId: 'DEMO_MAP_ID',
      gestureHandling: 'greedy',
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false,
      clickableIcons: false,
      draggableCursor: 'crosshair',
    };
    if (gm.ColorScheme && gm.ColorScheme.FOLLOW_SYSTEM) opts.colorScheme = gm.ColorScheme.FOLLOW_SYSTEM;
    const map = new gm.Map(mapElRef.current, opts);
    mapRef.current = map;
    map.addListener('click', (e) => {
      if (latest.current.disabled || !e.latLng) return;
      pickRef.current({ lat: e.latLng.lat(), lng: e.latLng.lng() });
    });
    return () => {
      if (markerRef.current) markerRef.current.map = null;
      markerRef.current = null;
      gm.event.clearInstanceListeners(map);
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google]);

  // Marker theo giá trị hiện tại
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const gm = google.maps;
    if (!value) {
      if (markerRef.current) markerRef.current.map = null;
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) {
      const m = new gm.marker.AdvancedMarkerElement({
        map,
        position: { lat: value.lat, lng: value.lng },
        content: pickerMarkerContent(),
        gmpDraggable: !disabled,
        title: 'Vị trí đã chọn',
      });
      m.addListener('dragend', () => {
        const ll = toLiteral(m.position);
        if (ll) pickRef.current(ll);
      });
      markerRef.current = m;
    } else {
      markerRef.current.position = { lat: value.lat, lng: value.lng };
      markerRef.current.gmpDraggable = !disabled;
    }
  }, [value?.lat, value?.lng, disabled, google]); // eslint-disable-line react-hooks/exhaustive-deps

  // Khi chọn tỉnh mà chưa có điểm → đưa bản đồ tới tỉnh đó
  useEffect(() => {
    if (!value && defaultCenter) recenter({ lat: defaultCenter.lat, lng: defaultCenter.lng }, 11);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultCenter?.lat, defaultCenter?.lng]);

  // Ô tìm kiếm Google Places (PlaceAutocompleteElement); không có → dùng tìm kiếm Nominatim cũ
  useEffect(() => {
    let cancelled = false;
    let el = null;
    const handlePlace = async (place) => {
      if (!place) return;
      try {
        await place.fetchFields({
          fields: [
            'displayName',
            'formattedAddress',
            'location',
            'nationalPhoneNumber',
            'internationalPhoneNumber',
            'websiteURI',
            'regularOpeningHours',
          ],
        });
      } catch {
        latest.current.toast.error('Không lấy được thông tin địa điểm từ Google Maps');
        return;
      }
      if (cancelled) return;
      const cb = latest.current.onPlaceDetails;
      if (cb) {
        const hours = place.regularOpeningHours && place.regularOpeningHours.weekdayDescriptions;
        cb({
          name: place.displayName || '',
          address: place.formattedAddress || '',
          phone: place.nationalPhoneNumber || place.internationalPhoneNumber || '',
          website: place.websiteURI || '',
          opening_hours: Array.isArray(hours) ? hours.join('\n') : '',
        });
      }
      const ll = toLiteral(place.location);
      if (ll && !Number.isNaN(ll.lat) && !Number.isNaN(ll.lng)) pickRef.current(ll, { recenter: true });
    };

    (async () => {
      let places = null;
      try {
        places = await google.maps.importLibrary('places');
      } catch {
        places = null;
      }
      if (cancelled) return;
      const Ctor = (places && places.PlaceAutocompleteElement) || google.maps.places?.PlaceAutocompleteElement;
      if (!Ctor || !acHostRef.current) {
        setSearchMode('nominatim');
        return;
      }
      try {
        el = new Ctor({ includedRegionCodes: ['vn'] });
      } catch {
        setSearchMode('nominatim');
        return;
      }
      const ph = 'Tìm quán, cửa hàng trên Google Maps…';
      try {
        el.placeholder = ph;
      } catch {
        /* bản cũ không có thuộc tính này */
      }
      el.setAttribute('placeholder', ph);
      el.classList.add('gm-ac');
      el.addEventListener('gmp-select', (ev) => {
        const pred = ev.placePrediction;
        if (pred && pred.toPlace) handlePlace(pred.toPlace());
      });
      // Phiên bản cũ của API
      el.addEventListener('gmp-placeselect', (ev) => {
        if (ev.place) handlePlace(ev.place);
      });
      acHostRef.current.append(el);
      setSearchMode('google');
    })();

    return () => {
      cancelled = true;
      if (el) el.remove();
    };
  }, [google]);

  const useCurrent = () => {
    if (!navigator.geolocation) {
      toast.error('Thiết bị không hỗ trợ định vị');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        pick({ lat: pos.coords.latitude, lng: pos.coords.longitude }, { recenter: true });
      },
      (err) => {
        setLocating(false);
        toast.error(err.code === 1 ? 'Bạn chưa cho phép truy cập vị trí' : 'Không lấy được vị trí hiện tại');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    );
  };

  const search = async (e) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    try {
      const r = await api.searchGeocode(q);
      setResults(Array.isArray(r) ? r : []);
    } catch (err) {
      toast.error(err);
      setResults(null);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className={`loc-picker${disabled ? ' is-disabled' : ''}`}>
      <div
        ref={acHostRef}
        className="loc-picker__gsearch"
        hidden={searchMode !== 'google'}
        inert={disabled ? '' : undefined}
      />
      {searchMode === 'nominatim' && (
        <>
          <div className="loc-picker__search">
            <input
              type="search"
              className="input"
              placeholder="Tìm địa chỉ trên bản đồ…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') search(e);
              }}
              enterKeyHint="search"
              aria-label="Tìm địa chỉ"
              disabled={disabled}
            />
            <button type="button" className="btn btn--secondary" onClick={search} disabled={searching || disabled || !query.trim()}>
              {searching ? <span className="spinner spinner--sm" /> : <Icon name="search" size={18} />}
              <span className="hide-xs">Tìm</span>
            </button>
          </div>
          {results && (
            <ul className="loc-picker__results">
              {results.length === 0 && <li className="loc-picker__none">Không tìm thấy kết quả phù hợp</li>}
              {results.map((r, i) => (
                <li key={`${r.lat},${r.lng},${i}`}>
                  <button
                    type="button"
                    onClick={() => {
                      pick({ lat: Number(r.lat), lng: Number(r.lng) }, { recenter: true });
                      setResults(null);
                    }}
                  >
                    <Icon name="pin" size={16} /> <span>{r.display_name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="loc-picker__map">
        <div ref={mapElRef} className="map map--google map--picker" />
        {!value && <div className="loc-picker__hint">Chạm vào bản đồ để chọn vị trí</div>}
      </div>
      <div className="loc-picker__actions">
        <button type="button" className="btn btn--secondary" onClick={useCurrent} disabled={locating || disabled}>
          {locating ? <span className="spinner spinner--sm" /> : <Icon name="locate" size={18} />}
          Vị trí hiện tại
        </button>
        {value && (
          <>
            <span className="loc-picker__coords">
              {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
            </span>
            <button type="button" className="btn btn--ghost" onClick={() => onChange(null)} disabled={disabled}>
              Xoá vị trí
            </button>
          </>
        )}
      </div>
    </div>
  );
}
