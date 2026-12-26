import { memo } from 'react';
import { Link } from 'react-router-dom';
import { formatDistance, provinceName } from '../utils/format.js';

function PlaceCard({ place, provinces }) {
  const photo = place.photos && place.photos[0];
  const cat = place.category;
  const dist = place.distance_km !== undefined && place.distance_km !== null ? formatDistance(place.distance_km) : '';
  const prov = provinceName(provinces, place.province_code);
  return (
    <Link to={`/places/${place.id}`} className="place-card" style={{ '--cat': cat?.color || '#78909c' }}>
      <div className="place-card__thumb">
        {photo ? (
          <img src={photo.thumb_url || photo.url} alt="" loading="lazy" decoding="async" />
        ) : (
          <span className="place-card__thumb-icon" aria-hidden="true">{cat?.icon || '📍'}</span>
        )}
      </div>
      <div className="place-card__body">
        <h3 className="place-card__name">{place.name}</h3>
        <p className="place-card__meta">
          <span className="place-card__cat">{cat?.name || 'Không rõ'}</span>
          {dist && <span className="place-card__dist">{dist}</span>}
        </p>
        {(place.address || prov) && (
          <p className="place-card__addr">
            {place.address}
            {place.address && prov && !place.address.includes(prov) ? ', ' : ''}
            {prov && !(place.address || '').includes(prov) ? <span className="place-card__prov">{prov}</span> : null}
          </p>
        )}
        {place.tags && place.tags.length > 0 && (
          <p className="place-card__tags">{place.tags.map((t) => `#${t}`).join('  ')}</p>
        )}
      </div>
    </Link>
  );
}

export default memo(PlaceCard);
