# Hợp đồng API (backend ⇄ frontend)

Base: `/api`. JSON. Auth bằng cookie httpOnly `token` (JWT, 30 ngày). Mọi route trừ `/api/auth/login`, `/api/auth/me`, `/api/health` yêu cầu đăng nhập (401 nếu chưa).
Lỗi: `{ "error": "thông điệp tiếng Việt" }` kèm status 400/401/404/413/500.

## Auth (1 người dùng; mật khẩu lấy từ biến môi trường APP_PASSWORD)
- `POST /api/auth/login` body `{ password }` → 200 `{ ok: true }` + set cookie; 401 sai mật khẩu. Giới hạn 10 lần/15 phút/IP.
- `POST /api/auth/logout` → `{ ok: true }`
- `GET /api/auth/me` → `{ authenticated: boolean }`

## Tỉnh/thành
- `GET /api/provinces` → mảng từ `shared/provinces.json`: `{ code, name, type, lat, lng }` (34 đơn vị sau sáp nhập 2025).

## Danh mục (sửa được)
Category: `{ id, name, icon, color, sort_order, place_count }` — `icon` là emoji, `color` là hex `#rrggbb`.
- `GET /api/categories` → Category[] (sắp theo sort_order)
- `POST /api/categories` body `{ name, icon?, color? }` → Category (409 nếu trùng tên)
- `PUT /api/categories/:id` body `{ name?, icon?, color?, sort_order? }` → Category
- `PUT /api/categories/reorder` body `{ ids: number[] }` → `{ ok: true }`
- `DELETE /api/categories/:id?moveTo=<id>` → `{ ok: true }`. Nếu còn địa điểm và không có moveTo → 409 `{ error, place_count }`.
Mặc định seed: 📱 Điện tử, 🔧 Sửa chữa, 🍜 Ăn uống, ☕ Cà phê, 🏖️ Du lịch, 📍 Khác.

## Tag
- `GET /api/tags` → `[{ name, count }]`

## Địa điểm
Place:
```
{ id, name, category_id, category: {id,name,icon,color}, tags: string[],
  address, province_code, lat, lng, phone, website, opening_hours, notes,
  photos: [{ id, url, thumb_url, width, height }],
  created_at, updated_at }   // thời gian ISO string
```
`lat/lng` có thể null. `website` dùng chung cho web/Facebook.
- `GET /api/places?q=&category_id=&province_code=&tag=&near=lat,lng&radius_km=&sort=updated|name|distance&limit=&offset=`
  → `{ items: Place[], total }`. `q` tìm không dấu (bỏ dấu tiếng Việt, không phân biệt hoa thường) trên name, address, notes, tags, phone. Khi có `near`, mỗi item có thêm `distance_km`, và `radius_km` (mặc định 10) lọc theo khoảng cách; sort mặc định = distance.
- `GET /api/places/:id` → Place
- `POST /api/places` body (JSON, không có photos) → Place. Bắt buộc: `name`, `category_id`.
- `PUT /api/places/:id` → Place
- `DELETE /api/places/:id` → `{ ok: true }` (xoá luôn file ảnh)

## Ảnh
- `POST /api/places/:id/photos` multipart, field `photos` (tối đa 6 file/lần, mỗi file ≤ 15MB, jpg/png/webp/heic) → Place. Server dùng sharp: xoay theo EXIF, resize cạnh dài 1600px WebP q80 + thumb 400px, xoá metadata EXIF (GPS).
- `DELETE /api/photos/:photoId` → Place
- File phục vụ tại `/uploads/<file>` (cần đăng nhập). Lưu ở `DATA_DIR/uploads`.

## Backup
- `GET /api/export` → tải file JSON `{ version:1, exported_at, categories, places }` (không kèm ảnh nhị phân).
- `GET /api/export?include_photos=1` → tải file .zip gồm `data.json` + thư mục `uploads/`.
- `POST /api/import` multipart field `file` (.json hoặc .zip), query `mode=merge|replace` → `{ ok, categories, places, photos }`.

## Tiện ích
- `GET /api/health` → `{ ok: true }`
- `GET /api/config` (cần đăng nhập, `Cache-Control: no-store`) → `{ google_maps_key: string|null }`. Khoá trình duyệt Google Maps lấy từ secret `GOOGLE_MAPS_API_KEY` (Worker) hoặc biến môi trường cùng tên (Express). `null` → client dùng bản đồ OSM qua `/tiles`.
- `GET /api/geocode/reverse?lat=&lng=` → `{ address, province_code|null }` (proxy Nominatim, có User-Agent, cache trong bộ nhớ). Dùng để tự điền địa chỉ khi bấm trên bản đồ.
- `GET /api/geocode/search?q=` → `[{ display_name, lat, lng }]` (proxy Nominatim, countrycodes=vn, tối đa 5).
