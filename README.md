# SlololoW — AI Internet Speed Test v2

Tes kecepatan internet berbasis AI dengan arsitektur **100% zero-cost** menggunakan Cloudflare Pages/Functions + Gemini 2.5 Flash + Supabase PostgreSQL.

🔗 Live: **slololow.pages.dev**

> Untuk sejarah pengembangan lengkap, keputusan teknis, dan rencana ke depan, baca **[ROADMAP.md](./ROADMAP.md)** — itu source of truth proyek ini.

## Fitur utama

| Fitur | Keterangan |
|---|---|
| **Idle + Loaded Latency** | 10 baseline ping → concurrent ping saat download/upload → deteksi bufferbloat |
| **Bufferbloat Grade A–F** | Grading ilmiah berdasarkan delta idle vs loaded ping |
| **Gemini 2.5 Flash AI** | Diagnosis akar masalah + rekomendasi dalam Bahasa Indonesia atau Inggris (mengikuti pilihan bahasa user) |
| **Quantized AI Cache** | Profil jaringan identik reuse hasil AI → hemat kuota Gemini |
| **GPS + lokasi presisi** | Lokasi presisi dari GPS browser (opsional), fallback ke koordinat kota Cloudflare |
| **Reverse geocoding** | Nominatim/OpenStreetMap — dua call paralel: `zoom=16` (kelurahan/kecamatan) + `zoom=8` (kabupaten/kota). Zoom=8 = admin_level 6 Indonesia, akurat untuk seluruh 514 kabupaten/kota tanpa daftar hardcode |
| **IP terenkripsi** | AES-256-GCM, tidak pernah disimpan plain text |
| **CIA Triad Security** | Turnstile + HMAC nonce + hashed IP + CSP headers + rate limit. Role `anon` hanya SELECT pada view publik — tidak ada INSERT/UPDATE/DELETE ke tabel raw data |
| **Cloudflare `request.cf`** | ISP/kota/ASN/region dari edge Cloudflare — tanpa GeoIP API pihak ketiga |
| **Error state UI** | 16 jenis error dipetakan ke pesan Bahasa Indonesia yang jelas |
| **Sentry monitoring** | Error tracking client-side otomatis |
| **Statistik wilayah** | Statistik agregat per provinsi (tanpa ranking ISP) + grafik tren per jam + peta choropleth + tabel kota dengan pagination 15 baris/halaman - semua data 24 jam terakhir |
| **Dashboard admin** | Halaman `/admin` untuk petugas Komdigi — data ISP lengkap, alert degradasi, auth token, toggle bahasa ID/EN, dark/light theme, sortable table, expand row detail, export CSV, limit selector 100/200/500, period selector 24j/7h/30h, tren per jam (1d) atau per hari (7d/30d), pagination 20 baris/halaman + sort semua kolom + filter provinsi di recent tests |
| **Indikator presisi lokasi** | Badge GPS/CF di hasil tes — bedakan lokasi akurat (GPS) vs perkiraan kota (CF) |
| **Badge lokasi** | Tampilkan nama kelurahan/kecamatan (GPS) atau kota (CF) di badge hasil tes |
| **Stage-based layout** | Pre-test: gauge fullscreen centered, footer selalu terlihat (flexbox). Saat tes: gauge mengecil. Selesai: panel hasil animate in satu per satu |
| **Akurasi wilayah stats** | Kolom Kota di halaman stats pakai `kabupaten` dari Nominatim (bukan nama desa dari CF). Badge GPS/CF menandai sumber data tiap baris. Kecamatan tampil sebagai sub-label di bawah nama kota jika ada data. Region DIY dikoreksi empat lapis: (1) `kabupaten IN (Sleman,Bantul,...)` untuk GPS rows di SQL view/RPC, (2) `city IN (Bantul,Sleman,...)` untuk CF rows tanpa GPS di SQL view/RPC, (3) `fixRegion()` di `admin/stats.js` + `admin/samples.js` agar tabel Recent Tests dan leaderboard admin juga benar, (4) SQL `UPDATE test_samples` backfill seluruh data historis → 0 rows salah region di database |
| **Tree collapsible stats** | Tabel per wilayah di halaman stats berbentuk tree 3 level: **Kabupaten/Kota → Kecamatan → Kelurahan**. Klik baris untuk expand/collapse. DL/UL/ping tiap level dihitung sebagai weighted average |
| **Teks & disclaimer stats** | Perbaikan semua note/disclaimer di halaman stats: label kabupaten/kota benar, hint klik expand, footer window waktu per seksi (30 hari provinsi / 24 jam kota), note peta bilingual (ID/EN) menjelaskan arti warna & abu-abu. Footer note kini i18n (berubah saat toggle ID/EN) |
| **Akurasi kabupaten stats** | Perbaikan row lama dengan `kabupaten NULL` via SQL hardcode: kecamatan Yogyakarta kota (Danurejan, Gondokusuman, dll.), Gilingan→Surakarta, Muja-muju→Yogyakarta. Semua row GPS kini `kabupaten IS NOT NULL` | Lanjutan v2.12: backfill Gilingan (Surakarta) dan Muja-muju (Yogyakarta) via SQL hardcode. Semua row GPS kini punya kabupaten yang benar (0 NULL). |
| **Favicon & title tab** | Ikon tab browser (`rel="icon"`) + apple-touch-icon terpasang di semua 6 halaman. Title tab ikut toggle ID/EN: stats, privacy, terms, api-docs masing-masing punya judul Bahasa Indonesia dan Inggris |
| **Meta description** | Semua halaman publik (index, stats, privacy, terms, api-docs) punya `<meta name="description">` untuk preview link di mesin pencari dan aplikasi chat |
| **Konsistensi teks** | Semua em dash (`—`) di judul, meta description, disclaimer, teks UI, dan placeholder nilai kosong di tabel diganti dengan single dash (`-`) di seluruh 6 halaman |
| **Dark/Light theme** | Toggle tema gelap/terang di semua halaman, tersimpan di localStorage |
| **Bahasa ID/EN** | Toggle bahasa Indonesia/Inggris di semua halaman (index, stats, privacy, terms, api-docs, **admin**); prompt AI ke Gemini juga menyesuaikan bahasa aktif |
| **PWA** | Bisa di-install di Android/iOS home screen |
| **Auto-rollup DB** | pg_cron pruning otomatis agar Supabase free tier tidak penuh |

---

## Arsitektur

```
Browser (PWA)
  ├── /api/ping             → idle ping + HMAC nonce + full CF geo metadata
  ├── /api/download         → streaming blob (max 25 MB / 4s)
  ├── /api/upload           → upload sinkhole (max 2 MB)
  ├── /api/analyze          → Turnstile → HMAC verify → rate limit → reverse geocode
  │                                     → quantized cache → Gemini 2.5 Flash
  │                                     → Supabase insert (non-blocking)
  ├── /api/stats            → edge-cached (5 min) leaderboard ISP per kota, 24 jam
  ├── /api/stats-national   → edge-cached (10 min) leaderboard ISP nasional, 7 hari
  └── /api/stats-trend      → edge-cached (10 min) tren harian per provinsi, 30 hari

Halaman statis: index.html, stats.html, admin.html, api-docs.html, privacy.html, terms.html
```

---

## Arsitektur & Flow Kerja

### Alur Tes Kecepatan (Client-Side)

```
1. Idle Ping (10x)
   └── GET /api/ping (10 kali berurutan)
       └── Catat RTT tiap request → median = idle_ping_ms
           Ambil nonce HMAC dari response header

2. Download Test
   ├── Fase warm-up: 1 stream × 1 detik (buang data)
   └── Fase ukur: multi-stream paralel (2–8 stream adaptif)
       ├── GET /api/download → streaming blob ~25 MB / maks 4 detik
       ├── Catat throughput tiap 200 ms → array sampel
       ├── CONCURRENT: Loaded Ping (10x GET /api/ping saat download berlangsung)
       └── Kalkulasi: median throughput dari array sampel = download_mbps

3. Upload Test
   ├── Fase warm-up: 1 stream × 1 detik
   └── Fase ukur: multi-stream paralel (1–4 stream adaptif)
       ├── POST /api/upload → sinkhole (buang bytes, hanya ukur throughput)
       ├── CONCURRENT: Loaded Ping (10x saat upload berlangsung)
       └── Kalkulasi: median throughput = upload_mbps

4. Kalkulasi Final (client-side, sebelum kirim ke /api/analyze)
   ├── idle_ping_ms   = median 10 baseline ping
   ├── loaded_ping_ms = median ping saat download berlangsung
   ├── jitter_ms      = MAD (Median Absolute Deviation) dari idle ping samples
   ├── bufferbloat_ms = loaded_ping_ms − idle_ping_ms
   └── bufferbloat_grade: A (< 5 ms) · B (< 30 ms) · C (< 60 ms) · D (< 200 ms) · F (≥ 200 ms)
```

### Alur Penyimpanan Data (Server-Side)

```
POST /api/analyze
  │
  ├── 1. Validasi
  │   ├── Turnstile token verify (Cloudflare Turnstile API)
  │   ├── HMAC nonce verify (SHA-256, window 3–60 detik, anti-replay)
  │   └── Physics sanity check (download/upload dalam batas fisik wajar)
  │
  ├── 2. Lokasi & ISP
  │   ├── Lokasi: request.cf.{city, region, country, latitude, longitude}
  │   │   dari Cloudflare edge — tanpa GeoIP API pihak ketiga
  │   ├── GPS override (jika user izinkan): koordinat browser → Nominatim reverse geocode
  │   │   zoom=16 (kelurahan/kecamatan) + zoom=8 paralel (kabupaten/kota)
  │   └── ISP: request.cf.{asn, asOrganization} → normalisasi nama ISP
  │
  ├── 3. Enkripsi & Hashing IP
  │   ├── Enkripsi: AES-256-GCM(ip, AES_KEY) → ip_encrypted (tidak dapat dibaca tanpa key)
  │   └── Hash: HMAC-SHA256(ip, salt_harian) → ip_hash (untuk rate limiting, bukan identifikasi)
  │
  ├── 4. Kuantisasi & AI Cache
  │   ├── Kuantisasi: download/upload dibulatkan ke 5 Mbps bucket, ping ke 10 ms bucket
  │   ├── Cache key: SHA256(isp + region + kuantized_metrics + lang)
  │   └── Jika cache hit → kembalikan hasil AI tanpa panggil Gemini
  │
  ├── 5. AI Diagnosis (Gemini 2.5 Flash)
  │   ├── Prompt: ringkasan metrik + ISP + lokasi + bahasa aktif (ID/EN)
  │   ├── Output: rootCause (akar masalah) + recommendation (saran perbaikan)
  │   └── Timeout 4.5 detik → fallback deterministik jika Gemini tidak merespons
  │
  └── 6. Insert ke Supabase (non-blocking, via waitUntil)
      └── 35 kolom: metrik, lokasi, ISP, ip_encrypted, ip_hash, ai_result, dll.
```

### Stack & Komponen

| Lapisan | Teknologi | Keterangan |
|---|---|---|
| **Frontend** | HTML + Tailwind CDN + Vanilla JS | Gauge SVG animasi, PWA manifest, Service Worker |
| **Edge Functions** | Cloudflare Pages Functions | Serverless per-request, zero cold start, gratis |
| **AI** | Google Gemini 2.5 Flash | Diagnosis bahasa Indonesia/Inggris, timeout 4.5s |
| **Database** | Supabase PostgreSQL | RLS, view publik, SECURITY DEFINER RPC, pg_cron |
| **Enkripsi** | AES-256-GCM (Web Crypto API) | IP tidak pernah disimpan plain text |
| **Bot protection** | Cloudflare Turnstile (Invisible) | Zero-friction CAPTCHA untuk end user |
| **Anti-replay** | HMAC-SHA256 nonce | Nonce 3–60 detik window, single-use |
| **Peta choropleth** | GeoJSON + SVG equirectangular | indonesia-en.geojson via jsDelivr CDN |
| **Tren provinsi** | Supabase RPC + edge cache 10 menit | Hourly (48 jam) atau daily (> 48 jam) |
| **Error tracking** | Sentry (opsional) | Client-side error monitoring |
| **Notifikasi** | Telegram Bot API (opsional) | Alert degradasi ISP otomatis |
| **Anti-pause DB** | pg_cron + /api/keepalive | Cegah Supabase free tier pause 7 hari |

---

## Metode Pengukuran

### Download

Throughput diukur menggunakan **multi-stream TCP paralel** dengan ukuran payload yang adaptif. Ini mengikuti prinsip bahwa kecepatan TCP tunggal dibatasi oleh *bandwidth-delay product* (BDP = RTT × bandwidth), sehingga satu koneksi sering kali tidak mencapai kapasitas penuh jalur. Dengan membuka beberapa stream secara paralel, efek limiting ini diminimalkan.

**Fase pengukuran:**
1. Warm-up 1 detik (data dibuang) untuk membiarkan TCP slow-start selesai
2. Pengukuran aktif: throughput dicatat tiap 200 ms selama maks 4 detik
3. Hasil akhir: **median** dari seluruh sampel throughput (bukan rata-rata — lebih tahan outlier saat koneksi tidak stabil)

### Upload

Metode serupa dengan download: multi-stream POST ke `/api/upload` yang berfungsi sebagai *sinkhole* — server membaca dan membuang bytes masuk tanpa menyimpannya, hanya mengukur laju penerimaan. Ini mencegah disk I/O server menjadi bottleneck palsu.

### Ping & Jitter

**Idle ping** diukur sebelum tes throughput dimulai:
- 10 request berurutan ke `/api/ping`
- RTT tiap request = `Date.now()` setelah response diterima − `Date.now()` sebelum request dikirim
- **Idle ping** = median 10 sampel RTT
- **Jitter** = MAD (Median Absolute Deviation) dari 10 sampel RTT

MAD dipilih dibanding standar deviasi karena lebih robust terhadap outlier (mis. satu request yang kebetulan mengalami delay besar tidak mendistorsi angka jitter secara signifikan).

**Loaded ping** diukur secara konkuren saat download berlangsung:
- 10 request ping paralel berjalan selama fase download aktif
- Loaded ping = median 10 sampel RTT selama beban tinggi

### Bufferbloat

Bufferbloat adalah kondisi di mana router/modem memiliki buffer yang terlalu besar, menyebabkan antrian paket membengkak saat jalur jenuh. Dampaknya: latensi melonjak drastis saat download/upload berlangsung, membuat aktivitas real-time (video call, gaming, VoIP) terasa berat bahkan saat kecepatan download tinggi.

**Kalkulasi:**
```
bufferbloat_ms = loaded_ping_ms − idle_ping_ms
```

**Grading (berbasis IETF RFC 8290 & rekomendasi Bufferbloat.net):**

| Grade | Delta (loaded - idle) | Interpretasi |
|---|---|---|
| **A** | < 5 ms | Excellent - bufferbloat hampir tidak ada |
| **B** | 5-29 ms | Good - sedikit antrian, masih nyaman |
| **C** | 30-59 ms | Fair - terasa saat video call |
| **D** | 60-199 ms | Poor - gaming/VoIP terganggu |
| **F** | >= 200 ms | Fail - bufferbloat parah |

### Dasar Ilmiah / Referensi

| Konsep | Referensi |
|---|---|
| Multi-stream TCP untuk mengisi kapasitas jalur | RFC 793 - TCP Slow Start & Congestion Avoidance; Hemminger, 2012 - Bufferbloat in Home Routers (bufferbloat.net) |
| Bandwidth-delay product & buffer sizing | Allman & Paxson, 1999 - RFC 2581; Gettys & Nichols, 2012 - Bufferbloat: Dark Buffers in the Internet (ACM Queue) |
| Penggunaan median untuk throughput | Sundaresan et al., 2011 - Broadband Internet Performance: A Study of Measurement Methodology (SIGCOMM) |
| Loaded latency / latency under load | IETF RFC 8290 - FQ-CoDel; Bufferbloat.net - Testing for Bufferbloat |
| Jitter & MAD | ITU-T G.1010 - End-user multimedia QoS categories; Rousseeuw & Croux, 1993 - Alternatives to the Median Absolute Deviation (JASA) |
| Reverse geocoding untuk lokasi presisi | Nominatim / OpenStreetMap Reverse Geocoding API (nominatim.org) |
| Cloudflare edge geolocation | Cloudflare Workers Request Object - request.cf properties (developers.cloudflare.com) |


## Setup

### 1. Fork & push ke GitHub

```bash
git clone https://github.com/aprianto199304012025041002-wq/slololow
cd slololow
git push origin main
```

### 2. Siapkan Supabase

1. Buat project baru di [supabase.com](https://supabase.com)
2. Masuk ke **SQL Editor** → paste dan jalankan seluruh isi `supabase_schema.sql` (aman di-run ulang kapan saja, semua statement idempotent)
3. Aktifkan **pg_cron** di Dashboard → Extensions (untuk auto-rollup harian)
4. Uncomment baris `cron.schedule(...)` di bagian bawah `supabase_schema.sql` lalu jalankan lagi
5. Catat dari **Settings → API**:
   - Project URL: `https://xxxx.supabase.co`
   - **service_role key** (bukan anon key — untuk write dari server)
   - **anon key** (untuk read stats publik dari edge)

### 3. Siapkan Gemini API

1. Buka [aistudio.google.com](https://aistudio.google.com) → **Get API key**
2. Klik **Create API key**
3. Catat key-nya
4. (Opsional) Cek halaman **Usage** — pastikan masih di **Free tier** untuk menghindari risiko tagihan

### 4. Siapkan Cloudflare Turnstile

1. Login ke [dash.cloudflare.com](https://dash.cloudflare.com) → **Turnstile**
2. Klik **Add widget** → Hostname: domain kamu (atau `pages.dev` untuk testing) → Widget mode: **Invisible**
3. Catat **Site Key** dan **Secret Key**
4. Ganti `data-sitekey` di `public/index.html` dengan Site Key kamu

### 5. Deploy ke Cloudflare Pages

1. Login ke [dash.cloudflare.com](https://dash.cloudflare.com) → **Compute → Workers & Pages**
2. Klik **Create** → kalau diarahkan ke flow Workers, klik link **"Continue to Pages"** di bagian bawah untuk flow Pages klasik
3. **Connect to Git** → pilih repo `slololow`
4. Build settings:
   - Framework preset: `None`
   - Build command: *(kosongkan)*
   - Build output directory: `public`
5. Sebelum klik Deploy, buka **Environment variables (advanced)** dan tambahkan ketujuh variabel berikut:

| Variable | Nilai |
|---|---|
| `GEMINI_API_KEY` | Key dari Google AI Studio |
| `SUPABASE_URL` | `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_KEY` | service_role key dari Supabase |
| `SUPABASE_ANON_KEY` | anon key dari Supabase |
| `TURNSTILE_SECRET` | Secret key dari Cloudflare Turnstile |
| `HMAC_SECRET` | 32-byte hex, generate: `openssl rand -hex 32` |
| `AES_KEY` | 32-byte hex untuk enkripsi IP, generate: `openssl rand -hex 32` |
| `SENTRY_DSN` | *(opsional)* DSN dari Sentry untuk error tracking server-side |
| `ALERT_SECRET` | *(opsional)* Rahasia untuk proteksi endpoint `/api/alert-check` |
| `TELEGRAM_BOT_TOKEN` | *(opsional)* Token bot Telegram untuk notifikasi degradasi ISP |
| `TELEGRAM_CHAT_ID` | *(opsional)* Chat ID tujuan notifikasi Telegram (bisa group/channel) |
| `ADMIN_TOKEN` | Token untuk akses dashboard internal `/admin` (wajib untuk fitur admin) |

6. Klik **Save and Deploy** → selesai!

> **Branch strategy**: push ke branch `dev` dulu untuk testing (Cloudflare otomatis membuat preview deployment terpisah), baru merge ke `main` untuk production.

---

## Penggunaan lokal (development)

Install [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/):

```bash
npm install -g wrangler
wrangler pages dev public --compatibility-date=2024-01-01
```

Buat file `.dev.vars` (tidak di-commit):
```
GEMINI_API_KEY=...
SUPABASE_URL=...
SUPABASE_SERVICE_KEY=...
SUPABASE_ANON_KEY=...
TURNSTILE_SECRET=1x0000000000000000000000000000000AA  # test key
HMAC_SECRET=random_hex_string_min_32_chars
AES_KEY=random_32_byte_hex_key
ALERT_SECRET=random_secret_string
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=...
ADMIN_TOKEN=...           # token untuk /admin dashboard
```

---

## Struktur file

```
slololow/
├── public/
│   ├── index.html            # UI utama: gauge, bufferbloat badge, AI diagnosis card, leaderboard
│   ├── privacy.html          # Kebijakan Privasi
│   ├── terms.html            # Syarat Penggunaan
│   ├── stats.html            # Statistik wilayah: agregat per provinsi (tanpa ranking ISP)
│   ├── admin.html            # Dashboard internal Komdigi — auth token, data ISP lengkap, alert (noindex)
│   ├── app.js                # Measurement engine: idle/loaded ping, multi-stream DL/UL, GPS, render diagnosis
│   ├── manifest.json         # PWA manifest
│   ├── sw.js                 # Service Worker (network-first, never cache /api/*)
│   └── icons/                # PWA icons (icon-192.png, icon-512.png)
├── functions/
│   └── api/
│       ├── ping.js           # RTT endpoint + full Cloudflare geo metadata + HMAC nonce issuer
│       ├── download.js       # Streaming payload (max 25 MB / 4s)
│       ├── upload.js         # Upload sinkhole (max 2 MB)
│       ├── analyze.js        # AI brain: Turnstile + HMAC + reverse geocode (zoom=16, ID mapping) + cache + Gemini + Supabase
│       ├── stats.js          # Leaderboard ISP per kota (edge-cached 5 min, 24 jam)
│       ├── stats-national.js # Leaderboard ISP nasional (edge-cached 10 min, 7 hari)
│       ├── stats-trend.js    # Tren harian per provinsi (edge-cached 10 min, 30 hari)
│       ├── alert-check.js    # Deteksi degradasi ISP + notifikasi Telegram (dipanggil via cron-job.org)
│       ├── keepalive.js      # Anti-pause ping ke Supabase (dipanggil cron setiap 3 hari)
│       └── admin/
│           ├── stats.js      # Endpoint admin: ISP nasional + meta provinsi; region DIY dikoreksi via fixRegion() (auth token)
│           ├── samples.js    # Endpoint admin: recent tests raw; region DIY dikoreksi sebelum dikirim ke client (auth token)
│           └── degradation.js # Endpoint admin: status degradasi ISP real-time (auth token)
├── supabase_schema.sql       # Tabel 35 kolom, RLS, view publik, pg_cron rollup (idempotent)
├── ROADMAP.md                # Source of truth: sejarah dev, keputusan teknis, rencana ke depan
├── .gitignore
└── README.md
```

---

## Setup Alert Otomatis Degradasi ISP

Fitur ini opsional. Ketika aktif, sistem akan mendeteksi penurunan performa ISP secara otomatis dan mengirim notifikasi ke Telegram.

### Cara kerja

- Endpoint `GET /api/alert-check` memanggil SQL function `check_isp_degradation()` di Supabase
- Ambang batas: download turun >30% ATAU ping naik >50% dibanding baseline 1–7 jam sebelumnya
- Cooldown 2 jam per ISP (via Cloudflare Cache) untuk mencegah spam notifikasi
- Dipanggil secara periodik oleh external cron gratis (cron-job.org)

### Langkah setup

1. **Buat Telegram Bot**
   - Chat dengan [@BotFather](https://t.me/BotFather) → `/newbot` → catat token
   - Tambahkan bot ke group/channel tujuan → kirim pesan apapun
   - Ambil Chat ID: `https://api.telegram.org/bot<TOKEN>/getUpdates`

2. **Tambahkan env vars** di Cloudflare Pages Settings → Environment variables:
   - `ALERT_SECRET` = string rahasia (bebas, min 16 karakter)
   - `TELEGRAM_BOT_TOKEN` = token dari BotFather
   - `TELEGRAM_CHAT_ID` = chat ID grup/channel (biasanya negatif untuk grup)

3. **Jalankan SQL function** di Supabase SQL Editor (sudah ada di `supabase_schema.sql`):
   ```sql
   -- Pastikan supabase_schema.sql sudah di-run ulang setelah update v2.0
   -- Atau jalankan bagian "v2.0 — Alert" saja
   ```

4. **Setup cron di [cron-job.org](https://cron-job.org)** (gratis):
   - Buat akun → **CREATE CRONJOB**
   - URL: `https://slololow.pages.dev/api/alert-check?secret=<ALERT_SECRET>`
   - Schedule: setiap 15 menit
   - Method: GET
   - Aktifkan → Save

5. **Test manual**:
   ```bash
   curl "https://slololow.pages.dev/api/alert-check?secret=<ALERT_SECRET>"
   ```
   Response berhasil: `{"ok":true,"alerts_sent":0,"message":"No degradation detected"}`

---

## Mitigasi Supabase Free Tier Pause

Supabase free tier **pause otomatis** jika tidak ada aktivitas selama 7 hari. Endpoint `/api/keepalive` mencegah ini dengan melakukan query ringan ke Supabase secara terjadwal.

### Setup cron keepalive (cron-job.org)

1. Login ke [cron-job.org](https://cron-job.org) → **CREATE CRONJOB**
2. URL: `https://slololow.pages.dev/api/keepalive?secret=<ALERT_SECRET>`
3. Schedule: **setiap 3 hari** (atau pilih "Every N days" → 3)
4. Method: GET
5. Aktifkan → Save

> Reuses env var `ALERT_SECRET` yang sudah ada — tidak perlu env var baru.

### Test manual
```bash
curl "https://slololow.pages.dev/api/keepalive?secret=<ALERT_SECRET>"
# Response: {"ok":true,"latency_ms":120,"message":"Supabase alive","ts":"..."}
```

---

## Security

- **Confidentiality**: Semua API key hanya di environment variables Cloudflare, tidak pernah di `public/`. IP dienkripsi AES-256-GCM dan di-hash dengan salt harian (SHA-256) untuk rate limiting — tidak pernah disimpan plain text.
- **Integrity**: Cloudflare Turnstile (invisible CAPTCHA) + HMAC nonce (anti-replay, 3–60 detik window) + physics sanity check + PostgreSQL CHECK constraints.
- **Availability**: Rate limit 3 req/60s per IP hash. Download cap 25 MB/4s, upload cap 2 MB/4s. Gemini circuit breaker (timeout 4.5s → fallback deterministik).

Data retensi: baris mentah individual dihapus otomatis setelah 30 hari; hanya ringkasan statistik agregat (tanpa data individual) yang disimpan permanen. Detail lengkap ada di [Kebijakan Privasi](https://slololow.pages.dev/privacy.html).

---

## License

MIT
