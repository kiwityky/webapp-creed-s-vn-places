import { useEffect, useMemo, useRef } from 'react';
import { MapContainer, TileLayer, Circle, CircleMarker, ZoomControl, useMap } from 'react-leaflet';
import L, { categoryIcon, TILE_ATTR, TILE_URL, VN_CENTER, VN_ZOOM } from '../lib/leaflet.js';
import { hasCoords, formatDistance } from '../utils/format.js';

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
  link.textContent = 'Xem chi tiết';
  link.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    onOpen(place.id);
  });
  el.append(link);
  return el;
}

function ClusterLayer({ places, focusId, onOpen, fitKey, fallbackCenter }) {
  const map = useMap();
  const groupRef = useRef(null);
  const markersRef = useRef(new Map());
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const lastFitRef = useRef(null);

  useEffect(() => {
    const group = L.markerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 44,
      spiderfyOnMaxZoom: true,
      disableClusteringAtZoom: 17,
      chunkedLoading: true,
      iconCreateFunction: (cluster) => {
        const n = cluster.getChildCount();
        const size = n < 10 ? 38 : n < 100 ? 44 : 52;
        return L.divIcon({
          html: `<div class="cluster"><span>${n}</span></div>`,
          className: 'cluster-wrap',
          iconSize: [size, size],
        });
      },
    });
    groupRef.current = group;
    map.addLayer(group);
    return () => {
      map.removeLayer(group);
      groupRef.current = null;
    };
  }, [map]);

  // Đồng bộ marker
  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    group.clearLayers();
    markersRef.current = new Map();
    const markers = [];
    places.forEach((p) => {
      if (!hasCoords(p)) return;
      const m = L.marker([Number(p.lat), Number(p.lng)], {
        icon: categoryIcon(p.category, { active: Number(p.id) === Number(focusId) }),
        title: p.name,
        keyboard: true,
        riseOnHover: true,
      });
      m.bindPopup(() => popupContent(p, (id) => openRef.current(id)), {
        closeButton: true,
        // chừa chỗ cho ô tìm kiếm và bảng lọc nổi trên điện thoại
        autoPanPaddingTopLeft: [24, 230],
        autoPanPaddingBottomRight: [24, 24],
      });
      markersRef.current.set(Number(p.id), m);
      markers.push(m);
    });
    group.addLayers(markers);
  }, [places, focusId]);

  // Căn khung theo kết quả
  useEffect(() => {
    if (focusId) return;
    if (lastFitRef.current === fitKey) return;
    lastFitRef.current = fitKey;
    const pts = places.filter(hasCoords).map((p) => [Number(p.lat), Number(p.lng)]);
    if (pts.length === 1) {
      map.setView(pts[0], 15, { animate: true });
    } else if (pts.length > 1) {
      map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [40, 150], paddingBottomRight: [40, 40], maxZoom: 16, animate: true });
    } else if (fallbackCenter) {
      map.setView([fallbackCenter.lat, fallbackCenter.lng], fallbackCenter.zoom || 10, { animate: true });
    } else {
      map.setView(VN_CENTER, VN_ZOOM, { animate: true });
    }
  }, [fitKey, places, focusId, fallbackCenter, map]);

  // Tập trung vào địa điểm đang xem
  useEffect(() => {
    if (!focusId) return;
    const m = markersRef.current.get(Number(focusId));
    const group = groupRef.current;
    if (!m || !group) return;
    lastFitRef.current = null; // khi quay lại danh sách sẽ căn lại
    const t = setTimeout(() => {
      map.setView(m.getLatLng(), Math.max(map.getZoom(), 15), { animate: true });
      group.zoomToShowLayer(m, () => m.openPopup());
    }, 120);
    return () => clearTimeout(t);
  }, [focusId, places, map]);

  return null;
}

function AutoResize() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    if (typeof ResizeObserver === 'undefined') return undefined;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [map]);
  return null;
}

export default function PlacesMap({ places, focusPlace, onOpen, userLocation, radiusKm, fallbackCenter, fitKey }) {
  const all = useMemo(() => {
    if (focusPlace && hasCoords(focusPlace) && !places.some((p) => Number(p.id) === Number(focusPlace.id))) {
      return [...places, focusPlace];
    }
    return places;
  }, [places, focusPlace]);

  return (
    <MapContainer center={VN_CENTER} zoom={VN_ZOOM} className="map" zoomControl={false} worldCopyJump={false} preferCanvas={false}>
      <TileLayer url={TILE_URL} attribution={TILE_ATTR} maxZoom={19} />
      <ZoomControl position="bottomright" zoomInTitle="Phóng to" zoomOutTitle="Thu nhỏ" />
      <AutoResize />
      {userLocation && (
        <>
          {radiusKm ? (
            <Circle
              center={[userLocation.lat, userLocation.lng]}
              radius={radiusKm * 1000}
              pathOptions={{ color: '#1f4fa8', weight: 1.5, fillOpacity: 0.06, dashArray: '6 6' }}
              interactive={false}
            />
          ) : null}
          <CircleMarker
            center={[userLocation.lat, userLocation.lng]}
            radius={8}
            pathOptions={{ color: '#fff', weight: 3, fillColor: '#1f4fa8', fillOpacity: 1 }}
          />
        </>
      )}
      <ClusterLayer
        places={all}
        focusId={focusPlace ? focusPlace.id : null}
        onOpen={onOpen}
        fitKey={fitKey}
        fallbackCenter={fallbackCenter}
      />
    </MapContainer>
  );
}
