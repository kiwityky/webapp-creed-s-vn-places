import { useEffect, useMemo, useRef, useState } from 'react';
import { hasCoords } from '../utils/format.js';
import { popupContent } from '../lib/mapPopup.js';
import { categoryMarkerContent } from '../lib/gmaps.js';
import { circlePolygon, createLibreMap, EMPTY_FC, popupOffset, VN_CENTER_LNGLAT, VN_ZOOM } from '../lib/maplibre.js';

const SRC = 'places';
const USER_AREA = 'user-area';
const USER_DOT = 'user-dot';
// top lớn: chừa chỗ cho ô tìm kiếm và bộ lọc nổi trên điện thoại
const FIT_PADDING = { top: 150, left: 40, right: 40, bottom: 40 };

function safePadding(map) {
  // fitBounds báo lỗi nếu padding lớn hơn khung bản đồ
  const c = map.getContainer();
  const w = c.clientWidth, h = c.clientHeight;
  if (w > 120 && h > 230) return FIT_PADDING;
  return 10;
}

/** Bản đồ chính bằng MapLibre GL (vector OpenFreeMap). Hành vi giống PlacesMapOsm. */
export default function PlacesMapLibre({ maplibregl, places, focusPlace, onOpen, userLocation, radiusKm, fallbackCenter, fitKey }) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const [loaded, setLoaded] = useState(false);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  const byIdRef = useRef(new Map()); // id → place (đang trong nguồn cluster)
  const pointMarkersRef = useRef(new Map()); // id → Marker (đang hiển thị)
  const clusterMarkersRef = useRef(new Map()); // cluster_id → Marker
  const focusMarkerRef = useRef(null);
  const lastFitRef = useRef(null);

  const focusId = focusPlace ? Number(focusPlace.id) : null;

  const all = useMemo(() => {
    if (focusPlace && hasCoords(focusPlace) && !places.some((p) => Number(p.id) === Number(focusPlace.id))) {
      return [...places, focusPlace];
    }
    return places;
  }, [places, focusPlace]);

  // Tạo bản đồ
  useEffect(() => {
    const map = createLibreMap(maplibregl, elRef.current, { center: VN_CENTER_LNGLAT, zoom: VN_ZOOM, navPosition: 'bottom-right' });
    mapRef.current = map;

    map.on('load', () => {
      map.addSource(SRC, { type: 'geojson', data: EMPTY_FC, cluster: true, clusterRadius: 44, clusterMaxZoom: 16 });
      // Lớp vô hình để nguồn được nạp và querySourceFeatures hoạt động; hiển thị bằng marker DOM
      map.addLayer({ id: 'places-hit', type: 'circle', source: SRC, paint: { 'circle-radius': 0, 'circle-opacity': 0 } });

      map.addSource(USER_AREA, { type: 'geojson', data: EMPTY_FC });
      map.addLayer({
        id: 'user-area-fill',
        type: 'fill',
        source: USER_AREA,
        paint: { 'fill-color': '#1f4fa8', 'fill-opacity': 0.06 },
      });
      map.addLayer({
        id: 'user-area-line',
        type: 'line',
        source: USER_AREA,
        paint: { 'line-color': '#1f4fa8', 'line-width': 1.5, 'line-dasharray': [4, 4] },
      });
      map.addSource(USER_DOT, { type: 'geojson', data: EMPTY_FC });
      map.addLayer({
        id: 'user-dot',
        type: 'circle',
        source: USER_DOT,
        paint: { 'circle-radius': 8, 'circle-color': '#1f4fa8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 },
      });
      setLoaded(true);
    });

    // Đồng bộ marker DOM với các điểm/cluster đang thấy
    const sync = () => {
      if (!map.getSource(SRC) || !map.isSourceLoaded(SRC)) return;
      const feats = map.querySourceFeatures(SRC);
      const wantPts = new Set();
      const wantClusters = new Map();
      for (const f of feats) {
        const pr = f.properties || {};
        if (pr.cluster) wantClusters.set(pr.cluster_id, f);
        else wantPts.add(Number(pr.id));
      }

      const pts = pointMarkersRef.current;
      for (const [id, m] of pts) {
        if (!wantPts.has(id)) {
          m.remove();
          pts.delete(id);
        }
      }
      for (const id of wantPts) {
        if (pts.has(id)) continue;
        const p = byIdRef.current.get(id);
        if (!p) continue;
        const el = categoryMarkerContent(p.category, { active: false });
        el.title = p.name;
        const popup = new maplibregl.Popup({ offset: popupOffset(36), maxWidth: '280px', closeButton: true }).setDOMContent(
          popupContent(p, (pid) => openRef.current(pid))
        );
        const m = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([Number(p.lng), Number(p.lat)])
          .setPopup(popup)
          .addTo(map);
        pts.set(id, m);
      }

      const cls = clusterMarkersRef.current;
      for (const [cid, m] of cls) {
        if (!wantClusters.has(cid)) {
          m.remove();
          cls.delete(cid);
        }
      }
      for (const [cid, f] of wantClusters) {
        if (cls.has(cid)) continue;
        const n = f.properties.point_count;
        const size = n < 10 ? 38 : n < 100 ? 44 : 52;
        const el = document.createElement('div');
        el.className = 'cluster gmk-cluster';
        el.style.width = `${size}px`;
        el.style.height = `${size}px`;
        el.textContent = String(n);
        el.title = `${n} địa điểm`;
        const center = f.geometry.coordinates;
        el.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            const zoom = await map.getSource(SRC).getClusterExpansionZoom(cid);
            map.easeTo({ center, zoom: Math.min(zoom, 18) });
          } catch {
            map.easeTo({ center, zoom: map.getZoom() + 2 });
          }
        });
        cls.set(cid, new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(center).addTo(map));
      }
    };
    map.on('render', sync);

    return () => {
      pointMarkersRef.current.forEach((m) => m.remove());
      clusterMarkersRef.current.forEach((m) => m.remove());
      pointMarkersRef.current = new Map();
      clusterMarkersRef.current = new Map();
      focusMarkerRef.current?.remove();
      focusMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
      setLoaded(false);
    };
  }, [maplibregl]);

  // Dữ liệu địa điểm (địa điểm đang xem tách riêng để luôn hiện, không bị gom cụm)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const byId = new Map();
    const features = [];
    all.forEach((p) => {
      if (!hasCoords(p) || Number(p.id) === focusId) return;
      byId.set(Number(p.id), p);
      features.push({
        type: 'Feature',
        properties: { id: Number(p.id) },
        geometry: { type: 'Point', coordinates: [Number(p.lng), Number(p.lat)] },
      });
    });
    byIdRef.current = byId;
    pointMarkersRef.current.forEach((m) => m.remove());
    clusterMarkersRef.current.forEach((m) => m.remove());
    pointMarkersRef.current = new Map();
    clusterMarkersRef.current = new Map();
    map.getSource(SRC).setData({ type: 'FeatureCollection', features });
  }, [all, focusId, loaded]);

  // Marker địa điểm đang xem
  useEffect(() => {
    const map = mapRef.current;
    focusMarkerRef.current?.remove();
    focusMarkerRef.current = null;
    if (!map || !focusId) return undefined;
    const p = all.find((x) => Number(x.id) === focusId);
    if (!p || !hasCoords(p)) return undefined;
    const el = categoryMarkerContent(p.category, { active: true });
    el.title = p.name;
    const popup = new maplibregl.Popup({ offset: popupOffset(44), maxWidth: '280px', closeButton: true }).setDOMContent(
      popupContent(p, (pid) => openRef.current(pid))
    );
    const ll = [Number(p.lng), Number(p.lat)];
    const m = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(ll).setPopup(popup).addTo(map);
    m.getElement().style.zIndex = '2';
    focusMarkerRef.current = m;
    lastFitRef.current = null; // khi quay lại danh sách sẽ căn lại
    const t = setTimeout(() => {
      map.easeTo({ center: ll, zoom: Math.max(map.getZoom(), 15) });
      if (!popup.isOpen()) m.togglePopup();
    }, 120);
    return () => clearTimeout(t);
  }, [focusId, all, maplibregl]);

  // Căn khung theo kết quả
  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusId) return;
    if (lastFitRef.current === fitKey) return;
    lastFitRef.current = fitKey;
    const pts = all.filter(hasCoords).map((p) => [Number(p.lng), Number(p.lat)]);
    if (pts.length === 1) {
      map.easeTo({ center: pts[0], zoom: 15 });
    } else if (pts.length > 1) {
      const b = new maplibregl.LngLatBounds(pts[0], pts[0]);
      pts.forEach((p) => b.extend(p));
      map.fitBounds(b, { padding: safePadding(map), maxZoom: 16 });
    } else if (fallbackCenter) {
      map.easeTo({ center: [fallbackCenter.lng, fallbackCenter.lat], zoom: fallbackCenter.zoom || 10 });
    } else {
      map.easeTo({ center: VN_CENTER_LNGLAT, zoom: VN_ZOOM });
    }
  }, [fitKey, all, focusId, fallbackCenter, maplibregl]);

  // Vị trí người dùng + vòng bán kính
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const dot = map.getSource(USER_DOT);
    const area = map.getSource(USER_AREA);
    if (!userLocation) {
      dot.setData(EMPTY_FC);
      area.setData(EMPTY_FC);
      return;
    }
    const { lat, lng } = userLocation;
    dot.setData({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lng, lat] } });
    area.setData(radiusKm ? circlePolygon(lng, lat, radiusKm) : EMPTY_FC);
  }, [userLocation, radiusKm, loaded]);

  return <div ref={elRef} className="map map--libre" />;
}
