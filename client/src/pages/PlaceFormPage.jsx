import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApp } from '../context/AppContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import Icon from '../components/Icon.jsx';
import TagInput from '../components/TagInput.jsx';
import LocationPicker from '../components/LocationPicker.jsx';
import { ConfirmModal } from '../components/Modal.jsx';
import { EmptyState, PageHeader, Spinner } from '../components/Common.jsx';
import { prepareImage } from '../utils/image.js';
import { hasCoords } from '../utils/format.js';

const EMPTY = {
  name: '',
  category_id: '',
  tags: [],
  address: '',
  province_code: '',
  location: null,
  phone: '',
  website: '',
  opening_hours: '',
  notes: '',
};

const MAX_FILE = 15 * 1024 * 1024;
const BATCH = 6;

function fromPlace(p) {
  return {
    name: p.name || '',
    category_id: p.category_id ? String(p.category_id) : p.category ? String(p.category.id) : '',
    tags: Array.isArray(p.tags) ? p.tags : [],
    address: p.address || '',
    province_code: p.province_code || '',
    location: hasCoords(p) ? { lat: Number(p.lat), lng: Number(p.lng) } : null,
    phone: p.phone || '',
    website: p.website || '',
    opening_hours: p.opening_hours || '',
    notes: p.notes || '',
  };
}

let fileSeq = 0;

export default function PlaceFormPage() {
  const { id } = useParams();
  const isEdit = !!id;
  const navigate = useNavigate();
  const toast = useToast();
  const { categories, provinces, tags, online } = useApp();
  const { reload } = useOutletContext();

  const [form, setForm] = useState(EMPTY);
  const [savedId, setSavedId] = useState(id || null);
  const [existingPhotos, setExistingPhotos] = useState([]);
  const [newFiles, setNewFiles] = useState([]);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(null); // { label, value 0..1 }
  const [geoBusy, setGeoBusy] = useState(false);
  const [photoToDelete, setPhotoToDelete] = useState(null);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  const fileInput = useRef(null);
  const cameraInput = useRef(null);
  const newFilesRef = useRef(newFiles);
  newFilesRef.current = newFiles;
  // Bản form mới nhất (cập nhật đồng bộ khi tự điền từ Google để onLocation đọc đúng)
  const formRef = useRef(form);
  formRef.current = form;

  // Tải dữ liệu khi sửa
  useEffect(() => {
    if (!isEdit) return undefined;
    const ctrl = new AbortController();
    setLoading(true);
    api
      .place(id, ctrl.signal)
      .then((p) => {
        setForm(fromPlace(p));
        setExistingPhotos(p.photos || []);
      })
      .catch((e) => e.name !== 'AbortError' && setLoadError(e))
      .finally(() => !ctrl.signal.aborted && setLoading(false));
    return () => ctrl.abort();
  }, [id, isEdit]);

  // Mặc định danh mục đầu tiên khi thêm mới
  useEffect(() => {
    if (!isEdit && !form.category_id && categories.length) {
      setForm((f) => (f.category_id ? f : { ...f, category_id: String(categories[0].id) }));
    }
  }, [categories, isEdit, form.category_id]);

  // Giải phóng URL xem trước
  useEffect(() => () => newFilesRef.current.forEach((f) => URL.revokeObjectURL(f.url)), []);

  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const provinceCenter = useMemo(() => {
    const p = provinces.find((x) => x.code === form.province_code);
    return p ? { lat: p.lat, lng: p.lng } : null;
  }, [provinces, form.province_code]);

  // Chọn điểm → tra ngược địa chỉ để tự điền nếu còn trống
  const onLocation = async (pt) => {
    set('location', pt);
    if (!pt || !online) return;
    const cur = formRef.current;
    const needAddr = !cur.address.trim();
    const needProv = !cur.province_code;
    if (!needAddr && !needProv) return;
    setGeoBusy(true);
    try {
      const r = await api.reverseGeocode(pt.lat, pt.lng);
      if (r) {
        setForm((f) => ({
          ...f,
          address: !f.address.trim() && r.address ? r.address : f.address,
          province_code: !f.province_code && r.province_code ? r.province_code : f.province_code,
        }));
        if (r.address && needAddr) toast.info('Đã tự điền địa chỉ từ bản đồ');
      }
    } catch {
      /* không bắt buộc */
    } finally {
      setGeoBusy(false);
    }
  };

  // Chọn địa điểm từ Google Places → chỉ điền các trường còn trống
  const onPlaceDetails = (d) => {
    if (!d) return;
    const cur = formRef.current;
    const patch = {};
    ['name', 'address', 'phone', 'website', 'opening_hours'].forEach((k) => {
      const v = typeof d[k] === 'string' ? d[k].trim() : '';
      if (v && !String(cur[k] || '').trim()) patch[k] = v;
    });
    if (!Object.keys(patch).length) return;
    formRef.current = { ...cur, ...patch };
    setForm((f) => {
      const next = { ...f };
      Object.entries(patch).forEach(([k, v]) => {
        if (!String(f[k] || '').trim()) next[k] = v;
      });
      return next;
    });
    if (patch.name && errors.name) setErrors((e) => ({ ...e, name: undefined }));
    toast.success('Đã điền thông tin từ Google Maps');
  };

  const addFiles = (list) => {
    const files = Array.from(list || []).filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    if (!files.length) return;
    setNewFiles((prev) => [
      ...prev,
      ...files.map((file) => ({ id: ++fileSeq, file, url: URL.createObjectURL(file) })),
    ]);
  };

  const removeNewFile = (fid) => {
    setNewFiles((prev) => {
      const f = prev.find((x) => x.id === fid);
      if (f) URL.revokeObjectURL(f.url);
      return prev.filter((x) => x.id !== fid);
    });
  };

  const deleteExistingPhoto = async () => {
    if (!photoToDelete) return;
    setDeletingPhoto(true);
    try {
      const p = await api.deletePhoto(photoToDelete.id);
      setExistingPhotos(p?.photos || existingPhotos.filter((x) => x.id !== photoToDelete.id));
      toast.success('Đã xoá ảnh');
      setPhotoToDelete(null);
    } catch (e) {
      toast.error(e);
    } finally {
      setDeletingPhoto(false);
    }
  };

  const validate = () => {
    const e = {};
    if (!form.name.trim()) e.name = 'Vui lòng nhập tên địa điểm';
    if (!form.category_id) e.category_id = 'Vui lòng chọn danh mục';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const uploadAll = async (placeId) => {
    if (!newFiles.length) return true;
    setProgress({ label: 'Đang chuẩn bị ảnh…', value: 0 });
    const prepared = [];
    for (const nf of newFiles) {
      let item;
      try {
        item = await prepareImage(nf.file);
      } catch {
        toast.error(`Không đọc được ảnh “${nf.file.name}”, đã bỏ qua`);
        continue;
      }
      if (item.file.size > MAX_FILE) {
        toast.error(`Ảnh “${nf.file.name}” lớn hơn 15MB, đã bỏ qua`);
        continue;
      }
      prepared.push({ nf, item, size: item.file.size + item.thumb.size });
    }
    const totalBytes = prepared.reduce((s, x) => s + x.size, 0) || 1;
    let doneBytes = 0;
    for (let i = 0; i < prepared.length; i += BATCH) {
      const batch = prepared.slice(i, i + BATCH);
      const batchBytes = batch.reduce((s, x) => s + x.size, 0);
      const label = `Đang tải ảnh ${Math.min(i + batch.length, prepared.length)}/${prepared.length}…`;
      setProgress({ label, value: doneBytes / totalBytes });
      try {
        const p = await api.uploadPhotos(
          placeId,
          batch.map((x) => x.item),
          (frac) => setProgress({ label, value: (doneBytes + frac * batchBytes) / totalBytes })
        );
        doneBytes += batchBytes;
        if (p?.photos) setExistingPhotos(p.photos);
        // bỏ các ảnh đã tải xong khỏi hàng đợi
        const doneIds = new Set(batch.map((x) => x.nf.id));
        setNewFiles((prev) => {
          prev.filter((x) => doneIds.has(x.id)).forEach((x) => URL.revokeObjectURL(x.url));
          return prev.filter((x) => !doneIds.has(x.id));
        });
      } catch (e) {
        toast.error(`Tải ảnh thất bại: ${e.message}`);
        setProgress(null);
        return false;
      }
    }
    setProgress({ label: 'Hoàn tất', value: 1 });
    return true;
  };

  const submit = async (e) => {
    e?.preventDefault();
    if (!validate()) {
      toast.error('Vui lòng điền các trường bắt buộc');
      return;
    }
    setSaving(true);
    const payload = {
      name: form.name.trim(),
      category_id: Number(form.category_id),
      tags: form.tags,
      address: form.address.trim(),
      province_code: form.province_code || null,
      lat: form.location ? form.location.lat : null,
      lng: form.location ? form.location.lng : null,
      phone: form.phone.trim(),
      website: form.website.trim(),
      opening_hours: form.opening_hours.trim(),
      notes: form.notes.trim(),
    };
    try {
      const place = savedId ? await api.updatePlace(savedId, payload) : await api.createPlace(payload);
      const pid = place.id;
      setSavedId(pid);
      const ok = await uploadAll(pid);
      reload();
      if (!ok) {
        toast.info('Đã lưu thông tin. Bấm “Lưu” lần nữa để thử tải lại ảnh.');
        return;
      }
      toast.success(isEdit ? 'Đã lưu thay đổi' : 'Đã thêm địa điểm');
      navigate(`/places/${pid}`, { replace: true });
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
      setProgress(null);
    }
  };

  const cancel = () => {
    if (window.history.state && window.history.state.idx > 0) navigate(-1);
    else navigate(savedId ? `/places/${savedId}` : '/');
  };

  const title = isEdit ? 'Sửa địa điểm' : 'Thêm địa điểm';

  if (loading) {
    return (
      <div className="form-page">
        <PageHeader title={title} onBack={cancel} />
        <Spinner />
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="form-page">
        <PageHeader title={title} onBack={cancel} />
        <EmptyState icon="alert" title="Không tải được địa điểm">
          <p>{loadError.message}</p>
        </EmptyState>
      </div>
    );
  }

  const disabled = saving || !online;

  return (
    <div className="form-page">
      <PageHeader title={title} onBack={cancel} />
      <form className="form" onSubmit={submit} noValidate>
        <fieldset disabled={saving} className="form__fieldset">
          <p className="form-hint">Chỉ cần tên và danh mục là lưu được, phần còn lại bổ sung sau.</p>
          <label className="field">
            <span className="field__label">
              Tên địa điểm <span className="req">*</span>
            </span>
            <input
              className="input"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="VD: Tiệm sửa laptop Minh Tâm"
              maxLength={200}
              aria-invalid={!!errors.name}
              autoFocus={!isEdit}
            />
            {errors.name && <span className="field__error">{errors.name}</span>}
          </label>

          <div className="field">
            <span className="field__label" id="category-label">
              Danh mục <span className="req">*</span>
            </span>
            <div className="cat-picks" role="radiogroup" aria-labelledby="category-label" aria-invalid={!!errors.category_id}>
              {categories.map((c) => (
                <label key={c.id} className="chip chip--cat cat-pick" style={{ '--cat': c.color }}>
                  <input
                    type="radio"
                    name="category"
                    className="sr-only"
                    value={c.id}
                    checked={form.category_id === String(c.id)}
                    onChange={(e) => set('category_id', e.target.value)}
                  />
                  <span aria-hidden="true">{c.icon}</span> {c.name}
                </label>
              ))}
            </div>
            {errors.category_id && <span className="field__error">{errors.category_id}</span>}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="tag-input">
              Tag
            </label>
            <TagInput id="tag-input" value={form.tags} onChange={(v) => set('tags', v)} suggestions={tags} />
          </div>

          <div className="form__section-title">Vị trí</div>

          <div className="field">
            <span className="field__label">
              Chọn trên bản đồ {geoBusy && <span className="field__busy"><span className="spinner spinner--sm" /> đang tra địa chỉ…</span>}
            </span>
            <LocationPicker
              value={form.location}
              onChange={onLocation}
              onPlaceDetails={onPlaceDetails}
              defaultCenter={provinceCenter}
              disabled={saving}
            />
          </div>

          <label className="field">
            <span className="field__label">Địa chỉ</span>
            <textarea
              className="input textarea textarea--short"
              rows={2}
              value={form.address}
              onChange={(e) => set('address', e.target.value)}
              placeholder="Số nhà, đường, phường/xã…"
            />
          </label>

          <label className="field">
            <span className="field__label">Tỉnh/thành</span>
            <select className="select" value={form.province_code} onChange={(e) => set('province_code', e.target.value)}>
              <option value="">— Không chọn —</option>
              {provinces.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <div className="form__section-title">Liên hệ & thông tin</div>

          <div className="form__grid">
            <label className="field">
              <span className="field__label">Điện thoại</span>
              <input
                className="input"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                value={form.phone}
                onChange={(e) => set('phone', e.target.value)}
                placeholder="0901 234 567"
              />
            </label>
            <label className="field">
              <span className="field__label">Website / Facebook</span>
              <input
                className="input"
                type="url"
                inputMode="url"
                autoCapitalize="off"
                value={form.website}
                onChange={(e) => set('website', e.target.value)}
                placeholder="facebook.com/… hoặc https://…"
              />
            </label>
          </div>

          <label className="field">
            <span className="field__label">Giờ mở cửa</span>
            <input
              className="input"
              value={form.opening_hours}
              onChange={(e) => set('opening_hours', e.target.value)}
              placeholder="VD: 7:00–21:00, nghỉ Chủ nhật"
            />
          </label>

          <label className="field">
            <span className="field__label">Ghi chú</span>
            <textarea
              className="input textarea"
              rows={4}
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder="Món ngon, giá cả, người quen, kinh nghiệm…"
            />
          </label>

          <div className="form__section-title">Ảnh</div>
          <div className="photo-grid">
            {existingPhotos.map((ph) => (
              <div className="photo-grid__item" key={`e${ph.id}`}>
                <img src={ph.thumb_url || ph.url} alt="" loading="lazy" />
                <button
                  type="button"
                  className="photo-grid__remove"
                  onClick={() => setPhotoToDelete(ph)}
                  aria-label="Xoá ảnh"
                  disabled={!online}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
            ))}
            {newFiles.map((nf) => (
              <div className="photo-grid__item is-new" key={`n${nf.id}`}>
                <img src={nf.url} alt="" />
                <span className="photo-grid__badge">Mới</span>
                <button
                  type="button"
                  className="photo-grid__remove"
                  onClick={() => removeNewFile(nf.id)}
                  aria-label="Bỏ ảnh"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            ))}
            <button type="button" className="photo-grid__add" onClick={() => fileInput.current?.click()}>
              <Icon name="image" size={24} />
              <span>Chọn ảnh</span>
            </button>
            <button type="button" className="photo-grid__add photo-grid__add--camera" onClick={() => cameraInput.current?.click()}>
              <Icon name="camera" size={24} />
              <span>Chụp ảnh</span>
            </button>
          </div>
          <p className="form-hint">Ảnh sẽ được tải lên sau khi lưu. Thông tin GPS trong ảnh được xoá trên máy chủ.</p>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={cameraInput}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </fieldset>

        <div className="form__footer">
          {progress && (
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.value * 100)}>
              <div className="progress__label">
                {progress.label} <strong>{Math.round(progress.value * 100)}%</strong>
              </div>
              <div className="progress__track">
                <div className="progress__bar" style={{ width: `${Math.max(2, progress.value * 100)}%` }} />
              </div>
            </div>
          )}
          <div className="form__buttons">
            <button type="button" className="btn btn--ghost" onClick={cancel} disabled={saving}>
              Huỷ
            </button>
            <button type="submit" className="btn btn--primary" disabled={disabled}>
              {saving && <span className="spinner spinner--sm" />}
              {saving ? 'Đang lưu…' : newFiles.length ? `Lưu & tải ${newFiles.length} ảnh` : 'Lưu'}
            </button>
          </div>
        </div>
      </form>

      <ConfirmModal
        open={!!photoToDelete}
        title="Xoá ảnh?"
        message="Ảnh này sẽ bị xoá vĩnh viễn khỏi máy chủ."
        confirmText="Xoá ảnh"
        danger
        busy={deletingPhoto}
        onConfirm={deleteExistingPhoto}
        onCancel={() => setPhotoToDelete(null)}
      >
        {photoToDelete && <img className="confirm-thumb" src={photoToDelete.thumb_url || photoToDelete.url} alt="" />}
      </ConfirmModal>
    </div>
  );
}
