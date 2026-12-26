import { useEffect, useMemo, useRef } from 'react';
import { MarkerClusterer, SuperClusterAlgorithm } from '@googlemaps/markerclusterer';
import { categoryMarkerContent, userDotContent } from '../lib/gmaps.js';
import { hasCoords, formatDistance } from '../utils/format.js';

const VN = { lat: 16.0, lng: 106.0 };
const VN_ZOOM = 6;

function popupContent(place, onOpen) {
  const el = document.createElement('div');
  el.className = 'map-popup';
  const cat = place.category || {};
  const head = document.createElement('div');
  head.className = 'map-popup__cat';
  head.textContent = `${cat.icon || '📍'} ${cat.name || ''}`;
  const title = document.createElement('div');
  title.className = 'map-popup__name';
  title.textContent = place.name;
  el.append(head, title);
  if (place.address) {
    const a = document.createElement('div');
    a.className = 'map-popup__addr';
    a.textContent = place.address;
    el.append(a);
  }
  if (place.distance_km !== undefined && place.distance_km !== null) {
    const d = document.createElement('div');
    d.className = 'map-popup__dist';
    d.textContent = `Cách ${formatDistance(place.distance_km)}`;
    el.append(d);
  }
  const link = document.createElement('a');
  link.href = `/places/${place.id}`;
  link.className = 'map-popup__link';
  link.textContent = 'Xem chi tiết →';
  link.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    onOpen(place.id);
  });
  el.append(link);
  return el;
}

function clusterRenderer(google) {
  return {
    render({ count, position }) {
      const size = count < 10 ? 38 : count < 100 ? 44 : 52;
      const el = document.createElement('div');
      el.className = 'cluster gmk-cluster';
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      el.textContent = String(count);
      return new google.maps.marker.AdvancedMarkerElement({
        position,
        content: el,
        title: `${count} địa điểm`,
        zIndex: 1000 + count,
      });
    },
  };
}

export default function PlacesMapGoogle({ google, places, focusPlace, onOpen, userLocation, radiusKm, fallbackCenter, fitKey }) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const infoRef = useRef(null);
  const clustererRef = useRef(null);
  const markersRef = useRef(new Map());
  const looseRef = useRef([]); // marker gắn thẳng vào bản đồ (địa điểm đang xem)
  const userRef = useRef({ dot: null, circle: null });
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const lastFitRef = useRef(null);
  const infoPlaceRef = useRef(null);

  const focusId = focusPlace ? Number(focusPlace.id) : null;

  const all = useMemo(() => {
    if (focusPlace && hasCoords(focusPlace) && !places.some((p) => Number(p.id) === Number(focusPlace.id))) {
      return [...places, focusPlace];
    }
    return places;
  }, [places, focusPlace]);

  // Khởi tạo bản đồ
  useEffect(() => {
    const gm = google.maps;
    const opts = {
      center: VN,
      zoom: VN_ZOOM,
      mapId: 'DEMO_MAP_ID',
      gestureHandling: 'greedy',
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false,
      clickableIcons: false,
    };
    if (gm.ColorScheme && gm.ColorScheme.FOLLOW_SYSTEM) opts.colorScheme = gm.ColorScheme.FOLLOW_SYSTEM;
    const map = new gm.Map(elRef.current, opts);
    mapRef.current = map;
    const info = new gm.InfoWindow({ maxWidth: 260 });
    info.addListener('closeclick', () => {
      infoPlaceRef.current = null;
    });
    infoRef.current = info;
    clustererRef.current = new MarkerClusterer({
      map,
      markers: [],
      algorithm: new SuperClusterAlgorithm({ radius: 60, maxZoom: 16 }),
      renderer: clusterRenderer(google),
    });
    return () => {
      info.close();
      clustererRef.current?.clearMarkers();
      clustererRef.current?.setMap(null);
      clustererRef.current = null;
      looseRef.current.forEach((m) => {
        m.map = null;
      });
      looseRef.current = [];
      markersRef.current = new Map();
      if (userRef.current.dot) userRef.current.dot.map = null;
      if (userRef.current.circle) userRef.current.circle.setMap(null);
      userRef.current = { dot: null, circle: null };
      gm.event.clearInstanceListeners(map);
      mapRef.current = null;
      infoRef.current = null;
    };
  }, [google]);

  // Đồng bộ marker
  useEffect(() => {
    const map = mapRef.current;
    const clusterer = clustererRef.current;
    if (!map || !clusterer) return;
    const gm = google.maps;
    clusterer.clearMarkers(true);
    looseRef.current.forEach((m) => {
      m.map = null;
    });
    looseRef.current = [];
    const byId = new Map();
    const clustered = [];
    all.forEach((p) => {
      if (!hasCoords(p)) return;
      const active = Number(p.id) === focusId;
      const m = new gm.marker.AdvancedMarkerElement({
        position: { lat: Number(p.lat), lng: Number(p.lng) },
        content: categoryMarkerContent(p.category, { active }),
        title: p.name,
        gmpClickable: true,
        zIndex: active ? 5000 : undefined,
      });
      m.addListener('click', () => {
        const info = infoRef.current;
        if (!info) return;
        infoPlaceRef.current = Number(p.id);
        info.setContent(popupContent(p, (id) => openRef.current(id)));
        info.open({ anchor: m, map });
      });
      byId.set(Number(p.id), m);
      if (active) {
        // Địa điểm đang xem không gom cụm để luôn thấy được
        m.map = map;
        looseRef.current.push(m);
      } else {
        clustered.push(m);
      }
    });
    markersRef.current = byId;
    clusterer.addMarkers(clustered);
    // Popup đang mở của marker cũ → đóng (marker đã bị thay)
    if (infoPlaceRef.current !== null && infoPlaceRef.current !== focusId) {
      infoRef.current?.close();
      infoPlaceRef.current = null;
    }
  }, [all, focusId, google]);

  // Căn khung theo kết quả
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (focusId) return;
    if (lastFitRef.current === fitKey) return;
    lastFitRef.current = fitKey;
    const gm = google.maps;
    const pts = all.filter(hasCoords).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }));
    if (pts.length === 1) {
      map.panTo(pts[0]);
      map.setZoom(15);
    } else if (pts.length > 1) {
      const b = new gm.LatLngBounds();
      pts.forEach((pt) => b.extend(pt));
      map.fitBounds(b, { top: 150, left: 40, right: 40, bottom: 40 });
      gm.event.addListenerOnce(map, 'idle', () => {
        if (map.getZoom() > 16) map.setZoom(16);
      });
    } else if (fallbackCenter) {
      map.panTo({ lat: fallbackCenter.lat, lng: fallbackCenter.lng });
      map.setZoom(fallbackCenter.zoom || 10);
    } else {
      map.panTo(VN);
      map.setZoom(VN_ZOOM);
    }
  }, [fitKey, all, focusId, fallbackCenter, google]);

  // Tập trung vào địa điểm đang xem
  useEffect(() => {
    if (!focusId) return undefined;
    const map = mapRef.current;
    const m = markersRef.current.get(focusId);
    const p = all.find((x) => Number(x.id) === focusId);
    if (!map || !m || !p) return undefined;
    lastFitRef.current = null; // khi quay lại danh sách sẽ căn lại
    const t = setTimeout(() => {
      map.panTo(m.position);
      map.setZoom(Math.max(map.getZoom() || 0, 15));
      const info = infoRef.current;
      if (info) {
        infoPlaceRef.current = focusId;
        info.setContent(popupContent(p, (id) => openRef.current(id)));
        info.open({ anchor: m, map, shouldFocus: false });
      }
    }, 120);
    return () => clearTimeout(t);
  }, [focusId, all, google]);

  // Vị trí người dùng + bán kính
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const gm = google.maps;
    if (!userLocation) return undefined;
    const pos = { lat: userLocation.lat, lng: userLocation.lng };
    const dot = new gm.marker.AdvancedMarkerElement({
      map,
      position: pos,
      content: userDotContent(),
      title: 'Vị trí của tôi',
      zIndex: 4000,
    });
    let circle = null;
    if (radiusKm) {
      circle = new gm.Circle({
        map,
        center: pos,
        radius: radiusKm * 1000,
        strokeColor: '#1f4fa8',
        strokeOpacity: 0.9,
        strokeWeight: 1.5,
        fillColor: '#1f4fa8',
        fillOpacity: 0.06,
        clickable: false,
      });
    }
    userRef.current = { dot, circle };
    return () => {
      dot.map = null;
      if (circle) circle.setMap(null);
      userRef.current = { dot: null, circle: null };
    };
  }, [userLocation?.lat, userLocation?.lng, radiusKm, google]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={elRef} className="map map--google" />;
}
