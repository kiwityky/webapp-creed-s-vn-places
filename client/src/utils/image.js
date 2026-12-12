// Chuẩn bị ảnh phía client trước khi tải lên: xoay theo EXIF, thu nhỏ, xuất JPEG
// (vẽ lại qua canvas nên EXIF/GPS bị xoá) và tạo thumbnail 400px.
const MAX_EDGE = 1600;
const THUMB_EDGE = 400;

function render(bitmap, maxEdge, quality) {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  return new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res({ blob: b, w, h }) : rej(new Error('encode'))), 'image/jpeg', quality)
  );
}

// → { file, thumb, width, height }; throw nếu trình duyệt không đọc được ảnh
export async function prepareImage(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const main = await render(bitmap, MAX_EDGE, 0.85);
    const thumb = await render(bitmap, THUMB_EDGE, 0.75);
    const base = file.name.replace(/\.[^.]+$/, '') || 'photo';
    return {
      file: new File([main.blob], `${base}.jpg`, { type: 'image/jpeg' }),
      thumb: new File([thumb.blob], `${base}_thumb.jpg`, { type: 'image/jpeg' }),
      width: main.w,
      height: main.h,
    };
  } finally {
    bitmap.close?.();
  }
}
