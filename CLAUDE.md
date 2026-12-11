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
| Reverse geocoding | Nominatim (OpenStreetMap, gratis) |
| Alerting | Telegram Bot API |
| Error tracking | Sentry (client-side only) |

---

## Struktur Repo

```
public/          — Aset statis (HTML, CSS, JS) di-serve CF Pages
functions/
  api/           — CF Pages Functions: setiap file = satu endpoint
  _lib/          — Shared helpers (single source of truth)
    geo.js       — fixRegion(), inferNetworkByASN()
    nominatim.js — reverseGeocode()
    response.js  — SEC_HEADERS, publicJson()
    supabase.js  — sbHeaders(), sbJsonHeaders(), periodToHours()
    logger.js    — makeLogger() structured JSON logging
supabase/
  migrations/    — SQL migration files (jalankan manual di SQL Editor)
supabase_schema.sql — Full schema reference (selalu sync setelah migration)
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

---

## Handler Signature CF Pages Functions

```js
// BENAR
export async function onRequestPost({ request, env, waitUntil }) {}

// SALAH — 'context' bukan nama yang dikenali CF Pages
export async function onRequestPost({ request, env, context }) {}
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

---

## Menjalankan Test

```bash
npm install       # install Vitest (satu kali)
npm test          # jalankan semua unit test
npm run test:watch # watch mode
```

Test ada di `functions/_lib/*.test.js`. Tambahkan test baru untuk setiap perubahan logika di `_lib/`.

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
