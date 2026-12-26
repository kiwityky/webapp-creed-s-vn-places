import { useState } from 'react';
import Icon from './Icon.jsx';
import { useApp } from '../context/AppContext.jsx';
import { provinceName } from '../utils/format.js';

export const RADII = [2, 5, 10, 25, 50];

export default function Filters({ filters, setFilter, resetFilters, locating, total, loading }) {
  const { categories, provinces, tags } = useApp();
  const [showMore, setShowMore] = useState(false);

  const moreCount = (filters.province_code ? 1 : 0) + (filters.tag ? 1 : 0);
  const activeCount = (filters.q ? 1 : 0) + (filters.category_id ? 1 : 0) + (filters.near ? 1 : 0) + moreCount;

  return (
    <div className="filters">
      <div className="filters__bar">
        <img src="/favicon.svg" className="filters__logo" alt="Địa điểm của tôi" width="40" height="40" />
        <div className="search">
          <Icon name="search" className="search__icon" />
          <input
            type="search"
            className="search__input"
            placeholder="Tìm tên, địa chỉ, ghi chú, tag…"
            value={filters.q}
            onChange={(e) => setFilter('q', e.target.value)}
            aria-label="Tìm kiếm"
            enterKeyHint="search"
            autoComplete="off"
          />
          {filters.q && (
            <button type="button" className="search__clear" onClick={() => setFilter('q', '')} aria-label="Xoá từ khoá">
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
      </div>

      <div className="chips">
        <button
          type="button"
          className={`chip${showMore || moreCount ? ' is-active' : ''}`}
          onClick={() => setShowMore((s) => !s)}
          aria-expanded={showMore}
        >
          <Icon name="filter" size={16} />
          <span className="chip__label">Lọc thêm</span>
          {moreCount > 0 && <span className="badge">{moreCount}</span>}
        </button>
        <button
          type="button"
          className={`chip${filters.near ? ' is-active' : ''}`}
          onClick={() => setFilter('near', !filters.near)}
          aria-pressed={filters.near}
        >
          {locating ? <span className="spinner spinner--sm" /> : <Icon name="near" size={16} />}
          Gần tôi
        </button>
        {filters.near && (
          <select
            className="select select--compact"
            value={filters.radius_km}
            onChange={(e) => setFilter('radius_km', Number(e.target.value))}
            aria-label="Bán kính"
          >
            {RADII.map((r) => (
              <option key={r} value={r}>
                ≤ {r} km
              </option>
            ))}
          </select>
        )}
        <div className="chips__group" role="group" aria-label="Danh mục">
          <button
            type="button"
            className={`chip${!filters.category_id ? ' is-active' : ''}`}
            onClick={() => setFilter('category_id', '')}
            aria-pressed={!filters.category_id}
          >
            Tất cả
          </button>
          {categories.map((c) => {
            const active = String(filters.category_id) === String(c.id);
            return (
              <button
                key={c.id}
                type="button"
                className={`chip chip--cat${active ? ' is-active' : ''}`}
                style={{ '--cat': c.color }}
                onClick={() => setFilter('category_id', active ? '' : String(c.id))}
                aria-pressed={active}
              >
                <span aria-hidden="true">{c.icon}</span> {c.name}
                {typeof c.place_count === 'number' && <span className="chip__count">{c.place_count}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {showMore && (
        <div className="filters__more">
          <label className="field field--inline">
            <span className="field__label">Tỉnh/thành</span>
            <select
              className="select"
              value={filters.province_code}
              onChange={(e) => setFilter('province_code', e.target.value)}
            >
              <option value="">Tất cả 34 tỉnh/thành</option>
              {provinces.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field field--inline">
            <span className="field__label">Tag</span>
            <select className="select" value={filters.tag} onChange={(e) => setFilter('tag', e.target.value)}>
              <option value="">Tất cả tag</option>
              {filters.tag && !tags.some((t) => t.name === filters.tag) && <option value={filters.tag}>#{filters.tag}</option>}
              {tags.map((t) => (
                <option key={t.name} value={t.name}>
                  #{t.name} ({t.count})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div className="filters__summary">
        <span className="filters__count">
          <span>
            {loading ? 'Đang tải…' : `${total} địa điểm`}
            {filters.province_code && ` ở ${provinceName(provinces, filters.province_code)}`}
            {filters.tag && ` · #${filters.tag}`}
          </span>
          {activeCount > 0 && (
            <button type="button" className="link-btn" onClick={resetFilters}>
              Xoá lọc ({activeCount})
            </button>
          )}
        </span>
        <select
          className="select select--compact filters__sort"
          value={filters.near ? filters.sort || 'distance' : filters.sort === 'distance' ? 'updated' : filters.sort}
          onChange={(e) => setFilter('sort', e.target.value)}
          aria-label="Sắp xếp"
        >
          {filters.near && <option value="distance">Gần nhất</option>}
          <option value="updated">Mới cập nhật</option>
          <option value="name">Tên A–Z</option>
        </select>
      </div>
    </div>
  );
}
