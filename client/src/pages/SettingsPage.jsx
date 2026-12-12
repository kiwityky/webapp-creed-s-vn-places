import { useRef, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApp } from '../context/AppContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import Icon from '../components/Icon.jsx';
import { ConfirmModal } from '../components/Modal.jsx';
import { PageHeader } from '../components/Common.jsx';

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

export default function SettingsPage() {
  const { online, logout, categories } = useApp();
  const { reload } = useOutletContext();
  const total = categories.reduce((sum, c) => sum + (Number(c.place_count) || 0), 0);
  const toast = useToast();
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const [exporting, setExporting] = useState('');
  const [file, setFile] = useState(null);
  const [mode, setMode] = useState('merge');
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [result, setResult] = useState(null);

  const doExport = async (kind) => {
    setExporting(kind);
    try {
      const name = kind === 'zip' ? await api.exportZip() : await api.exportJson();
      toast.success(`Đã tải xuống ${name}`);
    } catch (e) {
      toast.error(e);
    } finally {
      setExporting('');
    }
  };

  const runImport = async () => {
    if (!file) return;
    setConfirmReplace(false);
    setImporting(true);
    setProgress(0);
    setResult(null);
    try {
      const r = await api.importFile(file, mode, setProgress);
      setResult(r);
      toast.success('Nhập dữ liệu thành công');
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setImporting(false);
    }
  };

  const startImport = () => {
    if (!file) {
      toast.error('Hãy chọn tệp sao lưu (.json hoặc .zip)');
      return;
    }
    if (mode === 'replace') setConfirmReplace(true);
    else runImport();
  };

  const doLogout = async () => {
    setConfirmLogout(false);
    try {
      await logout();
    } catch {
      /* vẫn đăng xuất phía client */
    }
    navigate('/login', { replace: true });
  };

  return (
    <div className="page">
      <PageHeader title="Cài đặt & sao lưu" />

      <section className="card">
        <h2 className="card__title">
          <Icon name="download" size={20} /> Xuất dữ liệu
        </h2>
        <p className="card__text">
          Hiện có {total} địa điểm, {categories.length} danh mục. Nên sao lưu định kỳ và lưu tệp ở nơi an toàn.
        </p>
        <div className="btn-row">
          <button type="button" className="btn btn--secondary" onClick={() => doExport('json')} disabled={!!exporting || !online}>
            {exporting === 'json' ? <span className="spinner spinner--sm" /> : <Icon name="download" size={18} />}
            Xuất JSON
          </button>
          <button type="button" className="btn btn--secondary" onClick={() => doExport('zip')} disabled={!!exporting || !online}>
            {exporting === 'zip' ? <span className="spinner spinner--sm" /> : <Icon name="image" size={18} />}
            Xuất ZIP kèm ảnh
          </button>
        </div>
        <p className="form-hint">JSON chỉ chứa dữ liệu (nhẹ). ZIP chứa cả ảnh (có thể nặng).</p>
      </section>

      <section className="card">
        <h2 className="card__title">
          <Icon name="upload" size={20} /> Nhập dữ liệu
        </h2>
        <label className="file-drop">
          <input
            ref={fileRef}
            type="file"
            accept=".json,.zip,application/json,application/zip"
            onChange={(e) => {
              setFile(e.target.files?.[0] || null);
              setResult(null);
            }}
            disabled={importing}
          />
          <Icon name="upload" size={22} />
          <span>{file ? `${file.name} (${formatSize(file.size)})` : 'Chọn tệp .json hoặc .zip'}</span>
        </label>

        <div className="radio-group" role="radiogroup" aria-label="Chế độ nhập">
          <label className={`radio-card${mode === 'merge' ? ' is-active' : ''}`}>
            <input type="radio" name="mode" value="merge" checked={mode === 'merge'} onChange={() => setMode('merge')} />
            <span>
              <strong>Gộp</strong>
              <small>Thêm vào dữ liệu hiện có</small>
            </span>
          </label>
          <label className={`radio-card radio-card--danger${mode === 'replace' ? ' is-active' : ''}`}>
            <input type="radio" name="mode" value="replace" checked={mode === 'replace'} onChange={() => setMode('replace')} />
            <span>
              <strong>Thay thế</strong>
              <small>Xoá hết dữ liệu hiện tại rồi nhập</small>
            </span>
          </label>
        </div>

        {importing && (
          <div className="progress">
            <div className="progress__label">
              {progress < 1 ? 'Đang tải tệp lên…' : 'Máy chủ đang xử lý…'} <strong>{Math.round(progress * 100)}%</strong>
            </div>
            <div className="progress__track">
              <div className="progress__bar" style={{ width: `${Math.max(2, progress * 100)}%` }} />
            </div>
          </div>
        )}

        {result && (
          <p className="result-box">
            Đã nhập: {result.categories ?? 0} danh mục, {result.places ?? 0} địa điểm, {result.photos ?? 0} ảnh.
          </p>
        )}

        <div className="btn-row">
          <button
            type="button"
            className={`btn ${mode === 'replace' ? 'btn--danger' : 'btn--primary'}`}
            onClick={startImport}
            disabled={importing || !file || !online}
          >
            {importing && <span className="spinner spinner--sm" />}
            {mode === 'replace' ? 'Thay thế dữ liệu' : 'Gộp dữ liệu'}
          </button>
        </div>
      </section>

      <section className="card">
        <h2 className="card__title">
          <Icon name="logout" size={20} /> Tài khoản
        </h2>
        <div className="btn-row">
          <button type="button" className="btn btn--danger-ghost" onClick={() => setConfirmLogout(true)}>
            <Icon name="logout" size={18} /> Đăng xuất
          </button>
        </div>
      </section>

      <p className="app-version">Địa điểm của tôi · dữ liệu bản đồ © OpenStreetMap</p>

      <ConfirmModal
        open={confirmReplace}
        title="Thay thế toàn bộ dữ liệu?"
        message={`Toàn bộ ${total} địa điểm, danh mục và ảnh hiện tại sẽ bị XOÁ và thay bằng nội dung trong “${file?.name || ''}”. Không thể hoàn tác. Nên xuất bản sao lưu trước.`}
        confirmText="Xoá & thay thế"
        danger
        onConfirm={runImport}
        onCancel={() => setConfirmReplace(false)}
      />
      <ConfirmModal
        open={confirmLogout}
        title="Đăng xuất?"
        message="Bạn sẽ cần nhập lại mật khẩu để sử dụng."
        confirmText="Đăng xuất"
        onConfirm={doLogout}
        onCancel={() => setConfirmLogout(false)}
      />
    </div>
  );
}
