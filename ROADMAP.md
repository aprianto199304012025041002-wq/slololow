# ROADMAP — SlololoW

> **Dokumen ini adalah source of truth untuk semua pengembang dan AI agent yang mengerjakan repo ini.**
> Baca seluruh dokumen ini sebelum membuat perubahan apapun. Jika ingin mengubah arah pengembangan, tulis di bagian [Perubahan Arah](#perubahan-arah) sebelum mengimplementasikan.

---

## Visi

SlololoW adalah web app **pengukuran kecepatan internet berbasis AI** yang berjalan 100% di infrastruktur gratis (Cloudflare Pages + Supabase free tier). Bukan sekadar speed test biasa — AI (Gemini 2.5 Flash) memberikan diagnosis jaringan dalam Bahasa Indonesia berdasarkan data pengukuran yang kaya, termasuk bufferbloat, packet loss, dan konteks geografis.

**Prinsip utama yang tidak boleh dilanggar:**
- Zero-cost infrastructure — tidak ada layanan berbayar wajib
- Privacy by design — IP tidak pernah disimpan plain text, GPS hanya dengan izin user
- CIA Triad dijaga di setiap lapisan (Confidentiality, Integrity, Availability)
- Single-page app — tidak ada routing, semua mengalir vertikal di satu layar
- Bahasa Indonesia untuk output AI

---

## Arsitektur

```
Browser (public/)
  ├── index.html       — UI utama (Tailwind CDN, SVG gauge, Turnstile invisible)
  ├── app.js           — Logika tes: idle ping → GPS → download → upload → packet loss → AI
  ├── manifest.json    — PWA manifest
  └── sw.js            — Service worker (network-first, tidak pernah cache /api/*)

Cloudflare Functions (functions/api/)
  ├── ping.js          — Baseline ping + HMAC nonce + seluruh CF geo metadata
  ├── download.js      — Stream download (max 5 MB, 4s budget, pseudo-random fill)
  ├── upload.js        — Drain upload body (max 2 MB)
  ├── analyze.js       — Pipeline utama: Turnstile → HMAC → rate limit → GPS → Nominatim → AI cache → Gemini → Supabase
  └── stats.js         — Leaderboard ISP (CF cache 5 menit → Supabase view)

Supabase
  ├── test_samples     — Raw data 35 kolom (RLS: zero public policy)
  ├── public_isp_stats — View agregat 24 jam (anon dapat SELECT)
  └── daily_isp_summary — Arsip ringkasan harian (setelah raw row > 30 hari dihapus)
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
| AI | `is_valid_sample`, `ai_diagnosis` (JSONB) |

---

## Env Vars yang Dibutuhkan

| Variabel | Keterangan | Cara Generate |
|----------|-----------|---------------|
| `GEMINI_API_KEY` | Google AI Studio API key | aistudio.google.com |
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
- Integrasi Gemini API pertama kali

### v0.2 — Full-stack Gemini AI speed test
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
- Upgrade ke Gemini 2.5 Flash dengan JSON schema strict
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

---

## Rencana ke Depan

### Prioritas Tinggi (sebelum promosi publik)
- [ ] **Privacy Policy** — wajib karena simpan GPS + IP terenkripsi (UU PDP Indonesia + GDPR jika ada user EU)
- [ ] **Terms of Service** — batas penggunaan, disclaimer akurasi pengukuran
- [ ] **Error state UI** — tampilan proper jika Turnstile gagal, rate limit kena, atau koneksi timeout
- [ ] **Gemini budget cap** — set hard limit di Google AI Studio agar tidak boncos
- [ ] **Setup Cloudflare Pages** — connect repo GitHub, set semua env vars, deploy pertama

### Prioritas Sedang
- [ ] **Sentry error tracking** (free tier) — monitoring error production
- [ ] **Branch strategy** — `dev` untuk testing, `main` untuk production
- [ ] **End-to-end test** — test di berbagai browser/device/koneksi lambat
- [ ] **Halaman statistik publik** — leaderboard ISP nasional, grafik tren per provinsi

### Prioritas Rendah / Nice-to-have
- [ ] **Peta choropleth** — visualisasi kecepatan rata-rata per provinsi/kecamatan
- [ ] **API publik** — endpoint untuk developer query data ISP per kota
- [ ] **Alert otomatis** — notifikasi jika ISP tertentu degradasi drastis
- [ ] **Migrasi D1** — jika traffic mencapai ribuan tes/hari, raw data pindah ke Cloudflare D1

### Tidak Akan Dilakukan (scope out)
- Aplikasi mobile native — web sudah PWA-capable
- Self-hosted / Docker — filosofi zero-cost infrastructure
- Fitur berbayar / premium tier — tetap gratis dan open source

---

## Catatan Teknis Penting untuk Agent AI

1. **Jangan ubah arsitektur utama** (Cloudflare Pages/Functions + Supabase) tanpa alasan kuat dan tulis di bagian Perubahan Arah.
2. **Jangan tambah kolom DB** tanpa update `supabase_schema.sql` DAN pastikan `analyze.js` mengirim nilai kolom tersebut (pelajaran dari bug v1.3).
3. **Jangan simpan secret** apapun di kode — semua harus dari `env.*` di Cloudflare Pages settings.
4. **Jangan cache `/api/*`** di service worker — aturan ini ada di `sw.js` dan tidak boleh dilanggar.
5. **Nominatim rate limit** — satu request per detik. Sudah aman karena dipanggil sekali per tes, bukan per batch.
6. **CF Cache API sebagai ephemeral store** — dipakai untuk nonce (120s) dan rate limit (60s). Bukan persistent storage.
7. **`context.waitUntil()`** untuk Supabase insert — agar response analyze cepat, insert tidak blocking.
8. **Quantized cache key** — format `ai_diag:{asn}:{city}:{dl_bucket}:{ping_bucket}:{bloat}` — jangan ubah format ini tanpa invalidate cache yang ada.

---

## Perubahan Arah

> *Bagian ini diisi jika ada keputusan yang mengubah visi, arsitektur, atau prinsip utama. Tulis tanggal, alasan, dan dampaknya sebelum mengimplementasikan.*

*(belum ada)*
