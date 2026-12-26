import { useNavigate, useOutletContext } from 'react-router-dom';
import Filters from '../components/Filters.jsx';
import PlaceCard from '../components/PlaceCard.jsx';
import { EmptyState } from '../components/Common.jsx';
import Icon from '../components/Icon.jsx';
import { useApp } from '../context/AppContext.jsx';

function ListSkeleton({ label }) {
  return (
    <div className="place-list" role="status" aria-label={label}>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="place-card skeleton">
          <div className="place-card__thumb" />
          <div className="skeleton__lines">
            <span />
            <span />
            <span />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function ListPage() {
  const { provinces, online } = useApp();
  const navigate = useNavigate();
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
          <ListSkeleton label={filters.near && locating ? 'Đang xác định vị trí của bạn…' : 'Đang tải danh sách…'} />
        ) : error ? (
          <EmptyState icon="alert" title="Không tải được danh sách">
            <p>{error}</p>
            <button type="button" className="btn btn--secondary" onClick={reload}>
              Thử lại
            </button>
          </EmptyState>
        ) : items.length === 0 ? (
          hasFilter ? (
            <EmptyState icon="search" title="Không có địa điểm nào khớp bộ lọc">
              {filters.near && <p>Thử tăng bán kính tìm kiếm.</p>}
              <button type="button" className="btn btn--secondary" onClick={resetFilters}>
                Xoá bộ lọc
              </button>
            </EmptyState>
          ) : (
            <EmptyState icon="pin" title="Chưa có địa điểm nào">
              <p>Lưu quán ăn, tiệm sửa chữa hay điểm du lịch đầu tiên của bạn.</p>
              <button type="button" className="btn btn--primary" onClick={() => navigate('/places/new')} disabled={!online}>
                <Icon name="plus" size={18} /> Thêm địa điểm
              </button>
            </EmptyState>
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
