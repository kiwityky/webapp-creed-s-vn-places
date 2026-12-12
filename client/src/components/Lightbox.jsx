import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';

export default function Lightbox({ photos, index, onClose, onIndex }) {
  const touch = useRef(null);
  const [dx, setDx] = useState(0);
  const count = photos.length;
  const photo = photos[index];

  const prev = useCallback(() => onIndex((index - 1 + count) % count), [index, count, onIndex]);
  const next = useCallback(() => onIndex((index + 1) % count), [index, count, onIndex]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'ArrowRight') next();
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-scroll');
    };
  }, [onClose, prev, next]);

  // Tải trước ảnh kế bên
  useEffect(() => {
    if (count < 2) return;
    [photos[(index + 1) % count], photos[(index - 1 + count) % count]].forEach((p) => {
      const img = new Image();
      img.src = p.url;
    });
  }, [index, photos, count]);

  if (!photo) return null;

  const onTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchMove = (e) => {
    if (!touch.current || e.touches.length !== 1) return;
    const ddx = e.touches[0].clientX - touch.current.x;
    const ddy = e.touches[0].clientY - touch.current.y;
    if (Math.abs(ddx) > Math.abs(ddy)) setDx(ddx);
  };
  const onTouchEnd = (e) => {
    if (!touch.current) return;
    const end = e.changedTouches[0];
    const ddx = end.clientX - touch.current.x;
    const ddy = end.clientY - touch.current.y;
    touch.current = null;
    setDx(0);
    if (Math.abs(ddx) > 50 && Math.abs(ddx) > Math.abs(ddy)) {
      if (ddx < 0) next();
      else prev();
    } else if (ddy > 90 && Math.abs(ddy) > Math.abs(ddx)) {
      onClose();
    }
  };

  return createPortal(
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Xem ảnh"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <div className="lightbox__bar">
        <span className="lightbox__count">
          {index + 1} / {count}
        </span>
        <button type="button" className="icon-btn icon-btn--light" onClick={onClose} aria-label="Đóng">
          <Icon name="close" />
        </button>
      </div>
      <img
        key={photo.id}
        src={photo.url}
        alt={`Ảnh ${index + 1}`}
        className="lightbox__img"
        style={dx ? { transform: `translateX(${dx}px)`, transition: 'none' } : undefined}
        onClick={(e) => e.stopPropagation()}
        draggable={false}
      />
      {count > 1 && (
        <>
          <button type="button" className="lightbox__nav lightbox__nav--prev" onClick={prev} aria-label="Ảnh trước">
            <Icon name="left" size={28} />
          </button>
          <button type="button" className="lightbox__nav lightbox__nav--next" onClick={next} aria-label="Ảnh sau">
            <Icon name="right" size={28} />
          </button>
        </>
      )}
    </div>,
    document.body
  );
}
