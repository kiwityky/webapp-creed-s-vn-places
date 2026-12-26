import Icon from './Icon.jsx';

export function Spinner({ label = 'Đang tải…', inline = false }) {
  return (
    <div className={inline ? 'loading loading--inline' : 'loading'} role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ icon = 'pin', title, children }) {
  return (
    <div className="empty">
      <div className="empty__icon"><Icon name={icon} size={30} /></div>
      {title && <p className="empty__title">{title}</p>}
      {children && <div className="empty__body">{children}</div>}
    </div>
  );
}

export function CategoryDot({ category, size = 'md' }) {
  const c = category || { icon: '📍', color: '#78909c', name: '' };
  return (
    <span className={`cat-dot cat-dot--${size}`} style={{ '--cat': c.color || '#78909c' }} title={c.name} aria-hidden="true">
      {c.icon || '📍'}
    </span>
  );
}

export function OfflineBanner() {
  return (
    <div className="offline-banner" role="status">
      <Icon name="wifiOff" size={18} />
      <span>Đang offline — chỉ xem được dữ liệu đã lưu, tạm khoá thao tác sửa.</span>
    </div>
  );
}

export function PageHeader({ title, onBack, actions, subtitle }) {
  return (
    <div className="page-header">
      {onBack && (
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Quay lại">
          <Icon name="back" />
        </button>
      )}
      <div className="page-header__titles">
        {title && <h1 className="page-header__title">{title}</h1>}
        {subtitle && <div className="page-header__subtitle">{subtitle}</div>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </div>
  );
}
