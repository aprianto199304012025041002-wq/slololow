# SlololoW — Enterprise-Grade Internet Speed Test Platform

**Zero-cost. Privacy-first. Production-ready.**

Platform pemantauan kecepatan internet broadband untuk Pemantauan Broadband Nasional (PBS) Komdigi, dibangun di atas stack modern serverless dengan arsitektur **enterprise-grade tanpa biaya infrastruktur**.

🔗 Live: **[slololow.pages.dev](https://slololow.pages.dev)**

> Panduan onboarding engineer/agent: **[CLAUDE.md](./CLAUDE.md)** · Roadmap & keputusan teknis: **[ROADMAP.md](./ROADMAP.md)**

---

## Why SlololoW?

| Kapabilitas | Detail |
|---|---|
| **$0/bulan** | Seluruh infrastruktur berjalan di free tier — CF Pages, Supabase, GitHub Actions |
| **Edge-native** | Pengukuran diproses di 300+ PoP Cloudflare, bukan server terpusat |
| **Spatial-first** | 77.473 polygon kelurahan/desa Indonesia via PostGIS GADM Level 4 |
| **Privacy by design** | IP tidak pernah disimpan plain text, GPS hanya dengan izin eksplisit |
| **Tiered storage** | Hot data 90 hari di Supabase, cold archive NDJSON di Supabase Storage |
| **Regulated compliance** | Soft delete per UU PDP pasal 33, audit log admin |

---

## Stack Teknis

```
┌─────────────────────────────────────────────────────────────────┐
│                        CLIENT (Browser)                         │
│  PWA · Service Worker v6 · Tailwind self-hosted · Inter/JBMono  │
└──────────────────────────┬──────────────────────────────────────┘
                           │ HTTPS (Cloudflare Proxy)
┌──────────────────────────▼──────────────────────────────────────┐
│              CLOUDFLARE PAGES FUNCTIONS (Edge, ESM)             │
│                                                                 │
│  Turnstile invisible ──► HMAC nonce anti-replay                 │
│  Rate limiting ────────► PostGIS reverse geocode                │
│  ASN inference ────────► Supabase INSERT (service_role)         │
│  ISP degradation alert ► Telegram Bot notification              │
└──────────────────────────┬──────────────────────────────────────┘
                           │
┌──────────────────────────▼──────────────────────────────────────┐
│              SUPABASE POSTGRESQL + POSTGIS                       │
│                                                                 │
│  test_samples ─── RLS (zero public policy)                      │
│  gadm_id4 ──────── 77.473 polygon, GIST spatial index          │
│  daily_isp_summary ── pg_cron rollup harian                     │
│  Supabase Storage ─── archive-slololow (NDJSON cold storage)   │
└──────────────────────────┬──────────────────────────────────────┘
                           │
┌──────────────────────────▼──────────────────────────────────────┐
│                     GITHUB ACTIONS (CI/CD)                      │
│                                                                 │
│  archive-storage.yml ─── nightly export + tiered purge 90d     │
│  backfill-geo.yml ────── hourly geocoding backfill              │
│  import-gadm.yml ─────── manual GADM Level 4 import            │
└─────────────────────────────────────────────────────────────────┘
```

---

## Fitur Platform

### Pengukuran
| Metrik | Metode |
|---|---|
| Download speed | Multi-stream TCP, 25 MB payload, 4s adaptive budget |
| Upload speed | Sinkhole 2 MB |
| Idle latency | Baseline ping pre-test |
| Loaded latency | Concurrent ping selama download/upload (bufferbloat detection) |
| Jitter | Variasi latensi idle |
| Bufferbloat grade | A–F berbasis RFC 8290 |
| Packet loss | Estimasi via concurrent fetch race |
| GPS accuracy filter | Akurasi >500m otomatis downgrade ke CF IP geolocation |

### Geocoding Pipeline
```
GPS coords → accuracy check → PostGIS ST_Contains (GADM L4) → Nominatim fallback
           → fixRegion() normalisasi provinsi
           → inferNetworkByASN() deteksi mobile/fixed/satellite
           → INSERT test_samples
           → backfill cron (tiap jam) untuk rows yang masih null
```

### Data & Analytics
- **Choropleth** peta 33 provinsi dengan gradasi kecepatan real-time
- **Leaderboard ISP** per kota (24h), nasional (7d), dengan head-to-head comparison
- **Tree drilldown** provinsi → kabupaten → kecamatan → kelurahan
- **Tren harian/jam** per provinsi
- **Dashboard admin internal** dengan export PDF laporan + CSV (ISP, wilayah, raw samples)

### Security
- **Cloudflare Turnstile** invisible — anti-bot tanpa friction UX
- **HMAC nonce** per sesi — anti-replay attack
- **AES-256 IP encryption** — IP tidak pernah disimpan plain text
- **SHA-256 daily hash** untuk analytics tanpa identifikasi
- **RLS Supabase** — zero public write policy, semua INSERT via service_role
- **Admin auth token** — semua endpoint `/api/admin/*` terproteksi

### Data Governance
- Soft delete per **UU PDP pasal 33** via `/api/request-delete`
- Audit log setiap akses admin
- Data GPS hanya disimpan dengan izin eksplisit user
- Statistik publik tidak menyebut nama ISP (prinsip netralitas)

---

## Tiered Storage Architecture

```
Nightly (01:00 WIB) via GitHub Actions:

  test_samples (Supabase)          archive-slololow (Supabase Storage)
  ┌──────────────────────┐         ┌────────────────────────────────┐
  │  HOT — 90 hari       │──────►  │  COLD — historis selamanya     │
  │  Queryable via API   │  NDJSON  │  test_samples/YYYY-MM-DD.ndjson│
  │  Dashboard/analytics │         │  ~40 KB/hari (gzip ~8 KB)      │
  └──────────────────────┘         └────────────────────────────────┘
         ↑ purge > 90 hari                   ↑ tidak pernah dihapus
```

Kapasitas estimasi: **1 GB Supabase Storage ≈ 25.000+ hari arsip** (dengan kompresi).

---

## Arsitektur File

```
public/
  index.html          — UI utama (gauge SVG, Turnstile invisible, bilingual)
  app.js              — Measurement engine: idle ping → GPS → DL+loaded → UL → loss
  result.html         — Share link per hasil (noindex)
  stats.html          — Statistik publik: choropleth, tren, tree wilayah
  admin.html          — Dashboard internal: leaderboard, samples, PDF/CSV export
  api-docs.html       — Dokumentasi API + live playground
  sw.js               — Service worker v6 (network-first, cache bypass /api/*)
  tw.css              — Tailwind CSS minified self-hosted (74 KB)
  indonesia-provinces.geojson — GeoJSON 33 provinsi self-hosted
  fonts/              — Inter + JetBrains Mono woff2 latin self-hosted

functions/api/
  ping.js             — HMAC nonce issue + CF geo metadata
  download.js         — Adaptive stream download
  upload.js           — Upload sinkhole
  analyze.js          — Pipeline utama (Turnstile → geocode → INSERT)
  alert-check.js      — Degradasi ISP detection + Telegram alert
  keepalive.js        — Anti-pause Supabase + DB size monitoring
  request-delete.js   — UU PDP soft delete
  public/isp.js       — Public aggregate (tanpa nama ISP)
  admin/              — Protected endpoints (stats, samples, wilayah, degradation)

scripts/
  archive-to-storage.mjs  — Nightly export → Supabase Storage + purge 90d
  import-gadm.py          — Import GADM Level 4 ke PostGIS
  export-daily.mjs        — Manual export 30 hari ke JSON

.github/workflows/
  archive-storage.yml  — Cron 01:00 WIB: archive + tiered purge
  backfill-geo.yml     — Cron tiap jam: geocoding backfill
  import-gadm.yml      — Manual dispatch: import GADM
```

---

## API Publik

Dokumentasi interaktif: **[slololow.pages.dev/api-docs.html](https://slololow.pages.dev/api-docs.html)**

| Endpoint | Auth | Keterangan |
|---|---|---|
| `GET /api/ping` | — | HMAC nonce + CF PoP metadata |
| `POST /api/analyze` | Turnstile | Submit hasil tes + geocode |
| `GET /api/result?id=UUID` | — | Ambil hasil tes by ID |
| `GET /api/stats` | — | Leaderboard per kota 24h (cached 5m) |
| `GET /api/stats-national` | — | Leaderboard ISP nasional 7d (cached 10m) |
| `GET /api/stats-trend` | — | Tren per provinsi (cached 10m) |
| `GET /api/public/isp` | — | Agregat kota tanpa nama ISP |
| `GET /api/alert-check` | Secret | Cek & kirim alert degradasi ISP |
| `GET /api/admin/*` | Admin token | Dashboard data internal |

---

## Setup

### Prerequisites
- Akun Cloudflare (free)
- Akun Supabase (free tier)
- Akun GitHub

### 1. Supabase
```sql
-- SQL Editor
CREATE EXTENSION IF NOT EXISTS postgis;
-- Jalankan semua file di supabase/migrations/ secara berurutan
```

### 2. Cloudflare Pages
1. Import repo → Pages → Build command: (kosong) · Output: `public`
2. Set environment variables:

| Variable | Keterangan |
|---|---|
| `SUPABASE_URL` | URL project Supabase |
| `SUPABASE_ANON_KEY` | Anon key (SELECT publik via RLS) |
| `SUPABASE_SERVICE_KEY` | Service role key (INSERT, admin) |
| `TURNSTILE_SECRET` | Secret key Cloudflare Turnstile |
| `HMAC_SECRET` | Random string min 32 char |
| `AES_KEY` | Hex 32 byte (64 karakter) untuk enkripsi IP |
| `ALERT_SECRET` | Proteksi endpoint alert/keepalive |
| `ADMIN_TOKEN` | Auth dashboard internal |
| `TELEGRAM_BOT_TOKEN` | Token dari @BotFather |
| `TELEGRAM_CHAT_ID` | Target chat/channel ID |

### 3. GitHub Actions Secrets
```
ADMIN_TOKEN          — sama dengan CF Pages
SITE_URL             — https://slololow.pages.dev
SUPABASE_DB_PASSWORD — untuk import GADM via psycopg2
SUPABASE_URL         — untuk archive nightly
SUPABASE_SERVICE_KEY — untuk archive nightly
```

### 4. Import GADM Level 4
```
GitHub → Actions → "Import GADM IDN Level 4 ke Supabase PostGIS" → Run workflow
Durasi: ~15–20 menit · Hasil: 77.473 polygon kelurahan/desa
```

### 5. Supabase Storage Bucket
```
Supabase Dashboard → Storage → Files → New bucket
Nama: archive-slololow · Private: ON
```

---

## Development

```bash
npm install          # install dev dependencies
npm test             # 35 unit tests (Vitest v5)
npm run test:watch   # watch mode
npm run build:css    # regenerate public/tw.css setelah ubah Tailwind classes
```

---

## Prinsip Desain

- **Zero-cost by default** — tidak ada layanan berbayar wajib dalam happy path
- **Edge-first** — semua compute di CF edge, bukan origin server
- **Spatial precision** — geocoding ke level kelurahan via PostGIS lokal
- **Privacy by design** — IP hashed/encrypted, GPS opt-in, soft delete
- **Self-hosted assets** — zero CDN eksternal untuk aset frontend
- **Netralitas** — statistik publik tidak mengekspos nama ISP

---

## License

MIT
