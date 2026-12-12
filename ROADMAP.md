# ROADMAP — SlololoW

> **Dokumen ini adalah source of truth untuk semua pengembang dan AI agent yang mengerjakan repo ini.**
> Baca seluruh dokumen ini sebelum membuat perubahan apapun. Jika ingin mengubah arah pengembangan, tulis di bagian [Perubahan Arah](#perubahan-arah) sebelum mengimplementasikan.

---

## Ringkasan Eksekusi — Status Terkini

> Urutan ini mempertimbangkan: dampak langsung ke kualitas/keandalan, effort implementasi, dan constraint infra (CF Pages + Supabase free tier 500 MB).

| Fase | Item | Effort | Constraint | Status | Detail |
|------|------|--------|------------|--------|--------|
| **1 — Segera** | Anomali detection real-time (`isValidSample` diperluas) | S | Nol | ✅ Done | Logika di `analyze.js`. 4 validasi: dl > 1000 Mbps, ping < 2ms, ul/dl < 1%, loss > 50%. |
| **1 — Segera** | Deduplication unique index per menit | S | Nol | ⏭ Skip | Data duplikat legitimate sudah ada — user bisa tes berkali-kali. Rate limit 60 detik sudah cukup. |
| **1 — Segera** | Minimum sample threshold konsisten di views | S | Nol | ✅ Done | `HAVING COUNT(*) >= 2` di `public_isp_stats`, `>= 3` di `public_province_trend`. |
| **2 — Jangka Pendek** | Logging JSON terstruktur (`_lib/logger.js`) | S | Nol | ✅ Done | `makeLogger()` dipakai di analyze.js, alert-check.js, keepalive.js, admin-auth.js. |
| **2 — Jangka Pendek** | Alerting threshold sistem (error rate, Nominatim miss, zero insert) | M | Nol | ✅ Done | Zero insert 2 jam (jam kerja), cooldown 4 jam via CF Cache. |
| **2 — Jangka Pendek** | Data retention verification di `keepalive.js` | S | Nol | ✅ Done | COUNT > 31 hari + DB size alert via RPC `get_db_size_mb()`. |
| **3 — Kualitas Kode** | Unit test Vitest untuk fungsi kritis (`_lib/*.test.js`) | M | Nol | ✅ Done | 35 test cases: geo, supabase, nominatim, telegram — semua passed. Vitest v5. |
| **3 — Kualitas Kode** | Subresource Integrity (SRI) untuk CDN links | S | Nol | ✅ N/A | Tailwind, fonts, GeoJSON kini self-hosted — SRI tidak lagi relevan. |
| **3 — Kualitas Kode** | CLAUDE.md / onboarding engineer | S | Nol | ✅ Done | Stack, env vars, struktur, konvensi, commands, hal yang dilarang. Diupdate tiap sesi. |
| **3 — Kualitas Kode** | Self-host semua CDN eksternal | M | Nol | ✅ Done | tw.css (74KB), fonts/ woff2 latin, indonesia-provinces.geojson. Hapus tailwind CDN, Google Fonts, jsdelivr. |
| **4 — Compliance** | Hak hapus data (soft delete, `POST /api/request-delete`) | M | Nol | ✅ Done | UU PDP pasal 33. Soft delete null-kan PII, `deleted_at` timestamp, agregat tetap utuh. |
| **4 — Compliance** | Audit trail akses admin | S | ~1 MB/bulan DB | ✅ Done | Log via `makeLogger` di CF Workers Logs (bukan DB) — zero DB cost. |
| **5 — UX** | WCAG 2.1 AA audit + fix | M | Nol | ✅ Done | 15+ fix: skip link, aria-live, role, aria-expanded, gauge title/desc. |
| **5 — UX** | Error messages actionable (offline, DNS fail, timeout) | S | Nol | ✅ Done | 6 error types dengan pesan + aksi konkret. Deteksi `navigator.onLine` + DNS fail. |
| **5 — UX** | i18n bilingual ID/EN semua halaman publik | M | Nol | ✅ Done | LANG object + t() helper + data-i18n attributes. Semua teks hardcode di JS sudah di-i18n. |
| **5 — UX** | Auto-refresh stats.html (60 detik) | S | Nol | ✅ Done | `setInterval(fetchStats, 60_000)`. Countdown di tooltip tombol ↺. Reset saat klik manual. |
| **5 — UX** | Sortable columns tabel kabupaten/kota | S | Nol | ✅ Done | Klik header sort by nama/DL/UL/ping/N. Default sort by jumlah tes desc. |
| **6 — Monitoring** | Supabase DB size alert di `keepalive.js` | S | Nol | ✅ Done | Warn > 350 MB, alert Telegram > 400 MB via RPC `get_db_size_mb()`. |
| **6 — Monitoring** | `geo_source` / `location_source` kolom | S | Nol | ✅ Done | Values: `'gps'` \| `'gps_low_accuracy'` \| `'cf'` \| `'none'`. GPS accuracy filter: > 500m → `'gps_low_accuracy'`. |
| **7 — Backlog** | `endpoint_metrics` tabel + metrics per endpoint | M | ~1 MB/hari DB | ⏸ Tunda | Tunda sampai DB < 300 MB atau ada kebutuhan debug spesifik. |
| **7 — Backlog** | Core Web Vitals baseline + optimasi | M | Nol | ✅ Done | Self-host CSS+font eliminasi blocking CDN. `<link rel="preconnect">` ke Turnstile. |
| **7 — Backlog** | Disaster recovery documentation + export script | M | Nol | ✅ Done | `scripts/export-daily.mjs` — export 30 hari test_samples + daily_isp_summary ke JSON. |
| **7 — Backlog** | Tiered storage auto-archive | M | Nol | ✅ Done | Nightly export ke Supabase Storage (NDJSON) + purge > 90 hari. `scripts/archive-to-storage.mjs` + `.github/workflows/archive-storage.yml`. |
| **8 — Geodata** | PostGIS v3.6 + GADM Level 4 Indonesia | L | ~50 MB DB | ✅ Done | 77.473 polygon kelurahan/desa. Fungsi `postgis_reverse_geocode` RPC. GIST index. |
| **8 — Geodata** | GPS accuracy filter | S | Nol | ✅ Done | Akurasi > 500m → downgrade ke CF coords, `location_source = 'gps_low_accuracy'`. |
| **8 — Geodata** | Backfill geo cron (kecamatan/kelurahan null) | S | Nol | ✅ Done | GitHub Actions cron tiap jam (menit ke-17 UTC). `/api/admin/backfill-geo` PostGIS primary + Nominatim fallback. |
| **9 — Visualisasi** | Choropleth peta provinsi Indonesia | M | Nol | ✅ Done | SVG choropleth 33 provinsi. GeoJSON lokal (tidak ada CDN). Color ramp indigo by avg download. Tooltip hover. |
| **9 — Visualisasi** | Export CSV wilayah di admin dashboard | S | Nol | ✅ Done | Tombol ↓ CSV di section Sebaran Wilayah. Export tree provinsi→kab→kec→kel. |
| **9 — Visualisasi** | Export PDF laporan admin | S | Nol | ✅ Done | Tombol ↓ PDF di toolbar admin. Popup A4 print-ready: 4 summary cards, tabel ISP nasional, tabel kab/kota. window.print() tanpa library eksternal. |
| **10 — Kualitas Jaringan Lanjutan** | Quality score browsing (DNS time + TTFB ke endpoint sendiri) | S | Nol | 🔵 Planned | Ukur DNS resolution time (DoH ke 1.1.1.1) + TTFB ke CF Pages endpoint. Pure client-side, zero infra change. |
| **10 — Kualitas Jaringan Lanjutan** | Quality score video call (WebRTC tier rating) | S | Nol | 🔵 Planned | Kalkulasi dari upload + latency + jitter → tier: Excellent/Good/Fair/Poor. Zero infra change. |
| **10 — Kualitas Jaringan Lanjutan** | Quality score gaming (latency + jitter tier rating) | S | Nol | 🔵 Planned | Latency < 50ms + jitter < 10ms → tier: Pro/Casual/Playable/Laggy. Zero infra change. |
| **10 — Kualitas Jaringan Lanjutan** | Actual streaming buffer test (video clip self-hosted) | M | ~5–10 MB Storage | 🔵 Planned | Host video test clip di CF Pages atau Supabase Storage. Ukur throughput + stall events. Butuh video file self-hosted. |
| **10 — Kualitas Jaringan Lanjutan** | IPv6 connectivity check | S | Nol | 🔵 Planned | Fetch ke endpoint IPv6-only → deteksi apakah ISP sudah dukung IPv6. |
| **Tidak diprioritaskan** | Distributed tracing (OTEL collector) | L | Butuh server persistent | — | CF Workers stateless — CF-Ray header di log sudah cukup sebagai workaround. |
| **Tidak diprioritaskan** | Chaos engineering tooling | L | Tidak bisa di CF/Supabase | — | Simulasi manual (cabut env var sementara) sebagai pengganti. |
| **Tidak diprioritaskan** | ISP throttling detection | L | Butuh server baru | — | Butuh endpoint di berbagai port/protokol di luar CF. Tidak mungkin di free tier. |

**Effort:** S = < 1 hari, M = 1–3 hari, L = > 3 hari

---

## Visi

SlololoW adalah web app **pengukuran kecepatan internet** yang berjalan 100% di infrastruktur gratis (Cloudflare Pages + Supabase free tier). Mengukur download, upload, latensi, jitter, bufferbloat, dan packet loss dengan metodologi ilmiah — multi-stream TCP, loaded latency concurrent, grading A–F berbasis RFC 8290.

**Prinsip utama yang tidak boleh dilanggar:**
- Zero-cost infrastructure — tidak ada layanan berbayar wajib
- Privacy by design — IP tidak pernah disimpan plain text, GPS hanya dengan izin user
- CIA Triad dijaga di setiap lapisan (Confidentiality, Integrity, Availability)
- Single-page app — tidak ada routing, semua mengalir vertikal di satu layar
- Netralitas data — statistik publik tidak menyebut nama ISP, tidak menggiring opini
- Self-hosted assets — tidak ada CDN eksternal untuk aset frontend

---

## Arsitektur

```
Browser (public/)
  ├── index.html                  — UI utama (Tailwind self-hosted, SVG gauge, Turnstile invisible)
  ├── app.js                      — Measurement engine: idle ping → GPS → download+loaded ping → upload → packet loss
  ├── result.html                 — Share link per hasil tes (noindex)
  ├── stats.html                  — Statistik wilayah: choropleth, tren, tree kab/kec/kel, sortable
  ├── admin.html                  — Dashboard internal Komdigi (noindex, auth token)
  ├── api-docs.html               — Dokumentasi API publik + playground
  ├── privacy.html                — Kebijakan Privasi (ID/EN)
  ├── terms.html                  — Syarat Penggunaan (ID/EN)
  ├── offline.html                — Halaman offline PWA
  ├── manifest.json               — PWA manifest
  ├── sw.js                       — Service worker v6 (network-first, tidak pernah cache /api/*)
  ├── tw.css                      — Tailwind CSS minified self-hosted (74KB)
  ├── indonesia-provinces.geojson — GeoJSON 33 provinsi untuk choropleth
  ├── fonts/                      — Inter + JetBrains Mono woff2 latin (self-hosted)
  └── icons/                      — PWA icons

Cloudflare Functions (functions/)
  ├── _lib/
  │   ├── geo.js        — DIY_KAB, fixRegion(), MOBILE_ASN, inferNetworkByASN()
  │   ├── nominatim.js  — reverseGeocode(lat, lon, env): PostGIS primary → Nominatim fallback
  │   ├── admin-auth.js — checkToken(), unauth(), adminJson(), logAdminAccess()
  │   ├── telegram.js   — sendTelegram()
  │   ├── response.js   — SEC_HEADERS, publicJson()
  │   ├── supabase.js   — sbHeaders(), sbJsonHeaders(), periodToHours()
  │   └── logger.js     — makeLogger() structured JSON logging
  └── api/
      ├── ping.js           — Baseline ping + HMAC nonce + CF geo metadata
      ├── download.js       — Stream download (max 25 MB, 4s budget)
      ├── upload.js         — Upload sinkhole (max 2 MB)
      ├── analyze.js        — Pipeline: Turnstile → HMAC → rate limit → PostGIS/Nominatim → fixRegion → inferNetwork → Supabase
      ├── result.js         — GET /api/result?id=UUID
      ├── stats.js          — Leaderboard per kota 24h (edge-cached 5 min)
      ├── stats-national.js — Leaderboard ISP nasional 7d (edge-cached 10 min)
      ├── stats-trend.js    — Tren harian/jam per provinsi (edge-cached 10 min)
      ├── alert-check.js    — Deteksi degradasi ISP + notifikasi Telegram
      ├── keepalive.js      — Anti-pause Supabase + DB size alert
      ├── request-delete.js — Hak hapus data (soft delete, UU PDP)
      ├── public/isp.js     — Agregat per kota tanpa nama ISP
      └── admin/
          ├── stats.js        — ISP nasional + meta provinsi
          ├── samples.js      — Recent tests raw
          ├── degradation.js  — Status degradasi real-time
          ├── wilayah.js      — Tree provinsi→kab→kec→kel + avg download
          └── backfill-geo.js — Backfill PostGIS/Nominatim untuk rows tanpa kecamatan/kelurahan

Supabase PostgreSQL + PostGIS
  ├── test_samples           — Raw data 35+ kolom (RLS: INSERT service_role only)
  ├── gadm_id4               — GADM Level 4 (77.473 polygon, GIST index)
  ├── public_isp_stats       — View agregat 24 jam per kota/kec/kel (anon SELECT, HAVING >= 2)
  ├── public_isp_national    — View agregat 7 hari per ISP nasional (anon SELECT)
  ├── public_province_trend  — View tren harian per provinsi (anon SELECT)
  └── daily_isp_summary      — Arsip ringkasan harian

GitHub Actions
  ├── import-gadm.yml   — Manual: download GADM, import ke PostGIS (~15-20 menit)
  └── backfill-geo.yml  — Cron tiap jam menit ke-17 UTC: backfill kecamatan/kelurahan null
  └── archive-storage.yml — Cron 01:00 WIB (18:00 UTC): export NDJSON ke Storage + purge > 90 hari
```

---

## Kolom Database (test_samples)

| Kategori | Kolom |
|----------|-------|
| Identity | `id` (UUID), `created_at` |
| Privacy | `ip_daily_hash` (SHA-256), `ip_encrypted` (AES) |
| ISP | `isp_asn`, `isp_name` |
| Geo Cloudflare | `city`, `region`, `region_code`, `country`, `postal_code`, `latitude`, `longitude`, `timezone` |
| Geo PostGIS/GPS | `kelurahan`, `kecamatan`, `kabupaten`, `display_address`, `location_source`, `gps_accuracy_m`, `geo_source` |
| Jaringan | `http_protocol`, `edge_colo`, `inferred_network` |
| Pengukuran | `download_mbps`, `upload_mbps`, `idle_ping_ms`, `jitter_ms`, `download_loaded_ping_ms`, `upload_loaded_ping_ms`, `bufferbloat_grade`, `packet_loss_pct` |
| Hardware | `hardware_concurrency`, `device_memory_gb` |
| Validasi | `is_valid_sample`, `invalid_reason`, `deleted_at` |

**`location_source` values:**
- `'gps'` — koordinat GPS presisi, akurasi ≤ 500m
- `'gps_low_accuracy'` — GPS ada tapi akurasi > 500m, koordinat CF dipakai
- `'cf'` — koordinat dari Cloudflare edge (city-level)
- `'none'` — tidak ada koordinat

---

## Env Vars yang Dibutuhkan

| Variable | CF Pages | GitHub Actions | Keterangan |
|----------|----------|---------------|------------|
| `SUPABASE_URL` | ✅ | ✅ | URL project Supabase |
| `SUPABASE_ANON_KEY` | ✅ | — | Anon key, aman di client |
| `SUPABASE_SERVICE_KEY` | ✅ | ✅ | Service role, server-only |
| `TURNSTILE_SECRET` | ✅ | — | Cloudflare Turnstile |
| `HMAC_SECRET` | ✅ | — | Nonce anti-replay |
| `AES_KEY` | ✅ | — | Enkripsi IP (hex 32 byte) |
| `ALERT_SECRET` | ✅ | — | Proteksi endpoint alert/keepalive |
| `ADMIN_TOKEN` | ✅ | ✅ | Auth dashboard admin |
| `TELEGRAM_BOT_TOKEN` | ✅ | — | Bot notifikasi |
| `TELEGRAM_CHAT_ID` | ✅ | — | Target chat/channel |
| `SUPABASE_DB_PASSWORD` | — | ✅ | Direct DB (import GADM) |
| `SITE_URL` | — | ✅ | URL produksi untuk backfill cron |

---

## Keputusan Teknis Penting

### PostGIS vs Nominatim-only

Awalnya geocoding 100% via Nominatim (OSM). Diganti ke PostGIS sebagai primary karena:
- Nominatim sering timeout / rate-limit untuk volume tinggi
- Nominatim tidak selalu return kelurahan (hanya kecamatan)
- PostGIS GADM Level 4 memberi coverage 100% kelurahan/desa Indonesia jika koordinat masuk polygon
- Nominatim tetap dipakai sebagai fallback kalau PostGIS miss (koordinat di laut, di luar Indonesia, dll.)

### GPS Accuracy Filter

GPS akurasi > 500m (misal di dalam gedung) tidak reliable untuk geocoding kelurahan. Solusi: downgrade ke CF coords (city-level) dan tandai `location_source = 'gps_low_accuracy'`. CF coords memiliki akurasi ~1–5km, cukup untuk kabupaten.

### HAVING COUNT >= 2 (bukan >= 5)

View `public_isp_stats` pakai `HAVING COUNT(*) >= 2` agar kabupaten/kota dengan data sedikit tetap muncul. Di awal threshold = 5 tapi terlalu ketat untuk daerah-daerah baru yang baru punya 2–3 sampel.

### Self-hosted CDN

Semua aset frontend di-serve dari CF Pages:
- Tailwind CSS: di-generate via `npm run build:css` → 24KB (vs 380KB Play CDN)
- Google Fonts: hanya subset latin, 6 file woff2 (inter + jbmono)
- GeoJSON Indonesia: 300KB lokal vs fetch dari jsdelivr saat runtime
- Alasan: keandalan (tidak bergantung pihak ketiga), performa (CF edge cache), dan privasi (tidak ada request ke Google/jsDelivr)

### Service Worker Cache Versioning

SW cache di-bump versinya (v5→v6) setiap kali ada aset baru atau breaking change di JS/CSS. Ini memastikan semua user mendapat versi terbaru. SW hanya cache aset statis, tidak pernah cache `/api/*`.

### Backfill via GitHub Actions

User bisa trigger workflow dari GitHub mobile. Ini memungkinkan operasi admin (import GADM, backfill geo) tanpa perlu akses komputer. Cron backfill tiap jam menjaga data baru selalu ter-geocode.

---

## Backlog

| Item | Prioritas | Keterangan |
|---|---|---|
| `endpoint_metrics` tabel | Rendah | Tunda sampai DB < 300 MB. Perlu ~1 MB/hari. |
| Peta choropleth level kabupaten | Sedang | Butuh GeoJSON kabupaten Indonesia (~2MB simplified). PostGIS bisa serve tapi berat. |
| Peta choropleth level kecamatan | Rendah | Butuh GeoJSON kecamatan Indonesia (~5MB). PostGIS bisa serve tapi berat. |
| Notifikasi email (selain Telegram) | Rendah | Butuh SMTP atau Resend/Mailgun — tambah dependency. |

---

## Perubahan Arah

> Catat di sini sebelum mengimplementasikan perubahan besar.

### 2024-12 — Hapus fitur AI

**Dihapus:** AI diagnosis (Gemini API), AI map summary, AI alert narrative.

**Alasan:** Gemini API berbayar, bertentangan prinsip zero-cost. Data diagnosis AI tidak dipakai user. Sentry + structured logging sudah cukup untuk debugging.

**Files dihapus:**
- `functions/api/chat.js`
- `functions/api/map-summary.js`
- `functions/api/admin/report.js`

**Files dimodifikasi:**
- `analyze.js` — dihapus `callGemini()`, `ai_diagnosis` dari INSERT
- `alert-check.js` — dihapus `generateDegradationNarrative()`
- `index.html` — dihapus diagCard, chatWrap, thinkBox
- `app.js` — dihapus `renderDiag()`, `sendChat()`
- `result.html` — dihapus section Diagnosis AI
- `admin.html` — dihapus AI Report section
- `stats.html` — dihapus AI Map Summary panel

**Env var tidak lagi diperlukan:** `GEMINI_API_KEY` bisa dihapus dari CF Pages settings.

---

### 2026-12 — PostGIS + GADM Level 4

**Ditambahkan:** Reverse geocoding lokal via PostGIS sebagai primary, Nominatim sebagai fallback.

**Alasan:** Nominatim sering tidak return kelurahan. PostGIS GADM Level 4 memberi coverage lengkap 77.473 kelurahan/desa Indonesia.

**Files baru:**
- `supabase/migrations/20261211_postgis_gadm.sql` — tabel `gadm_id4` + RPC `postgis_reverse_geocode`
- `scripts/import-gadm.py` — import GeoJSON GADM ke Supabase
- `.github/workflows/import-gadm.yml` — workflow import via GitHub Actions
- `.github/workflows/backfill-geo.yml` — cron backfill tiap jam

**Files dimodifikasi:**
- `functions/_lib/nominatim.js` — tambah `postgisGeocode()`, refactor ke `nominatimGeocode()`, `reverseGeocode()` jadi orchestrator
- `functions/api/analyze.js` — GPS accuracy filter, pass `env` ke `reverseGeocode`
- `functions/api/admin/backfill-geo.js` — semua location_source, PostGIS primary

---

---

### 2026-12 — Tiered Storage (archive-to-storage)

**Ditambahkan:** Nightly export test_samples ke Supabase Storage + purge rows > 90 hari.

**Alasan:** Supabase free tier 500 MB akan penuh seiring waktu. Raw data diarsipkan ke Supabase Storage (1 GB free) dalam format NDJSON, Supabase hanya menyimpan 90 hari hot data.

**Files baru:**
- `scripts/archive-to-storage.mjs` — export kemarin's rows → bucket archive-slololow, lalu DELETE rows > 90 hari
- `.github/workflows/archive-storage.yml` — cron 01:00 WIB (18:00 UTC) tiap malam
- Supabase Storage bucket: `archive-slololow` (private)

**GitHub Secrets baru:** `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`
### 2026-12 — Self-host semua CDN eksternal

**Dihapus dependensi:** `cdn.tailwindcss.com`, `fonts.googleapis.com`, `fonts.gstatic.com`, `cdn.jsdelivr.net`

**Alasan:** Keandalan (tidak bergantung pihak ketiga), performa (CF edge), privasi (tidak ada request ke Google).

**Files baru:**
- `public/tw.css` — Tailwind CSS minified (generated)
- `public/fonts/` — Inter + JetBrains Mono woff2 latin
- `public/indonesia-provinces.geojson` — GeoJSON 33 provinsi
- `tailwind.config.js`, `tailwind.input.css` — build config
