# vn-places trên Cloudflare Workers — ghi chú

Bản port của `server/` (Express) sang **một Worker** duy nhất, chạy hoàn toàn serverless:

| Thành phần | Express (`server/`) | Worker (`worker/`) |
|---|---|---|
| HTTP | Express 5 | Hono 4 |
| Dữ liệu | better-sqlite3 (`data/app.db`) | D1 (binding `DB`), schema trong `migrations/` |
| Ảnh | đĩa `data/uploads` + sharp | R2 (binding `PHOTOS`), lưu nguyên file client gửi |
| Giao diện | `express.static(client/dist)` + SPA fallback | Static Assets (`../client/dist`, `not_found_handling = "single-page-application"`) |
| Zip | archiver / adm-zip | fflate (stream khi xuất) |
| JWT | jsonwebtoken | `hono/jwt` (HS256, Web Crypto) |
| Rate limit đăng nhập | express-rate-limit (bộ nhớ) | bảng D1 `login_attempts` |
| Cache geocode | LRU trong bộ nhớ | LRU theo isolate + Cache API (`caches.default`) |

Worker chỉ chạy trước cho `/api/*` và `/uploads/*` (`run_worker_first`); mọi đường dẫn khác đi thẳng vào Static Assets nên không tốn lượt gọi Worker.

## Lệnh

```bash
cd worker
npm install                 # .npmrc bật legacy-peer-deps (vitest 4 làm npm 10 lỗi peer deps)
npm test                    # vitest + @cloudflare/vitest-pool-workers (D1/R2 trong miniflare, có chạy migrations)
npm run db:migrate:local    # tạo D1 cục bộ cho wrangler dev
cp .dev.vars.example .dev.vars   # APP_PASSWORD, JWT_SECRET khi chạy cục bộ
npm run dev                 # build client rồi wrangler dev → http://localhost:8787
npm run deploy:dry          # wrangler deploy --dry-run
```

Khi phát triển giao diện bằng Vite (hot reload): chạy `npm run dev` ở `worker/`, rồi
`API_TARGET=http://localhost:8787 npm run dev` ở `client/` (proxy `/api`, `/uploads` sẵn có trong vite.config.js).

## Triển khai lần đầu

```bash
cd worker
npx wrangler login
npx wrangler d1 create vn-places            # chép database_id vào wrangler.jsonc
npx wrangler r2 bucket create vn-places-photos
npm run db:migrate:remote
npx wrangler secret put APP_PASSWORD
npx wrangler secret put JWT_SECRET          # vd: openssl rand -hex 48
npm run deploy
```

Thiếu `APP_PASSWORD`/`JWT_SECRET` thì các route cần xác thực trả 500 kèm thông điệp hướng dẫn (Express thì không khởi động).
Express tự sinh JWT secret nếu thiếu; Worker không có ổ đĩa nên bắt buộc đặt secret.

Chuyển dữ liệu từ bản Express: trên bản cũ, Cài đặt → Xuất ZIP (kèm ảnh); trên bản Worker, Nhập → chế độ *replace*.
Ảnh WebP và thumbnail cũ được giữ nguyên (miễn là file ≤ 100MB, xem phần giới hạn).

## Những chỗ khác hợp đồng API.md (có chủ đích)

Route, status, dạng JSON và cách diễn giải tham số giữ nguyên như Express. Khác biệt:

1. **Ảnh không được xử lý ở server** (Workers không có sharp):
   - Lưu nguyên byte client gửi. Không xoay theo EXIF, không resize, không đổi sang WebP, **không xoá EXIF/GPS** → client phải làm (xem dưới).
   - Chỉ nhận JPEG/PNG/WebP, kiểm tra bằng magic bytes (không tin `Content-Type`). **HEIC → 400.**
   - Tên file theo định dạng thật: `/uploads/<uuid>.jpg|png|webp`; thumbnail `/uploads/<uuid>_thumb.<ext>`.
   - Không gửi thumbnail thì `thumb_url === url`.
   - `width`/`height`: lấy từ trường form do client gửi; nếu không có thì đọc từ header ảnh (JPEG có tính EXIF orientation 5–8, PNG, WebP VP8/VP8L/VP8X).
   - Giới hạn giữ nguyên: tối đa 6 ảnh mỗi lần (400), mỗi file ≤ 15MB (413). Cả request ≤ 100MB (giới hạn của Workers).
2. **Cookie**: `Secure` khi request là https (Express: chỉ khi production + https). Đăng xuất dùng `Max-Age=0`.
3. **Rate limit đăng nhập**: 10 lần *sai* / 15 phút / IP (`CF-Connecting-IP`), lần đúng không bị tính, giống Express. Không gửi header `RateLimit-*`.
4. **Tìm kiếm `q`**: tối đa 30 từ khác nhau (D1 giới hạn 100 tham số mỗi câu lệnh). Các bộ lọc dạng danh sách (`category_id`, nạp ảnh/tag theo id) dùng `json_each(?)` nên không bị giới hạn này.
5. **`near`**: lọc thô bằng bounding box trong SQL, rồi tính haversine chính xác trong JS. `sort=name` và `near` được sắp xếp/phân trang trong JS (bỏ dấu giống `unaccent()` cũ). Kết quả giống hệt Express.
6. **Geocode**: Cache API (`caches.default`) **không hoạt động trên `*.workers.dev`** (chỉ chạy trên custom domain); khi đó chỉ còn cache trong bộ nhớ của từng isolate. Giới hạn 1 request/giây tới Nominatim cũng chỉ áp dụng trong một isolate, không toàn cục — với một người dùng là đủ.
7. **`/uploads/<key>`**: stream từ R2, cần đăng nhập, có `ETag`/`Last-Modified` và trả 304 cho `If-None-Match`; `Cache-Control: private, max-age=31536000, immutable` (Express để `public`).
8. **Sao lưu / nhập**:
   - File nhập tối đa 100MB (Express: 2GB), vì Workers không nhận body lớn hơn.
   - Zip không có thumbnail cho một ảnh → `thumb_file = file` (Express tự tạo thumb bằng sharp).
   - Ảnh của địa điểm bị bỏ qua vì trùng (merge) không được tải lên R2 rồi xoá như bản cũ — kết quả và số đếm như nhau.
   - Ghi DB một lần, nguyên tử, bằng `db.batch()` (dữ liệu chèn theo lô qua `json_each`, id được cấp trước trong JS).
9. **Header bảo mật** (`hono/secure-headers`, cùng CSP với helmet) chỉ có trên response do Worker trả (API, ảnh).
   File tĩnh do Static Assets phục vụ trực tiếp, nên muốn có CSP cho `index.html` thì thêm `client/public/_headers` (xem dưới).

## Giới hạn của Cloudflare cần biết

- **CPU**: gói Free cho 10ms CPU mỗi request. API bình thường đủ dùng (chờ I/O không tính CPU). **Xuất/nhập ZIP** tính CRC và giải nén trong JS
  nên có thể vượt 10ms khi có nhiều ảnh → dùng gói Workers Paid (mặc định 30s CPU) nếu sao lưu lớn, hoặc xuất JSON không kèm ảnh.
- **Lượt gọi binding mỗi request** (D1/R2, khoảng 1000): xuất/nhập ZIP đọc/ghi một object R2 cho mỗi ảnh/thumbnail, nên khoảng ~900 file mỗi lần là trần.
- **Bộ nhớ 128MB**: xuất ZIP được stream (mỗi lần giữ một ảnh); nhập ZIP thì giữ cả file trong bộ nhớ (≤ 100MB) — đủ cho quy mô cá nhân.
- D1 không có giao dịch tương tác; mọi thao tác ghi nhiều câu lệnh (xoá danh mục + `moveTo`, tag, sắp xếp, xoá địa điểm, nhập replace) đều dùng `db.batch()` (nguyên tử).

## Client cần sửa gì

API giữ nguyên nên client chạy được ngay, **nhưng** để ảnh không bị lộ GPS, được xoay đúng chiều và có thumbnail, hãy sửa luồng tải ảnh:

1. **`client/src/utils/image.js`** — luôn vẽ lại qua canvas, không trả về file gốc nữa:
   - Bỏ đoạn tắt `longEdge <= MAX_EDGE && file.size < MIN_BYTES_TO_PROCESS → return file` và bỏ `blob.size >= file.size → return file`.
     Vẽ lại canvas mới xoá được EXIF (GPS) và áp dụng chiều xoay (`imageOrientation: 'from-image'`).
   - Thử decode **mọi** `image/*` (kể cả HEIC: Safari decode được bằng `createImageBitmap`), xuất JPEG. Không decode được thì báo lỗi
     "Định dạng ảnh không hỗ trợ" thay vì gửi file gốc (server sẽ trả 400).
   - Trả về thêm thumbnail (cạnh dài 400px) và kích thước.

   ```js
   const MAX_EDGE = 1600;   // hoặc giữ 2048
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
   ```

2. **`client/src/api/client.js` → `uploadPhotos`** — gửi kèm thumbnail và kích thước, **cùng thứ tự** với `photos`:

   ```js
   uploadPhotos: (placeId, items, onProgress) => {
     // items: [{ file, thumb, width, height }] từ prepareImage()
     const form = new FormData();
     items.forEach((it) => {
       form.append('photos', it.file, it.file.name);
       form.append('thumbs', it.thumb, it.thumb.name);
       form.append('width', String(it.width));
       form.append('height', String(it.height));
     });
     return uploadWithProgress(`/places/${placeId}/photos`, form, onProgress);
   },
   ```

   Quy ước của server: `thumbs[i]` là thumbnail của `photos[i]`, `width[i]`/`height[i]` là kích thước của `photos[i]`.
   Nếu gửi thumbnail thì gửi đủ cho mọi ảnh trong lần tải đó (hoặc không gửi cái nào). Thiếu thumbnail → `thumb_url = url`;
   thiếu width/height → server tự đọc từ header ảnh. Tối đa 6 ảnh/lần, mỗi file ≤ 15MB.

3. **`client/src/pages/PlaceFormPage.jsx` → `uploadAll`** (khoảng dòng 173–198):
   - thay `const f = await downscaleImage(nf.file)` bằng
     `let item; try { item = await prepareImage(nf.file); } catch { toast.error(\`Không đọc được ảnh “${nf.file.name}”, đã bỏ qua\`); continue; }`,
     kiểm tra `item.file.size > MAX_FILE`, rồi `prepared.push({ nf, item })`;
   - tính tiến độ theo `x.item.file.size + x.item.thumb.size`;
   - gọi `api.uploadPhotos(placeId, batch.map((x) => x.item), …)`. `BATCH = 6` giữ nguyên.
   - Bộ lọc chọn file ở dòng 134 vẫn nhận HEIC được (Safari sẽ chuyển sang JPEG; trình duyệt khác báo lỗi ở bước trên).

4. *(Tuỳ chọn)* **`client/public/_headers`** để Static Assets gửi header bảo mật cho trang tĩnh (Vite sẽ chép vào `dist/`):

   ```
   /*
     X-Content-Type-Options: nosniff
     Referrer-Policy: no-referrer
     X-Frame-Options: SAMEORIGIN
     Content-Security-Policy: default-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; script-src 'self'; connect-src 'self'; font-src 'self' data:; worker-src 'self' blob:
   ```

Các phần khác (service worker NetworkFirst/CacheFirst, `/uploads/...` URL, đăng nhập bằng cookie, xuất/nhập) không phải đổi.

## Ghi chú cho người bảo trì

- `@cloudflare/vitest-pool-workers` đã đổi tên thành `@cloudflare/vitest-plugin` (bản 0.23.0 vẫn chạy, chỉ in cảnh báo).
  Khi cần, chuyển bằng `npx @cloudflare/codemods vitest:pool-workers-to-vitest-plugin`.
- Test dùng `reset()` + `applyD1Migrations` trong `test/apply-migrations.js` cho mỗi file test, chạy tuần tự (`fileParallelism: false`).
- Test geocode dùng `createApp({ fetchImpl, geocodeCache })` để giả lập Nominatim và Cache API, không gọi mạng.
- `shared/provinces.json` được import thẳng vào bundle.
