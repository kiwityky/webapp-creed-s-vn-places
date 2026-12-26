// Lớp gọi API: fetch wrapper, lỗi JSON → Error với thông điệp từ trường `error`.

export const UNAUTHORIZED_EVENT = 'vnp:unauthorized';

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

const STATUS_MESSAGES = {
  400: 'Dữ liệu không hợp lệ',
  401: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại',
  404: 'Không tìm thấy',
  409: 'Dữ liệu bị trùng hoặc xung đột',
  413: 'Tệp quá lớn',
  429: 'Thao tác quá nhiều lần, vui lòng thử lại sau',
  500: 'Lỗi máy chủ',
};

// Các đường dẫn không kích hoạt chuyển hướng về trang đăng nhập khi 401
const NO_REDIRECT = ['/auth/login', '/auth/me'];

function buildUrl(path, query) {
  let url = '/api' + path;
  if (query) {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    });
    const s = params.toString();
    if (s) url += (url.includes('?') ? '&' : '?') + s;
  }
  return url;
}

function notifyUnauthorized(path) {
  if (!NO_REDIRECT.some((p) => path.startsWith(p))) {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
  }
}

async function parseError(res, path) {
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* không phải JSON */
  }
  if (res.status === 401) notifyUnauthorized(path);
  const msg = (data && data.error) || STATUS_MESSAGES[res.status] || `Lỗi (${res.status})`;
  return new ApiError(msg, res.status, data);
}

function networkError(err) {
  if (err && err.name === 'AbortError') return err;
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const e = new ApiError(
    offline ? 'Đang offline — không thể kết nối máy chủ' : 'Không kết nối được máy chủ',
    0,
    null
  );
  e.network = true;
  return e;
}

export async function request(method, path, { body, query, signal, form } = {}) {
  const opts = { method, credentials: 'same-origin', headers: { Accept: 'application/json' }, signal };
  if (form) {
    opts.body = form;
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(buildUrl(path, query), opts);
  } catch (err) {
    throw networkError(err);
  }
  if (!res.ok) throw await parseError(res, path);
  if (res.status === 204) return null;
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

// Tải tệp (blob) kèm tên tệp từ Content-Disposition
async function download(path, query, fallbackName) {
  let res;
  try {
    res = await fetch(buildUrl(path, query), { credentials: 'same-origin' });
  } catch (err) {
    throw networkError(err);
  }
  if (!res.ok) throw await parseError(res, path);
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  let name = fallbackName;
  const m = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd);
  if (m) {
    try {
      name = decodeURIComponent(m[1] || m[2]);
    } catch {
      name = m[1] || m[2];
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return name;
}

// Upload multipart có tiến trình (XHR vì fetch chưa hỗ trợ upload progress)
function uploadWithProgress(path, form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', buildUrl(path));
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* bỏ qua */
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        if (xhr.status === 401) notifyUnauthorized(path);
        reject(
          new ApiError(
            (data && data.error) || STATUS_MESSAGES[xhr.status] || `Lỗi (${xhr.status})`,
            xhr.status,
            data
          )
        );
      }
    };
    xhr.onerror = () => reject(networkError(new Error('network')));
    xhr.send(form);
  });
}

const get = (path, query, signal) => request('GET', path, { query, signal });

export const api = {
  // Auth
  me: () => get('/auth/me'),
  login: (password) => request('POST', '/auth/login', { body: { password } }),
  logout: () => request('POST', '/auth/logout'),

  // Dữ liệu tham chiếu
  provinces: () => get('/provinces'),
  tags: () => get('/tags'),
  config: () => get('/config'),

  // Danh mục
  categories: () => get('/categories'),
  createCategory: (data) => request('POST', '/categories', { body: data }),
  updateCategory: (id, data) => request('PUT', `/categories/${id}`, { body: data }),
  reorderCategories: (ids) => request('PUT', '/categories/reorder', { body: { ids } }),
  deleteCategory: (id, moveTo) =>
    request('DELETE', `/categories/${id}`, { query: { moveTo } }),

  // Địa điểm
  places: (query, signal) => get('/places', query, signal),
  place: (id, signal) => get(`/places/${id}`, undefined, signal),
  createPlace: (data) => request('POST', '/places', { body: data }),
  updatePlace: (id, data) => request('PUT', `/places/${id}`, { body: data }),
  deletePlace: (id) => request('DELETE', `/places/${id}`),

  // Ảnh
  // items: [{ file, thumb, width, height }] từ prepareImage(); thumbs[i] ứng với photos[i]
  uploadPhotos: (placeId, items, onProgress) => {
    const form = new FormData();
    items.forEach((it) => {
      form.append('photos', it.file, it.file.name);
      form.append('thumbs', it.thumb, it.thumb.name);
      form.append('width', String(it.width));
      form.append('height', String(it.height));
    });
    return uploadWithProgress(`/places/${placeId}/photos`, form, onProgress);
  },
  deletePhoto: (photoId) => request('DELETE', `/photos/${photoId}`),

  // Sao lưu
  exportJson: () => download('/export', undefined, 'dia-diem-backup.json'),
  exportZip: () => download('/export', { include_photos: 1 }, 'dia-diem-backup.zip'),
  importFile: (file, mode, onProgress) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return uploadWithProgress(`/import?mode=${encodeURIComponent(mode)}`, form, onProgress);
  },

  // Địa lý
  reverseGeocode: (lat, lng) => get('/geocode/reverse', { lat, lng }),
  searchGeocode: (q) => get('/geocode/search', { q }),
};
