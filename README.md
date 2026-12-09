# SlololoW — AI Internet Speed Test v2

Tes kecepatan internet berbasis AI dengan arsitektur **100% zero-cost** menggunakan Cloudflare Pages/Functions + Gemini 2.5 Flash + Supabase PostgreSQL.

🔗 Live: **slololow.pages.dev**

> Untuk sejarah pengembangan lengkap, keputusan teknis, dan rencana ke depan, baca **[ROADMAP.md](./ROADMAP.md)** — itu source of truth proyek ini.

## Fitur utama

| Fitur | Keterangan |
|---|---|
| **Idle + Loaded Latency** | 10 baseline ping → concurrent ping saat download/upload → deteksi bufferbloat |
| **Bufferbloat Grade A–F** | Grading ilmiah berdasarkan delta idle vs loaded ping |
| **Gemini 2.5 Flash AI** | Diagnosis akar masalah + rekomendasi dalam Bahasa Indonesia |
| **Quantized AI Cache** | Profil jaringan identik reuse hasil AI → hemat kuota Gemini |
| **GPS + CF fallback** | Lokasi presisi dari GPS browser (opsional), fallback ke koordinat kota Cloudflare |
| **Reverse geocoding** | Nominatim/OpenStreetMap — kelurahan/kecamatan/kabupaten dari koordinat |
| **IP terenkripsi** | AES-256-GCM, tidak pernah disimpan plain text |
| **CIA Triad Security** | Turnstile + HMAC nonce + hashed IP + CSP headers + rate limit |
| **Cloudflare `request.cf`** | ISP/kota/ASN/region dari edge Cloudflare — tanpa GeoIP API pihak ketiga |
| **Error state UI** | 16 jenis error dipetakan ke pesan Bahasa Indonesia yang jelas |
| **Sentry monitoring** | Error tracking client-side otomatis |
| **Statistik nasional** | Leaderboard ISP nasional + grafik tren kecepatan per provinsi |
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

Halaman statis: index.html, privacy.html, terms.html, stats.html
```

---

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
```

---

## Struktur file

```
slololow/
├── public/
│   ├── index.html            # UI utama: gauge, bufferbloat badge, AI diagnosis card, leaderboard
│   ├── privacy.html          # Kebijakan Privasi
│   ├── terms.html            # Syarat Penggunaan
│   ├── stats.html            # Statistik nasional: leaderboard ISP + grafik tren provinsi
│   ├── app.js                # Measurement engine: idle/loaded ping, multi-stream DL/UL, GPS, render diagnosis
│   ├── manifest.json         # PWA manifest
│   ├── sw.js                 # Service Worker (network-first, never cache /api/*)
│   └── icons/                # PWA icons (icon-192.png, icon-512.png)
├── functions/
│   └── api/
│       ├── ping.js           # RTT endpoint + full Cloudflare geo metadata + HMAC nonce issuer
│       ├── download.js       # Streaming payload (max 25 MB / 4s)
│       ├── upload.js         # Upload sinkhole (max 2 MB)
│       ├── analyze.js        # AI brain: Turnstile + HMAC + reverse geocode + cache + Gemini + Supabase
│       ├── stats.js          # Leaderboard ISP per kota (edge-cached 5 min, 24 jam)
│       ├── stats-national.js # Leaderboard ISP nasional (edge-cached 10 min, 7 hari)
│       └── stats-trend.js    # Tren harian per provinsi (edge-cached 10 min, 30 hari)
├── supabase_schema.sql       # Tabel 35 kolom, RLS, view publik, pg_cron rollup (idempotent)
├── ROADMAP.md                # Source of truth: sejarah dev, keputusan teknis, rencana ke depan
├── .gitignore
└── README.md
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
