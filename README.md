# Địa điểm của tôi

Web app cá nhân lưu các địa điểm hay ho trên khắp Việt Nam: cửa hàng điện tử, tiệm sửa chữa, quán ăn, cà phê, điểm du lịch… Có bản đồ, lọc theo 34 tỉnh/thành, tìm kiếm không dấu, "Gần tôi", ảnh, sao lưu, và cài được như ứng dụng (PWA) trên điện thoại.

Chạy hoàn toàn trên **Cloudflare** (miễn phí cho dùng cá nhân), không cần máy chủ:
giao diện + API là một Worker (`worker/`), dữ liệu trong **D1** (SQLite), ảnh trong **R2**.

## Triển khai lên Cloudflare (làm một lần)

Cần: tài khoản Cloudflare (bật R2 phải khai báo thẻ, trong hạn mức miễn phí không bị trừ tiền), Node 22.

```bash
cd client && npm ci && cd ../worker && npm ci
npx wrangler login                              # mở trình duyệt để đăng nhập Cloudflare
npx wrangler d1 create vn-places                # chép "database_id" in ra vào worker/wrangler.jsonc
npx wrangler r2 bucket create vn-places-photos
npm run db:migrate:remote                       # tạo bảng trên D1
npx wrangler secret put APP_PASSWORD            # mật khẩu đăng nhập app
npx wrangler secret put JWT_SECRET              # chuỗi ngẫu nhiên dài, vd: openssl rand -hex 48
npm run deploy                                  # in ra địa chỉ https://vn-places.<tên>.workers.dev
```

Mở địa chỉ đó trên điện thoại → menu trình duyệt → **Thêm vào màn hình chính** để cài như app.

### Tự triển khai mỗi khi push lên GitHub (tuỳ chọn)

Cloudflare Dashboard → Workers & Pages → `vn-places` → Settings → **Builds** → Connect repository, chọn repo của anh, rồi đặt:
- Root directory: `worker`
- Build command: `npm ci && npm ci --prefix ../client`
- Deploy command: `npm run deploy`

Secrets đã đặt bằng `wrangler secret put` được giữ nguyên, không nằm trong Git.

Nếu dùng GitHub Actions (`.github/workflows/deploy-cloudflare.yml`), có thể thêm GitHub secret tuỳ chọn `GOOGLE_MAPS_API_KEY`; workflow sẽ tự đặt nó cho Worker.

### Bản đồ Google (tuỳ chọn)

Mặc định app dùng bản đồ OpenStreetMap (tải qua Worker). Muốn dùng bản đồ Google và gợi ý địa điểm, tạo khoá trình duyệt:

1. [Google Cloud Console](https://console.cloud.google.com/) → tạo project → bật **Billing** (Google cho hạn mức miễn phí hằng tháng, dùng cá nhân thường không mất tiền).
2. APIs & Services → Library → bật **Maps JavaScript API** và **Places API (New)**.
3. APIs & Services → Credentials → **Create credentials → API key**, rồi sửa khoá:
   - Application restrictions: **Websites** → thêm `https://vn-places.<tên>.workers.dev/*` (và `http://localhost:5173/*`, `http://localhost:8787/*` nếu chạy thử trên máy).
   - API restrictions: **Restrict key** → chỉ chọn Maps JavaScript API và Places API (New).
4. Đặt khoá cho Worker rồi mở lại app:
   ```bash
   cd worker && npx wrangler secret put GOOGLE_MAPS_API_KEY
   ```
   (Chạy trên máy: thêm `GOOGLE_MAPS_API_KEY=...` vào `worker/.dev.vars`; bản Docker: vào `.env`.)

Khoá này lộ ra trình duyệt (bình thường với Maps JS API), nên bắt buộc giới hạn theo tên miền như trên. Xoá secret (`npx wrangler secret delete GOOGLE_MAPS_API_KEY`) thì app quay về OSM.

## Phát triển trên máy

```bash
cd worker
cp .dev.vars.example .dev.vars      # APP_PASSWORD, JWT_SECRET cho máy local
npm run db:migrate:local
npm run dev                         # build client rồi chạy http://localhost:8787
npm test                            # 37 test (D1/R2 giả lập)
```

Sửa giao diện có hot reload: giữ `npm run dev` ở `worker/`, rồi ở `client/` chạy `API_TARGET=http://localhost:8787 npm run dev` (http://localhost:5173).

## Ảnh và sao lưu

Ảnh không nằm trong Git. Trình duyệt xoay đúng chiều, thu nhỏ còn 1600px, xoá EXIF/GPS, tạo thumbnail 400px rồi tải lên R2.
Sao lưu: **Cài đặt → Xuất JSON** (nhẹ) hoặc **Xuất ZIP kèm ảnh**. Lưu ý gói Free giới hạn 10ms CPU/request nên ZIP có thể lỗi khi có rất nhiều ảnh; khi đó dùng Xuất JSON.

## Bản tự chạy bằng Docker (dự phòng)

`server/` là bản Express + SQLite tương đương, chạy bằng `docker compose up -d --build` (dữ liệu ở `./data`). Không cần nếu dùng Cloudflare.
