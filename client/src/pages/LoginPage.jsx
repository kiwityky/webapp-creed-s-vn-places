import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApp } from '../context/AppContext.jsx';
import Icon from '../components/Icon.jsx';

export default function LoginPage() {
  const { authed, setAuthed, online } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const from = location.state?.from && location.state.from !== '/login' ? location.state.from : '/';
  if (authed) return <Navigate to={from} replace />;

  const submit = async (e) => {
    e.preventDefault();
    if (!password) {
      setError('Vui lòng nhập mật khẩu');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.login(password);
      setAuthed(true);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err.status === 401 ? err.message || 'Mật khẩu không đúng' : err.message);
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <header className="login__head">
        <img src="/pwa-192x192.png" alt="" className="login__logo" width="72" height="72" />
        <h1 className="login__title">Địa điểm của tôi</h1>
        <p className="login__subtitle">Sổ tay cửa hàng, quán ăn, điểm du lịch khắp Việt Nam</p>
      </header>
      <form className="login__card" onSubmit={submit} noValidate>
        <label className="field">
          <span className="field__label">Mật khẩu</span>
          <div className="input-group">
            <input
              type={show ? 'text' : 'password'}
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
              aria-invalid={!!error}
              enterKeyHint="go"
            />
            <button
              type="button"
              className="icon-btn"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            >
              <Icon name={show ? 'eyeOff' : 'eye'} />
            </button>
          </div>
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!online && <p className="form-hint">Đang offline — cần kết nối mạng để đăng nhập.</p>}
        <button type="submit" className="btn btn--primary btn--block btn--lg" disabled={busy || !online}>
          {busy && <span className="spinner spinner--sm" />}
          Đăng nhập
        </button>
      </form>
    </div>
  );
}
