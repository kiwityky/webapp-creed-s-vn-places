// Bản đồ vector MapLibre GL + OpenFreeMap (style "liberty"), mọi tài nguyên đi qua máy chủ (/ofm/*)
// vì một số mạng ở VN không tới được máy chủ bản đồ bên thứ ba.
// Nạp động (dynamic import) để không làm nặng bundle ban đầu. Không có WebGL / lỗi nạp style → 'off' → Leaflet.
import { useEffect, useState } from 'react';

export const VN_CENTER_LNGLAT = [106.0, 16.0];
export const VN_ZOOM = 5;
const STYLE_PATH = '/ofm/styles/liberty';
const STYLE_TIMEOUT_MS = 25000;

// status: 'idle' | 'loading' | 'ready' | 'off'
let state = { status: 'idle', lib: null };
let loadPromise = null;
let webgl = null;
const listeners = new Set();

function setState(next) {
  state = next;
  listeners.forEach((fn) => {
    try {
      fn(state);
    } catch {
      /* bỏ qua */
    }
  });
}

export function webglSupported() {
  if (webgl !== null) return webgl;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    webgl = !!gl;
  } catch {
    webgl = false;
  }
  return webgl;
}

export function loadMapLibre() {
  if (state.status === 'ready' || state.status === 'off') return Promise.resolve(state.lib);
  if (loadPromise) return loadPromise;
  if (typeof window === 'undefined' || !webglSupported()) {
    setState({ status: 'off', lib: null });
    return Promise.resolve(null);
  }
  setState({ status: 'loading', lib: null });
  loadPromise = Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')])
    .then(([mod]) => {
      const lib = mod.default || mod;
      if (!lib || !lib.Map) throw new Error('maplibre-gl không hợp lệ');
      if (state.status !== 'off') setState({ status: 'ready', lib });
      return state.lib;
    })
    .catch(() => {
      setState({ status: 'off', lib: null });
      return null;
    });
  return loadPromise;
}

/** Style không tải được (mạng/máy chủ) → chuyển hẳn sang Leaflet trong phiên này. */
export function markMapLibreFailed() {
  if (state.status !== 'off') setState({ status: 'off', lib: null });
}

/** Hook: { status: 'loading'|'ready'|'off', maplibregl }. `enabled` = false thì không nạp gì. */
export function useMapLibre(enabled = true) {
  const [s, setS] = useState(() => state);
  useEffect(() => {
    if (!enabled) return undefined;
    listeners.add(setS);
    setS(state);
    loadMapLibre();
    return () => listeners.delete(setS);
  }, [enabled]);
  const status = s.status === 'idle' ? 'loading' : s.status;
  return { status, maplibregl: status === 'ready' ? s.lib : null };
}

// Nhãn tiếng Việt: thay text-field có dùng tên bằng coalesce(name:vi, name). Giữ nguyên số nhà, số hiệu đường…
const VI_NAME = ['coalesce', ['get', 'name:vi'], ['get', 'name']];

function applyVietnameseLabels(map) {
  const style = map.getStyle();
  if (!style || !Array.isArray(style.layers)) return;
  for (const layer of style.layers) {
    if (layer.type !== 'symbol' || !layer.layout || layer.layout['text-field'] === undefined) continue;
    const s = JSON.stringify(layer.layout['text-field']);
    if (!/name/.test(s) || /housenumber|"ref"|\{ref\}|"ele"|\{ele\}/.test(s)) continue;
    try {
      map.setLayoutProperty(layer.id, 'text-field', VI_NAME);
    } catch {
      /* bỏ qua lớp không đổi được */
    }
  }
}

/**
 * Tạo bản đồ MapLibre với style OpenFreeMap qua proxy.
 * opts: { center: [lng, lat], zoom, interactive?, navigation? (true) }
 */
export function createLibreMap(maplibregl, container, { center = VN_CENTER_LNGLAT, zoom = VN_ZOOM, navigation = true, navPosition = 'top-left', ...rest } = {}) {
  const map = new maplibregl.Map({
    container,
    style: `${window.location.origin}${STYLE_PATH}`,
    center,
    zoom,
    maxZoom: 19,
    maxPitch: 0,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: { compact: true },
    // Máy chủ đã viết lại URL trong style/TileJSON về /ofm của chính nó; nếu origin khác trang
    // (vd. dev qua proxy Vite) thì đưa về origin hiện tại để cookie đăng nhập và service worker áp dụng.
    transformRequest: (url) => {
      const i = url.indexOf('/ofm/');
      if (i > 0 && !url.startsWith(window.location.origin + '/ofm/') && /^https?:\/\/[^/]+\/ofm\//.test(url)) {
        return { url: window.location.origin + url.slice(i) };
      }
      return { url };
    },
    ...rest,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  if (navigation) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), navPosition);

  let styleLoaded = false;
  const timer = setTimeout(() => {
    if (!styleLoaded) markMapLibreFailed();
  }, STYLE_TIMEOUT_MS);
  map.on('style.load', () => {
    styleLoaded = true;
    clearTimeout(timer);
    applyVietnameseLabels(map);
  });
  // Lỗi trước khi style nạp xong gần như chắc chắn là không tải được style → dùng Leaflet
  map.on('error', () => {
    if (!styleLoaded) {
      clearTimeout(timer);
      markMapLibreFailed();
    }
  });
  map.once('remove', () => clearTimeout(timer));
  return map;
}

/** Offset popup cho marker neo ở cạnh dưới, cao `h` px. */
export function popupOffset(h) {
  return {
    top: [0, 0],
    'top-left': [0, 0],
    'top-right': [0, 0],
    bottom: [0, -h + 4],
    'bottom-left': [0, -h + 4],
    'bottom-right': [0, -h + 4],
    left: [h / 2, -h / 2],
    right: [-h / 2, -h / 2],
  };
}

/** Đa giác tròn bán kính `km` quanh điểm (không cần turf). */
export function circlePolygon(lng, lat, km, steps = 72) {
  const R = 6371.0088;
  const d = km / R;
  const φ1 = (lat * Math.PI) / 180;
  const λ1 = (lng * Math.PI) / 180;
  const ring = [];
  for (let i = 0; i <= steps; i += 1) {
    const θ = (i / steps) * 2 * Math.PI;
    const φ2 = Math.asin(Math.sin(φ1) * Math.cos(d) + Math.cos(φ1) * Math.sin(d) * Math.cos(θ));
    const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(d) * Math.cos(φ1), Math.cos(d) - Math.sin(φ1) * Math.sin(φ2));
    ring.push([(((λ2 * 180) / Math.PI + 540) % 360) - 180, (φ2 * 180) / Math.PI]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

export const EMPTY_FC = { type: 'FeatureCollection', features: [] };
