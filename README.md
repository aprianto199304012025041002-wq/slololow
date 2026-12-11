# SlololoW — AI Internet Speed Test

Aplikasi tes kecepatan internet berbasis AI dengan arsitektur **100% zero-cost** untuk PBS Komdigi, dibangun di atas Cloudflare Pages/Functions + Gemini Flash + Supabase PostgreSQL.

🔗 Live: **slololow.pages.dev**

> Untuk sejarah pengembangan lengkap, keputusan teknis, dan rencana ke depan, baca **[ROADMAP.md](./ROADMAP.md)** — itu source of truth proyek ini.

---

## Fitur Utama

| Fitur | Keterangan |
|---|---|
| **Idle + Loaded Latency** | 10 baseline ping → concurrent ping saat download/upload → deteksi bufferbloat |
| **Bufferbloat Grade A–F** | Grading ilmiah berdasarkan delta idle vs loaded ping (referensi IETF RFC 8290) |
| **Gemini Flash** | Diagnosis akar masalah + rekomendasi dalam Bahasa Indonesia atau Inggris |
| **Quantized AI Cache** | Profil jaringan identik reuse hasil AI → hemat kuota Gemini Flash |
| **GPS + lokasi presisi** | Lokasi akurat dari GPS browser (opsional), fallback ke koordinat kota Cloudflare |
| **Reverse geocoding** | Nominatim/OpenStreetMap — tiga call paralel: `zoom=16` + `zoom=12` + `zoom=8`, retry `zoom=14` jika kecamatan null, retry ulang jika semua kosong; berlaku untuk GPS maupun CF row; backfill otomatis via cron tiap 15-30 menit |
| **IP terenkripsi** | AES-256-GCM, tidak pernah disimpan plain text di database |
| **IP di-hash harian** | HMAC-SHA256 dengan salt harian — hanya untuk rate limit, tidak bisa dipakai identifikasi |
| **Turnstile hard-fail** | Jika `TURNSTILE_SECRET` tidak dikonfigurasi, server menolak semua request (tidak ada bypass) |
| **HMAC nonce anti-replay** | Nonce single-use, window 3–60 detik, disimpan di CF Cache untuk cek replay |
| **Rate limiting** | 3 req/60 detik per IP hash. Response 429 menyertakan `Retry-After` header dan pesan dinamis |
| **Outlier detection** | `is_valid_sample` otomatis `false` jika upload=0, packet_loss≥100%, download<0.5 Mbps, atau ping>5000 ms |
| **Share link per tes** | UUID unik per sample — `/result?id=UUID` publik dengan field aman (tanpa IP, koordinat GPS, hardware info) |
| **History tes lokal** | IndexedDB di browser — 20 entry terakhir, tidak ada data yang dikirim ke server, bisa dihapus manual |
| **Statistik wilayah** | Statistik agregat per provinsi (tanpa ranking ISP) + grafik tren per jam + peta choropleth + tree kabupaten/kecamatan/kelurahan |
| **Badge persentil kota** | Badge Atas/Bawah rata-rata nasional di tabel kota berdasarkan persentil p25/p75 — tanpa nama ISP |
| **Dashboard admin** | `/admin` untuk Komdigi: ISP nasional, alert degradasi, recent tests, export CSV, ISP head-to-head best vs worst otomatis, filter provinsi, period 24j/7h/30h, peta choropleth dengan tooltip ISP terbaik/terburuk per provinsi, tree wilayah (provinsi→kabupaten→kecamatan→kelurahan) dengan search dan avg download per kelurahan |
| **Koreksi region DIY** | 4 lapis: SQL view/RPC → `fixRegion()` di admin API → SQL backfill historis → semua Bantul/Sleman/dll selalu masuk DIY |
| **PWA** | Bisa di-install di Android/iOS home screen |
| **Multi-bahasa ID/EN** | Toggle bahasa di semua halaman; prompt AI juga menyesuaikan bahasa aktif |
| **Dark/Light theme** | Tersimpan di localStorage |
| **Auto-rollup DB** | pg_cron pruning otomatis agar Supabase free tier tidak penuh |
| **Telegram alert** | Notifikasi degradasi ISP otomatis ke Telegram jika download turun >30% atau ping naik >50% |
| **AI narasi degradasi** | Gemini Flash analisis penyebab degradasi + rekomendasi aksi tim teknis, dikirim bersama alert Telegram |
| **Outlier explanation** | Jika tes tidak valid, user mendapat pesan spesifik penyebab (upload=0, packet loss 100%, dll) |
| **Chat follow-up AI** | Setelah hasil tes, user bisa tanya lanjut ke AI tentang koneksinya — dijawab berdasarkan data tes aktual |
| **Diagnosis kontekstual** | AI membandingkan hasil tes dengan rata-rata kota + ISP yang sama (24 jam, dari Supabase) |
| **AI Admin Report** | Laporan eksekutif otomatis — Gemini Flash generate narasi per ISP + region dari data agregat, tersedia di dashboard admin |
| **Peta kualitas AI** | Klik provinsi di peta choropleth → AI generate ringkasan kualitas internet provinsi tersebut (cache 30 menit, data dari RPC `get_map_summary_data`) |

---

## Arsitektur

```
Browser (PWA)
  ├── /api/ping             → idle ping + HMAC nonce issuer + full CF geo metadata
  ├── /api/download         → streaming blob (max 25 MB / 4s)
  ├── /api/upload           → upload sinkhole (max 2 MB, buang bytes, ukur throughput)
  ├── /api/analyze          → Turnstile → HMAC verify → rate limit → reverse geocode
  │                                     (zoom 8/12/16 parallel + retry zoom=14) → quantized cache → Gemini Flash
  │                                     → Supabase insert (non-blocking, via waitUntil)
  ├── /api/result           → GET per sample_id (field aman saja, tanpa IP/koordinat/hardware)
  ├── /api/stats            → edge-cached (5 min) leaderboard ISP per kota, 24 jam
  ├── /api/stats-national   → edge-cached (10 min) leaderboard ISP nasional, 7 hari
  ├── /api/stats-trend      → edge-cached (10 min) tren harian per provinsi, 30 hari
  ├── /api/alert-check      → deteksi degradasi ISP + notifikasi Telegram
  ├── /api/keepalive        → anti-pause Supabase (dipanggil cron tiap 3 hari)
  ├── /api/chat             → AI follow-up tanya jawab pasca-tes (stateless, POST)
  ├── /api/map-summary      → AI ringkasan kualitas internet per provinsi (GET, cache 30 min, anon key via RPC)
  └── /api/admin/*          → endpoint internal (auth token wajib)
      ├── stats             → ISP nasional + meta provinsi; region DIY dikoreksi
      ├── samples           → recent tests raw; region DIY dikoreksi sebelum dikirim
      ├── degradation       → status degradasi ISP real-time
      └── report            → AI laporan eksekutif per ISP + region (Llama 3.3 generate narasi)

Halaman statis:
  index.html, stats.html, result.html, admin.html, api-docs.html, privacy.html, terms.html
```

---

## CIA Triad — Implementasi Keamanan

Bagian ini menjelaskan bagaimana aplikasi mengimplementasikan tiga pilar keamanan informasi: **Confidentiality** (Kerahasiaan), **Integrity** (Integritas), dan **Availability** (Ketersediaan).

---

### C — Confidentiality (Kerahasiaan)

Memastikan data sensitif tidak dapat diakses oleh pihak yang tidak berwenang.

#### 1. Enkripsi IP Address — AES-256-GCM

IP pengguna **tidak pernah disimpan sebagai teks biasa** di database. Setiap IP dienkripsi menggunakan AES-256-GCM sebelum disimpan:

```js
// functions/api/analyze.js
async function encryptIP(ip, aesKeyHex) {
  const keyBytes = Uint8Array.from(aesKeyHex.match(/.{2}/g).map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const iv  = crypto.getRandomValues(new Uint8Array(12));        // IV baru tiap request
  const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(ip));
  const combined = new Uint8Array(iv.byteLength + enc.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(enc), iv.byteLength);
  return btoa(String.fromCharCode(...combined));                  // iv + ciphertext, base64
}
```

- Kunci (`AES_KEY`) hanya ada di environment variables Cloudflare Pages — tidak pernah di kode
- IV baru di-generate acak per request sehingga dua IP yang sama menghasilkan ciphertext berbeda
- Tanpa `AES_KEY`, kolom `ip_encrypted` NULL — data tetap tersimpan, IP tetap tidak terbaca

#### 2. Hashing IP Harian — HMAC-SHA256

Untuk rate limiting, IP di-hash menggunakan HMAC-SHA256 dengan **salt harian**:

```js
async function hashIP(ip, hmacKey) {
  const date = new Date().toISOString().slice(0, 10);            // "2026-12-10"
  const data = new TextEncoder().encode(`${ip}:${hmacKey}:${date}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}
```

- Hash berubah setiap hari — satu hash dari hari kemarin tidak bisa dipakai untuk melacak IP yang sama hari ini
- Kolom `ip_daily_hash` di database hanya berisi 16 karakter hex — tidak bisa di-reverse ke IP asli tanpa `HMAC_SECRET`
- Digunakan **hanya untuk rate limiting**, bukan untuk identifikasi atau profiling pengguna

#### 3. Semua Secret di Environment Variables

Tidak ada satu pun API key atau secret yang di-commit ke repository:

| Variable | Fungsi |
|---|---|
| `GEMINI_API_KEY` | Akses Llama 3.3 via Gemini Flash (aistudio.google.com) |
| `SUPABASE_URL` | Endpoint Supabase |
| `SUPABASE_SERVICE_KEY` | Write access ke database (tidak pernah dikirim ke client) |
| `SUPABASE_ANON_KEY` | Read-only stats publik |
| `TURNSTILE_SECRET` | Verifikasi bot protection server-side |
| `HMAC_SECRET` | Kunci HMAC nonce + salt hashing IP |
| `AES_KEY` | Kunci enkripsi AES-256-GCM untuk IP |
| `ADMIN_TOKEN` | Auth token dashboard internal `/admin` |
| `ALERT_SECRET` | Proteksi endpoint `/api/alert-check` dan `/api/keepalive` |
| `TELEGRAM_BOT_TOKEN` | Notifikasi degradasi ISP (opsional) |
| `TELEGRAM_CHAT_ID` | Tujuan notifikasi Telegram (opsional) |
| `SENTRY_DSN` | Error tracking server-side (opsional) |

#### 4. RLS Supabase — Zero Write Access untuk Publik

Row Level Security (RLS) di Supabase dikonfigurasi agar:
- Role `anon` (kunci publik) **hanya bisa SELECT** pada SQL view publik yang sudah diagregat
- INSERT/UPDATE/DELETE ke tabel `test_samples` hanya via `service_role` key yang ada di server-side
- View publik tidak mengekspos: `ip_encrypted`, `ip_daily_hash`, `latitude`, `longitude`, `hardware_concurrency`, `device_memory_gb`

#### 5. RPC SECURITY DEFINER — Share Link Tanpa Service Key

Endpoint `/api/result` menggunakan PostgreSQL RPC dengan `SECURITY DEFINER` untuk membaca data hasil tes. Ini memungkinkan anon key mengakses data tanpa membuka RLS policy SELECT pada tabel `test_samples`:

```sql
-- supabase/migrations/20241210_get_test_result_public.sql
CREATE OR REPLACE FUNCTION public.get_test_result_public(p_id UUID)
RETURNS JSON LANGUAGE SQL SECURITY DEFINER STABLE
SET search_path = public AS $$
  SELECT row_to_json(r) FROM (
    SELECT id, created_at, isp_name, city, kabupaten, kecamatan, kelurahan,
           region, country, location_source, download_mbps, upload_mbps,
           idle_ping_ms, jitter_ms, download_loaded_ping_ms, upload_loaded_ping_ms,
           packet_loss_pct, bufferbloat_grade, inferred_network,
           is_valid_sample, ai_diagnosis
    FROM test_samples WHERE id = p_id LIMIT 1
  ) r;
$$;
GRANT EXECUTE ON FUNCTION public.get_test_result_public(UUID) TO anon;
```

- `SECURITY DEFINER` = function berjalan dengan hak akses pemilik (service_role), bukan pemanggil (anon)
- Hanya 21 kolom aman yang diekspos — kolom sensitif tidak masuk definisi function
- `result.js` memanggil RPC ini via `POST /rest/v1/rpc/get_test_result_public` dengan anon key
- `SUPABASE_SERVICE_KEY` **tidak diperlukan** di `result.js`

Pola yang sama diterapkan di dua endpoint AI lain:

| RPC | Dipakai oleh | Fungsi |
|---|---|---|
| `get_regional_context(city, asn, since)` | `analyze.js` | Rata-rata DL + ping kota/ISP untuk diagnosis kontekstual AI |
| `get_map_summary_data(region, since)` | `map-summary.js` | Rata-rata DL/UL/ping per provinsi untuk ringkasan peta AI |

Semua tiga RPC menggunakan `SECURITY DEFINER` dan di-grant ke role `anon` — tidak ada endpoint publik yang membutuhkan `SUPABASE_SERVICE_KEY`.

#### 6. Endpoint `/api/result` — Field Filtering

Share link per tes hanya mengembalikan field yang aman (didefinisikan di level database, bukan hanya di aplikasi):

```
✅ Dikembalikan: id, created_at, isp_name, city, kabupaten, kecamatan, kelurahan,
                  region, country, location_source, download_mbps, upload_mbps,
                  idle_ping_ms, jitter_ms, download_loaded_ping_ms, upload_loaded_ping_ms,
                  packet_loss_pct, bufferbloat_grade, inferred_network,
                  is_valid_sample, ai_diagnosis

❌ Tidak dikembalikan: ip_encrypted, ip_daily_hash, latitude, longitude,
                        gps_accuracy_m, hardware_concurrency, device_memory_gb
```

#### 6. Dashboard Admin — `noindex` + Auth Token

- `admin.html` menyertakan `<meta name="robots" content="noindex">` — tidak terindeks mesin pencari
- Semua endpoint `/api/admin/*` mewajibkan header `Authorization: Bearer <ADMIN_TOKEN>`
- Tanpa token yang valid, server merespons 401

#### 7. History Tes — IndexedDB Lokal

History tes disimpan sepenuhnya di browser user (IndexedDB), bukan di server:
- Tidak ada data yang dikirim ke server saat membuka panel history
- Konten: `sample_id`, waktu tes, metrik (DL/UL/ping/score), lokasi — tanpa IP
- Auto-prune 20 entry — data lama dihapus otomatis
- User bisa hapus manual dengan tombol "Hapus Semua"

---

### I — Integrity (Integritas)

Memastikan data yang masuk valid, tidak dimanipulasi, dan berasal dari sumber sah.

#### 1. Cloudflare Turnstile — Hard-Fail

Bot protection diimplementasikan dengan **hard-fail**: jika `TURNSTILE_SECRET` tidak dikonfigurasi, **semua request ditolak** — tidak ada fallback yang mem-bypass verifikasi:

```js
async function verifyTurnstile(token, secret, clientIP) {
  if (!secret) throw new Error("turnstile_not_configured");   // ← hard-fail
  const fd = new FormData();
  fd.append('secret', secret);
  fd.append('response', token);
  fd.append('remoteip', clientIP);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', body: fd,
  });
  const d = await r.json();
  if (!d.success) throw new Error('turnstile_failed');
}
```

Turnstile menggunakan mode **Invisible** — tidak menampilkan CAPTCHA ke user kecuali terdeteksi mencurigakan.

#### 2. HMAC Nonce — Anti-Replay

Setiap sesi tes mendapat nonce dari `/api/ping` yang di-sign dengan HMAC-SHA256:

```
format: <nonce>:<timestamp>:<signature_hex>
window: 3–60 detik (terlalu cepat atau terlalu lambat → ditolak)
replay: nonce disimpan di CF Cache max-age=120 detik — request kedua dengan nonce yang sama → ditolak
```

```js
async function verifyNonce(token, hmacSecret) {
  // ...parse + verify signature...
  const cacheKey = `https://nonce-store/${nonce}`;
  const hit = await caches.default.match(cacheKey);
  if (hit) throw new Error('nonce_replayed');                  // ← tolak replay
  await caches.default.put(cacheKey, new Response('used', {
    headers: { 'Cache-Control': 'max-age=120' },
  }));
}
```

#### 3. Physics Sanity Check — Sanitasi Input

Sebelum diproses, semua metrik divalidasi terhadap batas fisik yang wajar:

```js
function sanitize(d) {
  const dl   = parseFloat(d.download_mbps);
  const ul   = parseFloat(d.upload_mbps);
  const ping = parseFloat(d.idle_ping_ms);
  if (isNaN(dl)   || dl   < 0 || dl   > 10000) throw new Error('bad_download');
  if (isNaN(ul)   || ul   < 0 || ul   > 10000) throw new Error('bad_upload');
  if (isNaN(ping) || ping <= 0 || ping > 10000) throw new Error('bad_ping');
  return { dl, ul, ping };
}
```

#### 4. Outlier Detection — `is_valid_sample`

Sample yang secara teknis mustahil atau indikasi koneksi putus otomatis ditandai `is_valid_sample = false`:

```js
function outlierReason(dl, ul, ping, loss) {
  if (ul != null && ul === 0)      return { id: 'Upload tidak terdeteksi…', en: 'Upload was zero…' };
  if (loss != null && loss >= 100) return { id: 'Packet loss 100%…', en: '100% packet loss…' };
  if (dl != null && dl < 0.5)     return { id: `Download sangat rendah (${dl} Mbps)…`, en: `Download extremely low…` };
  if (ping != null && ping > 5000) return { id: 'Ping timeout…', en: 'Ping timeout…' };
  return null; // valid
}
function isValidSample(dl, ul, ping, loss) { return outlierReason(dl, ul, ping, loss) === null; }
```

Sample invalid tetap disimpan di database (untuk audit) tetapi dikecualikan dari statistik agregat dan leaderboard. Pesan spesifik `invalid_reason` dikembalikan ke client dan ditampilkan sebagai banner kuning di UI.

#### 5. UUID Server-Side per Sample

UUID untuk share link di-generate di edge sebelum `waitUntil(saveToSupabase)`:

```js
const sampleId = crypto.randomUUID();             // di edge, bukan client
const row = { id: sampleId, ... };
waitUntil(saveToSupabase(row, ...));              // non-blocking
return Response({ sample_id: sampleId, ... });   // user langsung dapat UUID
```

Client tidak bisa memilih UUID sendiri — UUID selalu dari server.

#### 6. PostgreSQL CHECK Constraints

Schema Supabase mendefinisikan constraint tambahan di level database:
- `download_mbps` dan `upload_mbps` tidak boleh negatif
- `packet_loss_pct` antara 0–100
- `bufferbloat_grade` harus salah satu dari `A`, `B`, `C`, `D`, `F`

Ini memastikan integritas data bahkan jika validasi server-side berhasil di-bypass.

#### 7. Region Correction — 5 Lapis Koreksi + Backfill Jawa

`fixRegion()` diterapkan di setiap titik agar region selalu benar berdasarkan kabupaten/kota:

```
Lapis 1: SQL view/RPC          → stats publik (/stats)
Lapis 2: admin/stats.js        → leaderboard admin
Lapis 3: admin/samples.js      → recent tests admin
Lapis 4: analyze.js (insert)   → data baru langsung benar di database
Lapis 5: SQL UPDATE backfill   → data historis dikoreksi via migration
```

SQL migration mencakup koreksi region untuk **seluruh Jawa**:

| Provinsi | Contoh Kabupaten/Kota |
|---|---|
| `Jakarta` | Jakarta Pusat, Jakarta Utara, Jakarta Selatan, Jakarta Barat, Jakarta Timur |
| `Banten` | Tangerang, Serang, Cilegon, Lebak, Pandeglang |
| `West Java` | Bandung, Bekasi, Bogor, Depok, Cirebon, Garut, Tasikmalaya, dll |
| `Central Java` | Semarang, Solo, Klaten, Kudus, Magelang, Purwokerto, dll |
| `Yogyakarta` | Sleman, Bantul, Kulon Progo, Gunungkidul, Kota Yogyakarta |
| `East Java` | Surabaya, Malang, Sidoarjo, Gresik, Kediri, Jember, dll |

Migration: `supabase/migrations/20241210_backfill_region_jawa.sql`

#### 8. Netralitas Data — Kebijakan Internal

Data statistik yang ditampilkan di halaman publik (`/stats`) **tidak menyebut nama ISP** dan tidak menampilkan ranking ISP secara langsung. Kebijakan ini diterapkan untuk menjaga netralitas dan menghindari opini yang menggiring masyarakat memilih satu ISP atas ISP lain.

Dashboard admin (`/admin`) menampilkan data ISP lengkap hanya untuk petugas Komdigi yang terautentikasi.

---

### A — Availability (Ketersediaan)

Memastikan layanan tetap dapat diakses oleh pengguna yang sah, dan terlindung dari abuse.

#### 1. Rate Limiting — 3 Request per 60 Detik

Dibatasi per IP hash menggunakan Cloudflare Cache sebagai shared state:

```js
async function checkRateLimit(ipHash) {
  const cache = caches.default;
  const key = `https://rl/${ipHash}`;
  const hit = await cache.match(key);
  const count = hit ? parseInt(await hit.text()) : 0;
  if (count >= 3) {
    const age = parseInt(hit?.headers?.get('Age') || '0');
    const retryAfter = Math.max(1, 60 - age);
    const e = new Error('rate_limited');
    e.retryAfter = retryAfter;
    throw e;
  }
  await cache.put(key, new Response(String(count + 1), {
    headers: { 'Cache-Control': 'max-age=60' },
  }));
}
```

Response 429 menyertakan `Retry-After: N` header (standar HTTP) dan field `retry_after` di JSON. UI menampilkan pesan dinamis: *"Tunggu N detik sebelum tes lagi."*

#### 2. Download Cap — 25 MB / 4 Detik

Endpoint `/api/download` membatasi ukuran payload maksimum untuk mencegah bandwidth abuse:

```
max payload : 25 MB
max durasi  : 4 detik (AbortSignal.timeout di client)
stream      : adaptive multi-stream 2–8 koneksi paralel
```

Upload endpoint (`/api/upload`) berfungsi sebagai sinkhole — server hanya membaca dan membuang bytes, tidak menyimpan ke disk, maksimum 2 MB per request.

#### 3. AI Circuit Breaker — Timeout 8 Detik

Jika Gemini Flash tidak merespons dalam 8 detik, aplikasi otomatis jatuh ke **fallback deterministik** — diagnosis berbasis rule tanpa AI:

```js
try {
  diag = await callGemini Flash(prompt, env.GEMINI_API_KEY);
} catch (aiErr) {
  reportToSentry(env.SENTRY_DSN, aiErr, { endpoint: 'analyze', step: 'groq' });
  diag = fallbackDiagnosis({ ...body, download_mbps: metrics.dl, idle_ping_ms: metrics.ping }, geo, lang);
}
```

User tetap mendapat hasil tes + diagnosis meski Gemini Flash sedang down.

#### 4. Quantized AI Cache — Hemat Kuota + Respons Lebih Cepat

Profil jaringan yang identik (ISP + kota + download bucket + ping bucket + bufferbloat + bahasa) **reuse hasil AI** dari Cloudflare Cache selama 1 jam:

```js
function quantizedKey(asn, city, dl, ping, bloat) {
  const dlB   = Math.round(dl   / 10) * 10;    // bucket per 10 Mbps
  const pingB = Math.round(ping / 10) * 10;    // bucket per 10 ms
  return `ai_diag:${asn}:${city}:${dlB}:${pingB}:${bloat || 'X'}`;
}
```

Cache hit tidak memanggil Gemini Flash sama sekali → respons lebih cepat + tidak menguras kuota API.

#### 5. Edge-Cached Stats Endpoints

Endpoint statistik publik di-cache di edge Cloudflare:

| Endpoint | Cache TTL | Coverage |
|---|---|---|
| `/api/stats` | 5 menit | ISP per kota, 24 jam terakhir |
| `/api/stats-national` | 10 menit | ISP nasional, 7 hari |
| `/api/stats-trend` | 10 menit | Tren provinsi, 30 hari |

Traffic tinggi ke halaman `/stats` tidak menyentuh Supabase setiap request.

#### 6. Auto-Pruning Database — pg_cron

Baris mentah individual di tabel `test_samples` dihapus otomatis setelah 30 hari via pg_cron di Supabase. Hanya ringkasan statistik agregat (tanpa data individual) yang disimpan permanen. Ini mencegah Supabase free tier (500 MB) kehabisan ruang.

#### 7. Anti-Pause Supabase

Supabase free tier pause otomatis jika tidak ada aktivitas selama 7 hari. Endpoint `/api/keepalive` dipanggil oleh cron eksternal (cron-job.org) setiap 3 hari untuk mencegah ini.

#### 8. Alert Degradasi ISP — Telegram + AI Narasi

Jika performa ISP turun signifikan, sistem otomatis mengirim notifikasi:
- Download turun >30% dibanding baseline 1–7 jam sebelumnya
- Ping naik >50% dibanding baseline
- Cooldown 2 jam per ISP via Cloudflare Cache — mencegah spam notifikasi
- Dipanggil via cron eksternal (cron-job.org) setiap 15 menit
- **AI narasi**: `generateDegradationNarrative()` memanggil Gemini Flash sebelum kirim alert — menghasilkan analisis penyebab potensial + rekomendasi aksi tim teknis. Jika Gemini Flash gagal, alert tetap terkirim tanpa blok narasi.

#### 9. Service Worker — Tidak Cache `/api/*`

Service Worker (`sw.js`) menggunakan strategi **network-first** dan secara eksplisit **tidak meng-cache endpoint API**. Ini memastikan data tes selalu segar dan perubahan server-side langsung berlaku.

---

## Metode Pengukuran

### Download

Throughput diukur menggunakan **multi-stream TCP paralel** dengan ukuran payload yang adaptif. Ini mengikuti prinsip bahwa kecepatan TCP tunggal dibatasi oleh *bandwidth-delay product* (BDP = RTT × bandwidth), sehingga satu koneksi sering kali tidak mencapai kapasitas penuh jalur.

**Fase pengukuran:**
1. Warm-up 1 detik (data dibuang) untuk membiarkan TCP slow-start selesai
2. Pengukuran aktif: throughput dicatat tiap 200 ms selama maks 4 detik — 2 sampai 8 stream adaptif
3. Hasil akhir: **median** dari seluruh sampel throughput (lebih tahan outlier dibanding rata-rata)

### Upload

Metode serupa: multi-stream POST ke `/api/upload` yang berfungsi sebagai *sinkhole* — server membaca dan membuang bytes masuk tanpa menyimpannya, hanya mengukur laju penerimaan. Ini mencegah disk I/O server menjadi bottleneck palsu.

### Ping & Jitter

**Idle ping** diukur sebelum tes throughput:
- 10 request berurutan ke `/api/ping`
- RTT tiap request = `Date.now()` setelah response − `Date.now()` sebelum request
- **Idle ping** = median 10 sampel RTT
- **Jitter** = MAD (Median Absolute Deviation) dari 10 sampel RTT

MAD dipilih dibanding standar deviasi karena lebih robust terhadap outlier.

**Loaded ping** diukur secara konkuren saat download berlangsung:
- 10 request ping paralel berjalan selama fase download aktif
- Loaded ping = median 10 sampel RTT selama beban tinggi

### Bufferbloat

```
bufferbloat_ms = loaded_ping_ms − idle_ping_ms
```

| Grade | Delta (loaded - idle) | Interpretasi |
|---|---|---|
| **A** | < 5 ms | Excellent - bufferbloat hampir tidak ada |
| **B** | 5–29 ms | Good - sedikit antrian, masih nyaman |
| **C** | 30–59 ms | Fair - terasa saat video call |
| **D** | 60–199 ms | Poor - gaming/VoIP terganggu |
| **F** | ≥ 200 ms | Fail - bufferbloat parah |

### Dasar Ilmiah / Referensi

| Konsep | Referensi |
|---|---|
| Multi-stream TCP untuk mengisi kapasitas jalur | RFC 793 — TCP Slow Start & Congestion Avoidance; Hemminger, 2012 — Bufferbloat in Home Routers |
| Bandwidth-delay product & buffer sizing | Allman & Paxson, 1999 — RFC 2581; Gettys & Nichols, 2012 — Bufferbloat: Dark Buffers in the Internet (ACM Queue) |
| Penggunaan median untuk throughput | Sundaresan et al., 2011 — Broadband Internet Performance: A Study of Measurement Methodology (SIGCOMM) |
| Loaded latency / latency under load | IETF RFC 8290 — FQ-CoDel; Bufferbloat.net — Testing for Bufferbloat |
| Jitter & MAD | ITU-T G.1010 — End-user multimedia QoS categories; Rousseeuw & Croux, 1993 — Alternatives to the Median Absolute Deviation (JASA) |
| Reverse geocoding untuk lokasi presisi | Nominatim / OpenStreetMap Reverse Geocoding API (nominatim.org) |
| Cloudflare edge geolocation | Cloudflare Workers Request Object — request.cf properties (developers.cloudflare.com) |

---

## Stack & Komponen

| Lapisan | Teknologi | Keterangan |
|---|---|---|
| **Frontend** | HTML + Tailwind CDN + Vanilla JS | Gauge SVG animasi, PWA manifest, Service Worker |
| **Edge Functions** | Cloudflare Pages Functions | Serverless per-request, zero cold start, gratis |
| **AI** | Gemini Flash 2.5 Flash | Diagnosis bahasa Indonesia/Inggris, timeout 4.5s |
| **Database** | Supabase PostgreSQL | RLS, view publik, SECURITY DEFINER RPC, pg_cron |
| **Enkripsi** | AES-256-GCM (Web Crypto API) | IP tidak pernah disimpan plain text |
| **Bot protection** | Cloudflare Turnstile (Invisible) | Zero-friction CAPTCHA, hard-fail jika tidak dikonfigurasi |
| **Anti-replay** | HMAC-SHA256 nonce | Nonce 3–60 detik window, single-use, replay check via CF Cache |
| **Rate limiting** | Cloudflare Cache (shared state) | 3 req/60s per IP hash, Retry-After header |
| **Lokasi** | GPS browser + Nominatim OSM | GPS override > koordinat kota CF; zoom=16 (kelurahan) + zoom=8 (kabupaten) |
| **Peta choropleth** | GeoJSON + SVG equirectangular | indonesia-en.geojson via jsDelivr CDN |
| **History lokal** | IndexedDB (browser) | 20 entry terakhir, tidak dikirim ke server |
| **Error tracking** | Sentry (opsional) | Client-side + server-side error monitoring |
| **Notifikasi** | Telegram Bot API (opsional) | Alert degradasi ISP otomatis |
| **Anti-pause DB** | pg_cron + /api/keepalive | Cegah Supabase free tier pause 7 hari |

---

## Alur Kerja Detail

### Alur Tes Kecepatan (Client-Side)

```
1. Idle Ping (10x)
   └── GET /api/ping (10 kali berurutan)
       └── Catat RTT tiap request → median = idle_ping_ms
           Ambil nonce HMAC dari response header

2. Download Test
   ├── Fase warm-up: 1 stream × 1 detik (buang data)
   └── Fase ukur: multi-stream paralel (2-8 stream adaptif)
       ├── GET /api/download → streaming blob ~25 MB / maks 4 detik
       ├── Catat throughput tiap 200 ms → array sampel
       ├── CONCURRENT: Loaded Ping (10x GET /api/ping saat download berlangsung)
       └── Kalkulasi: median throughput dari array sampel = download_mbps

3. Upload Test
   ├── Fase warm-up: 1 stream × 1 detik
   └── Fase ukur: multi-stream paralel (1-4 stream adaptif)
       ├── POST /api/upload → sinkhole (buang bytes, hanya ukur throughput)
       ├── CONCURRENT: Loaded Ping (10x saat upload berlangsung)
       └── Kalkulasi: median throughput = upload_mbps

4. Kalkulasi Final (client-side, sebelum kirim ke /api/analyze)
   ├── idle_ping_ms   = median 10 baseline ping
   ├── loaded_ping_ms = median ping saat download berlangsung
   ├── jitter_ms      = MAD dari idle ping samples
   ├── bufferbloat_ms = loaded_ping_ms - idle_ping_ms
   └── bufferbloat_grade: A (<5 ms) · B (<30 ms) · C (<60 ms) · D (<200 ms) · F (>=200 ms)
```

### Alur Penyimpanan Data (Server-Side)

```
POST /api/analyze
  │
  ├── 1. Validasi
  │   ├── Turnstile hard-fail (TURNSTILE_SECRET wajib ada)
  │   ├── HMAC nonce verify (SHA-256, window 3-60 detik, anti-replay)
  │   ├── Rate limit 3 req/60s per IP hash
  │   └── Physics sanity check (download/upload dalam batas fisik wajar)
  │
  ├── 2. Lokasi & ISP
  │   ├── Lokasi: request.cf.{city, region, country, latitude, longitude}
  │   │   dari Cloudflare edge — tanpa GeoIP API pihak ketiga
  │   ├── GPS override (jika user izinkan): koordinat browser → Nominatim reverse geocode
  │   │   zoom=16 (kelurahan/kecamatan) + zoom=8 paralel (kabupaten/kota)
  │   ├── Region correction: fixRegion(region, kabupaten, city) — DIY selalu Yogyakarta
  │   ├── ISP: request.cf.{asn, asOrganization}
  │   └── Tipe jaringan: inferNetworkByASN(asn, dl) — ASN map eksplisit, bukan heuristik
  │
  ├── 3. Enkripsi & Hashing IP
  │   ├── Enkripsi: AES-256-GCM(ip, AES_KEY) → ip_encrypted (tidak dapat dibaca tanpa key)
  │   └── Hash: HMAC-SHA256(ip, salt_harian) → ip_hash (rate limit saja, bukan identifikasi)
  │
  ├── 4. Kuantisasi & AI Cache
  │   ├── Kuantisasi: download/upload dibulatkan ke 10 Mbps bucket, ping ke 10 ms bucket
  │   ├── Cache key: SHA256(asn + city + quantized_metrics + bufferbloat + lang)
  │   └── Jika cache hit → kembalikan hasil AI tanpa panggil Gemini Flash
  │
  ├── 5. AI Diagnosis Kontekstual (Gemini Flash 2.5 Flash)
  │   ├── fetchRegionalContext(): query Supabase avg DL/ping kota + ISP yang sama (24h, min 3 sampel)
  │   ├── Prompt: metrik + ISP + lokasi + data regional (above/below average kota) + bahasa (ID/EN)
  │   ├── Output JSON: diagnosis, tip, streaming_4k, video_call, gaming, score (0-100)
  │   └── Timeout 4.5 detik → fallback deterministik jika Gemini Flash tidak merespons
  │
  ├── 6. Outlier Detection + Explanation
  │   ├── is_valid_sample = false jika upload=0 / loss≥100% / dl<0.5 Mbps / ping>5000 ms
  │   └── outlierReason() → invalid_reason (pesan spesifik per kasus) dikembalikan ke client
  │
  └── 7. Insert ke Supabase (non-blocking, via waitUntil)
      └── 35 kolom: metrik, lokasi, ISP, ip_encrypted, ip_hash, ai_result, is_valid_sample, dll.
          UUID di-generate di edge sebelum waitUntil → user langsung dapat sample_id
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
3. Jalankan migration berikut satu per satu di **SQL Editor**:
   - `supabase/migrations/20241210_get_test_result_public.sql` — RPC share link
   - `supabase/migrations/20241210_get_regional_context.sql` — RPC diagnosis kontekstual AI
   - `supabase/migrations/20241210_get_map_summary_data.sql` — RPC peta AI per provinsi
   - `supabase/migrations/20241210_backfill_region_jawa.sql` — koreksi region historis seluruh Jawa
   - `supabase/migrations/20241210_backfill_inferred_network.sql` — koreksi inferred_network historis
4. Aktifkan **pg_cron** di Dashboard → Extensions (untuk auto-rollup harian)
5. Uncomment baris `cron.schedule(...)` di bagian bawah `supabase_schema.sql` lalu jalankan lagi
6. Catat dari **Settings → API**:
   - Project URL: `https://xxxx.supabase.co`
   - **service_role key** (untuk write dari server — analyze.js)
   - **anon key** (untuk read stats publik + share link)

### 3. Siapkan Gemini Flash

1. Buka [aistudio.google.com](https://aistudio.google.com) → **Get API key**
2. Klik **Create API key** → catat key-nya

### 4. Siapkan Cloudflare Turnstile

1. Login ke [aistudio.google.com](https://aistudio.google.com) → **Turnstile**
2. Klik **Add widget** → Hostname: domain kamu → Widget mode: **Invisible**
3. Catat **Site Key** dan **Secret Key**
4. Ganti `data-sitekey` di `public/index.html` dengan Site Key kamu

### 5. Deploy ke Cloudflare Pages

1. Login ke [aistudio.google.com](https://aistudio.google.com) → **Compute → Workers & Pages**
2. **Connect to Git** → pilih repo `slololow`
3. Build settings:
   - Framework preset: `None`
   - Build command: *(kosongkan)*
   - Build output directory: `public`
4. Sebelum klik Deploy, buka **Environment variables (advanced)** dan tambahkan variabel berikut:

| Variable | Nilai |
|---|---|
| `GEMINI_API_KEY` | Key dari Google AI Studio |
| `SUPABASE_URL` | `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_KEY` | service_role key dari Supabase |
| `SUPABASE_ANON_KEY` | anon key dari Supabase |
| `TURNSTILE_SECRET` | Secret key dari Cloudflare Turnstile |
| `HMAC_SECRET` | 32-byte hex: `openssl rand -hex 32` |
| `AES_KEY` | 32-byte hex untuk enkripsi IP: `openssl rand -hex 32` |
| `ADMIN_TOKEN` | Token bebas untuk akses `/admin` (wajib) |
| `ALERT_SECRET` | Rahasia untuk proteksi `/api/alert-check` (opsional) |
| `SENTRY_DSN` | DSN dari Sentry (opsional) |
| `TELEGRAM_BOT_TOKEN` | Token bot Telegram (opsional) |
| `TELEGRAM_CHAT_ID` | Chat ID tujuan notifikasi Telegram (opsional) |

5. Klik **Save and Deploy**

---

## Penggunaan Lokal (Development)

Install [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/):

```bash
npm install -g wrangler
wrangler pages dev public --compatibility-date=2024-01-01
```

Buat file `.dev.vars` (tidak di-commit, sudah ada di `.gitignore`):

```
GEMINI_API_KEY=...
SUPABASE_URL=...
SUPABASE_SERVICE_KEY=...
SUPABASE_ANON_KEY=...
TURNSTILE_SECRET=1x0000000000000000000000000000000AA  # test key Cloudflare
HMAC_SECRET=random_hex_string_min_32_chars
AES_KEY=random_32_byte_hex_key
ALERT_SECRET=random_secret_string
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=...
ADMIN_TOKEN=local_dev_token
```

---

## Struktur File

```
slololow/
├── public/
│   ├── index.html            # UI utama: gauge, bufferbloat badge, AI diagnosis, share link, history
│   ├── result.html           # Halaman share per hasil tes (noindex, field aman saja)
│   ├── stats.html            # Statistik wilayah: tree kabupaten/kecamatan/kelurahan, peta choropleth
│   ├── admin.html            # Dashboard internal Komdigi — auth token, ISP chart, head-to-head, alert, peta choropleth+ISP tooltip, tree wilayah (noindex)
│   ├── privacy.html          # Kebijakan Privasi
│   ├── terms.html            # Syarat Penggunaan
│   ├── api-docs.html         # Dokumentasi API publik
│   ├── app.js                # Measurement engine: idle/loaded ping, multi-stream DL/UL, GPS, IndexedDB history
│   ├── manifest.json         # PWA manifest
│   ├── sw.js                 # Service Worker (network-first, tidak pernah cache /api/*)
│   └── icons/                # PWA icons (icon-192.png, icon-512.png)
├── functions/
│   └── api/
│       ├── ping.js           # RTT endpoint + full CF geo metadata + HMAC nonce issuer
│       ├── download.js       # Streaming payload (max 25 MB / 4s)
│       ├── upload.js         # Upload sinkhole (max 2 MB, buang bytes)
│       ├── analyze.js        # Pipeline utama: Turnstile → HMAC → rate limit → geocode → fixRegion → inferNetworkByASN → cache → Gemini Flash → Supabase
│       ├── result.js         # GET /api/result?id=UUID — public share endpoint (field aman saja)
│       ├── stats.js          # Leaderboard ISP per kota (edge-cached 5 min, 24 jam)
│       ├── stats-national.js # Leaderboard ISP nasional (edge-cached 10 min, 7 hari)
│       ├── stats-trend.js    # Tren harian per provinsi (edge-cached 10 min, 30 hari)
│       ├── alert-check.js    # Deteksi degradasi ISP + AI narasi penyebab + notifikasi Telegram
│       ├── chat.js           # AI follow-up tanya jawab pasca-tes (stateless, POST)
│       ├── map-summary.js    # AI ringkasan kualitas internet per provinsi (GET, cache 30 menit)
│       ├── keepalive.js      # Anti-pause ping ke Supabase (cron tiap 3 hari)
│       └── admin/
│           ├── stats.js      # ISP nasional + meta provinsi; region DIY dikoreksi via fixRegion()
│           ├── samples.js    # Recent tests raw; region DIY dikoreksi sebelum dikirim ke client
│           ├── degradation.js # Status degradasi ISP real-time
│           ├── report.js     # AI laporan eksekutif per ISP + region (GET, auth Bearer)
│           └── wilayah.js    # Agregasi tree provinsi→kabupaten→kecamatan→kelurahan (GET, auth Bearer)
├── supabase_schema.sql       # Tabel 35 kolom, RLS, view publik, pg_cron rollup (idempotent)
├── supabase/
│   └── migrations/
│       ├── 20241210_get_test_result_public.sql   # RPC SECURITY DEFINER untuk share link
│       ├── 20241210_backfill_all.sql             # Backfill region DIY + inferred_network
│       └── 20241210_backfill_region_jawa.sql     # Backfill region seluruh Jawa (6 provinsi)
├── ROADMAP.md                # Source of truth: sejarah dev, keputusan teknis, rencana ke depan
├── .gitignore
└── README.md
```

---

## Setup Alert Otomatis Degradasi ISP

### Cara kerja

- Endpoint `GET /api/alert-check` memanggil SQL function `check_isp_degradation()` di Supabase
- Ambang batas: download turun >30% ATAU ping naik >50% dibanding baseline 1–7 jam sebelumnya
- Cooldown 2 jam per ISP via Cloudflare Cache untuk mencegah spam notifikasi
- Dipanggil secara periodik oleh external cron gratis (cron-job.org)

### Langkah Setup

1. **Buat Telegram Bot** — chat dengan [@BotFather](https://t.me/BotFather) → `/newbot` → catat token
2. Tambahkan bot ke group/channel tujuan → ambil Chat ID via `https://api.telegram.org/bot<TOKEN>/getUpdates`
3. **Tambahkan env vars** di Cloudflare Pages: `ALERT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
4. **Setup cron di [cron-job.org](https://cron-job.org)** (gratis):
   - URL: `https://slololow.pages.dev/api/alert-check?secret=<ALERT_SECRET>`
   - Schedule: setiap 15 menit

```bash
# Test manual
curl "https://slololow.pages.dev/api/alert-check?secret=<ALERT_SECRET>"
# Response: {"ok":true,"alerts_sent":0,"message":"No degradation detected"}
```

---

## Anti-Pause Supabase

```bash
# Cron di cron-job.org, setiap 3 hari
# URL: https://slololow.pages.dev/api/keepalive?secret=<ALERT_SECRET>

# Test manual
curl "https://slololow.pages.dev/api/keepalive?secret=<ALERT_SECRET>"
# Response: {"ok":true,"latency_ms":120,"message":"Supabase alive","ts":"..."}
```

---

## License

MIT
