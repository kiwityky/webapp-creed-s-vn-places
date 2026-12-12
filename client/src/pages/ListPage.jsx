import { useOutletContext } from 'react-router-dom';
import Filters from '../components/Filters.jsx';
import PlaceCard from '../components/PlaceCard.jsx';
import { EmptyState, Spinner } from '../components/Common.jsx';
import { useApp } from '../context/AppContext.jsx';

export default function ListPage() {
  const { provinces } = useApp();
  const {
    filters,
    setFilter,
    resetFilters,
    locating,
    items,
    total,
    loading,
    loadingMore,
    loadMore,
    error,
    reload,
  } = useOutletContext();

  const hasFilter = !!(filters.q || filters.category_id || filters.province_code || filters.tag || filters.near);

  return (
    <div className="list-page">
      <Filters
        filters={filters}
        setFilter={setFilter}
        resetFilters={resetFilters}
        locating={locating}
        total={total}
        loading={loading}
      />
      <div className="list-page__results">
        {loading && items.length === 0 ? (
          <Spinner label={filters.near && locating ? 'Đang xác định vị trí của bạn…' : 'Đang tải danh sách…'} />
        ) : error ? (
          <EmptyState icon="⚠️" title="Không tải được danh sách">
            <p>{error}</p>
            <button type="button" className="btn btn--secondary" onClick={reload}>
              Thử lại
            </button>
          </EmptyState>
        ) : items.length === 0 ? (
          hasFilter ? (
            <EmptyState icon="🔍" title="Không có địa điểm nào khớp bộ lọc">
              {filters.near && <p>Thử tăng bán kính tìm kiếm.</p>}
              <button type="button" className="btn btn--secondary" onClick={resetFilters}>
                Xoá bộ lọc
              </button>
            </EmptyState>
          ) : (
            <EmptyState icon="🗺️" title="Chưa có địa điểm nào — bấm + để thêm" />
          )
        ) : (
          <>
            <div className={`place-list${loading ? ' is-loading' : ''}`}>
              {items.map((p) => (
                <PlaceCard key={p.id} place={p} provinces={provinces} />
              ))}
            </div>
            {items.length < total && (
              <div className="list-page__more">
                <button type="button" className="btn btn--secondary" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore && <span className="spinner spinner--sm" />}
                  Tải thêm ({total - items.length})
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
