import L from 'leaflet';
// leaflet.markercluster cần biến toàn cục L
if (typeof window !== 'undefined') window.L = L;
export default L;
