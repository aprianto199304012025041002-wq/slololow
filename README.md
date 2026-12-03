# SlololoW — AI Internet Speed Test v2

Tes kecepatan internet berbasis AI dengan arsitektur **100% zero-cost** menggunakan Cloudflare Pages/Functions + Gemini 2.5 Flash + Supabase PostgreSQL.

## Fitur utama

| Fitur | Keterangan |
|---|---|
| **Idle + Loaded Latency** | 10 baseline ping → concurrent ping saat download/upload → deteksi bufferbloat |
| **Bufferbloat Grade A–F** | Grading ilmiah berdasarkan delta idle vs loaded ping |
| **Gemini 2.5 Flash AI** | Diagnosis akar masalah + rekomendasi dalam Bahasa Indonesia |
| **Quantized AI Cache** | Profil jaringan identik reuse hasil AI → 0 token Gemini terpakai |
| **CIA Triad Security** | Turnstile + HMAC nonce + hashed IP + CSP headers + rate limit |
| **Cloudflare `request.cf`** | ISP/kota/ASN dari edge Cloudflare — tanpa GeoIP API pihak ketiga |
| **PWA** | Bisa di-install di Android/iOS home screen |
| **Auto-rollup DB** | pg_cron pruning otomatis agar Supabase free tier tidak penuh |

---

## Arsitektur

```
Browser (PWA)
  ├── /api/ping          → CF Workers: idle ping + HMAC nonce
  ├── /api/download      → CF Workers: streaming blob (max 5 MB / 4s)
  ├── /api/upload        → CF Workers: upload sinkhole (max 2 MB)
  ├── /api/analyze       → CF Workers: Turnstile → HMAC verify → rate limit
  │                                   → quantized cache → Gemini 2.5 Flash
  │                                   → Supabase insert (non-blocking)
  └── /api/stats         → CF Workers: edge-cached (5 min) ISP leaderboard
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
2. Masuk ke **SQL Editor** → paste dan jalankan `supabase_schema.sql`
3. Aktifkan **pg_cron** di Dashboard → Extensions (untuk auto-rollup)
4. Uncomment baris pg_cron di `supabase_schema.sql` lalu jalankan lagi
5. Catat:
   - Project URL: `https://xxxx.supabase.co`
   - **Service Role Key** (bukan anon key — untuk write dari server)
   - **Anon Key** (untuk read stats dari edge)

### 3. Siapkan Gemini API

1. Buka [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey)
2. Klik **Create API key**
3. Catat key-nya

### 4. Siapkan Cloudflare Turnstile

1. Login ke [dash.cloudflare.com](https://dash.cloudflare.com) → **Turnstile**
2. Klik **Add site** → pilih **Invisible** → masukkan domain kamu
3. Catat **Site Key** dan **Secret Key**
4. Ganti `data-sitekey` di `public/index.html` dengan Site Key kamu

### 5. Deploy ke Cloudflare Pages

1. Login ke [dash.cloudflare.com](https://dash.cloudflare.com) → **Pages**
2. Klik **Create application** → **Connect to Git** → pilih repo `slololow`
3. Build settings:
   - Build command: *(kosongkan)*
   - Build output directory: `public`
4. Setelah deploy, masuk ke **Settings → Environment variables** dan tambahkan:

| Variable | Nilai |
|---|---|
| `GEMINI_API_KEY` | Key dari Google AI Studio |
| `SUPABASE_URL` | `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key dari Supabase |
| `AES_KEY` | 32-byte hex key untuk enkripsi IP | `openssl rand -hex 32` |
| `SUPABASE_ANON_KEY` | Anon key dari Supabase |
| `TURNSTILE_SECRET_KEY` | Secret key dari Cloudflare Turnstile |
| `HMAC_SECRET_KEY` | String acak (min 32 karakter) untuk signing nonce |

5. Redeploy → selesai!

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
SUPABASE_SERVICE_ROLE_KEY=...
SUPABASE_ANON_KEY=...
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA  # test key
HMAC_SECRET_KEY=random_string_min_32_chars_here_12345
```

---

## Struktur file

```
slololow/
├── public/
│   ├── index.html          # UI: gauge, bufferbloat badge, AI diagnosis card, leaderboard
│   ├── app.js              # Measurement engine: idle/loaded ping, multi-stream DL/UL
│   ├── manifest.json       # PWA manifest
│   └── sw.js               # Service Worker (network-first, never cache /api/*)
├── functions/
│   └── api/
│       ├── ping.js         # RTT endpoint + Cloudflare metadata + HMAC nonce issuer
│       ├── download.js     # Streaming payload (max 5 MB / 4s)
│       ├── upload.js       # Upload sinkhole (max 2 MB)
│       ├── analyze.js      # AI brain: Turnstile + HMAC + cache + Gemini + Supabase
│       └── stats.js        # ISP leaderboard (edge-cached 5 min)
├── supabase_schema.sql     # Tabel, RLS, view, pg_cron rollup
├── .gitignore
└── README.md
```

---

## Security

- **Confidentiality**: Semua API key hanya di environment variables Cloudflare, tidak pernah di `public/`. IP di-hash dengan salt harian → tidak bisa dilacak antar hari.
- **Integrity**: Cloudflare Turnstile (invisible CAPTCHA) + HMAC nonce (anti-replay, 3–60 detik window) + physics sanity check + PostgreSQL CHECK constraints.
- **Availability**: Rate limit 3 req/60s per IP hash. Download cap 5 MB/4s, upload cap 2 MB/4s. Gemini circuit breaker (timeout 4.5s → fallback deterministik).

---

## License

MIT
