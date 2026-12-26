# CLAUDE.md — Địa điểm của tôi (vn-places)

Ngữ cảnh dự án để Claude (hoặc người khác) tiếp tục làm việc. Chủ dự án: Anh Dũng (giảng viên Vật lý/CNTT). Giao tiếp tiếng Việt, ngắn gọn, gọi là "Anh Dũng".

## Mục tiêu
Web app **một người dùng** lưu địa điểm yêu thích ở Việt Nam (điện tử, sửa chữa, ăn uống, cà phê, du lịch…). Ưu tiên: responsive tốt trên điện thoại/tablet/desktop, dùng offline (PWA), tìm nhanh.

## Quyết định đã chốt (2026-10-24)
- 1 người dùng, đăng nhập bằng mật khẩu duy nhất `APP_PASSWORD` (JWT trong cookie httpOnly, 30 ngày).
- Bản đồ Leaflet + OpenStreetMap; nút "Chỉ đường" mở Google Maps.
- Danh mục mặc định: Điện tử, Sửa chữa, Ăn uống, Cà phê, Du lịch, Khác — **người dùng thêm/sửa/xoá/sắp xếp được** (emoji + màu). Tag tự do.
- Trường: tên, danh mục, tag, địa chỉ, tỉnh/thành, toạ độ, SĐT, website/Facebook, giờ mở cửa, ghi chú, ảnh. **Không có đánh giá sao.**
- Lọc: từ khoá (không dấu), tỉnh/thành (34 đơn vị sau sáp nhập 1/7/2025), danh mục, tag, "Gần tôi" theo bán kính.
- **Chạy trên Cloudflare** (anh không có máy chủ, không muốn dùng máy tính cá nhân làm server): một Worker (Hono) phục vụ cả giao diện (Static Assets) và API; D1 cho dữ liệu, R2 cho ảnh. Bản Express/Docker trong `server/` chỉ để dự phòng.
- Ảnh: client xử lý (xoay EXIF, 1600px JPEG, xoá EXIF/GPS, thumb 400px) rồi tải lên R2; không đưa lên Git.
- Sao lưu: xuất/nhập JSON hoặc ZIP kèm ảnh (merge/replace).
- Đã cân nhắc Supabase + Vercel nhưng loại vì dự án free tự tạm dừng sau 7 ngày không dùng.
- Anh Dũng tự đẩy mã lên GitHub.

## Quyết định 2026-12-12: Google Maps
- Bản đồ dùng **Google Maps JavaScript API + Places autocomplete** (lý do: anh thấy bản đồ OSM xấu, mạng của anh không vào được tile.openstreetmap.org).
- Khoá là secret Worker `GOOGLE_MAPS_API_KEY` (Express: biến môi trường cùng tên), client lấy qua `GET /api/config` (cần đăng nhập) → `{ google_maps_key }`. Khoá trình duyệt, giới hạn theo HTTP referrer.
- Không có khoá → fallback bản đồ Leaflet/OSM qua proxy `/tiles` của Worker.
- CSP (client/public/_headers, worker secureHeaders, server helmet) đã thêm các nguồn Google theo hướng dẫn CSP của Google Maps (`'unsafe-eval'`, `blob:`, `*.googleapis.com`, `*.gstatic.com`, `*.google.com`…).
- GitHub Actions: secret tuỳ chọn `GOOGLE_MAPS_API_KEY` → `wrangler secret put` nếu có.

## Giao diện (chỉnh lại 2026-12-26)
- Màu thao tác `--brand` là xanh biển tên phố; **đỏ chỉ dành cho logo, ghim chọn vị trí và thao tác xoá** để không nhầm Lưu với Xoá.
- Phông Be Vietnam Pro tự phục vụ trong `client/src/fonts/` (chạy được khi offline).
- Điện thoại: không có thanh trên; nút Thêm nằm giữa thanh dưới; trang bản đồ có ô tìm kiếm và bộ lọc nổi (cùng `ListPage`, chỉ khác CSS `.app--map`).
- Chi tiết: mỗi thông tin chỉ hiện một lần; ghi chú nằm ngay dưới nút thao tác; nút không dùng được thì ẩn.

## Kiến trúc
```
vn-places/
├── API.md                 # Hợp đồng API — nguồn sự thật giữa server và client
├── shared/provinces.json  # 34 tỉnh/thành: code, name, type, lat, lng
├── worker/                # ★ BẢN CHÍNH: Cloudflare Worker — Hono 4, D1 (binding DB), R2 (binding PHOTOS), fflate; xem worker/NOTES.md
│   ├── wrangler.jsonc     # assets ../client/dist (SPA), run_worker_first /api/* /uploads/*; database_id cần thay
│   ├── migrations/        # schema D1 + seed danh mục + bảng login_attempts
│   ├── src/               # app.js, routes/ (auth, categories, places, backup, misc, uploads), lib/
│   └── test/              # vitest + @cloudflare/vitest-pool-workers
├── server/                # (dự phòng) Node 22, Express 5, better-sqlite3, sharp, multer (CommonJS)
│   ├── src/index.js       # entry; thoát nếu thiếu APP_PASSWORD
│   ├── src/app.js         # createApp(opts) — dùng được trong test (DATA_DIR tạm, fetch giả)
│   ├── src/config.js      # dotenv (server/.env rồi .env gốc), DATA_DIR, JWT_SECRET tự sinh → data/.jwt_secret
│   ├── src/db.js          # migration bằng PRAGMA user_version, WAL, seed danh mục, hàm SQL unaccent()/haversine()
│   ├── src/routes/        # auth, categories, places (+photos), backup, misc (provinces, tags, geocode)
│   ├── src/lib/           # text (bỏ dấu, đ→d), geo, auth, nominatim (cache + giới hạn 1 req/s), images, places
│   └── test/              # node:test + supertest (27 test)
├── client/                # React 18 + Vite 5, react-router 6, react-leaflet 4, markercluster, vite-plugin-pwa
│   ├── src/api/client.js  # fetch wrapper; 401 → /login (trừ /auth/login, /auth/me)
│   ├── src/context/       # AppContext (auth, online, categories/provinces/tags), Toast
│   ├── src/pages/         # List, PlaceDetail, PlaceForm, Categories, Settings, Login
│   ├── src/components/    # MainLayout, PlacesMap, Filters, PlaceCard, LocationPicker, TagInput, Lightbox, Modal…
│   ├── src/styles.css     # 1 file CSS, biến màu, sáng/tối, breakpoint mobile/tablet/desktop
│   └── scripts/gen-icons.mjs  # sinh icon PWA (npm run icons)
├── Dockerfile, docker-compose.yml, .env.example
└── data/                  # (gitignore) app.db + uploads/
```

Luồng Cloudflare: Static Assets trả trang tĩnh trực tiếp; chỉ /api/* và /uploads/* chạy Worker. Secrets APP_PASSWORD, JWT_SECRET đặt bằng `wrangler secret put`.
Luồng Express (dự phòng): production → Express phục vụ `/api`, `/uploads` (cần đăng nhập) và `client/dist` (SPA fallback). Dev → Vite :5173 proxy `/api`, `/uploads` sang :3000 (đổi bằng `API_TARGET`).

## Chi tiết quan trọng
- Tìm kiếm: cột `places.search_text` = chữ thường bỏ dấu của tên+địa chỉ+ghi chú+tag+SĐT; `q` tách từ, mọi từ phải khớp.
- PUT là cập nhật một phần; gửi `tags` thì thay toàn bộ danh sách tag. Chuỗi rỗng lưu thành `null`.
- Xoá danh mục còn địa điểm → 409 kèm `place_count`; client hỏi chuyển sang danh mục khác (`?moveTo=`).
- Ảnh: `client/src/utils/image.js` `prepareImage()` → upload multipart `photos`, `thumbs`, `width`, `height` cùng thứ tự. Worker lưu nguyên vào R2 (chỉ JPEG/PNG/WebP, kiểm magic bytes). Express bỏ qua `thumbs` và tự xử lý bằng sharp.
- Giới hạn Cloudflare Free: 10ms CPU/request (xuất/nhập ZIP nhiều ảnh có thể vượt), body ≤100MB, ~1000 lệnh gọi binding/request.
- Geocode qua Nominatim (User-Agent `vn-places-personal/1.0`). Nếu cần proxy: `NODE_USE_ENV_PROXY=1`.
- Service worker: NetworkFirst cho GET `/api/(places|categories|provinces|tags)`, CacheFirst `/uploads`, SWR cho tile OSM (≤800).
- UI không dùng `window.alert/confirm`; mọi xác nhận là modal trong app.

## Lệnh
```bash
cd worker && npm test                      # test bản Cloudflare
cd worker && npm run dev                   # cần worker/.dev.vars; http://localhost:8787
cd worker && npm run deploy                # sau khi làm các bước trong README
cd server && npm install && npm run dev     # cần APP_PASSWORD trong .env
cd server && npm test
cd client && npm install && npm run dev     # http://localhost:5173
cd client && npm run build
docker compose up -d --build                # http://localhost:3000
```

## Trạng thái
- 2026-10-24: hoàn thành bản đầu. Backend 27/27 test pass; đã chạy thử tích hợp production (đăng nhập, thêm, tìm "pho", gần tôi, SPA, giao diện 375px/1366px).
- Chưa kiểm chứng: `docker build` (môi trường tạo mã không có Docker), tile OSM và Nominatim thật (bị chặn mạng trong môi trường tạo mã).

- 2026-10-24 (sau): chuyển sang Cloudflare. Worker 37/37 test pass, `wrangler deploy --dry-run` OK, chạy thử `wrangler dev` + trình duyệt: đăng nhập, thêm địa điểm, tải ảnh (ra 1600×1067 + thumb) OK. Chưa deploy thật (anh tự tạo tài khoản Cloudflare và chạy theo README).
- 2026-12-12: thêm `GET /api/config` (khoá Google Maps), CSP cho Google Maps, secret tuỳ chọn trong workflow. Worker 44/44, server 31/31 test pass.

## Ý tưởng tiếp theo
Nhập địa điểm từ link Google Maps; chia sẻ một địa điểm; đồng bộ sao lưu tự động lên Google Drive/S3.

## Quyết định 2026-12-12 (sau): bản đồ vector MapLibre
- Google Cloud báo "Maps Platform unavailable in this region" cho tài khoản thanh toán của anh → không có Google key. Anh chọn bản đồ vector miễn phí.
- Thứ tự bản đồ trong wrapper (`PlacesMap`, `LocationPicker`, `MiniMap`): Google (nếu có key) > **MapLibre GL + OpenFreeMap "liberty"** > Leaflet raster.
- Mọi request bản đồ vector đi qua proxy cùng origin `/ofm/*` → `tiles.openfreemap.org` (worker/src/routes/ofm.js, server/src/lib/ofm.js), JSON được viết lại URL về `/ofm`. Raster fallback qua `/tiles/*`. Cả hai cần đăng nhập.
- maplibre-gl tải lazy (chunk riêng). Nhãn ưu tiên `name:vi`.
