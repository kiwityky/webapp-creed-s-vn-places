import { formatDistance } from '../utils/format.js';

/** Nội dung popup một địa điểm (dựng bằng DOM, không chèn HTML từ dữ liệu người dùng). Dùng chung Leaflet / MapLibre. */
export function popupContent(place, onOpen) {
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
