// Nạp Google Maps JavaScript API khi máy chủ có khoá (GET /api/config → google_maps_key).
// Không có khoá / offline / lỗi script / khoá sai → trạng thái 'off' để các wrapper dùng OSM (Leaflet).
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

const KEY_STORAGE = 'vnp:gmaps-key';
const CALLBACK = '__vnpGmInit';
const TIMEOUT_MS = 12000;

let keyPromise = null;
let loadPromise = null;
// status: 'idle' | 'loading' | 'ready' | 'off'
let state = { status: 'idle', google: null };
let authFailed = false;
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

function readCachedKey() {
  try {
    return window.localStorage.getItem(KEY_STORAGE) || null;
  } catch {
    return null;
  }
}

function writeCachedKey(key) {
  try {
    if (key) window.localStorage.setItem(KEY_STORAGE, key);
    else window.localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* bỏ qua */
  }
}

/** Lấy khoá Google Maps (gọi /api/config một lần; offline thì dùng khoá đã lưu). */
export function getMapsKey() {
  if (!keyPromise) {
    keyPromise = api
      .config()
      .then((cfg) => {
        const key = (cfg && typeof cfg.google_maps_key === 'string' && cfg.google_maps_key.trim()) || null;
        writeCachedKey(key);
        return key;
      })
      .catch((err) => {
        // Máy chủ trả lời rõ ràng (vd. 404 ở bản cũ) → không có khoá; lỗi mạng → dùng khoá đã lưu
        const key = err && err.network ? readCachedKey() : null;
        if (err && err.network) keyPromise = null; // lần sau thử lại
        return key;
      });
  }
  return keyPromise;
}

function isOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function markFailed() {
  authFailed = true;
  setState({ status: 'off', google: null });
}

/** Nạp Google Maps (một lần). Trả về đối tượng `google` hoặc null nếu không dùng được. */
export function loadGoogleMaps() {
  if (authFailed) return Promise.resolve(null);
  if (state.status === 'ready' && state.google) return Promise.resolve(state.google);
  if (loadPromise) return loadPromise;

  // Lần thử lại (sau khi offline) giữ nguyên 'off' để bản đồ OSM không bị gỡ ra rồi gắn lại
  if (state.status === 'idle') setState({ status: 'loading', google: null });

  loadPromise = (async () => {
    const key = await getMapsKey();
    if (!key || isOffline()) return { google: null, retry: !!key };
    if (typeof window === 'undefined') return { google: null, retry: false };

    // Đã có sẵn (vd. HMR)
    if (window.google && window.google.maps && window.google.maps.importLibrary) {
      return { google: await prepare(window.google), retry: false };
    }

    const g = await new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), TIMEOUT_MS);

      window.gm_authFailure = () => {
        markFailed();
        finish(null);
      };
      window[CALLBACK] = () => {
        prepare(window.google).then(finish, () => finish(null));
      };

      const params = new URLSearchParams({
        key,
        v: 'weekly',
        language: 'vi',
        region: 'VN',
        loading: 'async',
        libraries: 'marker,places',
        callback: CALLBACK,
      });
      const s = document.createElement('script');
      s.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
      s.async = true;
      s.defer = true;
      s.onerror = () => {
        s.remove();
        finish(null);
      };
      document.head.appendChild(s);
    });
    return { google: g, retry: false };
  })()
    .then(({ google, retry }) => {
      if (google && !authFailed) {
        setState({ status: 'ready', google });
        return google;
      }
      setState({ status: 'off', google: null });
      if (retry) loadPromise = null; // offline → lần sau thử lại
      return null;
    })
    .catch(() => {
      setState({ status: 'off', google: null });
      return null;
    });
  return loadPromise;
}

async function prepare(google) {
  if (!google || !google.maps) return null;
  if (google.maps.importLibrary) {
    await Promise.all([google.maps.importLibrary('maps'), google.maps.importLibrary('marker')]);
  }
  if (!google.maps.Map || !google.maps.marker || !google.maps.marker.AdvancedMarkerElement) return null;
  return google;
}

export function subscribeGoogleMaps(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getGoogleMapsState() {
  return state;
}

/** Hook: { status: 'loading'|'ready'|'off', google } */
export function useGoogleMaps() {
  const [s, setS] = useState(() => state);
  useEffect(() => {
    const unsub = subscribeGoogleMaps(setS);
    setS(state);
    if (state.status !== 'ready' && !authFailed) loadGoogleMaps();
    return unsub;
  }, []);
  const status = s.status === 'idle' ? 'loading' : s.status;
  return { status, google: status === 'ready' ? s.google : null };
}

// ---------- Phần tử DOM cho AdvancedMarkerElement (dựng bằng DOM, không chèn HTML từ dữ liệu người dùng) ----------

/** Marker danh mục giống divIcon của Leaflet (lib/leaflet.js categoryIcon). Neo ở giữa cạnh dưới. */
export function categoryMarkerContent(category, { active = false } = {}) {
  const color = (category && category.color) || '#78909c';
  const emoji = (category && category.icon) || '📍';
  const size = active ? 44 : 36;
  const wrap = document.createElement('div');
  wrap.className = `gmk${active ? ' gmk--active' : ''}`;
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;
  const mk = document.createElement('div');
  mk.className = `mk${active ? ' mk--active' : ''}`;
  mk.style.setProperty('--c', color);
  const span = document.createElement('span');
  span.textContent = emoji;
  mk.append(span);
  wrap.append(mk);
  return wrap;
}

/** Marker chọn vị trí (giống pickerIcon). */
export function pickerMarkerContent() {
  const wrap = document.createElement('div');
  wrap.className = 'gmk gmk--picker';
  wrap.style.width = '40px';
  wrap.style.height = '40px';
  const mk = document.createElement('div');
  mk.className = 'mk mk--picker';
  mk.style.setProperty('--c', '#c62828');
  const span = document.createElement('span');
  span.textContent = '📍';
  mk.append(span);
  wrap.append(mk);
  return wrap;
}

/** Chấm xanh vị trí người dùng. */
export function userDotContent() {
  const el = document.createElement('div');
  el.className = 'gmk-user';
  return el;
}
