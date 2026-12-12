import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import { pickerMarkerContent } from '../lib/gmaps.js';
import { createLibreMap, VN_CENTER_LNGLAT, VN_ZOOM } from '../lib/maplibre.js';

// Bản đồ chọn vị trí bằng MapLibre: chạm để đặt điểm, kéo marker để chỉnh.
function LibrePickerMap({ maplibregl, initial, value, target, disabled, onPick }) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useEffect(() => {
    const map = createLibreMap(maplibregl, elRef.current, { center: initial.center, zoom: initial.zoom });
    mapRef.current = map;
    map.on('click', (e) => {
      if (disabledRef.current) return;
      const mk = markerRef.current?.getElement();
      if (mk && e.originalEvent && mk.contains(e.originalEvent.target)) return; // chạm vào marker
      pickRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    });
    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maplibregl]);

  // Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!value) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) {
      const m = new maplibregl.Marker({ element: pickerMarkerContent(), anchor: 'bottom', draggable: !disabled });
      m.on('dragend', () => {
        const ll = m.getLngLat();
        pickRef.current({ lat: ll.lat, lng: ll.lng });
      });
      markerRef.current = m.setLngLat([value.lng, value.lat]).addTo(map);
    } else {
      markerRef.current.setLngLat([value.lng, value.lat]);
    }
    markerRef.current.setDraggable(!disabled);
  }, [value?.lat, value?.lng, disabled, maplibregl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Đưa bản đồ tới điểm mới
  useEffect(() => {
    const map = mapRef.current;
    if (map && target) map.easeTo({ center: [target.lng, target.lat], zoom: target.zoom || Math.max(map.getZoom(), 16) });
  }, [target]);

  return <div ref={elRef} className="map map--libre map--picker" />;
}

const round = (n) => Math.round(n * 1e6) / 1e6;

export default function LocationPickerLibre({ maplibregl, value, onChange, defaultCenter, disabled }) {
  const toast = useToast();
  const [target, setTarget] = useState(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);

  const initial = useMemo(() => {
    if (value) return { center: [value.lng, value.lat], zoom: 16 };
    if (defaultCenter) return { center: [defaultCenter.lng, defaultCenter.lat], zoom: 11 };
    return { center: VN_CENTER_LNGLAT, zoom: VN_ZOOM };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Khi chọn tỉnh mà chưa có điểm → đưa bản đồ tới tỉnh đó
  useEffect(() => {
    if (!value && defaultCenter) setTarget({ lat: defaultCenter.lat, lng: defaultCenter.lng, zoom: 11 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultCenter?.lat, defaultCenter?.lng]);

  const pick = (p, { recenter = false } = {}) => {
    const pt = { lat: round(p.lat), lng: round(p.lng) };
    onChange(pt);
    if (recenter) setTarget({ ...pt, zoom: 17 });
  };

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
      <div className="loc-picker__map">
        <LibrePickerMap
          maplibregl={maplibregl}
          initial={initial}
          value={value}
          target={target}
          disabled={disabled}
          onPick={(p) => pick(p)}
        />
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
