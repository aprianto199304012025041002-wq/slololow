# SlololoW — Internet Speed Test

Aplikasi tes kecepatan internet dengan arsitektur **100% zero-cost** untuk PBS Komdigi, dibangun di atas Cloudflare Pages/Functions + Supabase PostgreSQL + PostGIS.

🔗 Live: **[slololow.pages.dev](https://slololow.pages.dev)**

> Untuk sejarah pengembangan lengkap, keputusan teknis, dan rencana ke depan, baca **[ROADMAP.md](./ROADMAP.md)**.
> Untuk panduan onboarding engineer/agent, baca **[CLAUDE.md](./CLAUDE.md)**.

---

## Fitur Utama

| Fitur | Keterangan |
|---|---|
| Download speed | Multi-stream TCP, 25 MB payload, 4s budget |
| Upload speed | Sinkhole 2 MB |
| Idle latency (ping) | Baseline sebelum tes |
| Loaded latency | Ping concurrent saat download/upload |
| Jitter | Variasi latensi idle |
| Bufferbloat grade | A–F berbasis RFC 8290 |
| Packet loss | Estimasi via fetch race |
| Lokasi GPS | Opsional, dengan filter akurasi > 500m |
| Reverse geocoding | PostGIS GADM Level 4 (77.473 kelurahan) + Nominatim fallback |
| Statistik per wilayah | Choropleth provinsi, tren, tree kab/kec/kel |
| Dashboard admin | ISP leaderboard, raw samples, sebaran wilayah, degradasi ISP |
| Bilingual | ID/EN toggle di semua halaman publik |
| PWA | Installable, offline page, service worker |
| Privacy by design | IP tidak pernah plain text, GPS hanya dengan izin user |
| Hak hapus data | Soft delete per UU PDP pasal 33 |

---

## Arsitektur

```
Browser (public/)
  ├── index.html       — UI utama (Tailwind self-hosted, SVG gauge, Turnstile invisible)
  ├── app.js           — Measurement engine: idle ping → GPS → download+loaded ping → upload → packet loss
  ├── result.html      — Share link per hasil tes (noindex)
  ├── stats.html       — Statistik wilayah: choropleth peta, tren per provinsi, tree kab/kec/kel
  ├── admin.html       — Dashboard internal Komdigi (noindex, auth token)
  ├── api-docs.html    — Dokumentasi API publik + playground
  ├── privacy.html     — Kebijakan Privasi (ID/EN)
  ├── terms.html       — Syarat Penggunaan (ID/EN)
  ├── offline.html     — Halaman offline PWA
  ├── manifest.json    — PWA manifest
  ├── sw.js            — Service worker v6 (network-first, tidak pernah cache /api/*)
  ├── tw.css           — Tailwind CSS minified (self-hosted, 24KB)
  ├── indonesia-provinces.geojson — GeoJSON 33 provinsi untuk choropleth
  └── fonts/           — Inter + JetBrains Mono woff2 latin (self-hosted)

Cloudflare Functions (functions/)
  ├── _lib/
  │   ├── geo.js        — fixRegion(), inferNetworkByASN(), DIY_KAB, MOBILE_ASN
  │   ├── nominatim.js  — reverseGeocode(): PostGIS primary → Nominatim fallback
  │   ├── admin-auth.js — checkToken(), unauth(), adminJson(), logAdminAccess()
  │   ├── telegram.js   — sendTelegram()
  │   ├── response.js   — SEC_HEADERS, publicJson()
  │   ├── supabase.js   — sbHeaders(), sbJsonHeaders(), periodToHours()
  │   └── logger.js     — makeLogger() structured JSON logging
  └── api/
      ├── ping.js           — Baseline ping + HMAC nonce + CF geo metadata
      ├── download.js       — Stream download (max 25 MB, 4s)
      ├── upload.js         — Upload sinkhole (max 2 MB)
      ├── analyze.js        — Pipeline: Turnstile → HMAC → rate limit → PostGIS/Nominatim → Supabase
      ├── result.js         — GET /api/result?id=UUID
      ├── stats.js          — Leaderboard per kota 24h (edge-cached 5 min)
      ├── stats-national.js — Leaderboard ISP nasional 7d (edge-cached 10 min)
      ├── stats-trend.js    — Tren harian/jam per provinsi (edge-cached 10 min)
      ├── alert-check.js    — Deteksi degradasi ISP + notifikasi Telegram
      ├── keepalive.js      — Anti-pause Supabase + DB size alert
      ├── request-delete.js — Hak hapus data (soft delete)
      ├── public/isp.js     — Agregat per kota tanpa nama ISP
      └── admin/
          ├── stats.js        — ISP nasional + meta provinsi
          ├── samples.js      — Recent tests raw
          ├── degradation.js  — Status degradasi real-time
          ├── wilayah.js      — Tree wilayah + avg download
          └── backfill-geo.js — Backfill geocoding rows lama

Supabase PostgreSQL + PostGIS
  ├── test_samples           — Raw data (RLS: INSERT service_role only)
  ├── gadm_id4               — GADM Level 4 Indonesia (77.473 polygon, GIST index)
  ├── public_isp_stats       — View 24h per kota/kec/kel (anon SELECT)
  ├── public_isp_national    — View 7d per ISP nasional (anon SELECT)
  ├── public_province_trend  — View tren harian per provinsi (anon SELECT)
  └── daily_isp_summary      — Arsip ringkasan harian

GitHub Actions
  ├── import-gadm.yml   — Manual: import GADM Level 4 ke PostGIS
  └── backfill-geo.yml  — Cron tiap jam: backfill kecamatan/kelurahan null
```

---

## Dependensi Eksternal

| Dependensi | Jenis | Keterangan |
|---|---|---|
| Cloudflare Turnstile | Script browser | Anti-bot, tidak bisa self-host |
| Sentry | Script browser | Error tracking, tidak block fungsionalitas |
| Supabase | API server | Database utama |
| Telegram Bot API | API server | Alerting |
| Nominatim (OSM) | API server | Geocoding fallback (PostGIS miss) |

Semua aset frontend (CSS, font, GeoJSON) sudah self-hosted di `public/`.

---

## Setup Awal

### 1. Prerequisites

- Akun Cloudflare (free)
- Akun Supabase (free tier)
- Akun GitHub

### 2. Supabase

1. Buat project baru di [supabase.com](https://supabase.com)
2. Enable ekstensi **PostGIS**: SQL Editor → `CREATE EXTENSION IF NOT EXISTS postgis;`
3. Jalankan semua migration di `supabase/migrations/` secara berurutan di SQL Editor
4. Import GADM Level 4 (lihat bagian **Import GADM** di bawah)

### 3. Cloudflare Pages

1. Fork/import repo ke Cloudflare Pages
2. Build command: (kosong)
3. Output directory: `public`
4. Tambahkan semua environment variables berikut di CF Pages → Settings → Environment Variables:

| Variable | Keterangan |
|---|---|
| `SUPABASE_URL` | URL project Supabase |
| `SUPABASE_ANON_KEY` | Anon key Supabase |
| `SUPABASE_SERVICE_KEY` | Service role key Supabase |
| `TURNSTILE_SECRET` | Secret key Cloudflare Turnstile |
| `HMAC_SECRET` | String random (min 32 char) |
| `AES_KEY` | Hex string 32 byte (64 karakter hex) |
| `ALERT_SECRET` | String random untuk proteksi endpoint |
| `ADMIN_TOKEN` | Token auth dashboard admin |
| `TELEGRAM_BOT_TOKEN` | Token dari @BotFather |
| `TELEGRAM_CHAT_ID` | Chat ID target notifikasi |

### 4. Cloudflare Turnstile

1. Buka [dash.cloudflare.com](https://dash.cloudflare.com) → Turnstile → Add site
2. Pilih "Invisible"
3. Catat Site Key (masuk ke `index.html`) dan Secret Key (masuk ke env `TURNSTILE_SECRET`)

### 5. Telegram Bot

```bash
# 1. Chat @BotFather → /newbot → catat token
# 2. Tambah bot ke group/channel
# 3. Ambil Chat ID
curl "https://api.telegram.org/bot<TOKEN>/getUpdates"
```

### 6. GitHub Actions Secrets

Tambahkan di repo → Settings → Secrets → Actions:
- `ADMIN_TOKEN` — sama dengan env CF Pages
- `SITE_URL` — URL produksi (misal: `https://slololow.pages.dev`)
- `SUPABASE_DB_PASSWORD` — password database Supabase (untuk import GADM)

---

## Import GADM Level 4

GADM Level 4 Indonesia berisi 77.473 polygon kelurahan/desa untuk reverse geocoding lokal.

**Via GitHub Actions (direkomendasikan, bisa dari HP):**
1. Repo → Actions → "Import GADM IDN Level 4 ke Supabase PostGIS"
2. Run workflow → tunggu ~15–20 menit

**Manual (butuh Python + psycopg2):**
```bash
pip install psycopg2-binary requests tqdm shapely
python scripts/import-gadm.py
```

Setelah import selesai, jalankan query backfill di SQL Editor untuk mengisi data lama:
```sql
UPDATE test_samples t
SET kelurahan = g.name_4,
    kecamatan = g.name_3,
    kabupaten = REGEXP_REPLACE(g.name_2, '^(Kabupaten |Kota )', '', 'i')
FROM gadm_id4 g
WHERE ST_Contains(g.geom, ST_SetSRID(ST_Point(t.longitude, t.latitude), 4326))
  AND t.latitude IS NOT NULL AND t.longitude IS NOT NULL AND t.kecamatan IS NULL;
```

---

## Development

```bash
# Install dev dependencies
npm install

# Jalankan unit test
npm test

# Watch mode
npm run test:watch

# Regenerate Tailwind CSS (setelah ubah class di HTML/JS)
npm run build:css
```

Test ada di `functions/_lib/*.test.js` — 35 test cases mencakup geo, supabase, nominatim, telegram.

---

## Alert Degradasi ISP

- Endpoint `GET /api/alert-check?secret=<ALERT_SECRET>` mendeteksi degradasi ISP
- Ambang batas: download turun >30% ATAU ping naik >50% vs baseline 1–7 jam sebelumnya
- Cooldown 2 jam per ISP via CF Cache (cegah spam)
- Backfill geo cron via GitHub Actions tiap jam (menit ke-17 UTC)

```bash
# Test manual
curl "https://slololow.pages.dev/api/alert-check?secret=<ALERT_SECRET>"
# → {"ok":true,"alerts_sent":0,"message":"No degradation detected"}
```

---

## Anti-Pause Supabase

Supabase free tier pause setelah 7 hari tidak aktif. `keepalive.js` di-hit via cron.

```bash
# Test manual
curl "https://slololow.pages.dev/api/keepalive?secret=<ALERT_SECRET>"
# → {"ok":true,"latency_ms":120,"message":"Supabase alive","ts":"..."}
```

Cron otomatis via GitHub Actions backfill-geo (tiap jam) sudah cukup menjaga Supabase tetap aktif.

---

## API Publik

Dokumentasi lengkap di [slololow.pages.dev/api-docs.html](https://slololow.pages.dev/api-docs.html).

**Endpoint publik (tanpa auth):**
- `GET /api/ping` — Nonce + CF geo metadata
- `POST /api/analyze` — Submit hasil tes
- `GET /api/result?id=UUID` — Ambil hasil tes by ID
- `GET /api/stats` — Statistik per kota 24h
- `GET /api/stats-national` — Statistik ISP nasional 7d
- `GET /api/stats-trend` — Tren per provinsi
- `GET /api/public/isp` — Agregat per kota tanpa nama ISP

---

## Prinsip Utama

- **Zero-cost infrastructure** — tidak ada layanan berbayar wajib
- **Privacy by design** — IP tidak pernah plain text, GPS hanya dengan izin user
- **Netralitas data** — statistik publik tidak menyebut nama ISP
- **Self-hosted assets** — tidak ada CDN eksternal untuk aset frontend

---

## License

MIT
