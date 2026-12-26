import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import Icon from './Icon.jsx';
import PlacesMap from './PlacesMap.jsx';
import { OfflineBanner } from './Common.jsx';
import { useApp } from '../context/AppContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useDebounce } from '../hooks/index.js';
import { api } from '../api/client.js';
import { loadJSON, saveJSON } from '../utils/storage.js';

const FILTER_KEY = 'vnp.filters.v1';
const DEFAULT_FILTERS = { q: '', category_id: '', province_code: '', tag: '', near: false, radius_km: 10, sort: 'updated' };
const PAGE_SIZE = 100;

export function effectiveSort(f) {
  if (f.near) return f.sort === 'name' || f.sort === 'updated' ? f.sort : 'distance';
  return f.sort === 'name' ? 'name' : 'updated';
}

export default function MainLayout() {
  const { online, provinces, refreshCategories, refreshTags } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const isMapView = !!useMatch('/map');
  const isList = location.pathname === '/' || isMapView;
  const detailMatch = useMatch('/places/:id');
  const newMatch = useMatch('/places/new');
  const editMatch = useMatch('/places/:id/edit');
  const isForm = !!newMatch || !!editMatch;
  const isDetail = !!detailMatch && detailMatch.params.id !== 'new';
  const isPage = !isList && !isForm && !isDetail;

  // ---------- Bộ lọc ----------
  const [filters, setFilters] = useState(() => {
    const f = loadJSON(FILTER_KEY, DEFAULT_FILTERS);
    return { ...DEFAULT_FILTERS, ...f, radius_km: Number(f.radius_km) || 10 };
  });
  const [userLoc, setUserLoc] = useState(null);
  const [locating, setLocating] = useState(false);

  useEffect(() => saveJSON(FILTER_KEY, filters), [filters]);

  const setFilter = useCallback((key, value) => {
    setFilters((f) => {
      const next = { ...f, [key]: value };
      if (key === 'near') next.sort = value ? 'distance' : f.sort === 'distance' ? 'updated' : f.sort;
      return next;
    });
  }, []);
  const resetFilters = useCallback(() => setFilters(DEFAULT_FILTERS), []);

  // Lấy vị trí khi bật "Gần tôi"
  useEffect(() => {
    if (!filters.near) {
      setUserLoc(null);
      return undefined;
    }
    if (!navigator.geolocation) {
      toast.error('Thiết bị không hỗ trợ định vị');
      setFilter('near', false);
      return undefined;
    }
    let alive = true;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!alive) return;
        setLocating(false);
        setUserLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      (err) => {
        if (!alive) return;
        setLocating(false);
        toast.error(err.code === 1 ? 'Bạn chưa cho phép truy cập vị trí' : 'Không lấy được vị trí hiện tại');
        setFilter('near', false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
    return () => {
      alive = false;
    };
  }, [filters.near, toast, setFilter]);

  // ---------- Tải danh sách ----------
  const q = useDebounce(filters.q.trim(), 350);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const abortRef = useRef(null);

  const query = useMemo(() => {
    if (filters.near && !userLoc) return null; // chờ định vị
    const base = {
      q,
      category_id: filters.category_id,
      province_code: filters.province_code,
      tag: filters.tag,
      sort: effectiveSort(filters),
      limit: PAGE_SIZE,
    };
    if (filters.near && userLoc) {
      base.near = `${userLoc.lat.toFixed(6)},${userLoc.lng.toFixed(6)}`;
      base.radius_km = filters.radius_km;
    }
    return base;
  }, [q, filters, userLoc]);

  useEffect(() => {
    if (!query) return undefined;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError(null);
    api
      .places(query, ctrl.signal)
      .then((r) => {
        setItems(r?.items || []);
        setTotal(r?.total ?? (r?.items || []).length);
      })
      .catch((e) => {
        if (e.name === 'AbortError') return;
        setError(e.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [query, reloadKey]);

  const loadMore = useCallback(async () => {
    if (!query || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await api.places({ ...query, offset: items.length });
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...(r?.items || []).filter((p) => !seen.has(p.id))];
      });
      setTotal(r?.total ?? total);
    } catch (e) {
      toast.error(e);
    } finally {
      setLoadingMore(false);
    }
  }, [query, items.length, loadingMore, toast, total]);

  // Gọi sau khi thêm/sửa/xoá
  const reload = useCallback(() => {
    setReloadKey((k) => k + 1);
    refreshCategories();
    refreshTags();
  }, [refreshCategories, refreshTags]);

  // ---------- Bản đồ ----------
  const [focusPlace, setFocusPlace] = useState(null);
  useEffect(() => {
    if (!isDetail) setFocusPlace(null);
  }, [isDetail]);

  const fallbackCenter = useMemo(() => {
    if (filters.near && userLoc) return { ...userLoc, zoom: 13 };
    if (filters.province_code) {
      const p = provinces.find((x) => x.code === filters.province_code);
      if (p) return { lat: p.lat, lng: p.lng, zoom: 10 };
    }
    return null;
  }, [filters.near, filters.province_code, userLoc, provinces]);

  const fitKey = useMemo(
    () => `${JSON.stringify(query)}|${items.map((p) => p.id).join(',')}|${fallbackCenter ? 'f' : ''}|${provinces.length}`,
    [query, items, fallbackCenter, provinces.length]
  );

  const openPlace = useCallback((id) => navigate(`/places/${id}`), [navigate]);

  const ctx = {
    filters,
    setFilter,
    resetFilters,
    locating,
    userLoc,
    items,
    total,
    loading,
    loadingMore,
    loadMore,
    error,
    reload,
    setFocusPlace,
    isMapView,
  };

  const mode = isList ? (isMapView ? 'map' : 'list') : isDetail ? 'detail' : isForm ? 'form' : 'page';
  const showBottomNav = isList || isPage;

  return (
    <div className={`app app--${mode}${showBottomNav ? ' has-bottom-nav' : ''}`}>
      <header className="topbar">
        <NavLink to="/" className="brand" end>
          <img src="/favicon.svg" alt="" width="28" height="28" />
          <span className="brand__name">Địa điểm của tôi</span>
        </NavLink>
        <nav className="topnav" aria-label="Điều hướng chính">
          <NavLink to="/" end className={({ isActive }) => `topnav__link${isActive || isMapView || isDetail || isForm ? ' is-active' : ''}`}>
            <Icon name="pin" size={18} /> Địa điểm
          </NavLink>
          <NavLink to="/categories" className="topnav__link">
            <Icon name="folder" size={18} /> Danh mục
          </NavLink>
          <NavLink to="/settings" className="topnav__link">
            <Icon name="gear" size={18} /> Cài đặt
          </NavLink>
          <button
            type="button"
            className="btn btn--primary topnav__add"
            onClick={() => navigate('/places/new')}
            disabled={!online}
          >
            <Icon name="plus" size={18} /> Thêm địa điểm
          </button>
        </nav>
      </header>

      {!online && <OfflineBanner />}

      <main className="main">
        <section className="pane pane--side" aria-label="Nội dung">
          <Outlet context={ctx} />
        </section>
        <section className="pane pane--map" aria-label="Bản đồ">
          <PlacesMap
            places={items}
            focusPlace={focusPlace}
            onOpen={openPlace}
            userLocation={filters.near ? userLoc : null}
            radiusKm={filters.near ? filters.radius_km : null}
            fallbackCenter={fallbackCenter}
            fitKey={fitKey}
          />
          {isMapView && loading && (
            <div className="map-status">
              <span className="spinner spinner--sm" /> Đang tải…
            </div>
          )}
          {isMapView && !loading && (
            <div className="map-status">
              {total} địa điểm{items.some((p) => p.lat == null) ? ' · một số chưa có toạ độ' : ''}
            </div>
          )}
        </section>
      </main>

      {showBottomNav && (
        <nav className="bottom-nav" aria-label="Điều hướng">
          <NavLink to="/" end className="bottom-nav__item">
            <Icon name="list" size={22} />
            <span>Danh sách</span>
          </NavLink>
          <NavLink to="/map" className="bottom-nav__item">
            <Icon name="map" size={22} />
            <span>Bản đồ</span>
          </NavLink>
          <button
            type="button"
            className="bottom-nav__item bottom-nav__add"
            onClick={() => navigate('/places/new')}
            disabled={!online}
            aria-label="Thêm địa điểm"
          >
            <span className="bottom-nav__plus">
              <Icon name="plus" size={26} strokeWidth={2.5} />
            </span>
          </button>
          <NavLink to="/categories" className="bottom-nav__item">
            <Icon name="folder" size={22} />
            <span>Danh mục</span>
          </NavLink>
          <NavLink to="/settings" className="bottom-nav__item">
            <Icon name="gear" size={22} />
            <span>Cài đặt</span>
          </NavLink>
        </nav>
      )}
    </div>
  );
}
