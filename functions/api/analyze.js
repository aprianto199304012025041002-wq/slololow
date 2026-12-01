/**
 * /api/analyze — Hardened AI Brain
 * Pipeline: Turnstile → HMAC Nonce → Rate limit → Quantized cache → Gemini → Supabase
 * Zero npm dependencies — native fetch + crypto.subtle + caches.default
 */

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options':        'DENY',
  'Referrer-Policy':        'strict-origin-when-cross-origin',
  'Cache-Control':          'no-store',
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...SEC_HEADERS, ...extra }
  });
}

// ── HMAC nonce verification ────────────────────────────────────────────────────
async function verifyNonce(token, hmacSecret) {
  if (!token || !hmacSecret) return true;  // skip if not configured
  const parts = token.split(':');
  if (parts.length !== 3) return false;
  const [nonce, tsStr, sigHex] = parts;
  const ts      = parseInt(tsStr);
  const elapsed = Date.now() - ts;
  if (elapsed < 3000 || elapsed > 60000) return false;  // 3s–60s window

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(hmacSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const sigBytes = new Uint8Array(sigHex.match(/.{2}/g).map(h => parseInt(h, 16)));
  const valid    = await crypto.subtle.verify('HMAC', key, sigBytes,
    new TextEncoder().encode(`${nonce}:${tsStr}`));
  if (!valid) return false;

  // Check nonce hasn't been replayed (Cloudflare Cache API as ephemeral store)
  const cache    = await caches.open('nonces');
  const nonceKey = new Request(`https://nonce/${nonce}`);
  if (await cache.match(nonceKey)) return false;  // replay!
  await cache.put(nonceKey, new Response('used', {
    headers: { 'Cache-Control': 'max-age=120' }
  }));
  return true;
}

// ── Cloudflare Turnstile verification ─────────────────────────────────────────
async function verifyTurnstile(token, secret, clientIP) {
  if (!token || !secret) return true;  // skip if not configured
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    new URLSearchParams({ secret, response: token, remoteip: clientIP }),
  });
  const data = await res.json();
  return data.success === true;
}

// ── Daily rotating IP hash (privacy-preserving rate limit key) ────────────────
async function hashIP(ip, hmacKey) {
  const date  = new Date().toISOString().slice(0, 10);  // YYYY-MM-DD
  const input = new TextEncoder().encode(`${ip}:${hmacKey || 'default'}:${date}`);
  const buf   = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

// ── Edge rate limiting (3 requests / 60s per hashed IP) ───────────────────────
async function checkRateLimit(ipHash) {
  const cache = await caches.open('rate-limits');
  const key   = new Request(`https://rate/${ipHash}`);
  const hit   = await cache.match(key);
  const count = hit ? parseInt(await hit.text()) + 1 : 1;
  if (count > 3) return false;
  await cache.put(key, new Response(String(count), {
    headers: { 'Cache-Control': 'max-age=60' }
  }));
  return true;
}

// ── Physics sanity checks ─────────────────────────────────────────────────────
function sanitize(d) {
  const dl = parseFloat(d.download_mbps)   || 0;
  const ul = parseFloat(d.upload_mbps)     || 0;
  const ping = parseFloat(d.idle_ping_ms)  || 0;
  if (dl < 0 || dl > 10000) throw new Error('Invalid download_mbps');
  if (ul < 0 || ul > 10000) throw new Error('Invalid upload_mbps');
  if (ping <= 0 || ping > 10000) throw new Error('Invalid idle_ping_ms');
  return { dl, ul, ping };
}

// ── Quantized cache key ────────────────────────────────────────────────────────
function quantizedKey(asn, city, dl, ping, bloat) {
  const speedBucket = Math.round(dl / 10) * 10;
  const pingBucket  = Math.round(ping / 10) * 10;
  const bloatBucket = bloat || 'U';
  return `ai_diag:${asn || '0'}:${(city || '').toLowerCase().replace(/\s/g, '_')}:${speedBucket}:${pingBucket}:${bloatBucket}`;
}

// ── Deterministic fallback (no Gemini) ────────────────────────────────────────
function fallbackDiagnosis(d, cf) {
  const { dl, ul, ping } = sanitize(d);
  const loadedPing = parseFloat(d.download_loaded_ping_ms) || ping;
  const delta      = loadedPing - ping;
  const grade      = delta < 5 ? 'A' : delta < 30 ? 'B' : delta < 60 ? 'C' : delta < 200 ? 'D' : 'F';
  let network = 'Tidak diketahui';
  if (dl > 100 && ping < 15) network = 'Fiber Optic (LAN)';
  else if (dl > 50 && ping < 30) network = 'Fiber Optic (Wi-Fi)';
  else if (ping < 50 && dl > 10) network = '4G/5G Cellular';
  else network = 'DSL / Wi-Fi 2.4GHz';

  const streamOk  = dl >= 25;
  const callOk    = ul >= 3 && ping < 60;
  const gamingOk  = dl >= 15 && ping < 50;
  return {
    is_valid_sample:          true,
    inferred_network:         network,
    bufferbloat_grade:        grade,
    qoe_ratings: {
      streaming_4k:      dl >= 50 ? 'Excellent' : dl >= 25 ? 'Good' : dl >= 10 ? 'Fair' : 'Poor',
      video_call:        callOk ? (ping < 30 ? 'Excellent' : 'Good') : 'Poor',
      competitive_gaming: gamingOk ? (ping < 20 ? 'Excellent' : 'Good') : 'Poor',
    },
    diagnosis_id:    `Koneksi Anda memberikan kecepatan unduh ${dl.toFixed(1)} Mbps dan unggah ${ul.toFixed(1)} Mbps dengan latensi ${ping} ms. Bufferbloat Grade ${grade} menunjukkan kualitas jaringan ${grade <= 'B' ? 'yang sangat baik' : 'yang perlu diperhatikan'}.`,
    actionable_tip_id: grade > 'B'
      ? 'Coba restart router dan pastikan tidak ada perangkat lain yang melakukan unduhan besar bersamaan untuk mengurangi bufferbloat.'
      : 'Koneksi Anda dalam kondisi baik. Untuk performa terbaik, gunakan kabel Ethernet langsung ke router.',
    isp_name:     cf.asOrganization || d.isp_name || null,
    city:         cf.city           || null,
    region:       cf.region         || null,
    country:      cf.country        || null,
    http_protocol: cf.httpProtocol  || null,
    colo:         cf.colo           || null,
    from_cache:   false,
  };
}

// ── Gemini API call ────────────────────────────────────────────────────────────
async function callGemini(payload, apiKey) {
  const { d, cf } = payload;
  const { dl, ul, ping } = sanitize(d);
  const loadedPing  = parseFloat(d.download_loaded_ping_ms) || null;
  const ulLoaded    = parseFloat(d.upload_loaded_ping_ms)   || null;
  const pktLoss     = parseFloat(d.packet_loss_pct)         || 0;
  const hw          = d.hardware || {};

  const prompt = `Anda adalah analis jaringan profesional. Analisis hasil tes kecepatan internet ini dan berikan laporan diagnosis dalam Bahasa Indonesia.

Data pengukuran (semua angka sudah terverifikasi):
- Download: ${dl} Mbps
- Upload: ${ul} Mbps
- Idle ping: ${ping} ms
- Idle jitter: ${parseFloat(d.idle_jitter_ms) || '?'} ms
- Loaded ping saat download: ${loadedPing || 'N/A'} ms
- Loaded ping saat upload: ${ulLoaded || 'N/A'} ms
- Packet loss: ${pktLoss}%
- ISP: ${cf.asOrganization || 'tidak diketahui'} (ASN: ${cf.asn || '?'})
- Kota: ${cf.city || '?'}, ${cf.country || '?'}
- Protokol HTTP: ${cf.httpProtocol || '?'}
- Edge Cloudflare: ${cf.colo || '?'}
- CPU cores: ${hw.cpu_cores || '?'}
- RAM estimasi: ${hw.device_memory_gb || '?'} GB
- Tipe koneksi browser: ${hw.effective_type || '?'}

Bufferbloat adalah perbedaan antara idle ping dan loaded ping. Semakin besar delta, semakin buruk kualitas buffer router.

Panduan grading Bufferbloat:
- Grade A: delta < 5ms (tidak ada bufferbloat)
- Grade B: delta 5-30ms (sedikit bufferbloat)
- Grade C: delta 30-60ms (bufferbloat sedang)
- Grade D: delta 60-200ms (bufferbloat parah)
- Grade F: delta > 200ms (bufferbloat sangat parah)

Panduan QoE:
- streaming_4k: Excellent (≥50 Mbps DL), Good (≥25), Fair (≥10), Poor (<10)
- video_call: Excellent (UL≥10 & ping<30), Good (UL≥3 & ping<60), Fair (UL≥1), Poor
- competitive_gaming: Excellent (DL≥35 & ping<20), Good (DL≥15 & ping<50), Fair, Poor

Balas dengan JSON valid (tanpa markdown fence) persis seperti ini:
{
  "is_valid_sample": true,
  "inferred_network": "<tipe jaringan spesifik, contoh: Fiber Optic (Wi-Fi 5GHz/LAN) atau 4G/5G Cellular atau Public/Throttled Wi-Fi>",
  "bufferbloat_grade": "<A|B|C|D|F>",
  "qoe_ratings": {
    "streaming_4k": "<Excellent|Good|Fair|Poor>",
    "video_call": "<Excellent|Good|Fair|Poor>",
    "competitive_gaming": "<Excellent|Good|Fair|Poor>"
  },
  "diagnosis_id": "<2 kalimat diagnosis akar masalah yang jelas dan empatik dalam Bahasa Indonesia, sebutkan angka spesifik>",
  "actionable_tip_id": "<1 rekomendasi praktis dalam Bahasa Indonesia>"
}`;

  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 4500);

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
    {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      signal:  ctrl.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature:      0.3,
          maxOutputTokens:  512,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'object',
            properties: {
              is_valid_sample:   { type: 'boolean' },
              inferred_network:  { type: 'string' },
              bufferbloat_grade: { type: 'string', enum: ['A','B','C','D','F'] },
              qoe_ratings: {
                type: 'object',
                properties: {
                  streaming_4k:      { type: 'string', enum: ['Excellent','Good','Fair','Poor'] },
                  video_call:        { type: 'string', enum: ['Excellent','Good','Fair','Poor'] },
                  competitive_gaming:{ type: 'string', enum: ['Excellent','Good','Fair','Poor'] },
                },
              },
              diagnosis_id:     { type: 'string' },
              actionable_tip_id:{ type: 'string' },
            },
            required: ['is_valid_sample','inferred_network','bufferbloat_grade','qoe_ratings','diagnosis_id','actionable_tip_id'],
          }
        }
      })
    }
  );

  if (!res.ok) {
    if (res.status === 429) throw new Error('quota_exceeded');
    throw new Error(`gemini_${res.status}`);
  }

  const body  = await res.json();
  const text  = body.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  return JSON.parse(text);
}

// ── Supabase insert ────────────────────────────────────────────────────────────
async function saveToSupabase(row, supabaseUrl, serviceKey) {
  if (!supabaseUrl || !serviceKey) return;
  try {
    await fetch(`${supabaseUrl}/rest/v1/test_samples`, {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'apikey':        serviceKey,
        'Authorization': `Bearer ${serviceKey}`,
        'Prefer':        'return=minimal',
      },
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) {
    console.error('Supabase insert failed:', e.message);
  }
}

// ── Main handler ───────────────────────────────────────────────────────────────
export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== 'POST') return json({ error: 'POST required' }, 405);

  const contentType = request.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) return json({ error: 'JSON required' }, 400);

  let d;
  try { d = await request.json(); }
  catch { return json({ error: 'Invalid JSON' }, 400); }

  // Physics validation
  try { sanitize(d); }
  catch (e) { return json({ error: e.message }, 400); }

  // Cloudflare edge metadata
  const cf        = request.cf || {};
  const clientIP  = request.headers.get('cf-connecting-ip') || '0.0.0.0';

  // Turnstile
  const turnstileOk = await verifyTurnstile(d.turnstile_token, env.TURNSTILE_SECRET_KEY, clientIP);
  if (!turnstileOk) return json({ error: 'Turnstile verification failed' }, 403);

  // HMAC nonce (anti-replay)
  const nonceOk = await verifyNonce(d.nonce_token, env.HMAC_SECRET_KEY);
  if (!nonceOk) return json({ error: 'Invalid or replayed nonce' }, 403);

  // Rate limit
  const ipHash     = await hashIP(clientIP, env.HMAC_SECRET_KEY);
  const withinLimit = await checkRateLimit(ipHash);
  if (!withinLimit) return json({ error: 'Rate limit exceeded. Tunggu 60 detik.' }, 429);

  // Quantized cache check
  const bloatEstimate = (() => {
    const delta = (parseFloat(d.download_loaded_ping_ms) || 0) - (parseFloat(d.idle_ping_ms) || 1);
    if (delta < 5) return 'A';
    if (delta < 30) return 'B';
    if (delta < 60) return 'C';
    if (delta < 200) return 'D';
    return 'F';
  })();

  const cacheKey   = quantizedKey(cf.asn, cf.city, parseFloat(d.download_mbps), parseFloat(d.idle_ping_ms), bloatEstimate);
  const cfCache    = await caches.open('ai-diag');
  const cacheReq   = new Request(`https://cache/${encodeURIComponent(cacheKey)}`);
  const cached     = await cfCache.match(cacheReq);

  let diagResult;
  let fromCache = false;

  if (cached) {
    // Cache hit — reuse AI text, 0 Gemini tokens spent
    diagResult  = await cached.json();
    fromCache   = true;
  } else {
    // Call Gemini or use fallback
    try {
      if (!env.GEMINI_API_KEY) throw new Error('no_key');
      diagResult = await callGemini({ d, cf }, env.GEMINI_API_KEY);
    } catch (e) {
      console.error('Gemini error:', e.message);
      diagResult = fallbackDiagnosis(d, cf);
    }

    // Store in quantized cache for 1 hour
    cfCache.put(cacheReq, new Response(JSON.stringify(diagResult), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=3600' }
    }));
  }

  // Always store exact raw measurements in Supabase
  const row = {
    ip_daily_hash:              ipHash,
    isp_asn:                    String(cf.asn || ''),
    isp_name:                   cf.asOrganization || null,
    city:                       cf.city           || null,
    region:                     cf.region         || null,
    http_protocol:              cf.httpProtocol   || null,
    edge_colo:                  cf.colo           || null,
    idle_ping_ms:               parseFloat(d.idle_ping_ms)             || null,
    jitter_ms:                  parseFloat(d.idle_jitter_ms)           || null,
    download_loaded_ping_ms:    parseFloat(d.download_loaded_ping_ms)  || null,
    upload_loaded_ping_ms:      parseFloat(d.upload_loaded_ping_ms)    || null,
    download_mbps:              parseFloat(d.download_mbps)            || null,
    upload_mbps:                parseFloat(d.upload_mbps)              || null,
    bufferbloat_grade:          diagResult.bufferbloat_grade           || null,
    inferred_network:           diagResult.inferred_network            || null,
    is_valid_sample:            diagResult.is_valid_sample             ?? true,
    ai_diagnosis:               diagResult,
  };

  // Non-blocking save
  context.waitUntil(saveToSupabase(row, env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY));

  return json({
    ...diagResult,
    isp_name:     cf.asOrganization || null,
    city:         cf.city           || null,
    region:       cf.region         || null,
    country:      cf.country        || null,
    http_protocol: cf.httpProtocol  || null,
    colo:         cf.colo           || null,
    from_cache:   fromCache,
  });
}
