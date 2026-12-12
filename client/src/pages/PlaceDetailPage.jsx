import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { MapContainer, Marker, TileLayer } from 'react-leaflet';
import { api } from '../api/client.js';
import { useApp } from '../context/AppContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import Icon from '../components/Icon.jsx';
import Lightbox from '../components/Lightbox.jsx';
import { ConfirmModal } from '../components/Modal.jsx';
import { CategoryDot, EmptyState, PageHeader, Spinner } from '../components/Common.jsx';
import { categoryIcon, TILE_ATTR, TILE_URL } from '../lib/leaflet.js';
import { DESKTOP_QUERY, useMediaQuery } from '../hooks/index.js';
import {
  copyText,
  directionsUrl,
  formatDate,
  formatDistance,
  hasCoords,
  isFacebook,
  normalizeUrl,
  provinceName,
  telHref,
} from '../utils/format.js';

export default function PlaceDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { online, provinces } = useApp();
  const { items, setFocusPlace, reload } = useOutletContext();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);

  const cached = useMemo(() => items.find((p) => String(p.id) === String(id)), [items, id]);
  const [place, setPlace] = useState(cached || null);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState(null);
  const [lightbox, setLightbox] = useState(-1);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setError(null);
    setPlace(cached || null);
    setLoading(!cached);
    api
      .place(id, ctrl.signal)
      .then((p) => {
        // giữ distance_km từ danh sách nếu có
        setPlace(cached && cached.distance_km != null ? { ...p, distance_km: cached.distance_km } : p);
      })
      .catch((e) => {
        if (e.name === 'AbortError') return;
        if (!cached) setError(e);
      })
      .finally(() => !ctrl.signal.aborted && setLoading(false));
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (place) setFocusPlace(place);
  }, [place, setFocusPlace]);

  const goBack = () => {
    if (window.history.state && window.history.state.idx > 0) navigate(-1);
    else navigate('/');
  };

  const onDelete = async () => {
    setDeleting(true);
    try {
      await api.deletePlace(place.id);
      toast.success(`Đã xoá “${place.name}”`);
      setConfirmDelete(false);
      reload();
      navigate('/', { replace: true });
    } catch (e) {
      toast.error(e);
    } finally {
      setDeleting(false);
    }
  };

  const onCopy = async () => {
    const ok = await copyText(place.address);
    if (ok) toast.success('Đã sao chép địa chỉ');
    else toast.error('Không sao chép được');
  };

  if (loading) {
    return (
      <div className="detail">
        <PageHeader title="Chi tiết" onBack={goBack} />
        <Spinner />
      </div>
    );
  }
  if (error || !place) {
    return (
      <div className="detail">
        <PageHeader title="Chi tiết" onBack={goBack} />
        <EmptyState icon="😕" title={error?.status === 404 ? 'Không tìm thấy địa điểm' : 'Không tải được địa điểm'}>
          <p>{error?.message}</p>
          <Link to="/" className="btn btn--secondary">
            Về danh sách
          </Link>
        </EmptyState>
      </div>
    );
  }

  const cat = place.category;
  const photos = place.photos || [];
  const prov = provinceName(provinces, place.province_code);
  const site = place.website ? normalizeUrl(place.website) : '';
  const fb = isFacebook(place.website);

  return (
    <div className="detail" style={{ '--cat': cat?.color || '#78909c' }}>
      <PageHeader
        title={place.name}
        onBack={goBack}
        actions={
          <>
            <button
              type="button"
              className="icon-btn"
              onClick={() => navigate(`/places/${place.id}/edit`)}
              disabled={!online}
              aria-label="Sửa"
              title="Sửa"
            >
              <Icon name="edit" />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--danger"
              onClick={() => setConfirmDelete(true)}
              disabled={!online}
              aria-label="Xoá"
              title="Xoá"
            >
              <Icon name="trash" />
            </button>
          </>
        }
      />

      <div className="detail__content">
        {photos.length > 0 && (
          <div className={`gallery gallery--${Math.min(photos.length, 3)}`}>
            {photos.map((ph, i) => (
              <button
                type="button"
                key={ph.id}
                className="gallery__item"
                onClick={() => setLightbox(i)}
                aria-label={`Xem ảnh ${i + 1}`}
              >
                <img src={ph.thumb_url || ph.url} alt="" loading="lazy" decoding="async" />
              </button>
            ))}
          </div>
        )}

        <div className="detail__head">
          <span className="cat-badge">
            <CategoryDot category={cat} size="sm" />
            {cat?.name || 'Không rõ danh mục'}
          </span>
          {place.distance_km != null && <span className="detail__dist">Cách {formatDistance(place.distance_km)}</span>}
          <h2 className="detail__name">{place.name}</h2>
          {(place.address || prov) && (
            <p className="detail__addr">
              {place.address}
              {prov && !(place.address || '').includes(prov) ? (place.address ? ` · ${prov}` : prov) : ''}
            </p>
          )}
        </div>

        <div className="action-row">
          <a className="action" href={directionsUrl(place)} target="_blank" rel="noopener noreferrer">
            <span className="action__icon action__icon--primary">
              <Icon name="directions" />
            </span>
            Chỉ đường
          </a>
          {place.phone ? (
            <a className="action" href={telHref(place.phone)}>
              <span className="action__icon">
                <Icon name="phone" />
              </span>
              Gọi
            </a>
          ) : (
            <span className="action is-disabled" aria-disabled="true">
              <span className="action__icon">
                <Icon name="phone" />
              </span>
              Gọi
            </span>
          )}
          {site ? (
            <a className="action" href={site} target="_blank" rel="noopener noreferrer">
              <span className="action__icon">
                <Icon name="globe" />
              </span>
              {fb ? 'Facebook' : 'Website'}
            </a>
          ) : (
            <span className="action is-disabled" aria-disabled="true">
              <span className="action__icon">
                <Icon name="globe" />
              </span>
              Website
            </span>
          )}
          <button type="button" className="action" onClick={onCopy} disabled={!place.address}>
            <span className="action__icon">
              <Icon name="copy" />
            </span>
            Chép địa chỉ
          </button>
        </div>

        {!isDesktop && hasCoords(place) && (
          <div className="detail__minimap">
            <MapContainer
              center={[Number(place.lat), Number(place.lng)]}
              zoom={16}
              className="map"
              scrollWheelZoom={false}
              dragging={!('ontouchstart' in window)}
              attributionControl
            >
              <TileLayer url={TILE_URL} attribution={TILE_ATTR} />
              <Marker position={[Number(place.lat), Number(place.lng)]} icon={categoryIcon(cat, { active: true })} />
            </MapContainer>
          </div>
        )}

        <dl className="info-list">
          {place.address && (
            <div className="info-list__row">
              <dt><Icon name="pin" size={18} /> Địa chỉ</dt>
              <dd>{place.address}</dd>
            </div>
          )}
          {prov && (
            <div className="info-list__row">
              <dt><Icon name="map" size={18} /> Tỉnh/thành</dt>
              <dd>{prov}</dd>
            </div>
          )}
          {place.phone && (
            <div className="info-list__row">
              <dt><Icon name="phone" size={18} /> Điện thoại</dt>
              <dd><a href={telHref(place.phone)}>{place.phone}</a></dd>
            </div>
          )}
          {place.website && (
            <div className="info-list__row">
              <dt><Icon name="globe" size={18} /> {fb ? 'Facebook' : 'Website'}</dt>
              <dd className="break"><a href={site} target="_blank" rel="noopener noreferrer">{place.website}</a></dd>
            </div>
          )}
          {place.opening_hours && (
            <div className="info-list__row">
              <dt><Icon name="clock" size={18} /> Giờ mở cửa</dt>
              <dd className="pre">{place.opening_hours}</dd>
            </div>
          )}
          {place.tags && place.tags.length > 0 && (
            <div className="info-list__row">
              <dt><Icon name="tag" size={18} /> Tag</dt>
              <dd className="tags-dd">
                {place.tags.map((t) => (
                  <span className="tag" key={t}>#{t}</span>
                ))}
              </dd>
            </div>
          )}
          {place.notes && (
            <div className="info-list__row info-list__row--block">
              <dt><Icon name="note" size={18} /> Ghi chú</dt>
              <dd className="pre">{place.notes}</dd>
            </div>
          )}
          {hasCoords(place) && (
            <div className="info-list__row">
              <dt><Icon name="locate" size={18} /> Toạ độ</dt>
              <dd className="mono">
                {Number(place.lat).toFixed(6)}, {Number(place.lng).toFixed(6)}
              </dd>
            </div>
          )}
        </dl>

        <p className="detail__meta">
          Tạo lúc {formatDate(place.created_at)}
          {place.updated_at && place.updated_at !== place.created_at ? ` · Cập nhật ${formatDate(place.updated_at)}` : ''}
        </p>

        <div className="detail__footer-actions">
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => navigate(`/places/${place.id}/edit`)}
            disabled={!online}
          >
            <Icon name="edit" size={18} /> Sửa
          </button>
          <button type="button" className="btn btn--danger-ghost" onClick={() => setConfirmDelete(true)} disabled={!online}>
            <Icon name="trash" size={18} /> Xoá
          </button>
        </div>
      </div>

      {lightbox >= 0 && (
        <Lightbox photos={photos} index={lightbox} onIndex={setLightbox} onClose={() => setLightbox(-1)} />
      )}

      <ConfirmModal
        open={confirmDelete}
        title="Xoá địa điểm?"
        message={`“${place.name}” cùng ${photos.length} ảnh sẽ bị xoá vĩnh viễn. Không thể hoàn tác.`}
        confirmText="Xoá"
        danger
        busy={deleting}
        onConfirm={onDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
