# CLAUDE.md — SlololoW

Panduan onboarding untuk engineer dan AI agent. Baca sebelum mengubah kode apapun.
Untuk konteks pengembangan dan roadmap, baca **ROADMAP.md**.

---

## Stack

| Layer | Teknologi |
|-------|-----------|
| Hosting | Cloudflare Pages (free tier) |
| Backend | Cloudflare Pages Functions (ESM, edge serverless) |
| Database | Supabase PostgreSQL + PostGIS (free tier, 500 MB limit) |
| Auth bot-protection | Cloudflare Turnstile (invisible) |
| Reverse geocoding | PostGIS GADM Level 4 (primary) + Nominatim/OpenStreetMap (fallback) |
| Alerting | Telegram Bot API |
| Error tracking | Sentry (client-side only, tidak block fungsionalitas) |
| Testing | Vitest v5 |

**Dependensi eksternal yang tidak bisa diganti (by design):**
- Cloudflare Turnstile — harus dari CF, tidak ada self-host
- Sentry — self-host butuh server persistent (bertentangan prinsip zero-cost)
- Supabase, Telegram, Nominatim — API yang memang jadi fondasi

**Semua aset frontend sudah self-hosted** (tidak ada CDN eksternal):
- `public/tw.css` — Tailwind CSS minified 74KB (generate via `npm run build:css`)
- `public/fonts/` — Inter + JetBrains Mono woff2 latin
- `public/indonesia-provinces.geojson` — GeoJSON 33 provinsi untuk choropleth

---

## Struktur Repo

```
public/
  index.html                    — UI utama speed test
  app.js                        — Measurement engine (idle ping, GPS, DL, UL, packet loss)
  result.html                   — Share link per hasil tes (noindex)
  stats.html                    — Statistik publik per wilayah (choropleth, tren, tree kab/kec/kel)
  admin.html                    — Dashboard internal Komdigi (noindex, auth token)
  api-docs.html                 — Dokumentasi API publik + playground
  privacy.html                  — Kebijakan Privasi (ID/EN)
  terms.html                    — Syarat Penggunaan (ID/EN)
  offline.html                  — Halaman offline PWA
  manifest.json                 — PWA manifest
  sw.js                         — Service worker v6 (network-first, tidak pernah cache /api/*)
  tw.css                        — Tailwind CSS minified (self-hosted, generated)
  indonesia-provinces.geojson   — GeoJSON 33 provinsi Indonesia untuk choropleth peta
  fonts/
    fonts.css                   — @font-face declarations Inter + JetBrains Mono
    inter-{300,400,500,600}.woff2
    jbmono-{400,600}.woff2
  icons/                        — PWA icons (icon-192.png, icon-512.png)

functions/
  _lib/                         — Shared helpers (single source of truth, jangan duplikasi)
    geo.js                      — DIY_KAB, MOBILE_ASN, fixRegion(), inferNetworkByASN()
    nominatim.js                — reverseGeocode(lat, lon, env): PostGIS primary → Nominatim fallback
    response.js                 — SEC_HEADERS, publicJson()
    supabase.js                 — sbHeaders(), sbJsonHeaders(), periodToHours()
    logger.js                   — makeLogger() structured JSON logging ke CF Workers Logs
    admin-auth.js               — checkToken(), unauth(), adminJson(), logAdminAccess()
    telegram.js                 — sendTelegram()
    *.test.js                   — Vitest unit tests (35 test cases total)
  api/
    ping.js                     — Baseline ping + HMAC nonce issue + CF geo metadata
    download.js                 — Stream download (max 25 MB, 4s budget)
    upload.js                   — Upload sinkhole (max 2 MB, buang bytes)
    analyze.js                  — Pipeline utama: Turnstile → HMAC → rate limit → PostGIS/Nominatim → fixRegion → inferNetwork → Supabase INSERT
    result.js                   — GET /api/result?id=UUID (field aman saja, anon key)
    stats.js                    — Leaderboard per kota 24h (edge-cached 5 min)
    stats-national.js           — Leaderboard ISP nasional 7d (edge-cached 10 min)
    stats-trend.js              — Tren harian/jam per provinsi (edge-cached 10 min)
    alert-check.js              — Deteksi degradasi ISP + notifikasi Telegram
    keepalive.js                — Anti-pause Supabase free tier + DB size alert
    request-delete.js           — Hak hapus data (soft delete, UU PDP pasal 33)
    public/
      isp.js                    — Agregat per kota tanpa nama ISP (kebijakan netralitas)
    admin/
      stats.js                  — ISP nasional + meta provinsi (admin-only)
      samples.js                — Recent tests raw dengan semua kolom (admin-only)
      degradation.js            — Status degradasi ISP real-time (admin-only)
      wilayah.js                — Tree provinsi→kab→kec→kel + avg download (admin-only)
      backfill-geo.js           — Backfill PostGIS/Nominatim untuk rows tanpa kecamatan/kelurahan

supabase/
  migrations/                   — SQL migration files, jalankan manual di Supabase SQL Editor
supabase_schema.sql             — Full schema reference, selalu sync setelah migration

scripts/
  import-gadm.py                — Import GADM Level 4 GeoJSON ke Supabase via psycopg2
  export-daily.mjs              — Export 30 hari test_samples + daily_isp_summary ke JSON
  backfill-geocode.mjs          — Backfill geocoding untuk data legacy
  archive-to-storage.mjs        — Nightly export test_samples → Supabase Storage (NDJSON) + purge rows > 90 hari

.github/workflows/
  import-gadm.yml               — Manual dispatch: download GADM, import ke PostGIS
  backfill-geo.yml              — Cron tiap jam (menit ke-17 UTC): curl /api/admin/backfill-geo
  archive-storage.yml           — Cron 01:00 WIB (18:00 UTC): archive NDJSON ke Storage + purge > 90 hari

tailwind.config.js              — Tailwind config (content: public/**/*.html, public/**/*.js)
tailwind.input.css              — @tailwind base/components/utilities
package.json                    — devDeps: vitest v5, tailwindcss v3
```

---

## Environment Variables

Semua secret disimpan di **Cloudflare Pages → Settings → Environment Variables**.
**Jangan pernah hardcode secret di kode.**

| Variable | Dipakai di | Keterangan |
|----------|-----------|------------|
| `SUPABASE_URL` | semua functions | URL project Supabase |
| `SUPABASE_ANON_KEY` | SELECT publik via RPC | Aman di client, RLS berlaku |
| `SUPABASE_SERVICE_KEY` | INSERT, admin endpoints | **Server-only. Tidak pernah ke client.** |
| `TURNSTILE_SECRET` | analyze.js | Verifikasi Turnstile server-side |
| `HMAC_SECRET` | analyze.js | Sign/verify nonce anti-replay |
| `AES_KEY` | analyze.js | Enkripsi IP (hex 32 byte) |
| `ALERT_SECRET` | alert-check.js, keepalive.js | Proteksi endpoint dari abuse |
| `ADMIN_TOKEN` | semua /api/admin/* | Auth dashboard internal |
| `TELEGRAM_BOT_TOKEN` | alert-check.js, keepalive.js | Kirim notifikasi |
| `TELEGRAM_CHAT_ID` | alert-check.js, keepalive.js | Target chat/channel |
| `SUPABASE_DB_PASSWORD` | GitHub Actions import-gadm.yml | Direct psycopg2 connection ke DB |
| `SUPABASE_URL` _(GitHub)_ | GitHub Actions archive-storage.yml | Supabase REST API untuk archive |

**GitHub Actions Secrets** (di repo Settings → Secrets → Actions):
- `ADMIN_TOKEN` — sama dengan env var CF Pages
- `SITE_URL` — URL produksi (https://slololow.pages.dev)
- `SUPABASE_DB_PASSWORD` — password database Supabase
- `SUPABASE_URL` — sama dengan env var CF Pages (dipakai archive-storage.yml)
- `SUPABASE_SERVICE_KEY` — sama dengan env var CF Pages (dipakai archive-storage.yml)

---

## Handler Signature CF Pages Functions

```js
// BENAR
export async function onRequestPost({ request, env, waitUntil }) {}
export async function onRequestGet({ request, env }) {}

// SALAH — 'context' bukan nama yang dikenali CF Pages
export async function onRequestPost({ request, env, context }) {}
```

---

## Database (Supabase)

**Tabel utama:**
- `test_samples` — Raw data 34+ kolom. RLS: zero public policy, INSERT via service_role only.
  - `location_source`: `'gps'` | `'gps_low_accuracy'` | `'cf'` | `'none'`
  - GPS accuracy filter: akurasi > 500m → downgrade ke CF coords, source = `'gps_low_accuracy'`
  - IP tidak pernah plain text: `ip_daily_hash` (SHA-256) atau `ip_encrypted` (AES)
- `gadm_id4` — GADM Level 4 Indonesia (77.473 polygon kelurahan/desa, PostGIS GIST index)
- `daily_isp_summary` — Arsip ringkasan harian (pg_cron rollup)

**Views (anon SELECT):**
- `public_isp_stats` — Agregat 24 jam per kota/kec/kel, `HAVING COUNT(*) >= 2`
- `public_isp_national` — Agregat 7 hari per ISP nasional
- `public_province_trend` — Tren harian per provinsi

**RPC:**
- `postgis_reverse_geocode(p_lat, p_lon)` — Lookup kelurahan/kecamatan/kabupaten dari koordinat GPS

---

## Geocoding Pipeline

```
analyze.js menerima GPS coords
  ↓
GPS accuracy > 500m?
  ├─ Ya  → pakai CF coords, location_source = 'gps_low_accuracy'
  └─ Tidak → pakai GPS coords, location_source = 'gps'
  ↓
reverseGeocode(lat, lon, env) di nominatim.js
  ├─ 1. Coba postgis_reverse_geocode RPC → dapat kelurahan/kecamatan/kabupaten
  └─ 2. Fallback Nominatim (OSM) kalau PostGIS miss
  ↓
fixRegion() → normalisasi nama provinsi
inferNetworkByASN() → deteksi tipe jaringan (mobile/fixed/satellite)
  ↓
INSERT ke test_samples
  ↓
backfill-geo cron (tiap jam) → isi rows yang masih null kecamatan/kelurahan
```

---

## Konvensi

- **File**: `kebab-case.js`
- **Variabel/fungsi JS**: `camelCase`
- **Kolom DB**: `snake_case`
- **Import**: selalu dari `../../_lib/` — jangan duplikasi helper
- **Cache `/api/*`**: tidak pernah di-cache service worker (`sw.js`)
- **IP**: tidak pernah disimpan plain text — selalu di-hash (`ip_daily_hash`) atau di-enkripsi (`ip_encrypted`)
- **Komentar**: hanya jika WHY tidak obvious dari kode
- **CSS**: setelah mengubah Tailwind class di HTML/JS, jalankan `npm run build:css` untuk regenerate `tw.css`
- **CDN eksternal**: dilarang menambahkan baru — semua aset harus self-hosted di `public/`

---

## Menjalankan Test

```bash
npm install          # install dev deps (satu kali)
npm test             # jalankan semua 35 unit test
npm run test:watch   # watch mode saat development
```

Test ada di `functions/_lib/*.test.js`. Tambahkan test baru untuk setiap perubahan logika di `_lib/`.

---

## Build CSS

```bash
npm run build:css    # regenerate public/tw.css dari semua HTML/JS
```

Jalankan setiap kali menambah atau mengubah Tailwind class di file HTML/JS manapun.

---

## Deploy

Deploy otomatis via Cloudflare Pages setiap push ke `main`. Tidak ada langkah manual.

Untuk migration DB: jalankan file di `supabase/migrations/` secara manual di Supabase SQL Editor, lalu sync `supabase_schema.sql`.

---

## Hal yang Tidak Boleh Dilakukan

1. **Jangan simpan secret di kode** — semua dari env vars CF Pages
2. **Jangan cache `/api/*` di service worker** — sw.js hanya cache aset statis
3. **Jangan simpan IP plain text** — gunakan `ip_daily_hash` atau `ip_encrypted`
4. **Jangan gunakan `{ request, env, context }`** — gunakan `waitUntil` dari destructure langsung
5. **Jangan kirim `SUPABASE_SERVICE_KEY` ke client** — hanya untuk INSERT/write server-side
6. **Jangan tambahkan `index` meta tag ke admin.html dan result.html** — keduanya sudah `noindex`
7. **Jangan sebut nama ISP di statistik publik** — data internal saja, jaga netralitas
8. **Jangan ubah arah pengembangan tanpa tulis di ROADMAP.md terlebih dulu**
9. **Jangan tambahkan CDN eksternal baru** — semua aset harus self-hosted di `public/`
