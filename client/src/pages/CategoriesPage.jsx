import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApp } from '../context/AppContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import Icon from '../components/Icon.jsx';
import Modal, { ConfirmModal } from '../components/Modal.jsx';
import { CategoryDot, EmptyState, PageHeader, Spinner } from '../components/Common.jsx';

const EMOJI_PRESETS = [
  '📱', '💻', '🔌', '🎧', '📷', '🔧', '🛠️', '🔩', '🚗', '🛵',
  '🍜', '🍲', '🍚', '🥖', '🍣', '🍕', '🍰', '🍺', '☕', '🧋',
  '🏖️', '⛰️', '🏞️', '🛕', '🏛️', '🏨', '⛺', '🌊', '🌸', '🎡',
  '🛒', '👕', '💊', '🏥', '🏫', '📚', '💇', '🐶', '⛽', '📍',
];

const COLOR_PRESETS = [
  '#e53935', '#d81b60', '#8e24aa', '#5e35b1', '#3949ab', '#1e88e5', '#039be5', '#00897b',
  '#43a047', '#7cb342', '#fdd835', '#ffb300', '#fb8c00', '#f4511e', '#6d4c41', '#546e7a',
];

function CategoryEditor({ open, initial, onClose, onSaved, onDelete }) {
  const toast = useToast();
  const [name, setName] = useState(initial?.name || '');
  const [icon, setIcon] = useState(initial?.icon || '📍');
  const [color, setColor] = useState(initial?.color || '#1e88e5');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (e) => {
    e?.preventDefault();
    if (!name.trim()) {
      setError('Vui lòng nhập tên danh mục');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = { name: name.trim(), icon: icon.trim() || '📍', color };
      if (initial?.id) await api.updateCategory(initial.id, data);
      else await api.createCategory(data);
      toast.success(initial?.id ? 'Đã cập nhật danh mục' : 'Đã thêm danh mục');
      onSaved();
    } catch (err) {
      setError(err.status === 409 ? 'Tên danh mục đã tồn tại' : err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={initial?.id ? 'Sửa danh mục' : 'Thêm danh mục'}
      onClose={busy ? undefined : onClose}
      dismissible={!busy}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Huỷ
          </button>
          <button type="button" className="btn btn--primary" onClick={save} disabled={busy}>
            {busy && <span className="spinner spinner--sm" />}
            Lưu
          </button>
        </>
      }
    >
      <form onSubmit={save} className="cat-editor">
        <div className="cat-editor__preview">
          <CategoryDot category={{ icon, color, name }} size="lg" />
          <span className="cat-editor__preview-name">{name || 'Tên danh mục'}</span>
        </div>
        <label className="field">
          <span className="field__label">
            Tên <span className="req">*</span>
          </span>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={50}
            data-autofocus
            aria-invalid={!!error}
          />
        </label>
        <div className="field">
          <label className="field__label" htmlFor="cat-icon">
            Biểu tượng (emoji)
          </label>
          <input
            id="cat-icon"
            className="input input--emoji"
            value={icon}
            onChange={(e) => setIcon(e.target.value.slice(0, 8))}
            placeholder="📍"
          />
          <div className="emoji-grid" role="group" aria-label="Chọn emoji">
            {EMOJI_PRESETS.map((em) => (
              <button
                type="button"
                key={em}
                className={`emoji-grid__item${icon === em ? ' is-active' : ''}`}
                onClick={() => setIcon(em)}
                aria-label={em}
              >
                {em}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field__label">Màu</span>
          <div className="color-row">
            <input
              type="color"
              className="color-input"
              value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#1e88e5'}
              onChange={(e) => setColor(e.target.value)}
              aria-label="Chọn màu tuỳ ý"
            />
            <div className="swatches" role="group" aria-label="Màu gợi ý">
              {COLOR_PRESETS.map((c) => (
                <button
                  type="button"
                  key={c}
                  className={`swatch${color.toLowerCase() === c ? ' is-active' : ''}`}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                  aria-label={`Màu ${c}`}
                />
              ))}
            </div>
          </div>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {initial?.id && (
          <button type="button" className="btn btn--danger-ghost" onClick={onDelete} disabled={busy}>
            <Icon name="trash" size={18} /> Xoá danh mục
          </button>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function CategoriesPage() {
  const { categories, refreshCategories, refLoaded, online } = useApp();
  const toast = useToast();
  const { reload } = useOutletContext();
  const [editing, setEditing] = useState(null); // {} = thêm mới
  const [deleting, setDeleting] = useState(null);
  const [moveTo, setMoveTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [reordering, setReordering] = useState(false);

  const move = async (index, dir) => {
    const j = index + dir;
    if (j < 0 || j >= categories.length) return;
    const ids = categories.map((c) => c.id);
    [ids[index], ids[j]] = [ids[j], ids[index]];
    setReordering(true);
    try {
      await api.reorderCategories(ids);
      await refreshCategories();
    } catch (e) {
      toast.error(e);
    } finally {
      setReordering(false);
    }
  };

  const askDelete = (c) => {
    setDeleting(c);
    const other = categories.find((x) => x.id !== c.id);
    setMoveTo(other ? String(other.id) : '');
  };

  const doDelete = async () => {
    if (!deleting) return;
    const needsMove = deleting.place_count > 0;
    if (needsMove && !moveTo) {
      toast.error('Hãy chọn danh mục để chuyển địa điểm sang');
      return;
    }
    setBusy(true);
    try {
      await api.deleteCategory(deleting.id, needsMove ? moveTo : undefined);
      toast.success(`Đã xoá danh mục “${deleting.name}”`);
      setDeleting(null);
      reload();
    } catch (e) {
      if (e.status === 409) {
        // Máy chủ báo còn địa điểm → cập nhật số lượng để hiện lựa chọn chuyển
        setDeleting((d) => ({ ...d, place_count: e.data?.place_count || 1 }));
        toast.error(e.message);
      } else {
        toast.error(e);
      }
    } finally {
      setBusy(false);
    }
  };

  const others = deleting ? categories.filter((c) => c.id !== deleting.id) : [];

  return (
    <div className="page">
      <PageHeader
        title="Quản lý danh mục"
        subtitle={`${categories.length} danh mục`}
        actions={
          <button type="button" className="btn btn--primary" onClick={() => setEditing({})} disabled={!online}>
            <Icon name="plus" size={18} /> <span>Thêm</span>
          </button>
        }
      />
      {!refLoaded && categories.length === 0 ? (
        <Spinner />
      ) : categories.length === 0 ? (
        <EmptyState icon="folder" title="Chưa có danh mục nào" />
      ) : (
        <ul className={`cat-list${reordering ? ' is-busy' : ''}`}>
          {categories.map((c, i) => (
            <li key={c.id} className="cat-row" style={{ '--cat': c.color }}>
              <CategoryDot category={c} size="lg" />
              <div className="cat-row__info">
                <div className="cat-row__name">{c.name}</div>
                <div className="cat-row__count">{c.place_count ?? 0} địa điểm</div>
              </div>
              <div className="cat-row__actions">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => move(i, -1)}
                  disabled={i === 0 || reordering || !online}
                  aria-label={`Đưa ${c.name} lên`}
                >
                  <Icon name="up" />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => move(i, 1)}
                  disabled={i === categories.length - 1 || reordering || !online}
                  aria-label={`Đưa ${c.name} xuống`}
                >
                  <Icon name="down" />
                </button>
                <button type="button" className="icon-btn" onClick={() => setEditing(c)} disabled={!online} aria-label={`Sửa ${c.name}`}>
                  <Icon name="edit" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <CategoryEditor
          key={editing.id || 'new'}
          open
          initial={editing}
          onClose={() => setEditing(null)}
          onDelete={() => {
            setEditing(null);
            askDelete(editing);
          }}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}

      <ConfirmModal
        open={!!deleting}
        title="Xoá danh mục?"
        confirmText={deleting?.place_count > 0 ? 'Chuyển & xoá' : 'Xoá'}
        danger
        busy={busy}
        onConfirm={doDelete}
        onCancel={() => setDeleting(null)}
      >
        {deleting && deleting.place_count > 0 ? (
          others.length ? (
            <>
              <p className="modal__message">
                Danh mục <strong>{deleting.icon} {deleting.name}</strong> đang có {deleting.place_count} địa điểm. Chọn
                danh mục để chuyển các địa điểm này sang:
              </p>
              <select className="select" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Chuyển sang">
                {others.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.icon} {c.name}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <p className="modal__message">Đây là danh mục duy nhất. Hãy tạo danh mục khác trước khi xoá.</p>
          )
        ) : (
          deleting && (
            <p className="modal__message">
              Xoá danh mục <strong>{deleting.icon} {deleting.name}</strong>? Danh mục này không có địa điểm nào.
            </p>
          )
        )}
      </ConfirmModal>
    </div>
  );
}
