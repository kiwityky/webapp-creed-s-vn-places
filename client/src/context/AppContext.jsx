import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, UNAUTHORIZED_EVENT } from '../api/client.js';
import { useOnline } from '../hooks/index.js';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  // null = đang kiểm tra, true/false = đã biết
  const [authed, setAuthed] = useState(null);
  const online = useOnline();
  const [categories, setCategories] = useState([]);
  const [provinces, setProvinces] = useState([]);
  const [tags, setTags] = useState([]);
  const [refLoaded, setRefLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .me()
      .then((r) => alive && setAuthed(!!(r && r.authenticated)))
      .catch((e) => {
        // Mất mạng: vẫn cho xem dữ liệu đã lưu đệm; 401 thật sẽ chuyển về đăng nhập sau.
        if (alive) setAuthed(e && e.network ? true : false);
      });
    const onUnauthorized = () => setAuthed(false);
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => {
      alive = false;
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    };
  }, []);

  const refreshCategories = useCallback(async () => {
    try {
      const c = await api.categories();
      setCategories(Array.isArray(c) ? c : []);
      return c;
    } catch {
      return null;
    }
  }, []);

  const refreshTags = useCallback(async () => {
    try {
      const t = await api.tags();
      setTags(Array.isArray(t) ? t : []);
    } catch {
      /* bỏ qua */
    }
  }, []);

  useEffect(() => {
    if (!authed) return;
    let alive = true;
    Promise.allSettled([api.provinces(), api.categories(), api.tags()]).then(([p, c, t]) => {
      if (!alive) return;
      if (p.status === 'fulfilled' && Array.isArray(p.value)) setProvinces(p.value);
      if (c.status === 'fulfilled' && Array.isArray(c.value)) setCategories(c.value);
      if (t.status === 'fulfilled' && Array.isArray(t.value)) setTags(t.value);
      setRefLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [authed]);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setAuthed(false);
    }
  }, []);

  const value = useMemo(
    () => ({
      authed,
      setAuthed,
      online,
      categories,
      provinces,
      tags,
      refLoaded,
      refreshCategories,
      refreshTags,
      logout,
      categoryById: (id) => categories.find((c) => Number(c.id) === Number(id)),
    }),
    [authed, online, categories, provinces, tags, refLoaded, refreshCategories, refreshTags, logout]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  return useContext(AppContext);
}
