# ROADMAP — SlololoW

> **Dokumen ini adalah source of truth untuk semua pengembang dan AI agent yang mengerjakan repo ini.**
> Baca seluruh dokumen ini sebelum membuat perubahan apapun. Jika ingin mengubah arah pengembangan, tulis di bagian [Perubahan Arah](#perubahan-arah) sebelum mengimplementasikan.

---

## Ringkasan Eksekusi — Urutan Realistis

> Urutan ini mempertimbangkan: dampak langsung ke kualitas/keandalan, effort implementasi, dan constraint infra (CF Pages + Supabase free tier 500 MB). Item yang bergantung satu sama lain dikelompokkan bersama.

| Fase | Item | Effort | Constraint | Status | Detail |
|------|------|--------|------------|--------|--------|
| **1 — Segera** | Anomali detection real-time (`isValidSample` diperluas) | S | Nol | ✅ Done | Logika di `analyze.js`. 4 validasi baru: dl > 1000 Mbps, ping < 2ms, ul/dl < 1%, loss > 50%. |
| **1 — Segera** | Deduplication unique index per menit | S | Nol | ⏭ Skip | Data duplikat legitimate sudah ada — user bisa tes berkali-kali. Rate limit 60 detik sudah cukup. |
| **1 — Segera** | Minimum sample threshold konsisten di views | S | Nol | ✅ Done | `HAVING COUNT(*) >= 5` di `public_isp_stats`, `>= 3` di `public_province_trend`. |
| **2 — Jangka Pendek** | Logging JSON terstruktur (`_lib/logger.js`) | S | Nol | ✅ Done | `makeLogger()` dipakai di analyze.js, alert-check.js, keepalive.js, admin-auth.js. |
| **2 — Jangka Pendek** | Alerting threshold sistem (error rate, Nominatim miss, zero insert) | M | Nol | ✅ Done | Zero insert 2 jam (jam kerja), cooldown 4 jam via CF Cache. |
| **2 — Jangka Pendek** | Data retention verification di `keepalive.js` | S | Nol | ✅ Done | COUNT > 31 hari + DB size alert via RPC `get_db_size_mb()`. |
| **3 — Kualitas Kode** | Unit test Vitest untuk fungsi kritis (`_lib/*.test.js`) | M | Nol | ✅ Done | 24 test cases: geo, supabase, nominatim — semua passed. |
| **3 — Kualitas Kode** | Subresource Integrity (SRI) untuk CDN links | S | Nol | ⏭ Skip | Tailwind Play CDN: hash tidak fixed. Turnstile: CF larang SRI. Tidak applicable. |
| **3 — Kualitas Kode** | CLAUDE.md / onboarding engineer | S | Nol | ✅ Done | Stack, env vars, handler signature CF Pages, konvensi, cara test, hal yang dilarang. |
| **4 — Compliance** | Hak hapus data (soft delete, `POST /api/request-delete`) | M | Nol | ✅ Done | UU PDP pasal 33. Soft delete null-kan PII, `deleted_at` timestamp, agregat tetap utuh. |
| **4 — Compliance** | Audit trail akses admin | S | ~1 MB/bulan DB | ✅ Done | Log via `makeLogger` di CF Workers Logs (bukan DB) — zero DB cost. |
| **5 — UX** | WCAG 2.1 AA audit + fix (`aria-label`, `role="status"`, kontras) | M | Nol | ✅ Done | 15+ fix: skip link, aria-live, role, aria-expanded, gauge title/desc. |
| **5 — UX** | Error messages actionable (offline, DNS fail, timeout) | S | Nol | ✅ Done | 6 error types dengan pesan + aksi konkret. Deteksi `navigator.onLine` + DNS fail. |
| **6 — Monitoring** | Supabase DB size alert di `keepalive.js` | S | Nol | ✅ Done | Warn > 350 MB, alert Telegram > 400 MB via RPC `get_db_size_mb()`. |
| **6 — Monitoring** | `geo_source` kolom (nominatim/postgis/manual/cf_fallback) | S | Nol | ✅ Done | ALTER TABLE + set saat INSERT di analyze.js. |
| **7 — Backlog** | `endpoint_metrics` tabel + metrics per endpoint | M | ~1 MB/hari DB | ⏸ Tunda | Tunda sampai DB < 300 MB atau ada kebutuhan debug spesifik. |
| **7 — Backlog** | Core Web Vitals baseline + optimasi | M | Nol | ✅ Done | `<link rel="preconnect">` ke fonts.gstatic.com, CDN Tailwind, Turnstile di 4 HTML. |
| **7 — Backlog** | Disaster recovery documentation + export script | M | Nol | ✅ Done | `scripts/export-daily.mjs` — export 30 hari test_samples + daily_isp_summary ke JSON. |
| **Tidak diprioritaskan** | Distributed tracing (OTEL collector) | L | Butuh server persistent | — | CF Workers stateless — CF-Ray header di log sudah cukup sebagai workaround. |
| **Tidak diprioritaskan** | Chaos engineering tooling | L | Tidak bisa di CF/Supabase | — | Simulasi manual (cabut env var sementara) sebagai pengganti. |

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

---

## Arsitektur

```
Browser (public/)
  ├── index.html       — UI utama (Tailwind CDN, SVG gauge, Turnstile invisible)
  ├── app.js           — Measurement engine: idle ping → GPS → download+loaded ping → upload → packet loss, IndexedDB history
  ├── result.html      — Share link per hasil tes (noindex, field aman saja)
  ├── stats.html       — Statistik wilayah: tree kabupaten/kecamatan/kelurahan, choropleth, tren
  ├── admin.html       — Dashboard internal Komdigi (noindex, auth token)
  ├── api-docs.html    — Dokumentasi API publik + playground
  ├── privacy.html     — Kebijakan Privasi (ID/EN)
  ├── terms.html       — Syarat Penggunaan (ID/EN)
  ├── offline.html     — Halaman offline PWA
  ├── manifest.json    — PWA manifest
  ├── sw.js            — Service worker (network-first, tidak pernah cache /api/*)
  └── icons/           — PWA icons (icon-192.png, icon-512.png)

Cloudflare Functions (functions/)
  ├── _lib/
  │   ├── geo.js        — Single source of truth: DIY_KAB, fixRegion(), MOBILE_ASN, inferNetworkByASN()
  │   └── admin-auth.js — Single source of truth: checkToken(), unauth(), adminJson()
  └── api/
      ├── ping.js           — Baseline ping + HMAC nonce + seluruh CF geo metadata
      ├── download.js       — Stream download (max 25 MB, 4s budget)
      ├── upload.js         — Upload sinkhole (max 2 MB, buang bytes)
      ├── analyze.js        — Pipeline utama: Turnstile → HMAC → rate limit → Nominatim → fixRegion → inferNetworkByASN → Supabase
      ├── result.js         — GET /api/result?id=UUID (field aman saja, anon key)
      ├── stats.js          — Leaderboard ISP per kota (edge-cached 5 min)
      ├── stats-national.js — Leaderboard ISP nasional (edge-cached 10 min)
      ├── stats-trend.js    — Tren harian/jam per provinsi (edge-cached 10 min)
      ├── alert-check.js    — Deteksi degradasi ISP + notifikasi Telegram
      ├── keepalive.js      — Anti-pause Supabase free tier
      ├── public/
      │   └── isp.js        — Agregat per kota tanpa nama ISP (kebijakan netralitas)
      └── admin/
          ├── stats.js      — ISP nasional + meta provinsi; region DIY dikoreksi via fixRegion()
          ├── samples.js    — Recent tests raw; region DIY dikoreksi sebelum dikirim
          ├── degradation.js — Status degradasi ISP real-time
          ├── wilayah.js    — Tree provinsi→kabupaten→kecamatan→kelurahan + avg download
          └── backfill-geo.js — Backfill Nominatim untuk rows GPS lama (admin-only, sekali pakai)

Supabase
  ├── test_samples        — Raw data 34 kolom (RLS: zero public policy, INSERT via service_role only)
  ├── public_isp_stats    — View agregat 24 jam per kota/kecamatan/kelurahan (anon SELECT)
  ├── public_isp_national — View agregat 7 hari per ISP nasional (anon SELECT)
  ├── public_province_trend — View tren harian per provinsi (anon SELECT)
  └── daily_isp_summary   — Arsip ringkasan harian (pg_cron rollup, setelah raw > 30 hari dihapus)
```

---

## Kolom Database (test_samples) — 35 kolom

| Kategori | Kolom |
|----------|-------|
| Identity | `id`, `created_at` |
| Privacy | `ip_daily_hash`, `ip_encrypted` |
| ISP | `isp_asn`, `isp_name` |
| Geo Cloudflare | `city`, `region`, `region_code`, `country`, `postal_code`, `latitude`, `longitude`, `timezone` |
| Geo Nominatim/GPS | `kelurahan`, `kecamatan`, `kabupaten`, `display_address`, `location_source`, `gps_accuracy_m` |
| Jaringan | `http_protocol`, `edge_colo` |
| Pengukuran | `download_mbps`, `upload_mbps`, `idle_ping_ms`, `jitter_ms`, `download_loaded_ping_ms`, `upload_loaded_ping_ms`, `bufferbloat_grade`, `packet_loss_pct` |
| Hardware | `inferred_network`, `hardware_concurrency`, `device_memory_gb` |
| Validasi | `is_valid_sample` |

---

## Env Vars yang Dibutuhkan

| Variabel | Keterangan | Cara Generate |
|----------|-----------|---------------|
| `HMAC_SECRET` | Kunci HMAC untuk nonce signing | `openssl rand -hex 32` |
| `TURNSTILE_SECRET` | Cloudflare Turnstile secret key | dash.cloudflare.com |
| `SUPABASE_URL` | URL project Supabase | Supabase dashboard |
| `SUPABASE_SERVICE_KEY` | Service role key (bypass RLS) | Supabase dashboard |
| `SUPABASE_ANON_KEY` | Anon key (untuk stats publik) | Supabase dashboard |
| `AES_KEY` | 32-byte hex untuk enkripsi IP | `openssl rand -hex 32` |

---

## Log Pengembangan

### v0.1 — Initial commit
**Commit:** `765bac0`
**Tanggal:** 2 Desember 2026
- Node.js/Express speed test dasar
- Pengukuran DL/UL/ping sederhana
- Integrasi Gemini Flash pertama kali

### v0.2 — Full-stack Gemini Flash AI speed test
**Commit:** `65c2897`
- Tambah Supabase untuk penyimpanan hasil
- UI dengan gauge SVG
- Diagnosis AI dalam Bahasa Indonesia

### v1.0 — Rebuild arsitektur ke Cloudflare Pages (Blueprint V2)
**Commit:** `6286405`
**Alasan rebuild:** Blueprint V2 yang di-upload user menentukan arsitektur zero-cost dengan fitur keamanan berlapis yang tidak bisa dicapai dengan Node.js/Express.

Perubahan besar:
- Migrasi total dari Node.js/Express → Cloudflare Pages/Functions
- Tambah Bufferbloat detection (idle ping vs loaded ping, grade A–F)
- Tambah Cloudflare Turnstile (invisible CAPTCHA)
- Tambah HMAC nonce anti-replay (3–60s window, CF Cache store)
- Tambah quantized AI prompt cache (key: ASN+city+speed+ping+bloat bucket, TTL 1 jam)
- Upgrade ke Gemini Flash dengan JSON schema strict
- Tambah PWA support (manifest.json + sw.js)
- Multi-stream download (3 paralel, max 5 MB / 4s)
- Daily rotating IP hash untuk rate limiting privacy-safe
- Supabase RLS zero public policy
- pg_cron rollup harian + arsip `daily_isp_summary`

### v1.1 — Encrypted IP + Full geo Cloudflare + Nominatim reverse geocoding
**Commit:** `347677f`
**Alasan:** User ingin data sedetail mungkin tanpa mengorbankan CIA Triad.

Perubahan:
- IP asli disimpan sebagai `ip_encrypted` (AES-256-GCM, env var `AES_KEY`)
- Semua field `request.cf` diekspos: latitude, longitude, postalCode, timezone, regionCode
- Reverse geocoding via Nominatim (OpenStreetMap, gratis, no API key) → kelurahan/kecamatan/kabupaten
- Tambah 8 kolom baru di DB
- Spatial index (ll_to_earth) untuk query radius

### v1.2 — GPS browser dengan CF fallback
**Commit:** `92a0b93`
**Alasan:** Koordinat Cloudflare hanya city-level; GPS browser memberikan akurasi kelurahan yang nyata.

Perubahan:
- `getUserLocation()` di app.js: request GPS browser (8s timeout)
- Jika user tolak/timeout → fallback otomatis ke koordinat CF
- GPS popup muncul setelah idle ping selesai (tidak memblokir pengukuran)
- `location_source` field: `'gps'` / `'cf'` / `'none'`
- `gps_accuracy_m` field: radius akurasi GPS dalam meter
- Server prioritaskan koordinat GPS untuk Nominatim reverse geocoding

### v1.3 — Fix payload: bufferbloat, inferred_network, hardware
**Commit:** `49b8a8b`
**Alasan:** Bug — 4 kolom di DB selalu null karena tidak dikirim dari client.

Perubahan:
- `bufferbloat_grade` dihitung dan dikirim ke payload
- `inferred_network` di-infer dari kecepatan + effectiveType (Fiber 10G / Fiber / Cable / DSL / 4G / 3G)
- `hardware_concurrency` dan `device_memory_gb` dikirim eksplisit
- UI `eNetwork` sekarang tampilkan `inferred_network` bukan raw `effectiveType`

### v1.4 — Naikkan download cap ke 25 MB
**Commit:** `eb323ee`
**Alasan:** 5 MB terlalu kecil untuk koneksi cepat (Fiber 100 Mbps habis dalam <1 detik, tidak akurat). 25 MB layak karena:
- Cloudflare zero egress fee — tidak ada biaya bandwidth
- Streaming adalah I/O-bound — network wait tidak dihitung sebagai CPU time (limit 10ms)
- Hard cap 4 detik sudah ada di kode, mencegah request liar
- Default request size juga naik dari 2 MB → 5 MB

Perubahan:
- `download.js`: hard cap `5_000_000` → `25_000_000` bytes
- `download.js`: default bytes `2000000` → `5000000`

### v1.5 — Deploy ke Cloudflare Pages + fix 2 bug kritis blocking production
**Commits:** `9879e5a`, `2d48432`, `5c41898`, `6b774f8`, `2a1ed7a`
**Alasan:** Deploy pertama ke production mengungkap bug yang tidak kelihatan di development.

Infrastruktur yang disiapkan:
- Supabase project dibuat, `supabase_schema.sql` dijalankan (+ fix: `CREATE EXTENSION cube`/`earthdistance` wajib sebelum `ll_to_earth` index bisa dipakai)
- Cloudflare Turnstile widget dibuat (mode Invisible, hostname `pages.dev`), site key dipasang di `index.html`
- Google AI Studio Gemini Flash key dibuat
- Cloudflare Pages project `slololow` di-deploy via GitHub integration (build output: `public/`), 7 env vars diisi
- Live di **slololow.pages.dev**

Bug kritis yang ditemukan & diperbaiki saat testing end-to-end:
1. **`ReferenceError: finalNetwork` before initialization** (`app.js`) — variabel dipakai di UI update sebelum dideklarasikan (temporal dead zone). Fix: pindahkan deklarasi `inferNetwork()`/`finalNetwork` ke atas sebelum dipakai.
2. **`TypeError` crash di `/api/analyze`** (`analyze.js`) — handler destructuring `{ request, env, context }` salah; di Cloudflare Pages Functions, `waitUntil` adalah properti langsung dari argumen handler, bukan nested di field `context`. Akibatnya crash setiap kali `SUPABASE_URL`+`SUPABASE_SERVICE_KEY` terisi (500 Internal Server Error, HTML generik dari Cloudflare). Fix: destructure `waitUntil` langsung.
3. **Field-name mismatch render diagnosis** (`app.js`) — `renderDiag()` dan ISP pill dibuat untuk skema response yang tidak pernah dikirim backend (`d.diagnosis_id`, `d.qoe_ratings.competitive_gaming`, `result.isp_name` flat). Response asli: `{ ok, diagnosis: {diagnosis, tip, streaming_4k, video_call, gaming, score}, geo, from_cache }`. Akibatnya diagnosis/tip/rating QoE/ISP pill semua tampil `—` meski Gemini Flash sukses. Fix: baca field sesuai response asli.

Hasil test end-to-end (9 Des 2026): pengukuran DL/UL/ping/bufferbloat/packet loss sukses, diagnosis Gemini Flash dalam Bahasa Indonesia tampil lengkap, ISP pill (LIFEMEDIA, Telkomsel) tampil benar, data masuk ke `test_samples` (5 rows) dan ter-agregasi di view `public_isp_stats` sampai level kecamatan (Gondomanan, Banguntapan).

**Pelajaran penting:** Cloudflare Pages Functions handler signature itu `({ request, env, waitUntil, params, next, data })` — bukan `{ request, env, context }`. Jangan ulangi kesalahan ini di function baru.

### v1.6 — PWA icons + error state UI
**Commit:** `176c7ae`

Perubahan:
- `public/icons/icon-192.png` dan `icon-512.png` dibuat (logo petir indigo, konsisten dengan header app) — hilangkan 404 warning manifest.json
- Error banner baru di UI (`#errorBanner` di `index.html`) — kartu merah dengan judul + detail, bisa ditutup manual
- `ERROR_MESSAGES` map di `app.js`: 16 error code dari `analyze.js` (`turnstile_failed`, `nonce_expired`, `rate_limited`, `bad_download`, dll) dipetakan ke pesan Bahasa Indonesia yang actionable
- `startTest()` sekarang melempar error bertag `.code` saat `result.ok === false` dari `/api/analyze`, bukan diam-diam lanjut render diagnosis kosong seperti sebelumnya
- Catch block mendeteksi `AbortError` (timeout 12s habis) dan `TypeError` (koneksi terputus) terpisah dari error code backend, masing-masing dapat pesan sendiri

### v1.7 — Privacy/ToS, Sentry, branch strategy, halaman statistik nasional
**Commits:** `7acc68c`, `f5137f7`, `481a257`, `92193f2`, dan beberapa commit docs

Perubahan:
- `public/privacy.html` + `public/terms.html` — selesaikan seluruh sisa prioritas tinggi
- Branch `dev` dibuat untuk alur kerja testing sebelum merge ke `main`
- Sentry Loader Script dipasang (client-side) untuk monitoring error produksi otomatis
- Dikonfirmasi Gemini Flash masih Free tier — tidak ada risiko tagihan
- Dites lintas perangkat (laptop, tablet, HP) — semua lancar
- **Halaman statistik publik baru** (`public/stats.html`):
  - View `public_isp_national` — leaderboard ISP nasional, agregat 7 hari, lintas kota/provinsi
  - View `public_province_trend` — tren harian per provinsi, baca langsung dari raw `test_samples` (bukan nunggu arsip 30 hari)
  - Endpoint `functions/api/stats-national.js` dan `functions/api/stats-trend.js`, cache edge 10 menit
  - Grafik line chart SVG vanilla (tanpa library eksternal), menampilkan top 5 provinsi
  - Kolom `region` ditambahkan ke `daily_isp_summary` untuk konsistensi arsip jangka panjang

### v2.0 — Alert otomatis degradasi ISP
**Tanggal:** 9 Des 2026

Perubahan:
- `functions/api/alert-check.js` (baru): endpoint `GET /api/alert-check` — deteksi degradasi ISP via RPC `check_isp_degradation()`, kirim notifikasi ke Telegram, cooldown 2 jam per ISP via CF Cache. Dilindungi header `X-Alert-Secret` atau param `?secret=`. Dipanggil oleh external cron gratis (cron-job.org setiap 15 menit).
- `supabase_schema.sql`: tambah SQL function `check_isp_degradation()` — bandingkan avg DL/ping 1 jam terakhir vs baseline 1–7 jam sebelumnya. Ambang: DL turun >30% ATAU ping naik >50%. Window recent: min 2 sampel. Window baseline: min 3 sampel.
- `README.md`: tambah section "Setup Alert Otomatis Degradasi ISP" (Telegram bot setup, cron-job.org, test manual). Tambah 3 env var opsional (`ALERT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).
- `ROADMAP.md`: tandai Alert otomatis ✅.

Env var baru (semua opsional — fitur hanya aktif jika diisi):
- `ALERT_SECRET` — proteksi endpoint dari akses liar
- `TELEGRAM_BOT_TOKEN` — token dari BotFather
- `TELEGRAM_CHAT_ID` — chat ID grup/channel tujuan notifikasi

Desain keputusan:
- **Kenapa HTTP endpoint + external cron, bukan Cloudflare Cron Trigger?** — CF Cron Trigger hanya ada di Workers, bukan Pages Functions. Workaround: endpoint HTTP + cron-job.org (gratis, 1 menit granularity).
- **Kenapa CF Cache untuk cooldown?** — Ephemeral, zero-cost, cukup untuk use case ini. Alternatif (Supabase row) butuh kolom baru + RLS tuning dan overhead DB untuk operasi sederhana.
- **Kenapa `SECURITY DEFINER` di SQL function?** — `check_isp_degradation()` perlu baca `test_samples` yang zero public RLS. `SECURITY DEFINER` + `GRANT EXECUTE TO service_role` memastikan hanya backend (via service_role key) yang bisa memanggil, bukan anon.

### v1.9 — Peta choropleth provinsi
**Tanggal:** 9 Des 2026

Perubahan:
- `public/stats.html`: section baru "Peta Kecepatan per Provinsi" — peta SVG Indonesia 38 provinsi menggunakan equirectangular projection (vanilla JS, tanpa D3 atau library eksternal). GeoJSON di-fetch dari CDN jsdelivr (`superpikar/indonesia-geojson`). Provinsi diwarnai berdasarkan rata-rata kecepatan unduh 30 hari (ramp indigo: abu = no data, biru tua = lambat, indigo cerah = cepat). Tooltip hover: nama provinsi, DL/UL/ping, jumlah sampel.
- Refactor: `loadTrend` dipecah jadi `renderTrend(rows)` + satu fetch `/api/stats-trend` yang hasilnya dibagi ke trend chart dan choropleth (sebelumnya fetch dua kali).
- `PROV_MAP`: mapping 34 provinsi CF English → Indonesian GeoJSON name + normalisasi lowercase untuk fuzzy match.

### v1.8 — Sentry server-side + API playground
**Tanggal:** 9 Des 2026

Perubahan:
- `analyze.js`: tambah `reportToSentry()` — kirim error ke Sentry HTTP API (`/api/{projectId}/store/`) tanpa library npm. Parse `SENTRY_DSN` env var langsung. Gagal secara diam-diam jika DSN tidak diisi. Dipanggil saat Gemini Flash error/timeout (sebelumnya error ini tidak terdeteksi di server).
- `public/api-docs.html`: tambah section "Coba Langsung" — form interaktif dengan field `city`, `isp`, `limit`; tombol kirim request; tampil URL yang digunakan + respons JSON. Tanpa library tambahan.
- `ROADMAP.md`: tandai Sentry server-side ✅ dan API publik ✅ (sudah ada sejak v1.7 tapi belum ditandai).

Env var baru (opsional):
- `SENTRY_DSN` — DSN dari Sentry dashboard. Format: `https://PUBLIC_KEY@o{ORG}.ingest.sentry.io/{PROJECT_ID}`. Jika tidak diisi, tidak ada efek sampingnya.

### v2.1 — Breakdown kualitas internet per kota + refactor API publik
**Tanggal:** 10 Des 2026

Perubahan:
- `public/stats.html`: section baru "Kualitas Internet per Kota (24 jam)" — tabel kota/kecamatan/provinsi + DL/UL/ping/sampel. Kolom pencarian real-time (filter tanpa reload). Data dari `/api/public/isp`.
- `functions/api/public/isp.js`: refactor sesuai kebijakan netralitas data — hapus filter `?isp=` dan field `isp_name` dari response publik. Response kini agregat per kota (weighted average lintas semua ISP yang aktif di kota tersebut). Tambah field `note` yang menjelaskan kebijakan.
- `public/api-docs.html`: update playground (hapus input ISP), tabel parameter, contoh response.
- `public/index.html` + `public/app.js`: tambah badge presisi lokasi — `📍 GPS · akurat ±Xm` (hijau) atau `🌐 Perkiraan kota` (kuning) di baris ISP pill setelah tes selesai.


### v2.2 — Polish UI/UX: dark/light theme, bahasa ID/EN, kompak responsif
**Tanggal:** 10 Des 2026

Perubahan:
- `public/index.html`: dark/light theme toggle (☀️/🌙) — `data-theme="dark"` di `<html>`, CSS override `html[data-theme="light"]` untuk semua class Tailwind relevan. Tersimpan di `localStorage`.
- `public/index.html`: toggle bahasa ID/EN — `LANG_DATA` object dengan semua key teks UI, `window.t(key)` global, tombol di header. Tersimpan di `localStorage`. Re-render diagnosis card otomatis saat ganti bahasa via `window._lastResult`.
- `public/index.html`: kompak — spacing `py-6→py-5`, `gap-4→gap-3`, label dipersingkat (BB, ±Xm GPS, Mulai, dll). Header subtitle dan marketing text dihapus.
- `public/app.js`: semua `ui.status()`, `ui.prog()`, `btn.textContent`, badge lokasi, ringkasan aktivitas — semua pakai `t(key)` dari sistem i18n global.
- `public/stats.html`: sticky header dengan theme + lang toggle. i18n ID/EN untuk header section, label kolom tabel, pesan error, catatan. Spacing kompak.
- `public/admin.html`: dark/light theme toggle di dashboard header. Header dashboard satu baris (INTERNAL badge + judul + tombol). Spacing kompak.
- `public/privacy.html`, `public/terms.html`, `public/api-docs.html`: dual language ID/EN + dark/light theme. Pola `data-lang="id/en"` dengan CSS swap — lebih clean untuk halaman prose panjang. Privacy: terjemahan 7 seksi (tabel data, hak UU PDP/GDPR). Terms: 8 seksi. API docs: dua blok konten + playground tetap satu (language-agnostic), teks tombol update dinamis.

Desain keputusan:
- **Kenapa CSS override, bukan Tailwind dark: modifier?** — Tailwind CDN tidak mendukung `dark:` modifier tanpa build step. Solusi: CSS `html[data-theme="light"] .class-name { ... !important }` yang override langsung class Tailwind yang dipakai.
- **Kenapa `window.t()` di `index.html`, bukan file terpisah?** — Tanpa bundler, ES modules tidak praktis. `window.t()` didefinisikan di `<script>` block sebelum `<script src="/app.js">` agar tersedia global saat `app.js` dieksekusi.
- **Kenapa `data-lang` swap untuk privacy/terms, bukan `data-i18n`?** — Halaman prose panjang dengan ratusan kata per seksi. Menduplikasi blok HTML per bahasa lebih mudah dirawat dan tidak rawan typo dibanding memetakan setiap kalimat ke key i18n.
- **Admin tidak perlu i18n** — halaman internal untuk petugas Komdigi, selalu Bahasa Indonesia.

---


### v2.3 — Bugfix konsistensi bahasa & visibilitas edge Cloudflare
**Tanggal:** 10 Des 2026

Perubahan:
- `public/index.html`: expose `window._lang` pada init dan setiap toggle — sebelumnya `_lang` hanya ada di dalam closure sehingga `app.js` selalu kirim `lang: undefined` → fallback ke `'id'` walau UI sudah EN.
- `public/app.js`: tambah `lang: window._lang || 'id'` di payload POST `/api/analyze`.
- `functions/api/analyze.js`: baca `body.lang`, build prompt Gemini Flash dalam EN atau ID sesuai request. `fallbackDiagnosis()` juga support teks EN/ID. Cache key tambah suffix `:${lang}` untuk menghindari cross-language cache hit.
- `functions/api/ping.js` + `analyze.js`: fallback edge colo dari header `CF-Ray` (`xxx-SIN` → `SIN`) karena `cf.colo` bisa `null` di Cloudflare Pages Functions.
- `public/index.html`: hapus class `hidden sm:inline` dari badge edge — badge sebelumnya disembunyikan di mobile, padahal mayoritas user akses dari HP.

Desain keputusan:
- **Kenapa `window._lang` bukan `localStorage.getItem('lang')` di app.js?** — `localStorage.getItem` bekerja, tapi `window._lang` adalah single source of truth yang sinkron dengan state aktif tanpa overhead read storage. Keduanya sama-sama valid; pilih yang lebih dekat ke sumber.
- **Kenapa CF-Ray sebagai fallback colo?** — Header `CF-Ray` selalu ada di setiap request melalui Cloudflare (format: `{ray_id}-{COLO}`), sementara `request.cf.colo` bisa null di Pages Functions tergantung kondisi edge. CF-Ray lebih reliable sebagai fallback.

---

### v2.4 — Admin dashboard v2 + fix reverse geocode Indonesia
**Tanggal:** 10 Des 2026

Perubahan:
- `functions/api/admin/samples.js`: endpoint baru `GET /api/admin/samples` — query langsung ke `test_samples` dengan Supabase service key. Return 50 tes terbaru dengan semua kolom lokasi (kelurahan, kecamatan, kabupaten, city, region, display_address, location_source). Support filter `?hours=&limit=` (max 720h / 200 rows).
- `functions/api/admin/stats.js`: refactor — query langsung ke `test_samples` (bukan view) agar support filter `?period=1d|7d|30d`. Agregasi per ISP dilakukan di server (avg DL/UL/ping/loss, top bufferbloat grade). Tambah kolom `city` dan `region` di response `national`.
- `public/admin.html`: rewrite dashboard v2:
  - Filter periode di header (24 Jam / 7 Hari / 30 Hari) — semua section reload otomatis
  - Auto-refresh setiap 1 menit (toggle ⏱, badge AUTO aktif)
  - Refresh manual (↺)
  - Tabel ISP: tambah kolom Provinsi dan Kota
  - Section baru **Tes Terbaru**: 50 raw samples dengan kolom Waktu / ISP / Provinsi / Kota / Kecamatan / Kelurahan / DL / UL / Ping / BB / Score AI / Lokasi (📍GPS atau 🌐CF) / Network / Edge
  - Export CSV untuk tabel ISP dan tabel Tes Terbaru
- `functions/api/analyze.js`: fix Nominatim reverse geocode mapping untuk Indonesia:
  - `zoom=15 → zoom=16` + `addressdetails=1` untuk presisi lebih tinggi
  - kelurahan: `village` (rural) didahulukan sebelum `suburb` (urban) + tambah `neighbourhood`
  - kecamatan: `city_district || municipality` — hapus `town` yang sering isi nama kota bukan kecamatan
  - kabupaten: `state_district` (paling konsisten di ID) sebagai primary, `county` sebagai fallback

Desain keputusan:
- **Kenapa query langsung ke `test_samples` bukan view?** — View `public_isp_national` tidak support filter periode dinamis (hardcode 7 hari). Query langsung dengan service key lebih fleksibel dan aman karena admin endpoint sudah dilindungi token.
- **Kenapa `state_district` untuk kabupaten?** — Nominatim Indonesia secara konsisten mengisi `state_district` dengan nama kabupaten/kota administratif (misal "Kabupaten Sleman", "Kota Yogyakarta"), sedangkan `county` sering kosong atau tidak tepat untuk wilayah Indonesia.
- **Kenapa zoom=16?** — Zoom 15 mengembalikan level kecamatan, zoom 16 mengembalikan level kelurahan/desa. Karena GPS akurat sampai beberapa meter, zoom 16 memberi data yang lebih berguna.

---

### v2.5 — Badge lokasi tampilkan nama kelurahan/kecamatan
**Tanggal:** 10 Des 2026

Perubahan:
- `public/app.js`: badge lokasi (kapsul di bawah ISP pill) sekarang menampilkan nama lokasi dari reverse geocode:
  - GPS aktif → `📍 Condongcatur, Depok ±12m` (kelurahan + kecamatan + akurasi meter)
  - CF fallback → `🌐 Yogyakarta` (nama kota dari CF geo)
  - Tooltip: nama lengkap + keterangan sumber lokasi
  - Fallback ke label generik (`GPS` / `Perkiraan kota`) jika reverse geocode tidak mengembalikan data

Desain keputusan:
- **Kenapa kelurahan + kecamatan, bukan kabupaten?** — Dua level sudah cukup informatif di badge kecil. Kabupaten tersedia di tooltip via `loc_gps_title`. Terlalu banyak teks di badge akan overflow di layar kecil.
- **Kenapa city untuk CF fallback?** — CF hanya memberikan city-level accuracy, tidak ada kelurahan/kecamatan. Menampilkan city sudah lebih informatif dari label "Perkiraan kota" yang generik.

---

### v2.6 — Stage-based dynamic layout (Opsi A)
**Tanggal:** 10 Des 2026

Perubahan:
- `public/index.html`: restrukturisasi layout menjadi dua stage — `#stageHero` (gauge + kontrol) dan `#resultsArea` (tiga panel hasil). CSS transitions untuk tiap state: pre-test (gauge fullscreen centered), active (gauge mengecil saat tes berjalan), done (gauge tersembunyi, summary bar muncul).
- `public/index.html`: `#doneSummary` bar baru — tampil saat tes selesai dengan ringkasan `DL ↓ / UL ↑ / Ping ms` dalam satu baris compact, menggantikan gauge yang tersembunyi.
- `public/index.html`: tiga `.results-panel` div (`#panelMetrics`, `#panelDiag`, `#panelActivity`) — `display:none` secara default, animate in satu per satu saat data tersedia.
- `public/app.js`: logika stage transitions:
  - Test mulai → `stageHero.classList.add('active')` (gauge mengecil ke 10rem)
  - Packet loss selesai → `panelMetrics` fade in
  - AI diagnosis selesai → `panelDiag` fade in (delay 150ms), `stageHero` → `done` (gauge hilang), `doneSummary` tampil
  - Leaderboard load → `panelActivity` fade in
  - Retry → semua panel reset, `doneSummary` disembunyikan, hero kembali ke `active`
- Fix: gauge yang collapse menjadi kotak putih kosong di state `done` → sekarang tersembunyi smooth via `width:0, height:0, opacity:0`

Desain keputusan:
- **Kenapa gauge disembunyikan di done, bukan dikecilkan?** — Gauge yang kecil (11rem) masih memakan ruang dan terlihat seperti elemen rusak saat arc-nya menunjukkan nilai statis. `doneSummary` bar lebih informatif: langsung tampilkan angka DL/UL/Ping tanpa kesan "gauge nganggur".
- **Kenapa tiga panel terpisah, bukan satu container?** — Stagger animation berbeda: metrics muncul segera, diagnosis muncul 150ms setelah AI selesai, activity muncul setelah leaderboard load. Memisahkan ke tiga panel memungkinkan timing independent.
- **Kenapa `display:none → display:block` via class, bukan `visibility` atau `opacity` saja?** — `display:none` memastikan panel tidak makan ruang layout sebelum data siap (menghindari blank space). Class `.show` switch ke `display:block` lalu `.anim` trigger animation — dua langkah diperlukan karena CSS tidak bisa animate dari `display:none` langsung.

---

### v2.8 — Perbaikan akurasi wilayah di halaman stats
**Tanggal:** 10 Des 2026

Perubahan:
- `supabase_schema.sql` + Supabase: view `public_isp_stats` diupdate — tambah kolom `region`, pakai `COALESCE(kabupaten, city)` sebagai `city` (bukan raw CF city), tambah `location_source` via `MODE()`. Drop & recreate karena Postgres tidak bisa ganti urutan kolom lewat `CREATE OR REPLACE`.
- `functions/api/analyze.js`: `city` di row insert sekarang `revGeo.kabupaten ?? geo.city` — Nominatim `state_district || county` (level kabupaten/kota) lebih akurat dari `a.city` yang sering return nama desa. Hapus `revGeo.city` dari chain.
- `functions/api/public/isp.js`: tambah `location_source` ke SELECT query Supabase dan ke output `results` — agar badge GPS/CF di stats bisa baca sumber data.
- `public/stats.html`: badge GPS (hijau) atau CF (abu-abu) di kolom Kota tabel per kota — user bisa bedakan data dari GPS presisi vs perkiraan CF.
- `scripts/backfill-geocode.mjs`: script Node.js sekali-pakai untuk reverse geocode baris lama yang sudah punya lat/lon.
- `supabase/functions/backfill-geocode/index.ts`: Supabase Edge Function alternatif untuk backfill dari hape (tanpa Node.js lokal).

Desain keputusan:
- **Kenapa `kabupaten` bukan `a.city` dari Nominatim?** — Untuk koordinat rural/suburban Indonesia, `a.city` Nominatim sering return nama desa/kelurahan (misal "Jaten") bukan nama kota/kabupaten ("Klaten"). `state_district` / `county` selalu return level kabupaten yang tepat dan konsisten.
- **Kenapa `COALESCE(kabupaten, city)` di view?** — Data lama yang tersimpan sebelum fix ini masih punya `kabupaten` yang benar dari Nominatim (kolom sudah ada sejak v1.1). `COALESCE` membuat data lama langsung benar tanpa perlu backfill `city`.
- **Kenapa `MODE()` untuk `location_source`?** — View agregat per kota menggabungkan banyak baris. `MODE()` mengembalikan nilai terbanyak — jika mayoritas baris sumber dari GPS, badge tampil GPS.

---

### v2.14 — Security: revoke grant berlebihan dari role anon di Supabase
**Tanggal:** 10 Des 2026

Masalah:
- Role `anon` (Supabase public key — ter-expose di frontend) memiliki INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER pada beberapa tabel/view kritis:
  - `test_samples` — tabel data mentah utama
  - `daily_isp_summary`, `public_isp_national`, `public_isp_stats` — view/tabel agregat
- Meskipun Supabase RLS (Row Level Security) bisa memblokir eksekusi aktual, prinsip **least privilege** dilanggar: izin yang tidak diperlukan tidak boleh diberikan sama sekali.
- `anon` tidak pernah perlu menulis langsung ke database — semua insert ke `test_samples` dilakukan via `/api/analyze` menggunakan `service_role` key di sisi server.

Perbaikan (SQL di Supabase Dashboard):
```sql
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
ON test_samples, daily_isp_summary, public_isp_national, public_isp_stats
FROM anon;
```

Tabel internal Supabase Storage (`buckets`, `objects`, `messages`) tidak disentuh — dikelola Supabase.

Desain keputusan:
- **Kenapa INSERT di test_samples juga direvoke?** — API analyze.js pakai `service_role`, bukan `anon`. `anon` tidak pernah butuh INSERT langsung.
- **Apakah ini breaking change?** — Tidak. Semua akses publik ke data sudah melalui view (`public_isp_stats`, `public_province_trend`) dan API layer, bukan akses tabel langsung dari frontend.

---

### v2.20 — Fix klasifikasi provinsi: Sleman/Yogyakarta masuk Central Java
**Tanggal:** 10 Des 2026

Masalah:
- CF geolocation sering salah assign koordinat Sleman dan sebagian Kota Yogyakarta ke `region = 'Central Java'` alih-alih `'Yogyakarta'`.
- Akibatnya 24 row Kota Yogyakarta dan 1 row Sleman muncul di Jawa Tengah di halaman stats dan trend chart.

Perbaikan (SQL di Supabase):
- View `public_isp_stats`: tambah CTE `corrected` yang override `region` ke `'Yogyakarta'` jika `kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')`. City juga dipindah ke CTE agar bisa dipakai di GROUP BY. Kolom `kelurahan` dan `location_source` ditambahkan.
- View `public_province_trend`: tambah `CASE WHEN kabupaten IN (...)` yang sama untuk konsistensi trend chart.
- Kedua view di-DROP CASCADE dulu karena urutan kolom berubah, lalu di-CREATE ulang.
- `supabase_schema.sql` diupdate sesuai definisi view terbaru.

Data mentah (`test_samples.region`) tidak diubah — koreksi hanya di layer view.

Bugfix menyusul (1): kolom `COUNT(*)` di `public_province_trend` sempat dinamai `sample_count` — menyebabkan choropleth NaN karena JS membaca `r.total_samples`. Dikembalikan ke `total_samples`.

Bugfix menyusul (2): kolom `avg_upload_mbps` dan `avg_idle_ping_ms` hilang dari `public_province_trend` saat rewrite — menyebabkan card Per Provinsi NaN. Kedua kolom dikembalikan.

Bugfix menyusul (3): browser cache response `/api/stats-trend` selama 10 menit (`max-age=600`) sehingga perubahan view tidak langsung terlihat. Fix: ubah fetch URL ke `/api/stats-trend?v=2` untuk bypass browser cache dan CF edge cache.

Bugfix menyusul (4): DROP CASCADE pada `public_province_trend` membuat Supabase re-apply default grants — `anon` dapat INSERT/UPDATE/DELETE/TRUNCATE lagi. Di-REVOKE kembali via SQL dashboard.

Desain keputusan:
- **Kenapa di view, bukan UPDATE raw data?** — CF bisa saja salah lagi untuk row baru. Fix di view berlaku otomatis untuk semua data sekarang dan masa depan tanpa perlu backfill ulang.
- **Kenapa hanya 5 kabupaten DIY?** — Hanya kabupaten di Daerah Istimewa Yogyakarta yang terdampak (secara geografis dekat batas Jawa Tengah). Kabupaten lain tidak ada indikasi salah klasifikasi dari data yang ada.

---

### v2.39 — History tes di browser (IndexedDB)
**Tanggal:** 10 Des 2026

Perubahan:
- **IndexedDB** `slololow_history` store `tests` dengan index `created_at` — auto-prune ke 20 entry terbaru
- **`app.js`**: fungsi `saveHistory()`, `loadAllHistory()`, `clearHistory()`, `toggleHistory()`, `renderHistory()`
- **Disimpan per entry**: sample_id, waktu, DL/UL/ping/bufferbloat, score AI, kota/provinsi, ISP
- **Panel Riwayat Tes** di bawah Activity — collapsed by default, expand klik header; tiap entry link ke `/result?id=UUID`
- Tombol Hapus Semua muncul jika ada entry
- Count entry tampil di header setelah load / setelah tes baru

---

### v2.38 — Rate limit: Retry-After header + pesan error dinamis
**Tanggal:** 10 Des 2026

Perubahan:
- **`analyze.js`**: `checkRateLimit()` kini membaca header `Age` dari cache hit untuk hitung sisa waktu tunggu (`retryAfter = 60 - age`), lalu kirim header `Retry-After: N` dan field `retry_after` di response body 429
- **`app.js`**: `showError()` terima optional `detailOverride`; catch block buat pesan dinamis "Tunggu N detik" jika `err.retryAfter` tersedia, dalam bahasa aktif (ID/EN)

---

### v2.37 — Share link per hasil tes
**Tanggal:** 10 Des 2026

Perubahan:
- **`analyze.js`**: generate UUID via `crypto.randomUUID()` sebelum insert, sisipkan sebagai `id` row, kembalikan `sample_id` di response (non-blocking — insert tetap `waitUntil`)
- **`functions/api/result.js`**: endpoint publik `GET /api/result?id=UUID` — kembalikan field aman (metrik, lokasi anonim, diagnosis AI) tanpa IP/koordinat GPS/hardware
- **`public/result.html`**: halaman share — tampilkan metrik, lokasi, ISP, diagnosis AI, tombol salin link. noindex agar tidak diindeks search engine
- **`public/index.html` + `app.js`**: setelah tes selesai, muncul baris share dengan URL `/result?id=UUID` + tombol Salin Link + tombol Buka
- UUID di-generate di edge sebelum insert — user langsung dapat link tanpa nunggu Supabase selesai

---

### v2.36 — Badge persentil download per kota di stats publik
**Tanggal:** 10 Des 2026

Perubahan:
- Tambah badge **Atas** (hijau) dan **Bawah** (merah) di nama kota pada tabel stats publik
- Badge muncul jika download kota ada di atas persentil 75 atau di bawah persentil 25 dari seluruh kota yang tampil
- Kota rata-rata (p25–p75) tidak mendapat badge — tidak memancing opini berlebihan
- Tooltip menjelaskan arti badge saat hover
- Tidak ada nama ISP yang terekspos — sesuai kebijakan netralitas data PBS Komdigi
- Zero request baru ke server — semua dihitung client-side dari cityRows yang sudah ada
- Support i18n ID/EN

---

### v2.35 — Grafik perbandingan ISP head-to-head di admin
**Tanggal:** 10 Des 2026

Perubahan:
- Tambah section baru di admin antara ISP Leaderboard dan Status Degradasi
- Dua dropdown pilih ISP A vs ISP B — populate otomatis dari data yang sudah dimuat
- Grafik bar horizontal berdampingan untuk Download, Upload, Ping
- Winner ditandai dengan warna lebih terang dan panah ↑ — untuk Ping, ISP dengan nilai lebih rendah menang
- Jumlah sampel masing-masing ISP tampil di bawah grafik
- Zero request baru ke server — semua dari `_data.national` yang sudah ada di memori
- Support i18n ID/EN

---

### v2.34 — Outlier detection is_valid_sample
**Tanggal:** 10 Des 2026

Perubahan:
- Tambah fungsi `isValidSample(dl, ul, ping, loss)` di `analyze.js`
- Threshold: upload=0 (gagal), packet_loss≥100% (koneksi putus), download<0.5 Mbps (terlalu rendah), ping>5000ms (timeout)
- Sebelumnya `is_valid_sample` selalu `true` tanpa validasi apapun
- Row historis yang invalid (upload=0, loss=100%) ditandai via SQL UPDATE

---

### v2.33 — Turnstile hard-fail jika secret tidak dikonfigurasi
**Tanggal:** 10 Des 2026

Perubahan:
- **Sebelum:** `verifyTurnstile()` soft-fail (`return`) jika `TURNSTILE_SECRET` tidak diset di env — bot bisa bypass dengan menghapus/mengosongkan env var.
- **Sesudah:** hard-fail (`throw Error('turnstile_not_configured')`) → request langsung ditolak 403 jika secret tidak ada. Tidak ada celah bypass konfigurasi.

---

### v2.32 — Fix region DIY di tabel Recent Tests admin (samples.js)
**Tanggal:** 10 Des 2026

Perubahan:
- **Root cause:** `/api/admin/samples` mengembalikan rows mentah dari `test_samples` tanpa koreksi region — tabel Recent Tests di admin tampilkan "Central Java" untuk Bantul, Yogyakarta (Danurejan), dll.
- **Fix koreksi rows:** setiap row dimap lewat logika koreksi DIY yang sama (DIY_KAB + DIY_CITY) sebelum dikembalikan ke client.
- **Fix filter region:** filter `region=eq.X` dipindah dari Supabase query ke JS setelah koreksi, agar filter "Yogyakarta" match data yang sebelumnya salah region.

---

### v2.31 — Fix region DIY di admin dashboard (Bantul masuk Central Java di admin)
**Tanggal:** 10 Des 2026

Perubahan:
- **Root cause:** `functions/api/admin/stats.js` query langsung ke `test_samples` raw dan pakai `r.region` mentah — Bantul/Sleman/dll. yang CF geolocation-nya salah tetap tampil sebagai Central Java di admin.
- **Fix:** tambah fungsi `fixRegion(region, kabupaten, city)` di edge function yang menerapkan logika CASE WHEN yang sama dengan SQL view & RPC publik.
- **Query diperluas:** tambah `kabupaten` ke kolom select (ISP query + provRows query) agar tersedia untuk koreksi.
- **`activeProvs`:** juga dikoreksi lewat `fixRegion` sebelum dihitung Set-nya — tidak ada lagi duplikat Central Java/Yogyakarta.

---

### v2.30 — Fix region DIY untuk CF-sourced rows (Bantul masuk Central Java)
**Tanggal:** 10 Des 2026

Perubahan:
- **Root cause:** `get_province_trend_hourly` RPC pakai `region` mentah dari `test_samples` tanpa koreksi DIY — sehingga rows dari Bantul/Sleman/dll. yang CF geolocation-nya salah ('Central Java') tetap tampil sebagai Central Java di peta & tren 1d.
- **Fix RPC hourly:** tambah `CASE WHEN kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta') THEN 'Yogyakarta'` — sama seperti `public_province_trend` view yang sudah benar untuk 7d/30d.
- **Fix CF-sourced rows (kabupaten NULL):** tambah lapis kedua `WHEN city IN ('Bantul','Sleman',...)` agar rows tanpa GPS (kabupaten NULL) juga dikoreksi berdasarkan nama kota dari CF geolocation.
- **Update `public_province_trend` view:** tambah lapis `city IN (...)` yang sama agar 7d/30d konsisten dengan 1d.
- **Update `supabase_schema.sql`:** kedua definisi (RPC + view) sekarang idempotent di schema file.

### v2.29 — Fix akurasi kabupaten/kota: dual Nominatim zoom
**Tanggal:** 10 Des 2026

Perubahan:
- **Dual Nominatim call paralel:** `zoom=16` untuk kelurahan+kecamatan, `zoom=8` untuk kabupaten/kota. Sebelumnya satu call `zoom=16` dengan `county`/`state_district` yang bisa cross-reference ke kota tetangga (mis. Danurejan/Umbulharjo → Surakarta). Zoom=8 di Nominatim = `admin_level 6` Indonesia = batas kabupaten/kota yang selalu tepat.
- **Sumber kabupaten:** `d8.name` (nama boundary tepat di zoom=8) → `county` → `city` → `state_district`, plus strip prefix `"Kabupaten "/"Kota "`. Generik untuk seluruh 514 kabupaten/kota Indonesia tanpa daftar hardcode.
- **Latensi tidak bertambah:** kedua request berjalan `Promise.all` paralel, timeout 4 detik masing-masing.
- **Backfill data lama:** SQL UPDATE fix `kabupaten` + `city` untuk rows yang kelurahan/kecamatan-nya di Kota Yogyakarta (45 kelurahan, 14 kecamatan) tapi tersimpan salah ke Surakarta/Sragen.
- **SQL backfill (jalankan sekali di SQL Editor):**
  ```sql
  UPDATE test_samples SET kabupaten='Yogyakarta', city='Yogyakarta'
  WHERE (city<>'Yogyakarta' OR kabupaten IS DISTINCT FROM 'Yogyakarta')
  AND (LOWER(kecamatan) IN ('danurejan','umbulharjo',...)
       OR LOWER(kelurahan) IN ('bausasran','semaki',...));
  ```

### v2.28 — Fix syntax error pagination kota stats (semua kartu loading)
**Tanggal:** 10 Des 2026

Perubahan:
- **Root cause:** template literal nested di dalam `${}` menggunakan `\`` (escaped backtick) yang tidak valid di beberapa JS engine. Seluruh script block crash saat parse → kedua `fetch()` tidak pernah dieksekusi → semua kartu stats tetap di skeleton loading selamanya.
- **Fix:** pisah pembuatan HTML pagination buttons ke variabel string biasa (concatenation `+`) sebelum template literal utama, hindari nested template literal di dalam `${}`.
- **Tambah i18n key `'of'`** (`'dari'`/`'of'`) yang hilang di pagination label kota.

### v2.27 — Dokumentasi teknis flow kerja & metode pengukuran di README
**Tanggal:** 10 Des 2026

Perubahan:
- **README — Arsitektur & Flow Kerja:** alur tes kecepatan client-side (idle ping → download multi-stream + loaded ping concurrent → upload → kalkulasi final), alur penyimpanan data server-side (Turnstile → HMAC → CF geo/GPS → enkripsi AES-256-GCM → kuantisasi AI cache → Gemini Flash → Supabase insert non-blocking), tabel stack & komponen 12 baris.
- **README — Metode Pengukuran:** download (BDP rationale, warm-up, median throughput), upload (sinkhole approach), ping & jitter (MAD vs stdev, loaded ping concurrent), bufferbloat (kalkulasi `loaded - idle`, grading A–F berbasis RFC 8290).
- **README — Dasar Ilmiah:** 7 referensi ilmiah (RFC 793/2581/8290, Gettys & Nichols 2012, Sundaresan et al. 2011 SIGCOMM, ITU-T G.1010, Rousseeuw & Croux 1993, Nominatim, Cloudflare Workers docs).

### v2.26 — Sort + filter provinsi samples, pagination kota, PWA offline
**Tanggal:** 10 Des 2026

Perubahan:
- **Sort kolom recent tests (admin):** semua 16 kolom sortable, klik header untuk sort asc/desc, indikator ↑↓ di header aktif, default sort waktu terbaru
- **Filter provinsi recent tests (admin):** dropdown "Semua Provinsi" auto-populate dari data, kombinasi dengan search text + filter lokasi + pagination
- **Pagination tabel kota/kabupaten (stats.html):** 15 kota per halaman, kontrol `‹ [1][2][3] ›` + counter `X–Y dari N`, reset saat search berubah
- **PWA offline page:** `public/offline.html` — tampil saat jaringan putus, animasi 📡 pulse, tombol "Coba Lagi", auto-reload saat koneksi kembali (`window.addEventListener('online', ...)`)
- **Service Worker v3:** pre-cache `offline.html`, navigation fallback ke `offline.html` bukan `index.html` saat fetch gagal

### v2.25 — Performa, bug hunt, responsif mobile, pagination recent tests
**Tanggal:** 10 Des 2026

Perubahan:
- **Bug hunt di Cloudflare Functions:**
  - `admin/stats.js`: hapus dead code `ispFields`; wrap Supabase calls dalam `try/catch` agar timeout return 502 bukan crash
  - `admin/samples.js`: fix `parseInt` tanpa radix + NaN guard; wrap fetch dalam `try/catch`
  - `stats-trend.js`: fix `parseInt` radix 10 + NaN guard untuk `?hours=abc`
- **Responsif mobile — semua halaman:**
  - Navbar `h-11` fixed → `py-2 flex-wrap` agar tombol tidak overflow di layar kecil
  - `index.html`: extra metrics `grid-cols-4` → `grid-cols-2 sm:grid-cols-4`
  - `admin.html`: badge INTERNAL hidden di mobile, label disingkat "Admin", login card `p-5 sm:p-8`, degradation header tambah `flex-wrap`
  - `stats.html`: section header filter `gap-y-3`
- **Pagination recent tests admin:**
  - 20 baris per halaman (default), kontrol `‹ [1][2][3] ›` di bawah tabel
  - Counter `"1–20 dari N"` di kiri bawah
  - Reset ke halaman 1 saat search/filter berubah atau data di-reload
  - `samplesGoPage()` scroll smooth ke tabel saat ganti halaman

### v2.24 — Fix peta kecepatan admin: warna provinsi muncul
**Tanggal:** 10 Des 2026

Perubahan:
- **Peta kecepatan (choropleth) admin tidak tampil warna** — serangkaian bug ditemukan dan diperbaiki:
  1. `useHourlyGran` dipakai sebelum dideklarasikan di early-return env check → `ReferenceError` → endpoint crash
  2. `useHourlyGran` dideklarasikan di dalam `try {}` tapi dipakai di `catch {}` → scope berbeda → `ReferenceError` di error handler → endpoint selalu return 500
  3. Hourly RPC (`get_province_trend_hourly`) belum punya `SECURITY DEFINER` → anon key tidak bisa baca `test_samples` langsung → rows kosong
  4. Anon role belum punya `EXECUTE` permission ke fungsi → rows kosong
  5. Window RPC diperluas dari 24h ke 48h agar data kemarin tetap muncul sebagai titik per jam
  6. `admin.html` tidak cek `props.state||props.province||props.Province` di GeoJSON → semua provinsi abu-abu karena nama tidak terdeteksi

- **Perbaikan kode:**
  - `stats-trend.js`: pindahkan `useHourlyGran` ke luar `try/catch`; gunakan window 48h untuk RPC hourly
  - `admin.html`: tambah `props.state||props.province||props.Province` ke lookup GeoJSON (sama seperti `stats.html`)

- **SQL yang harus dijalankan** (update dari v2.23 — tambah `SECURITY DEFINER` + `GRANT`):
  ```sql
  CREATE OR REPLACE FUNCTION get_province_trend_hourly(p_since timestamptz)
  RETURNS TABLE(hour timestamptz, region text, avg_download_mbps numeric,
    avg_upload_mbps numeric, avg_idle_ping_ms numeric, total_samples bigint)
  LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT DATE_TRUNC('hour', created_at), region,
      ROUND(AVG(download_mbps)::numeric,2), ROUND(AVG(upload_mbps)::numeric,2),
      ROUND(AVG(idle_ping_ms)::numeric,2), COUNT(*)
    FROM test_samples
    WHERE created_at >= p_since AND region IS NOT NULL AND is_valid_sample = true
    GROUP BY 1,2 ORDER BY 1 ASC;
  $$;
  GRANT EXECUTE ON FUNCTION get_province_trend_hourly(timestamptz) TO anon;
  ```

### v2.23 — Default 24 jam + tren per jam
**Tanggal:** 10 Des 2026

Perubahan:
- **Default time range seluruh halaman: 24 jam (1d)**
  - `admin/stats.js`: default period `'7d'` → `'1d'`
  - `admin/samples.js`: default hours `168` → `24`
  - `admin.html`: `_period`, option `selected`, semua fetch (login + auto-login) default ke `'1d'`
  - `stats.html`: fetch `/api/stats-trend?hours=24`
- **Tren per jam saat 24 jam**
  - `stats-trend.js`: terima `?hours=` param; `hours <= 48` → query RPC `get_province_trend_hourly` (granularity `'hour'`), else view `public_province_trend` (granularity `'day'`). Cache key per-hours. Response berubah dari array ke `{ rows, granularity }`.
  - `renderTrend(rows, granularity)` di `stats.html` dan `admin.html`: sumbu-x `HH:00` saat hourly, `DD/MM` saat daily. Max 12 tick label.
  - Admin: `loadTrend()` kirim `?hours=` sesuai `_period`; `onPeriodChange()` reload trend + map + subtitle.
- **Subtitle + anotasi dinamis**
  - `trend_sub`, `map_sub` di admin jadi function key — tampilkan period aktif
  - `trend_note` di admin jadi function key — "per jam" saat hourly, "per hari" saat daily
  - `note_trend` di stats.html: "per jam (24 jam terakhir)"
  - Footer stats.html: "Semua data: 24 jam terakhir"
  - Semua label "30 hari" di stats.html diganti "24 jam"
- **SQL baru di Supabase** (wajib dijalankan sekali):
  ```sql
  CREATE OR REPLACE FUNCTION get_province_trend_hourly(p_since timestamptz)
  RETURNS TABLE(hour timestamptz, region text, avg_download_mbps numeric,
    avg_upload_mbps numeric, avg_idle_ping_ms numeric, total_samples bigint)
  LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT DATE_TRUNC('hour', created_at), region,
      ROUND(AVG(download_mbps)::numeric,2), ROUND(AVG(upload_mbps)::numeric,2),
      ROUND(AVG(idle_ping_ms)::numeric,2), COUNT(*)
    FROM test_samples
    WHERE created_at >= p_since AND region IS NOT NULL AND download_mbps IS NOT NULL
    GROUP BY 1,2 ORDER BY 1 ASC;
  $$;
  GRANT EXECUTE ON FUNCTION get_province_trend_hourly(timestamptz) TO anon;
  ```

### v2.22 — Bahasa ID/EN di admin.html + admin powerful v3
**Tanggal:** 10 Des 2026

Perubahan:
- `public/admin.html` ditulis ulang lengkap (v3) dengan fitur setara halaman publik lain:
  - Toggle bahasa ID/EN (`langBtn`) di header - tersimpan di `localStorage`
  - `LANG` object lengkap dengan semua key ID dan EN: auth, header, summary cards, trend, map, ISP table, degradasi, samples table, expand row
  - `window.t(key)` untuk string statis, `window.tf(key, ...args)` untuk key berupa fungsi (mis. `isp_sub`, `degrad_checked`, `degrad_alert`, `samples_sub`)
  - `applyStaticI18n()`: update `data-i18n` elements, opsi period selector, opsi locFilter, judul/subtitle section by ID
  - `reRenderAll()`: re-render semua section dengan bahasa aktif saat user toggle
  - Timestamp di samples table menyesuaikan locale: `'id-ID'` atau `'en-GB'`
  - `window._adminLoggedIn` flag memastikan `reRenderAll()` tidak dipanggil sebelum dashboard terbuka
- Fitur "powerful" yang sudah ada tetap dipertahankan penuh (choropleth map, trend chart, sortable ISP table, expand row detail, search/filter, limit selector 100/200/500, export CSV)
- Dark/light theme tetap berfungsi (`localStorage`, `data-theme`)

### v2.21 — Ganti em dash dengan single dash di semua halaman
**Commit:** `eae9bb9`
**Tanggal:** 10 Des 2026

Perubahan:
- Semua em dash (`—`) diganti dengan single dash (`-`) di 6 file HTML: `index.html`, `stats.html`, `admin.html`, `privacy.html`, `terms.html`, `api-docs.html`.
- Lokasi yang diubah: `<title>` tag, `document.title` JS strings, `<meta name="description">` content, LANG/i18n string values (`page_title`, `footer_note`, tooltip titles), dan teks disclaimer/body yang terlihat di halaman.
- Em dash sebagai placeholder nilai kosong (misal `'—'` di sel tabel kosong) **tidak diubah** — fungsinya berbeda (bukan pemisah judul).

Bugfix menyusul: `admin.html` juga menyisakan em dash di placeholder nilai kosong tabel (sel ISP, region, kota, kecamatan, kelurahan, DL/UL/ping, dll.). Semua diganti ke `'-'` untuk konsistensi penuh (**commit:** `b35b9ae`).

---

### v2.19 — Audit menyeluruh semua halaman
**Tanggal:** 10 Des 2026

Hasil audit:
- Favicon ✅ semua 6 halaman
- Title bilingual ✅ stats, privacy, terms, api-docs ikut toggle ID/EN
- Meta description ✅ 5 halaman publik (admin noindex, tidak perlu)
- Lang attribute `<html lang>` ✅ semua halaman, diupdate JS saat toggle
- Footer link ke home ✅ semua halaman publik
- `sw.js` ✅ tidak pernah cache `/api/*` — sesuai prinsip keamanan
- Tidak ada `<meta name="canonical">` — belum diperlukan, baru relevan setelah pakai domain custom (bukan `pages.dev`)
- `admin.html` tidak ada `manifest.json` — disengaja, admin bukan PWA

Tidak ada perubahan kode pada versi ini — murni audit dan dokumentasi.

---

### v2.18 — Meta description semua halaman publik
**Tanggal:** 10 Des 2026

Perubahan:
- Tambah/perbarui `<meta name="description">` di 5 halaman publik: `index.html`, `stats.html`, `privacy.html`, `terms.html`, `api-docs.html`.
- `index.html`, `stats.html`, `api-docs.html` sebelumnya sudah punya meta description lama yang pendek dan generik — duplikat dihapus, diganti dengan deskripsi baru yang lebih deskriptif.
- `admin.html` tidak diubah — sudah `noindex,nofollow`, tidak perlu meta description untuk SEO.

---

### v2.17 — Title tab ikut toggle bahasa ID/EN
**Tanggal:** 10 Des 2026

Perubahan:
- `public/stats.html`: tambah key `page_title` di object `LANG` (ID: "Statistik Wilayah — SlololoW", EN: "Regional Statistics — SlololoW"). `applyI18n()` sekarang update `document.title` setiap kali bahasa berubah.
- `public/privacy.html`: tambah `document.title` di `applyLang()` — ID: "Kebijakan Privasi", EN: "Privacy Policy".
- `public/terms.html`: tambah `document.title` di `applyLang()` — ID: "Syarat Penggunaan", EN: "Terms of Service".
- `public/api-docs.html`: tambah `document.title` di `applyLang()` — ID: "API Publik", EN: "Public API".
- `index.html` dan `admin.html` tidak diubah — index sudah netral, admin internal tidak perlu EN.

---

### v2.16 — Favicon di semua halaman
**Tanggal:** 10 Des 2026

Perubahan:
- Tambah `<link rel="icon" href="/icons/icon-192.png">` ke semua 6 halaman: `index.html`, `stats.html`, `admin.html`, `privacy.html`, `terms.html`, `api-docs.html`.
- `admin.html` sebelumnya tidak punya tag icon sama sekali; halaman lain punya `apple-touch-icon` tapi tidak punya `rel="icon"` sehingga browser fallback ke `favicon.ico` yang tidak ada.

---

### v2.15 — i18n footer note disclaimer di halaman stats
**Tanggal:** 10 Des 2026

Perubahan:
- `public/stats.html`: paragraf disclaimer bawah halaman ("Data per provinsi & peta: 30 hari…") sebelumnya hardcode Bahasa Indonesia dan tidak berubah saat user toggle ke EN. Sekarang pakai `data-i18n="footer_note"` dengan teks ID dan EN di object `LANG`.

Desain keputusan:
- **Kenapa `data-i18n` bukan blok duplikat per bahasa?** — Paragraf pendek satu kalimat lebih efisien dengan key i18n. Pola `data-lang` duplikat dipakai untuk halaman prose panjang (privacy/terms), bukan untuk elemen tunggal seperti ini.

---

### v2.13 — Perbaikan teks disclaimer & note di halaman stats
**Tanggal:** 10 Des 2026

Perubahan:
- `public/stats.html`: `note_city_suf` diubah dari "kota/kecamatan" → "kabupaten/kota", ditambah hint "Klik baris untuk expand kecamatan & kelurahan" (ID/EN).
- `note_prov`: ditambah "Hanya provinsi dengan data dalam 30 hari terakhir" (ID/EN).
- Footer disclaimer: hapus "Data diperbarui ~10 menit" (tidak akurat — view Supabase adalah live query, tidak ada cache pg_cron). Diganti dengan penjelasan window waktu per seksi: "30 hari (provinsi/peta) | 24 jam (kabupaten/kota)". Pindahkan "Hanya provinsi..." ke `note_prov`.
- Peta Kecepatan: tambah `note_map` (ID+EN) di bawah legenda — menjelaskan arti warna (kecepatan unduh rata-rata 30 hari) dan abu-abu (belum ada data). Sebelumnya legenda hanya berupa gradien warna tanpa teks deskriptif.

Desain keputusan:
- **Kenapa "~10 menit" dihapus?** — View `public_isp_stats` di Supabase adalah live query tanpa cache pg_cron. Data yang ditampilkan sebenarnya real-time (tergantung kapan row terakhir diinsert). Menulis "10 menit" menyesatkan.
- **Kenapa note peta ditambahkan?** — Legenda sebelumnya hanya punya gradien warna + angka Mbps. Tanpa teks, pengguna tidak tahu apakah warna merepresentasikan download, upload, atau ping, dan apakah abu-abu berarti "0 Mbps" atau "tidak ada data". Note memperjelas keduanya.

---

### v2.12 — Backfill kabupaten semua row GPS lama via SQL hardcode
**Tanggal:** 10 Des 2026

Masalah:
- Setelah fix v2.11 (kecamatan Yogyakarta kota), masih ada 46 row dengan `kabupaten IS NULL`:
  - `kelurahan = 'Gilingan'` → seharusnya Kecamatan Banjarsari, Kabupaten Kota Surakarta
  - `kelurahan ILIKE '%muja%muju%'` → seharusnya Kecamatan Umbulharjo, Kota Yogyakarta (beberapa row punya `city = 'Surakarta'` dari CF yang salah)

Perbaikan (SQL langsung di Supabase):
```sql
UPDATE test_samples SET kabupaten = 'Surakarta', kecamatan = 'Banjarsari'
WHERE kabupaten IS NULL AND kelurahan ILIKE 'Gilingan';

UPDATE test_samples SET kabupaten = 'Yogyakarta', kecamatan = 'Umbulharjo'
WHERE kabupaten IS NULL AND kelurahan ILIKE '%muja%muju%';
```

Hasil: `SELECT COUNT(*) FROM test_samples WHERE kabupaten IS NULL AND latitude IS NOT NULL` → **0**.

Desain keputusan:
- **Kenapa hardcode, bukan Edge Function/Nominatim?** — Hanya 2 kelurahan unik yang perlu difix, dan nama kelurahan cukup unik secara nasional (Gilingan = Banjarsari Surakarta, Muja-muju = Umbulharjo Yogyakarta). SQL langsung jauh lebih cepat dan tidak butuh deployment.
- **Edge Function `backfill-geocode`** tetap tersedia di repo untuk data baru di masa depan jika ada row `kabupaten NULL` lagi.

---

### v2.11 — Perbaikan klasifikasi wilayah: kabupaten NULL fallback salah
**Tanggal:** 10 Des 2026

Masalah:
- Row GPS lama (sebelum Nominatim ditambahkan) punya `kabupaten = NULL`.
- View `public_isp_stats` pakai `COALESCE(kabupaten, city)` — jika `kabupaten` null, fallback ke kolom `city` dari CF geolocation.
- CF geolocation tidak akurat untuk kecamatan-level: row dengan koordinat Yogyakarta kota bisa punya `city = 'Sragen'` atau `'Surakarta'` dari CF.
- Akibatnya, kecamatan Yogyakarta (Danurejan, Gondokusuman, Gedongtengen, Pakualaman, dll.) muncul di bawah Sragen/Surakarta di halaman stats — salah secara geografis.

Perbaikan:
- SQL UPDATE: set `kabupaten = 'Yogyakarta'` untuk semua row dengan `kabupaten IS NULL` dan `kecamatan` yang definitif ada di Kota Yogyakarta (14 kecamatan).
- 16 row diperbaiki. Setelah ini, view `COALESCE(kabupaten, city)` mengembalikan 'Yogyakarta' untuk semua baris tersebut.

Desain keputusan:
- **Kenapa UPDATE manual, bukan rekalkukasi via Nominatim?** — User di mobile, tidak bisa jalankan script Node.js. 14 kecamatan Yogyakarta kota bersifat unik secara nasional — tidak ada kabupaten lain yang punya kecamatan bernama persis sama — sehingga heuristik ini aman.
- **Pelajaran:** CF city tidak bisa diandalkan sebagai fallback untuk kabupaten. Untuk data baru, Nominatim sudah dipanggil dan `kabupaten` selalu ter-isi. Row lama perlu backfill via Edge Function (lihat `supabase/functions/backfill-geocode/`).

---

### v2.10 — Tree collapsible kabupaten/kota → kecamatan → kelurahan
**Tanggal:** 10 Des 2026

Perubahan:
- `public/stats.html`: tabel per kota diubah jadi tree collapsible 3 level — **Kabupaten/Kota → Kecamatan → Kelurahan**. Klik baris untuk expand/collapse. Angka DL/UL/ping di tiap level dihitung sebagai weighted average dari baris di bawahnya.
- `functions/api/public/isp.js`: aggregation key diubah dari `city` menjadi `city+kecamatan+kelurahan` — sebelumnya semua kecamatan dalam satu kota di-merge jadi satu baris sehingga tree tidak bisa terbentuk.
- `public/stats.html`: label kolom dan judul section diubah dari "Kota" → "Kabupaten/Kota" (ID) dan "City" → "Regency/City" (EN).
- `supabase_schema.sql` + Supabase: view `public_isp_stats` ditambah kolom `kelurahan` di SELECT dan GROUP BY.

Desain keputusan:
- **Kenapa tree, bukan tabel flat dengan indent?** — Tree dengan toggle lebih ringkas di mobile: hanya kota yang terlihat by default, detail kecamatan/kelurahan on-demand. Tanpa tree, tabel bisa punya puluhan baris yang membingungkan.
- **Kenapa aggregation key di API diubah?** — View Supabase sudah group by `city+kecamatan+kelurahan`, jadi API menerima baris granular. Aggregation lama yang hanya pakai `city` sebagai key membuang data kecamatan/kelurahan. Key baru `city::kecamatan::kelurahan` mempertahankan granularitas untuk tree builder di frontend.
- **Kenapa weighted average di tiap node?** — Kecamatan dengan banyak sampel seharusnya lebih berpengaruh ke angka kabupaten daripada kecamatan dengan 1 sampel. Weighted average by `total_samples` mencerminkan realita ini.

---

### v2.9 — Perbaikan tampilan tabel per kota stats
**Tanggal:** 10 Des 2026

Perubahan:
- `public/stats.html`: hapus kolom "Kecamatan" dari tabel per kota — kecamatan kini tampil sebagai sub-label kecil di bawah nama kota (hanya jika ada data). Tabel lebih ringkas, granularitas tetap terjaga.
- `supabase_schema.sql` + Supabase: view `public_isp_stats` diupdate — `REGEXP_REPLACE` strip prefix "Kota " / "Kabupaten " agar "Kota Yogyakarta" dan "Yogyakarta" merge jadi satu entry. `location_source` diperbaiki: baris dengan `gps_accuracy_m IS NULL` dikembalikan ke `'cf'` (sebelumnya salah di-set `'gps'` oleh UPDATE massal yang keliru).

Desain keputusan:
- **Kenapa kecamatan jadi sub-label, bukan kolom?** — Kolom kecamatan memakan lebar layar dan sering kosong (`—`). Sub-label hanya muncul jika ada data, lebih clean di mobile. Granularitas tetap ada karena view masih group by kecamatan.
- **Kenapa strip "Kota "/"Kabupaten "?** — Nominatim Indonesia konsisten mengembalikan prefix ini di `state_district`, tapi CF tidak. Tanpa normalisasi, "Kota Yogyakarta" dan "Yogyakarta" dianggap dua kota berbeda oleh GROUP BY.

---

### v2.7 — Polish layout: spacing, centering, flexbox
**Tanggal:** 10 Des 2026

Perubahan:
- `public/index.html`: pre-test layout menggunakan flexbox murni — `body` flex column, `main` flex:1, `footer` flex-shrink:0, `#stageHero` flex:1. Footer selalu terlihat tanpa scroll di semua device dan browser, tanpa kalkulasi `svh`/`vh` yang bisa meleset.
- `public/index.html`: hapus `doneSummary` bar — angka DL/UL/Ping tidak lagi tampil dua kali (sekali di hero, sekali di panelMetrics).
- `public/index.html`: `panelActivity` tidak muncul sebelum tes pertama — `loadLeaderboard(false)` di page init hanya prefetch data tanpa show panel.
- `public/index.html`: gap antar kartu diperkecil — grid 3 kartu `gap-2.5→gap-2`, extraRow `gap-2→gap-1.5` dengan `mt-2`.
- `public/index.html`: `margin-top: 1rem` pada `.results-panel.show` agar panel tidak bersentuhan.
- `public/index.html`: gauge centering — `pb-6→pb-4`, `tracking-tighter→tracking-tight`, font gauge mengecil ke `2.25rem` saat active state.

Desain keputusan:
- **Kenapa flexbox, bukan kalkulasi `svh`?** — `100svh` pada Android Chrome masih tidak reliable antar versi dan device (tergantung apakah address bar visible/hidden, navigation gesture mode, dll). Flexbox menyerahkan kalkulasi ke browser — lebih robust dan zero magic number.
- **Kenapa `loadLeaderboard(false)` di init?** — Data di-prefetch agar saat panel muncul setelah tes, data sudah siap tanpa loading delay. Tapi panel disembunyikan sampai tes pertama selesai agar pre-test screen bersih.

### v3.0 — 6 Fitur AI baru + fix arsitektur Supabase publik
**Tanggal:** 10 Des 2026

#### Fitur AI baru

**1. Chat follow-up AI** (`functions/api/chat.js`)
- Setelah hasil tes, user bisa tanya lanjut ke Gemini Flash tentang koneksinya
- Stateless POST — konteks tes (ISP, DL/UL/ping/bufferbloat, diagnosis) dikirim tiap request
- Hanya butuh `GEMINI_API_KEY`, tidak ada Supabase

**2. Peta kualitas AI** (`functions/api/map-summary.js`)
- Klik provinsi di peta choropleth → Gemini Flash generate ringkasan kualitas internet provinsi
- Cache 30 menit per provinsi via CF edge cache
- Fallback: data agregat diambil dari RPC `get_map_summary_data` jika tidak ada dari query param

**3. AI Admin Report** (`functions/api/admin/report.js`)
- Endpoint `GET /api/admin/report` (auth Bearer token) — Gemini Flash generate laporan eksekutif
- Data agregat per ISP + region (avg DL/UL/ping/bufferbloat, sampel 7 hari)
- Output: narasi per ISP + ringkasan nasional, dikirim sebagai JSON

**4. AI narasi degradasi** (`functions/api/alert-check.js`)
- Sebelum kirim alert Telegram, Gemini Flash di-call untuk generate analisis penyebab potensial
- `generateDegradationNarrative()`: ISP + % penurunan DL + % kenaikan ping → narasi 3 poin
- Jika Gemini Flash gagal, alert tetap terkirim tanpa blok narasi (graceful fallback)

**5. Diagnosis kontekstual** (`functions/api/analyze.js`)
- `fetchRegionalContext()`: ambil avg DL + ping kota + ISP yang sama dalam 24 jam (min 3 sampel)
- Prompt Gemini Flash disertai perbandingan "di atas/bawah rata-rata kota/ISP sebesar X%"
- Jika tidak ada cukup data (< 3 sampel), diagnosis tetap jalan tanpa konteks regional

**6. Dropdown provinsi di peta mobile** (`public/stats.html`)
- Peta choropleth di mobile tidak bisa hover → tambah `<select>` dropdown pilih provinsi
- Trigger `showProvSummary(provName)` yang sama dengan klik peta di desktop

#### Fix arsitektur: semua endpoint publik tidak lagi butuh `SUPABASE_SERVICE_KEY`

**Root cause:** `SUPABASE_SERVICE_KEY` tidak dibutuhkan oleh endpoint SELECT publik — hanya untuk INSERT (`analyze.js`). Semua query publik diganti ke RPC `SECURITY DEFINER` via anon key.

| File | Sebelum | Sesudah |
|---|---|---|
| `result.js` | Direct SELECT test_samples (service key) | RPC `get_test_result_public` (anon key) |
| `analyze.js` → `fetchRegionalContext` | Direct SELECT test_samples (service key) | RPC `get_regional_context` (anon key) |
| `map-summary.js` | Direct SELECT test_samples (service key) | RPC `get_map_summary_data` (anon key) |

Migration SQL baru:
- `20241210_get_test_result_public.sql` — share link
- `20241210_get_regional_context.sql` — diagnosis kontekstual
- `20241210_get_map_summary_data.sql` — peta AI

Semua RPC: `SECURITY DEFINER` + `GRANT EXECUTE TO anon`. `analyze.js` INSERT **tetap** via service key.

#### Fix inferred_network — berdasarkan ASN map, bukan heuristik kecepatan

**Root cause:** kode lama infer tipe jaringan dari kecepatan download saja (`< 20 Mbps → 4G`). Ini salah — ISP fixed broadband seperti Infrastruktur Terabit (ASN 131706) bisa punya speed rendah tapi tetap Fixed network.

**Fix:** `inferNetworkByASN(asn, dl)` di `analyze.js`:
- `MOBILE_ASN` Set — 15 ASN operator seluler (Telkomsel, Indosat, XL, dll.)
- `FIXED_ASN` Set — 10 ASN ISP fixed (IndiHome/Telkom, Biznet, MyRepublic, dll.)
- Jika ASN dikenal → tipe dari map (bukan kecepatan)
- Jika ASN tidak dikenal → fallback heuristik kecepatan (hanya untuk ISP kecil/lokal)

**Backfill data historis** (`20241210_backfill_inferred_network.sql`):
- Mobile ASN → `4G/LTE`
- Fixed ASN + dl ≥ 20 Mbps → `Fiber`
- Fixed ASN + dl < 20 Mbps → `Cable/HFC`
- Fallback heuristik untuk ASN tidak dikenal
- Hasil: 101 Cable/HFC, 75 4G/LTE, 38 Fiber dikoreksi

#### Backfill region seluruh Jawa (`20241210_backfill_region_jawa.sql`)

Sebelumnya backfill hanya untuk DIY. Diperluas ke 6 provinsi Jawa berbasis kabupaten:

| Provinsi | Contoh |
|---|---|
| `Jakarta` | Jakarta Pusat, Utara, Selatan, Barat, Timur, Kepulauan Seribu |
| `Banten` | Tangerang, Serang, Cilegon, Lebak, Pandeglang |
| `West Java` | Bandung, Bekasi, Bogor, Depok, Cirebon, Garut, Tasikmalaya |
| `Central Java` | Semarang, Solo, Klaten, Kudus, Magelang |
| `Yogyakarta` | Sleman, Bantul, Kulon Progo, Gunungkidul, Kota Yogyakarta |
| `East Java` | Surabaya, Malang, Sidoarjo, Gresik, Kediri, Jember |

Hasil: 147 → Yogyakarta, 67 → Central Java dikoreksi.

#### Fix duplikat `const lang` di analyze.js

Bug: variabel `lang` dideklarasikan dua kali di baris 371 dan 373 → `SyntaxError: "lang" has already been declared`. Dihapus baris duplikat.

#### Fix CF Pages GitHub integration tidak deploy

CF Pages GitHub integration terputus sejak commit `8506d3d` ("fix: page overflow-x di mobile"). 20+ commit sesudahnya tidak ter-deploy. Fix: user reconnect GitHub di CF Pages Settings → semua commit masuk dalam satu deployment.

---

---

## Rencana ke Depan

### Prioritas Tinggi (sebelum promosi publik)
*(semua selesai — lihat Sudah Selesai di bawah)*

### Sudah Selesai ✅
- [x] **Arsitektur Cloudflare Pages/Functions** — zero-cost, edge serverless
- [x] **Supabase schema 35 kolom** — dijalankan, tabel + index + 2 view aktif
- [x] **AES-256-GCM IP encryption** — IP tersimpan terenkripsi, tidak pernah plain text
- [x] **Full CF geo metadata** — ASN, kota, region, lat/lon, timezone, postalCode, dll
- [x] **Nominatim reverse geocoding** — kelurahan/kecamatan/kabupaten dari koordinat (terverifikasi sampai level kecamatan)
- [x] **GPS browser + CF fallback** — GPS 8s timeout → fallback otomatis ke koordinat CF
- [x] **Fix 4 kolom null** — bufferbloat_grade, inferred_network, hardware_concurrency, device_memory_gb
- [x] **ROADMAP.md** — source of truth untuk semua developer dan AI agent
- [x] **Download cap 25 MB** — naik dari 5 MB, feasible karena I/O-bound + zero egress fee
- [x] **Setup Cloudflare Pages** — live di slololow.pages.dev, 7 env vars terisi
- [x] **Fix bug finalNetwork ReferenceError** — temporal dead zone di app.js
- [x] **Fix bug context.waitUntil crash** — destructuring salah di analyze.js, blocking semua /api/analyze
- [x] **Fix field-name mismatch render diagnosis** — renderDiag() & ISP pill sekarang baca response asli
- [x] **Test end-to-end berhasil** — diagnosis AI, ISP pill, data Supabase semua terverifikasi (9 Des 2026)
- [x] **PWA icons** — icon-192.png/icon-512.png dibuat, manifest.json 404 hilang
- [x] **Error state UI** — 16 error code dipetakan ke pesan Bahasa Indonesia, banner merah actionable, bukan lagi "Terjadi kesalahan" generik
- [x] **AI engine dihapus (v3.4)** — semua fitur Gemini Flash dihapus, tidak ada dependency eksternal berbayar
- [x] **Privacy Policy** — `public/privacy.html`, mencakup data yang dikumpulkan, pihak ketiga (termasuk Turnstile Privacy Addendum), retensi 30 hari, hak UU PDP + GDPR
- [x] **Terms of Service** — `public/terms.html`, disclaimer akurasi pengukuran, batas penggunaan wajar, batasan tanggung jawab
- [x] **Footer link** — index.html sekarang punya footer mengarah ke /privacy.html dan /terms.html
- [x] **Branch strategy** — branch `dev` dibuat & di-push, tracking `origin/dev`. Alur: push ke `dev` dulu → Cloudflare Pages otomatis buat preview deployment terpisah (tidak menyentuh production) → test di preview URL → kalau aman, merge `dev` → `main` untuk production.
- [x] **Test lintas perangkat** — dicoba di laptop, tablet, dan HP, semua lancar tanpa masalah (9 Des 2026)
- [x] **Sentry error tracking (client-side)** — Loader Script dipasang di `index.html`, plus `captureException` eksplisit di catch block utama `startTest()`. Belum ada untuk Cloudflare Functions (server-side) — lihat catatan di Prioritas Rendah.
- [x] **Halaman statistik publik** — `public/stats.html`: leaderboard ISP nasional (7 hari, view `public_isp_national`) + grafik tren kecepatan per provinsi (30 hari, view `public_province_trend`, SVG vanilla tanpa library). Terverifikasi jalan dengan data nyata (10 Des 2026): 5 ISP di leaderboard, 2 provinsi di grafik tren.

### Prioritas Sedang
*(semua selesai — lihat Sudah Selesai di bawah)*

### Prioritas Rendah / Nice-to-have
- [x] **Sentry server-side (Cloudflare Functions)** — `reportToSentry()` di `analyze.js`: parse `SENTRY_DSN` env var → kirim ke Sentry HTTP API langsung tanpa library. Opsional: jika `SENTRY_DSN` tidak diisi, tidak error. Dihapus di v3.4 (dead code setelah AI dihapus).
- [x] **API publik** — `GET /api/public/isp`: sebelumnya filter `city`/`isp`/`limit` dan return `isp_name`. Direfactor sesuai kebijakan netralitas data PBS Komdigi: filter `isp` dan field `isp_name` dihapus, response kini agregat per kota (weighted average lintas ISP). Dokumentasi + playground di `public/api-docs.html` diupdate.
- [x] **Peta choropleth** — section baru di `stats.html`: peta SVG Indonesia 38 provinsi (equirectangular projection, vanilla JS, GeoJSON dari CDN jsdelivr). Provinsi diwarnai berdasarkan rata-rata kecepatan unduh 30 hari. Tooltip hover menampilkan DL/UL/ping/sampel. Ramp warna indigo: abu (no data) → biru tua → indigo cerah. CF region name di-map ke GeoJSON via `PROV_MAP` + normalisasi lowercase. Fetch `stats-trend` hanya sekali, hasilnya dibagi ke trend chart dan choropleth.
- [x] **Alert otomatis** — `GET /api/alert-check`: deteksi degradasi ISP (DL turun >30% atau ping naik >50%), kirim notifikasi Telegram, cooldown 2 jam per ISP via CF Cache. SQL function `check_isp_degradation()` di Supabase. Setup via external cron gratis (cron-job.org).
- [x] **UI/UX polish** — dark/light theme + toggle bahasa ID/EN di semua halaman publik: index.html, stats.html, admin.html, privacy.html, terms.html, api-docs.html
- [x] **Admin dashboard v2** — filter periode, export CSV, raw samples dengan lokasi lengkap (kecamatan/kelurahan), auto-refresh, refresh manual
- [ ] **Migrasi D1** — jika traffic mencapai ribuan tes/hari, raw data pindah ke Cloudflare D1

---

## Keputusan Arah: Netralitas Data (10 Des 2026)

**Konteks:** Platform ini dibangun oleh PBS Komdigi (Pusat Pemantauan dan Pengendalian, Kementerian Komunikasi dan Digital). Sebagai regulator, Komdigi tidak boleh menyajikan data yang menggiring opini publik untuk berpindah ISP atau memberikan penilaian komersial terhadap ISP tertentu.

### Prinsip baru yang ditambahkan:
- **Halaman publik** hanya menyajikan data agregat per wilayah — tidak ada ranking/leaderboard ISP yang bersifat komparatif
- **Nama ISP** boleh tampil di hasil tes individual milik user itu sendiri (`index.html`), tapi tidak di halaman statistik publik
- **Granularitas wilayah** adalah prioritas utama — tampilkan sampai level kelurahan jika ada GPS. Jika hanya ada fallback CF (city-level), tampilkan keterangan khusus bahwa lokasi tidak presisi
- **Halaman admin** (`/admin`) untuk petugas internal Komdigi — menampilkan data lengkap termasuk nama ISP, leaderboard, alert degradasi, dashboard monitoring

### Dampak ke fitur yang sudah ada:
| Fitur | Status | Rencana |
|---|---|---|
| Leaderboard ISP di `stats.html` | Perlu diubah | Sembunyikan nama ISP, tampilkan agregat per wilayah |
| ISP pill di `index.html` | Tetap | Boleh tampil — hanya terlihat oleh user sendiri |
| Alert degradasi ISP | Perlu dipindah | Pindah ke halaman admin, bukan notifikasi publik |
| Peta choropleth provinsi | Tetap | Sudah agregat wilayah, netral |
| API publik `/api/public/isp` | Perlu dikaji | Pertimbangkan apakah perlu dibatasi atau tetap terbuka |

### Rencana ke depan (berdasarkan keputusan ini):
- [x] **Refactor `stats.html`** — ubah dari leaderboard ISP ke statistik agregat per wilayah (provinsi/kabupaten/kecamatan), nama ISP disembunyikan dari tampilan publik
- [x] **Halaman admin** (`public/admin.html`) — autentikasi token via env var `ADMIN_TOKEN`, tampilkan data lengkap: ISP leaderboard 7 hari, aktivitas ISP 24 jam, status degradasi real-time + tombol cek manual. Endpoint: `/api/admin/stats` dan `/api/admin/degradation`.
- [x] **Indikator presisi lokasi** — badge `📍 GPS · akurat ±Xm` (hijau) atau `🌐 Perkiraan kota` (kuning) tampil di baris ISP pill setelah tes selesai. Source dari `geoInfo.location_source`; akurasi meter dari `GeolocationAPI`. Tooltip menjelaskan sumber dan tingkat akurasi.

---

### Tidak Akan Dilakukan (scope out)
- Aplikasi mobile native — web sudah PWA-capable
- Self-hosted / Docker — filosofi zero-cost infrastructure
- Fitur berbayar / premium tier — tetap gratis dan open source

---

## Strategi Skalabilitas

### Ekspektasi realistis
Proyeksi awal: **puluhan tes/hari** dari lingkaran teman/komunitas kecil. Free tier lebih dari cukup untuk jangka panjang sebelum perlu upgrade apapun.

### Kapasitas free tier saat ini

| Layanan | Limit Free | Estimasi Kapasitas |
|---------|-----------|-------------------|
| Cloudflare Pages/Functions | 100.000 req/hari | ~20.000 tes/hari (1 tes ≈ 5 req) |
| Supabase DB | 500 MB | ~2–5 juta baris (dengan rollup 30 hari) |
| Supabase koneksi | 60 koneksi | Bottleneck pertama jika spike |
| Supabase bandwidth | 5 GB/bulan | Aman untuk skala kecil-menengah |
| Nominatim | 1 req/detik | Aman (dual zoom call per tes, paralel) |
| Nominatim | 1 req/detik | Aman (1 call per tes) |

### Tahapan scale-up

**Fase 1 — Saat ini (0–1.000 tes/hari):**
Free tier semua layanan. Tidak ada yang perlu diubah.

**Fase 2 — Komunitas (1.000–20.000 tes/hari):**
- Monitor Supabase connection pool — jika mulai bottleneck, aktifkan **PgBouncer** (tersedia di Supabase free)
- Pertimbangkan Cloudflare Workers Paid ($5/bulan) untuk headroom

**Fase 3 — Skala nasional (>20.000 tes/hari):**
- **Cloudflare D1** untuk raw `test_samples` (write-heavy, 100k write/hari gratis, latensi edge ~1ms)
- **Supabase** tetap untuk `daily_isp_summary` dan analytics (read-heavy, PostgreSQL penuh)
- Supabase Pro ($25/bulan) jika butuh lebih dari 60 koneksi dan tanpa pause
- Arsitektur dual-DB: D1 → insert cepat → pg_cron export ke Supabase tiap malam

**Pola migrasi D1 (jika diperlukan):**
```
test_samples (Supabase) → dipecah →
  raw_samples (D1, 30 hari, write-heavy)
  daily_isp_summary (Supabase, permanen, analytics)
```
Perubahan hanya di `analyze.js` (insert ke D1) dan rollup function (export D1 → Supabase).

### Yang sudah dibangun untuk mendukung scale
- **CF Cache untuk stats** — TTL 5 menit, Supabase tidak kena query setiap load leaderboard
- **Non-blocking Supabase insert** via `context.waitUntil()` — response tetap cepat walau DB lambat
- **Rollup + prune pg_cron** — raw data 30 hari, arsip selamanya di `daily_isp_summary`

---

## Pertimbangan Legal & Operasional

### Wajib sebelum promosi publik
- **Privacy Policy** — wajib karena mengumpulkan koordinat GPS dan IP (meski terenkripsi)
  - Mencakup: data apa yang dikumpulkan, disimpan berapa lama, siapa yang bisa akses, cara hapus data
  - **UU PDP Indonesia** (berlaku) — ada kewajiban notifikasi dan hak subjek data
  - **GDPR** — berlaku jika ada user dari EU (koordinat + IP = personal data)
- **Terms of Service** — batas penggunaan wajar, disclaimer akurasi pengukuran, larangan abuse

### Observability (produksi yang sehat)
- **Sentry** (free tier) — error tracking di `app.js` dan Functions
- **Cloudflare Analytics** — sudah built-in, pantau req/error rate per endpoint
- Logging minimal di `analyze.js` untuk track: % tes valid, % rate limited, % outlier

### Pipeline deployment yang aman
- **Branch `dev`** untuk development dan testing
- **Branch `main`** = production (CF Pages auto-deploy)
- Tidak ada perubahan langsung ke `main` tanpa test di `dev` dulu
- Rollback: CF Pages menyimpan history deployment, bisa rollback 1 klik

### Security yang perlu diaudit manusia
- Implementasi AES-256-GCM di `analyze.js` — perlu review kriptografi
- HMAC nonce timing — pastikan tidak vulnerable ke timing attack
- Nominatim User-Agent — pastikan tidak melanggar ToS OSM
- Turnstile widget invisible — pastikan tidak ada bypass yang diketahui

---

## Potensi Pengolahan Data

Data yang terkumpul bisa diolah menjadi:

**Analitik & Visualisasi**
- Peta panas kecepatan per kelurahan/kecamatan
- Ranking ISP per kota/provinsi (DL, UL, ping, bufferbloat)
- Tren kualitas jaringan harian/mingguan/bulanan
- Perbandingan HTTP/2 vs HTTP/3 antar ISP
- Identifikasi "dead zone" — kecamatan dengan packet loss tinggi

**Business & Regulasi**
- Laporan untuk BRTI/Kominfo (kualitas broadband per provinsi)
- Benchmark ISP untuk media tech
- Data referensi untuk ISP internal QoS monitoring
- SLA monitoring untuk enterprise multi-cabang

**Produk Lanjutan**
- API publik — developer query rata-rata ping ISP per kota saat ini
- Alert degradasi — notifikasi Telegram/email jika ISP drop drastis
- Rekomendasi ISP terbaik berdasarkan lokasi user

---

## Keputusan Desain & Alasan

Bagian ini mencatat keputusan teknis spesifik beserta alasannya, agar tidak diubah tanpa memahami konteksnya.

### GPS popup timing
GPS diminta **setelah idle ping selesai**, bukan di awal. Alasan:
- Idle ping (~3 detik) memberi waktu CF metadata (`latitude`/`longitude`) sudah tersedia sebagai fallback
- Download + upload berjalan ~8 detik setelah idle ping — cukup window untuk user merespons popup
- Jika popup muncul di awal, user mungkin tolak karena belum paham konteksnya
- Pengukuran tidak terblokir sama sekali — GPS di-await baru saat step AI analysis

### Akurasi koordinat CF vs GPS
- **Koordinat Cloudflare** (`request.cf.latitude/longitude`) = titik pusat kota/region ISP, bukan lokasi user
- Nominatim pada koordinat CF → kelurahan area pusat kota, **bukan kelurahan user**
- **GPS browser** = lokasi tepat user (akurasi 10–30m tergantung device)
- Kolom `location_source` (`'gps'`/`'cf'`/`'none'`) menandai mana yang dipakai — penting untuk filter analitik agar tidak campur aduk akurasi
- Untuk statistik ISP per wilayah: data `location_source='cf'` tetap berguna karena ISP biasanya melayani area kota, bukan per kelurahan

### Hardware disimpan sebagai kolom terpisah, bukan JSONB
Keputusan: `hardware_concurrency` dan `device_memory_gb` disimpan sebagai kolom flat, bukan satu kolom JSONB `hardware`.
Alasan:
- Queryable langsung (`WHERE device_memory_gb < 2`) tanpa JSON operator
- Index-able untuk analitik korelasi device vs performa
- Data lain dari `navigator.connection` (effectiveType, downlink, rtt) tidak disimpan ke DB karena sudah ter-cover oleh `inferred_network` dan pengukuran aktual

### Supabase free tier — risiko pause
Supabase free tier akan **pause otomatis jika tidak ada aktivitas selama 1 minggu**. Mitigasi yang sudah diimplementasi:
- **`/api/keepalive`** — endpoint ringan yang query `test_samples` (1 row terbaru) langsung ke Supabase, bypass CF cache. Dilindungi `ALERT_SECRET`. Respons: `{ok, latency_ms, message, ts}`.
- **cron-job.org setiap 3 hari** — job kedua di cron-job.org (selain alert-check), URL: `GET /api/keepalive?secret=<ALERT_SECRET>`. Interval 3 hari jauh di bawah batas 7 hari pause.
- Alternatif jangka panjang: upgrade ke Supabase Pro ($25/bulan) atau migrasi ke D1

### Filosofi pengembangan
SlololoW dibangun dengan pendekatan **vibe coding yang terstruktur** — bukan vibe coding liar. Perbedaannya:

| Vibe coding liar | SlololoW |
|-----------------|----------|
| Fitur dulu, arsitektur belakangan | Blueprint V2 ditetapkan sebelum kode ditulis |
| Security ditambal setelah incident | CIA Triad dirancang dari awal (HMAC, Turnstile, enkripsi IP, RLS) |
| Tidak ada dokumentasi | ROADMAP.md sebagai source of truth |
| Langsung ke `main` | Branch strategy dev/main |
| "Nanti aja dipikirin" | Scale-up plan sudah terdokumentasi sejak awal |

Pola yang dihindari: *fitur jalan → deploy → viral → panik tambal security → rewrite arsitektur → technical debt → burnout.*

Yang tetap perlu diingat: kode ditulis AI belum tentu benar secara kriptografi — implementasi AES-GCM dan HMAC **wajib diaudit manusia** sebelum data sensitif nyata masuk production.

---


### v3.1 — Migrasi AI engine ke Gemini Flash
**Tanggal:** 10 Des 2026

#### Latar Belakang
Gemini API (Google) deprecated beberapa model secara berturut-turut dalam satu hari:
- `gemini-2.5-flash` via `v1beta` → 404
- `gemini-2.0-flash` via `v1` → 404
- `gemini-3.8-flash` via `v1` → 503 (overload) → 429 (quota habis)

#### Perubahan
- **Ganti provider AI**: Google Gemini → **Gemini Flash**
- **Endpoint baru**: `https://api.groq.com/openai/v1/chat/completions` (OpenAI-compatible)
- **Format request**: Gemini `contents/parts` → OpenAI `messages` array
- **Format response**: `candidates[0].content.parts[0].text` → `choices[0].message.content`
- **Env var**: `GEMINI_API_KEY` → `GEMINI_API_KEY`
- **analyze.js**: `responseSchema` JSON schema diganti ke system prompt + regex parse JSON
- **Semua 5 file AI** diupdate: `analyze.js`, `map-summary.js`, `admin/report.js`, `chat.js`, `alert-check.js`
- **UI**: semua label "Gemini 2.5 Flash" → "Gemini Flash"
- **Privacy policy + Terms**: update pihak ketiga AI dari Google ke Gemini Flash

#### Keunggulan Gemini Flash vs Gemini (free tier)
| | Gemini | Gemini Flash |
|---|---|---|
| Quota harian | Cepat habis | 14.400 req/hari per model |
| Rate limit | Ketat | Lebih longgar |
| Latensi | ~3-5 detik | ~1-2 detik (hardware khusus) |
| Model | gemini-* (sering deprecated) | gemini-3.8-flash (stable) |
| Harga free | Terbatas | Generous |


### v3.2 — Reverse geocoding diperkuat + backfill geo otomatis
**Tanggal:** 10 Des 2026

#### Latar Belakang
Audit database menemukan 64 GPS row dengan `kecamatan` null, 25 dengan `kelurahan` null, 15 dengan `kabupaten` null — padahal `latitude`/`longitude` ada. Penyebab: `reverseGeocode()` lama hanya 2 zoom + field mapping terbatas, kalau Nominatim pelan atau field-nya tidak ada langsung disimpan null tanpa retry.

#### Perubahan
- **`analyze.js` — reverseGeocode():**
  - Dari 2 zoom (`zoom=16` + `zoom=8`) → **3 zoom paralel** (`zoom=16` + `zoom=12` + `zoom=8`)
  - Field mapping diperluas: kelurahan tambah `hamlet`; kecamatan tambah `town`, `district`, `subdistrict`; kabupaten tambah `regency`; merge hasil dari `zoom=12` sebagai fallback
  - **Retry `zoom=14`** jika kecamatan masih null setelah 3 zoom (delay 1 detik)
  - **Retry seluruh proses** jika semua geo field null (Nominatim unreachable) — berlaku untuk GPS maupun CF row (delay 2 detik)
  - Timeout naik 4s → 5s per request
- **`alert-check.js` — backfill otomatis:**
  - Fungsi `backfillGeoAuto()` dipanggil setiap kali cron request masuk
  - Ambil maks 5 GPS row yang lat/lon ada tapi geo detail masih null
  - Reverse geocode ulang dengan field mapping terbaru, PATCH hanya field yang berhasil diisi
  - Delay 1.1 detik per baris (Nominatim rate limit)
  - Response `alert-check` sekarang include `geo_backfilled: N`
  - Data lama yang null selesai di-backfill otomatis dalam ~3-4 jam

#### Coverage GPS untuk Pulau Jawa
Nominatim/OSM coverage Jawa sangat baik:
- `kabupaten`: ~99% terisi (level kabupaten/kota selalu ada di OSM Jawa)
- `kecamatan`: ~95% terisi
- `kelurahan/desa`: ~85-90% (desa terpencil mungkin belum ter-mapping di OSM)
Null yang tersisa setelah semua retry = memang tidak ada data di peta OSM, bukan bug.

#### Database dibersihkan manual (sekali)
Setelah fix diterapkan, 233 row historis diaudit dan dibersihkan via SQL:
- GPS 175 row: kecamatan/kelurahan/kabupaten → **0 null** ✅
- CF 58 row: kecamatan/kelurahan/kabupaten → **0 null** ✅
- Koordinat berulang (Klaten, Boyolali, Surakarta, Sragen) di-hardcode manual setelah verifikasi Google Maps
- Kedepannya tidak perlu intervensi manual — kode baru + backfill otomatis mencegah null

#### Tombol manual "Backfill Geo GPS" di admin dihapus
Sudah tidak diperlukan — backfill otomatis via `alert-check.js` cukup sebagai safety net.
Endpoint `/api/admin/backfill-geo` tetap ada tapi tidak diekspos ke UI.

---

---

### v3.5 — Refactor modularitas: _lib shared helpers
**Tanggal:** 11 Des 2026

#### Perubahan

**Tiga file `_lib/` baru dibuat sebagai single source of truth:**

- `functions/_lib/response.js` — `SEC_HEADERS` + `publicJson(status, body, extraHeaders)`
  - Menghilangkan duplikasi SEC_HEADERS inline di 5 file endpoint publik
- `functions/_lib/supabase.js` — `sbHeaders(key)`, `sbJsonHeaders(key)`, `periodToHours(period)`
  - Menghilangkan duplikasi header auth Supabase di 8 file; period→hours di 2 file admin
- `functions/_lib/nominatim.js` — `reverseGeocode(lat, lon)`
  - Menghilangkan 50+ baris duplikasi geocoding logic dari `analyze.js`, `alert-check.js`, `admin/backfill-geo.js`
  - Strategi: 4 zoom paralel (16, 14, 12, 8) tanpa sequential delay; zoom=14 diprioritaskan untuk kecamatan

**12 file consumer diupdate** untuk import dari _lib masing-masing. Net: -141 baris duplikasi.

**Fix Nominatim kecamatan kosong (Sleman/Kalasan):**
- Sebelumnya: zoom=14 sequential fallback dengan delay 1 detik → timeout CF Workers
- Sesudah: fetch zoom=16, 14, 12, 8 paralel → parsing dari zoom=14 duluan → tidak ada delay
- Tambah `borough` ke chain kecamatan (beberapa kecamatan OSM ID di-tag dengan nilai ini)

---

### v3.6 — PostGIS spatial geocoding (planned)
**Tanggal:** planned

#### Latar belakang

Nominatim reverse geocoding masih menghasilkan `kecamatan IS NULL` untuk beberapa area karena ketidaklengkapan tagging OSM Indonesia. Solusi permanen: **spatial lookup langsung ke polygon batas wilayah** via PostGIS.

#### Rencana implementasi

**1. Enable PostGIS di Supabase**
- Extensions → `postgis` → Enable

**2. Import GADM Indonesia Level 4**
- Sumber: `https://geodata.ucdavis.edu/gadm/gadm4.1/json/gadm41_IDN_4.json.zip`
- ~53 MB GeoJSON, 83.000+ polygon kelurahan/desa
- Import ke tabel `gadm_id4(gid_4, name_1, name_2, name_3, name_4, geom)`
- `CREATE INDEX ON gadm_id4 USING GIST(geom)`

**3. Update `reverseGeocode()` di `_lib/nominatim.js`**
- Primary: `ST_Contains(geom, ST_SetSRID(ST_Point(lon, lat), 4326))` via Supabase RPC
- Fallback: Nominatim (tetap dipakai jika PostGIS tidak ada atau miss)
- Keuntungan: offline, deterministik, tidak bergantung kelengkapan OSM tagging

**4. Backfill massal via SQL**
```sql
UPDATE test_samples t
SET
  kelurahan = g.name_4,
  kecamatan = g.name_3,
  kabupaten = REGEXP_REPLACE(g.name_2, '^(Kabupaten |Kota )', '', 'i')
FROM gadm_id4 g
WHERE ST_Contains(g.geom, ST_SetSRID(ST_Point(t.longitude, t.latitude), 4326))
  AND t.latitude  IS NOT NULL
  AND t.longitude IS NOT NULL
  AND t.kecamatan IS NULL;
```

**Status:** import GADM sedang berlangsung via QGIS.

---

### Planned — Reliability improvements

#### 1. GPS accuracy filter
**Prioritas:** Tinggi

Kolom `gps_accuracy_m` sudah ada di DB sejak v1.2 tapi belum dipakai untuk filtering.

Rencana:
- `analyze.js`: jika `gps_accuracy_m > 500`, downgrade `location_source` ke `'cf'` dan gunakan koordinat CF bukan GPS
- Threshold 500m: GPS dengan akurasi buruk (dalam gedung, sinyal lemah) memberikan lokasi yang lebih salah dari estimasi CF city-level
- UI: badge lokasi tampilkan warning jika accuracy > 150m (`⚠️ GPS lemah ±Xm`)
- `is_valid_sample`: pertimbangkan tandai `false` jika GPS accuracy > 1000m dan kecamatan null

#### 2. Alert cooldown persistent (Supabase)
**Prioritas:** Tinggi

Cooldown alert ISP saat ini disimpan di CF Cache — ephemeral, hilang saat Worker restart atau setelah TTL habis di pod yang berbeda.

Rencana:
- Tabel baru `alert_cooldowns(isp_name TEXT PRIMARY KEY, alerted_at TIMESTAMPTZ)`
- `alert-check.js`: cek `alerted_at > NOW() - INTERVAL '2 hours'` via Supabase sebelum kirim Telegram
- Setelah kirim: `UPSERT` ke `alert_cooldowns`
- RLS: hanya `service_role` yang bisa INSERT/UPDATE; tidak ada akses publik
- Keuntungan: cooldown survive Worker restart, konsisten lintas pod CF

#### 3. Speed test warmup phase
**Prioritas:** Medium

TCP connection perlu warmup sebelum throughput stabil. Tanpa warmup, pengukuran pertama sering underestimate bandwidth nyata (slow start TCP).

Rencana:
- `download.js`: tambah endpoint `/api/download?warmup=1` yang streaming 2 MB tanpa diukur
- `app.js`: jalankan satu warmup request (1–2 detik) sebelum download measurement dimulai
- Tidak tampilkan ke user — progress bar tetap berjalan, tapi angka baru muncul setelah warmup selesai

#### 4. Speed test multi-endpoint
**Prioritas:** Medium

Saat ini download/upload hanya ke satu edge CF. Koneksi user bisa punya latensi berbeda ke edge yang berbeda.

Rencana:
- Tambah 2–3 endpoint download di region berbeda (SIN, NRT, SYD)
- Ukur ke semua paralel, ambil yang tercepat sebagai "best path" dan rata-rata sebagai "typical"
- Tampilkan `edge_colo` yang dipakai di badge hasil tes

#### 5. Supabase insert retry queue
**Prioritas:** Medium

Jika Supabase timeout saat insert (jarang tapi terjadi), data tes hilang tanpa notifikasi — user dapat `sample_id` tapi row tidak ada di DB.

Rencana:
- `analyze.js`: jika `waitUntil(insert)` gagal, simpan payload ke CF KV (key: `failed_insert:{uuid}`)
- Endpoint baru `/api/admin/retry-inserts`: scan CF KV, retry insert ke Supabase, hapus key jika sukses
- Dipanggil via cron atau manual dari admin dashboard

#### 6. Service Worker versioning
**Prioritas:** Low

Saat ini SW cache key tidak di-version — setelah deploy baru, user lama bisa dapat aset statis versi lama sampai SW update (bisa lambat sampai beberapa jam).

Rencana:
- `sw.js`: cache name include build hash/timestamp (`slololow-v{YYYYMMDD}`)
- `install` event: pre-cache semua aset kritis
- `activate` event: hapus cache dengan nama berbeda (versi lama)
- Tambah `postMessage` dari SW ke client untuk tampilkan banner "Versi baru tersedia — Muat ulang"

---

### Planned — Observability

#### 1. Logging terstruktur
**Prioritas:** Tinggi

Saat ini logging hanya `console.error()` ad-hoc tanpa format konsisten — tidak bisa di-query, tidak bisa di-aggregate, tidak bisa di-alert.

Rencana:
- Buat `_lib/logger.js` — wrapper tipis yang emit JSON ke `console.log` dengan format standar:
  ```json
  { "level": "error", "fn": "analyze", "event": "supabase_timeout", "ms": 5012, "ray": "abc123-SIN" }
  ```
- Setiap CF Function log: `fn` (nama endpoint), `event` (apa yang terjadi), `ms` (durasi), `ray` (CF-Ray untuk korelasi)
- Level: `info` (normal flow), `warn` (degraded but ok), `error` (failure), `debug` (hanya di dev)
- CF Workers Logs (Cloudflare dashboard) otomatis capture output — tidak perlu layanan eksternal
- Opsional: forward ke Sentry (sudah ada DSN) atau Logflare (gratis, native CF integration)

#### 2. Metrics per endpoint
**Prioritas:** Tinggi

Tidak ada visibilitas berapa persen request analyze sukses, berapa yang timeout Nominatim, berapa yang reject Turnstile.

Rencana:
- Tabel `endpoint_metrics(endpoint TEXT, event TEXT, count INT, hour TIMESTAMPTZ)` di Supabase
- `analyze.js`: setelah setiap request, increment counter event (`ok`, `turnstile_fail`, `rate_limited`, `supabase_timeout`, `nominatim_miss`) via Supabase RPC non-blocking
- `keepalive.js` (sudah ada, jalan tiap jam): rollup metrics ke `daily_metrics` dan prune data > 7 hari
- Admin dashboard: section baru "Health Metrics" — bar chart error rate per endpoint per jam

#### 3. Alerting threshold otomatis
**Prioritas:** Medium

Saat ini hanya ada alert degradasi ISP (via check_isp_degradation). Tidak ada alert jika aplikasi itu sendiri bermasalah.

Rencana:
- `alert-check.js`: selain cek degradasi ISP, tambah cek kesehatan sistem:
  - Error rate analyze > 10% dalam 1 jam terakhir → Telegram alert "Sistem: error rate tinggi"
  - Nominatim miss rate > 30% → Telegram alert "Nominatim: banyak kecamatan null"
  - Zero insert dalam 2 jam (jam kerja) → Telegram alert "Sistem: tidak ada data masuk"
  - Supabase DB size > 400 MB (mendekati free tier limit 500 MB) → Telegram alert
- Semua alert punya cooldown 4 jam tersendiri (tabel `alert_cooldowns` yang sama)

#### 4. Distributed tracing (request correlation)
**Prioritas:** Low

Satu tes kecepatan melibatkan: ping.js → download.js → upload.js → analyze.js → Nominatim → Supabase. Jika ada yang gagal, tidak bisa trace alur lengkapnya.

Rencana:
- `app.js`: generate `session_id` UUID saat tes dimulai, kirim sebagai header `X-Session-ID` ke semua request
- Semua CF Functions: baca dan forward `X-Session-ID` di setiap log entry
- Memungkinkan filter log by session di CF Workers Logs untuk debug satu sesi tes end-to-end

---

### Planned — Maintainability

#### 1. Unit test untuk fungsi kritis
**Prioritas:** Tinggi

Fungsi-fungsi dengan logika kompleks tidak punya test — bug di `fixRegion()`, `inferNetworkByASN()`, `periodToHours()`, atau `reverseGeocode()` parsing bisa lolos ke produksi tanpa terdeteksi.

Rencana:
- Framework: **Vitest** (zero config, ESM native, cocok untuk CF Workers environment)
- File test: `functions/_lib/*.test.js`
- Fungsi yang wajib di-cover:
  - `fixRegion()` — 10+ test case: DIY kabupaten, DIY city, non-DIY, edge case null
  - `inferNetworkByASN()` — test per kategori ASN (mobile, fiber, cable, ISP unknown)
  - `periodToHours()` — `'1d'`, `'7d'`, `'30d'`, unknown → default
  - `isValidSample()` — threshold boundary (upload=0, loss=100%, dl=0.49 vs 0.51)
  - `reverseGeocode()` parsing — mock Nominatim response, verifikasi field extraction
- CI: GitHub Actions run `vitest` pada setiap push ke `main`

#### 2. Dependency audit otomatis
**Prioritas:** Medium

Tidak ada package.json dependencies (zero npm) — tapi CDN links di HTML (Tailwind, Turnstile) tidak di-audit.

Rencana:
- Daftar semua CDN URLs di `DEPENDENCIES.md` dengan versi dan hash integrity
- Tambah `integrity="sha384-..."` ke semua `<script>` dan `<link>` CDN (Subresource Integrity)
- GitHub Actions: cek mingguan apakah CDN URLs masih resolve dan versi masih terbaru
- Turnstile: versi dikontrol CF sendiri, tidak perlu pin versi

#### 3. CLAUDE.md / onboarding engineer baru
**Prioritas:** Medium

ROADMAP.md sudah baik untuk konteks pengembangan. Tapi onboarding engineer baru masih butuh baca banyak file untuk paham alur deploy dan setup lokal.

Rencana:
- `CLAUDE.md` (sudah ada pattern di CF ecosystem): dokumen 1 halaman berisi:
  - Cara setup environment lokal (wrangler dev + supabase local)
  - Env vars wajib untuk dev vs prod
  - Workflow: branch dev → test → merge main → auto-deploy CF Pages
  - Konvensi penamaan: snake_case DB, camelCase JS, kebab-case file
  - Hal yang tidak boleh dilakukan (mirror Catatan Teknis Penting)

#### 4. Technical debt register
**Prioritas:** Low

Hutang teknis yang ada belum terdokumentasi secara eksplisit — tersebar di komentar `TODO` dan ingatan.

Rencana:
- Tambah section `## Technical Debt` di ROADMAP.md, format tabel:
  | Item | File | Dampak | Effort | Priority |
  - Contoh entry saat ini: quantized cache key AI masih ada di catatan teknis tapi AI sudah dihapus
  - Review dan update setiap minor version

---

### Planned — Compliance & Data Governance

#### 1. Data retention policy enforcement
**Prioritas:** Tinggi

Policy ada (pg_cron hapus raw data > 30 hari, arsip ke daily_isp_summary), tapi tidak pernah diverifikasi berjalan dengan benar.

Rencana:
- `keepalive.js`: selain anti-pause, tambah cek:
  ```sql
  SELECT COUNT(*) FROM test_samples WHERE created_at < NOW() - INTERVAL '31 days'
  ```
  Jika > 0: log warning, kirim Telegram alert "Data retention: ada baris > 30 hari belum terhapus"
- Tambah Supabase scheduled job log ke tabel `cron_audit(job_name, ran_at, rows_affected)`
- Verifikasi pg_cron aktif dan berhasil setiap minggu

#### 2. Hak hapus data (UU PDP)
**Prioritas:** Tinggi

UU PDP Indonesia pasal 33: subjek data berhak minta penghapusan data pribadi. Saat ini tidak ada mekanisme untuk ini.

Rencana:
- Endpoint `POST /api/request-delete` — terima `sample_id` yang user punya (dari share link/history)
- Verifikasi kepemilikan: bandingkan `ip_daily_hash` dari request dengan yang tersimpan (tanpa expose IP)
- Jika match: set `deleted_at = NOW()` dan null-kan field sensitif (`ip_encrypted`, `latitude`, `longitude`, `gps_accuracy_m`)
- Soft delete: row tetap ada untuk statistik agregat, tapi field PII dihapus
- Privacy page: tambah section "Hapus Data Saya" dengan form input sample_id

#### 3. Audit trail akses admin
**Prioritas:** Medium

Tidak ada log siapa yang akses admin dashboard, endpoint mana, kapan — jika terjadi kebocoran data internal tidak bisa diinvestigasi.

Rencana:
- Tabel `admin_audit_log(endpoint TEXT, token_hash TEXT, ip_hash TEXT, accessed_at TIMESTAMPTZ, response_status INT)`
- Setiap request ke `/api/admin/*` yang lolos `checkToken()`: insert 1 baris ke audit log (non-blocking)
- Token tidak disimpan plain — hash SHA-256 dari token sebagai identifier
- Retensi audit log: 90 hari
- Hanya bisa dibaca via Supabase dashboard langsung (tidak ada API endpoint untuk audit log)

#### 4. Data processing transparency
**Prioritas:** Low

Privacy page menjelaskan data apa yang dikumpulkan, tapi tidak menjelaskan bagaimana data diproses dan siapa yang punya akses.

Rencana:
- `privacy.html`: tambah section "Pemrosesan Data":
  - Diagram alur data: browser → CF Edge → Supabase (dengan enkripsi di tiap tahap)
  - Daftar pihak yang punya akses: PBS Komdigi internal, Cloudflare (infrastructure), Supabase (storage)
  - Retensi per kategori data: raw 30 hari, agregat harian permanen, audit log 90 hari
- Versi dan tanggal update kebijakan privasi di footer privacy.html

---

### Planned — Usability & Accessibility

#### 1. WCAG 2.1 AA compliance
**Prioritas:** Tinggi

Aplikasi belum pernah diaudit aksesibilitas — kemungkinan ada isu kontras warna (Tailwind indigo di dark mode), keyboard navigation (gauge SVG), dan screen reader (progress update dinamis).

Rencana:
- Audit dengan axe DevTools (Chrome extension, gratis)
- Fix prioritas:
  - Semua elemen interaktif punya `aria-label` yang deskriptif
  - `role="status"` + `aria-live="polite"` di area status tes (screen reader announce progress)
  - Kontras warna minimum 4.5:1 untuk teks normal, 3:1 untuk teks besar — cek semua kombinasi dark/light
  - Gauge SVG: tambah `<title>` dan `aria-labelledby` agar screen reader baca nilai
  - Tombol hanya ikon (↺, ⏱): tambah `aria-label` eksplisit
- Target: 0 violation critical/serious di axe scan

#### 2. Core Web Vitals optimization
**Prioritas:** Medium

Belum ada pengukuran LCP, INP, CLS — tidak tahu apakah halaman terasa cepat atau lambat di device low-end.

Rencana:
- Ukur baseline dengan PageSpeed Insights dan Chrome DevTools
- Target: LCP < 2.5s, INP < 200ms, CLS < 0.1
- Quick wins yang mungkin:
  - `<link rel="preconnect">` ke CDN Tailwind dan Turnstile
  - Gauge SVG inline di HTML (tidak perlu fetch terpisah)
  - `loading="lazy"` untuk konten below-the-fold
  - `font-display: swap` jika ada web font
- Monitoring: tambah Web Vitals reporting ke analytics (atau log ke Supabase via beacon)

#### 3. Error messages yang actionable
**Prioritas:** Medium

Error codes dari backend (`turnstile_failed`, `rate_limited`, dll.) sudah dipetakan ke pesan Indonesia di `app.js`, tapi pesan untuk error jaringan umum (koneksi putus, DNS fail) masih generik.

Rencana:
- Perbaiki pesan untuk: offline, DNS fail, timeout download, timeout upload
- Setiap pesan error punya **satu aksi konkret** yang bisa dilakukan user
- Contoh: "Koneksi terputus saat download. Pastikan WiFi/data aktif, lalu coba lagi." bukan "Network error"
- Pesan support i18n ID/EN

---

### Planned — Data Quality

#### 1. Anomali detection real-time
**Prioritas:** Tinggi

`isValidSample()` ada tapi threshold-nya kasar. Banyak anomali yang lolos: download 9999 Mbps (tidak realistis), ping 1ms (lebih cepat dari fisika), upload 0 tapi download 1000 Mbps.

Rencana:
- `analyze.js`: perluas `isValidSample()`:
  - `dl > 1000 Mbps` → `is_valid_sample = false`, `invalid_reason = 'dl_unrealistic'`
  - `ping < 2ms` → `is_valid_sample = false`, `invalid_reason = 'ping_unrealistic'`
  - `ul / dl < 0.01` (upload kurang dari 1% download) → suspect
  - `jitter > ping * 2` → suspect high jitter
  - `packet_loss > 50%` → `is_valid_sample = false`, `invalid_reason = 'high_loss'`
- Simpan `invalid_reason` di DB (kolom sudah ada pattern-nya via v2.34)
- Admin: filter "Tampilkan invalid samples" di tabel recent tests

#### 2. Deduplication
**Prioritas:** Medium

User bisa submit ratusan tes dalam satu menit (bypass Turnstile/rate limit via scripting). Rate limit 60 detik per IP sudah ada, tapi tidak cukup jika IP di-rotate.

Rencana:
- Supabase: partial unique index:
  ```sql
  CREATE UNIQUE INDEX uniq_sample_per_minute
  ON test_samples (ip_daily_hash, DATE_TRUNC('minute', created_at))
  WHERE is_valid_sample = true;
  ```
- `analyze.js`: tangkap unique constraint violation → return 429 dengan pesan "Sudah ada tes dalam 1 menit terakhir"
- Tidak terlalu ketat (batas per menit, bukan per jam) agar legitimate re-test tetap bisa

#### 3. Data lineage tracking
**Prioritas:** Low

Tidak bisa tahu apakah sebuah baris sudah di-backfill, dikoreksi manual, atau datang dari Nominatim vs PostGIS.

Rencana:
- Kolom baru `geo_source ENUM('nominatim', 'postgis', 'manual', 'cf_fallback')` di `test_samples`
- `analyze.js`: set `geo_source = 'nominatim'` (saat ini) atau `'postgis'` (setelah v3.6)
- SQL backfill manual: set `geo_source = 'manual'` untuk baris yang difix via SQL
- Berguna untuk audit: "berapa persen data geo-nya dari sumber mana" dan debugging anomali lokasi

---

### Planned — Cost Efficiency & Vendor Independence

#### 1. CF Workers invocation monitoring
**Prioritas:** Medium

Free tier CF Pages: 100.000 request/hari. Tidak ada monitoring apakah mendekati limit — jika terlampaui, semua endpoint down.

Rencana:
- CF Analytics: set alert di Cloudflare dashboard jika requests > 80.000/hari
- Identifikasi endpoint terbesar: `/api/ping`, `/api/download`, `/api/upload` (3 request per tes)
- Optimasi: download dan upload tidak perlu CF Worker — bisa serve langsung dari CF Pages static (workers bypass)

#### 2. Supabase size monitoring
**Prioritas:** Medium

Free tier Supabase: 500 MB database. `test_samples` tumbuh ~1 KB/row × N tes/hari. Tidak ada monitoring.

Rencana:
- `keepalive.js`: tambah query:
  ```sql
  SELECT pg_database_size(current_database()) / 1024 / 1024 AS size_mb
  ```
  Jika > 400 MB → Telegram alert "Supabase: DB mendekati limit (XXX MB)"
- Jika > 450 MB: jalankan purge agresif (hapus raw data > 14 hari, bukan 30 hari)
- Dokumentasikan kapasitas: estimasi berapa tes per hari sebelum hit limit

#### 3. Disaster recovery plan
**Prioritas:** Medium

Jika Supabase project dihapus atau CF Pages di-suspend, tidak ada prosedur recovery yang terdokumentasi.

Rencana:
- Supabase: aktifkan daily backup (ada di free tier tapi harus di-enable manual)
- Export schema: `supabase_schema.sql` sudah ada di repo — pastikan selalu sinkron
- Export data: script `scripts/export-daily.mjs` yang dump `test_samples` + `daily_isp_summary` ke JSON
- Dokumentasikan di `CLAUDE.md`: langkah rebuild dari nol (CF Pages project baru + Supabase baru + env vars)
- RTO target: < 4 jam, RPO target: < 24 jam (satu hari data boleh hilang)

#### 4. Vendor lock-in assessment
**Prioritas:** Low

Cloudflare Pages/Functions dan Supabase punya API yang tidak standar. Penting untuk tahu seberapa susah migrasi jika diperlukan.

Rencana:
- Dokumentasikan di ROADMAP: fitur yang CF-specific (CF Cache API, `request.cf`, Turnstile, CF Ray)
- Fitur yang Supabase-specific (RLS, pg_cron, `SECURITY DEFINER` RPC, PostGIS)
- Estimasi effort migrasi: ke platform lain berapa hari engineer
- Alternatif yang dipertimbangkan: Vercel + PlanetScale, Deno Deploy + Neon, self-hosted

---

### Planned — Ethical & Netralitas Data

#### 1. Sampling bias documentation
**Prioritas:** Tinggi

Data SlololoW tidak representatif secara nasional — bias ke user yang sadar teknologi, punya smartphone, dan tahu app ini. Jika dipakai untuk kebijakan tanpa catatan ini, bisa misleading.

Rencana:
- `README.md` dan `stats.html`: tambah disclaimer eksplisit:
  "Data dikumpulkan secara voluntary dari pengguna yang mengakses aplikasi — tidak mewakili populasi pengguna internet Indonesia secara keseluruhan. Area dengan sampel < 10 dalam 30 hari tidak ditampilkan."
- Admin dashboard: tampilkan coverage map — provinsi mana yang undersampled (< threshold)
- Filter otomatis: jika sampel < 5 untuk suatu wilayah, sembunyikan dari stats publik (sudah sebagian ada tapi belum konsisten)

#### 2. Conflict of interest policy
**Prioritas:** Medium

Data granular per ISP tersedia di admin dashboard. Tidak ada policy tertulis tentang siapa yang boleh akses dan untuk apa.

Rencana:
- Tambah `GOVERNANCE.md`: policy penggunaan data internal:
  - Siapa yang boleh punya ADMIN_TOKEN
  - Data per ISP tidak boleh dibagikan ke ISP itu sendiri atau kompetitornya
  - Penggunaan untuk kebijakan publik harus melalui review metodologi
  - Proses jika ada ISP yang protes data mereka

#### 3. Minimum sample threshold konsisten
**Prioritas:** Medium

Stats publik menampilkan data wilayah dengan 1–2 sampel — tidak statistically meaningful dan bisa misleading.

Rencana:
- `public_isp_stats` view: tambah `HAVING COUNT(*) >= 5` di aggregation
- `public_province_trend` view: tambah `HAVING COUNT(*) >= 3` per data point trend
- Admin: tampilkan angka sampel di semua visualisasi, highlight jika < threshold dengan warning
- Dokumentasikan threshold ini di README sebagai bagian metodologi

## Catatan Teknis Penting untuk Agent AI

1. **Jangan ubah arsitektur utama** (Cloudflare Pages/Functions + Supabase) tanpa alasan kuat dan tulis di bagian Perubahan Arah.
2. **Jangan tambah kolom DB** tanpa update `supabase_schema.sql` DAN pastikan `analyze.js` mengirim nilai kolom tersebut (pelajaran dari bug v1.3).
3. **Jangan simpan secret** apapun di kode — semua harus dari `env.*` di Cloudflare Pages settings.
4. **Jangan cache `/api/*`** di service worker — aturan ini ada di `sw.js` dan tidak boleh dilanggar.
5. **Nominatim rate limit** — satu koordinat per 1.1 detik untuk backfill. `reverseGeocode()` di `_lib/nominatim.js` memanggil 4 zoom paralel (16, 14, 12, 8) sekaligus untuk satu koordinat — ini satu "request batch" dari sudut pandang rate limit. Backfill otomatis di `alert-check.js` jalan tiap cron call (maks 5 baris, delay 1.1s antar baris). PostGIS (v3.6) akan menggantikan Nominatim sebagai primary source.
6. **CF Cache API sebagai ephemeral store** — dipakai untuk nonce (120s) dan rate limit (60s). Bukan persistent storage.
7. **`context.waitUntil()`** untuk Supabase insert — agar response analyze cepat, insert tidak blocking.
8. **Quantized cache key** — format `ai_diag:{asn}:{city}:{dl_bucket}:{ping_bucket}:{bloat}` — jangan ubah format ini tanpa invalidate cache yang ada.

---

## Perubahan Arah

> *Bagian ini diisi jika ada keputusan yang mengubah visi, arsitektur, atau prinsip utama. Tulis tanggal, alasan, dan dampaknya sebelum mengimplementasikan.*

*(belum ada)*

---

### v3.3 — Upgrade admin dashboard: tooltip peta ISP + tree wilayah
**Tanggal:** 11 Des 2026

#### Perubahan

**1. Tooltip peta choropleth — ISP terbaik & terburuk per provinsi**
- Tooltip hover peta di admin sebelumnya hanya menampilkan DL/UL/Ping/jumlah sampel
- Sekarang ditambahkan ISP terbaik (▲ hijau) dan ISP terburuk (▼ merah) per provinsi
- Data diambil dari `_data.national` yang sudah tersedia — tidak ada fetch tambahan
- Lookup ISP dibangun saat `renderChoropleth()` dipanggil: sort by `avg_download_mbps` → index [0] = best, index [last] = worst
- Jika hanya 1 ISP di provinsi tersebut, hanya ditampilkan satu baris dengan bintang (★)

**2. Section "Sebaran Wilayah" — tree hierarkis**
- Endpoint baru: `GET /api/admin/wilayah?token=&period=` (protected, service key)
- Query `test_samples` hingga 5000 baris per periode, agregasi ke nested struktur:
  `provinsi → kabupaten → kecamatan → kelurahan`
  Setiap node menyimpan jumlah sampel; setiap kelurahan juga menyimpan avg download (Mbps)
- UI: tree collapsible menggunakan `<details>`/`<summary>` native (zero JS framework)
  - Level provinsi: bold, background lebih terang
  - Level kabupaten/kecamatan: indent, hover subtle
  - Level kelurahan: titik indigo + avg download berwarna ungu
- Search box real-time: filter semua level tree, auto-expand semua node saat ada query
- Dipanggil saat login dan setiap period change (`onPeriodChange()`)

### v3.4 — Hapus semua fitur AI
**Tanggal:** 11 Des 2026

#### Perubahan

**Penghapusan lengkap semua fitur berbasis AI (Gemini Flash)**

Fitur AI dihapus sepenuhnya dari codebase karena dianggap tidak esensial untuk misi utama aplikasi (pengumpulan data kecepatan internet untuk PBS Komdigi). Keputusan ini juga menghilangkan ketergantungan pada `GEMINI_API_KEY` dan mengurangi attack surface.

**Files dihapus:**
- `functions/api/chat.js` — AI follow-up tanya jawab pasca-tes
- `functions/api/map-summary.js` — AI ringkasan kualitas per provinsi
- `functions/api/admin/report.js` — Laporan eksekutif AI per ISP + region

**Files dimodifikasi:**
- `functions/api/analyze.js` — Dihapus: `callGemini()`, `fallbackDiagnosis()`, `fetchRegionalContext()`, `quantizedKey()`, AI cache logic, `ai_diagnosis` dari INSERT. Response sekarang hanya: `{ ok, geo, inferred_network, sample_id, invalid_reason }`
- `functions/api/alert-check.js` — Dihapus: `generateDegradationNarrative()` dan blok "Analisis AI" dari Telegram message
- `public/index.html` — Dihapus: diagCard, chatWrap, thinkBox, i18n keys AI
- `public/app.js` — Dihapus: `renderDiag()` AI content, `sendChat()`, `panelDiag` stagger, `status_ai`
- `public/result.html` — Dihapus: section Diagnosis AI
- `public/admin.html` — Dihapus: AI Report section, expand row AI panel, kolom Score_AI dari CSV export, fungsi `generateReport()`
- `public/stats.html` — Dihapus: AI Map Summary panel, dropdown pilih provinsi, `fetchMapAiSummary()`, `onMapProvSelect()`, `populateMapDropdown()`
- `supabase_schema.sql` — Kolom `ai_diagnosis JSONB` dikomentari (data historis di DB tidak dihapus, hanya berhenti menulis)

**Env var tidak lagi diperlukan:**
- `GEMINI_API_KEY` bisa dihapus dari Cloudflare Pages settings
