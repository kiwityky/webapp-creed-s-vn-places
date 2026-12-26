import L from './leaflet-global.js';
import 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import { escapeHtml } from '../utils/format.js';

export const VN_CENTER = [16.0, 106.0];
export const VN_ZOOM = 6;
// Tiles OSM đi qua server (/tiles) vì một số mạng ở VN không tải trực tiếp được tile.openstreetmap.org.
export const TILE_URL = '/tiles/{z}/{x}/{y}.png';
export const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

const iconCache = new Map();

export function categoryIcon(category, { active = false } = {}) {
  const color = (category && category.color) || '#78909c';
  const emoji = (category && category.icon) || '📍';
  const key = `${color}|${emoji}|${active}`;
  if (iconCache.has(key)) return iconCache.get(key);
  const size = active ? 44 : 36;
  const icon = L.divIcon({
    className: 'mk-wrap',
    html: `<div class="mk${active ? ' mk--active' : ''}" style="--c:${escapeHtml(color)}"><span>${escapeHtml(emoji)}</span></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    popupAnchor: [0, -size + 4],
  });
  iconCache.set(key, icon);
  return icon;
}

export const pickerIcon = L.divIcon({
  className: 'mk-wrap',
  html: '<div class="mk mk--picker" style="--c:#c62828"><span>📍</span></div>',
  iconSize: [40, 40],
  iconAnchor: [20, 40],
});

export default L;
