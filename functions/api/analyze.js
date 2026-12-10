/**
 * POST /api/analyze
 * Full pipeline:
 *   Turnstile → HMAC nonce → rate limit → reverse geocode (Nominatim) →
 *   quantized cache → Gemini 2.5 Flash → CF cache store →
 *   Supabase insert (non-blocking) → response
 */

/* ── Sentry server-side error reporting (optional SENTRY_DSN) ── */

async function reportToSentry(dsn, error, tags = {}) {
  if (!dsn) return;
  try {
    const u = new URL(dsn);
    const publicKey = u.username;
    const projectId = u.pathname.replace('/', '');
    const endpoint  = `https://${u.host}/api/${projectId}/store/`;
    await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=slololow-cf/1.7, sentry_key=${publicKey}`,
      },
      body: JSON.stringify({
        event_id:   crypto.randomUUID().replace(/-/g, ''),
        timestamp:  new Date().toISOString(),
        platform:   'javascript',
        logger:     'cloudflare-functions',
        level:      'error',
        server_name:'cloudflare-edge',
        exception:  { values: [{ type: error?.constructor?.name || 'Error', value: String(error?.message || error) }] },
        tags,
      }),
      signal: AbortSignal.timeout(2000),
    });
  } catch {}
}

/* ── Helpers ─────────────────────────────────────────────────── */

async function verifyNonce(token, hmacSecret) {
  if (!token || !hmacSecret) throw new Error('missing_nonce');
  const parts = token.split(':');
  if (parts.length !== 3) throw new Error('bad_nonce_format');
  const [nonce, tsStr, sigHex] = parts;
  const ts = parseInt(tsStr, 10);
  const age = (Date.now() - ts) / 1000;
  if (age < 3 || age > 60) throw new Error('nonce_expired');

  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(hmacSecret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']
  );
  const sigBytes = Uint8Array.from(sigHex.match(/.{2}/g).map(h => parseInt(h, 16)));
  const valid = await crypto.subtle.verify(
    'HMAC', key, sigBytes, new TextEncoder().encode(`${nonce}:${tsStr}`)
  );
  if (!valid) throw new Error('bad_nonce_sig');

  // Replay check via CF Cache API
  const cacheKey = `https://nonce-store/${nonce}`;
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) throw new Error('nonce_replayed');
  await cache.put(cacheKey, new Response('used', {
    headers: { 'Cache-Control': 'max-age=120' }
  }));
}

async function verifyTurnstile(token, secret, clientIP) {
  if (!secret) throw new Error("turnstile_not_configured");
  const fd = new FormData();
  fd.append('secret', secret);
  fd.append('response', token);
  fd.append('remoteip', clientIP);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', body: fd
  });
  const d = await r.json();
  if (!d.success) throw new Error('turnstile_failed');
}

async function hashIP(ip, hmacKey) {
  const date = new Date().toISOString().slice(0, 10);
  const data = new TextEncoder().encode(`${ip}:${hmacKey}:${date}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2,'0')).join('').slice(0, 16);
}

async function encryptIP(ip, aesKeyHex) {
  if (!aesKeyHex) return null;
  const keyBytes = Uint8Array.from(aesKeyHex.match(/.{2}/g).map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(ip));
  const combined = new Uint8Array(iv.byteLength + enc.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(enc), iv.byteLength);
  return btoa(String.fromCharCode(...combined));
}

async function checkRateLimit(ipHash) {
  const cache = caches.default;
  const key = `https://rl/${ipHash}`;
  const hit = await cache.match(key);
  const count = hit ? parseInt(await hit.text()) : 0;
  if (count >= 3) {
    // Sisa waktu tunggu dari Cache-Control Age header (Cloudflare mengisinya)
    const age = parseInt(hit?.headers?.get('Age') || '0');
    const retryAfter = Math.max(1, 60 - age);
    const e = new Error('rate_limited');
    e.retryAfter = retryAfter;
    throw e;
  }
  await cache.put(key, new Response(String(count + 1), {
    headers: { 'Cache-Control': 'max-age=60' }
  }));
}

function outlierReason(dl, ul, ping, loss) {
  if (ul != null && ul === 0)      return { id: 'Upload tidak terdeteksi — koneksi mungkin terputus saat tes. Coba ulangi tes di tempat yang sama.', en: 'Upload was zero — connection may have dropped during the test. Please try again.' };
  if (loss != null && loss >= 100) return { id: 'Packet loss 100% — koneksi terputus selama tes berlangsung. Periksa kabel/WiFi lalu ulangi.', en: '100% packet loss — connection dropped during the test. Check your cable/WiFi and retry.' };
  if (dl != null && dl < 0.5)     return { id: `Download sangat rendah (${dl.toFixed(2)} Mbps) — sinyal lemah atau interferensi tinggi. Coba pindah lokasi atau hubungi ISP.`, en: `Download extremely low (${dl.toFixed(2)} Mbps) — weak signal or heavy interference. Try moving closer to your router or contact your ISP.` };
  if (ping != null && ping > 5000) return { id: `Ping timeout (${ping.toFixed(0)} ms) — server tidak terjangkau dengan baik. Periksa koneksi dan coba lagi.`, en: `Ping timeout (${ping.toFixed(0)} ms) — server unreachable. Check your connection and retry.` };
  return null; // valid
}
function isValidSample(dl, ul, ping, loss) {
  return outlierReason(dl, ul, ping, loss) === null;
}
const MOBILE_ASN = new Set(['17974','132897','10021','135671','141833','23693',// Telkomsel
  '24203','55836','138474','4761',                                      // Indosat Ooredoo / IOH B2B
  '24278','138527','133798',                                            // XL Axiata / XLSMART
  '10005','135773',                                                     // Tri Hutchison
  '38783','138731',                                                     // Smartfren
]);
const FIXED_ASN = new Set(['7713','17451',                             // Telkom / IndiHome
  '55699','134823',                                                    // Biznet
  '45727',                                                             // MyRepublic
  '9341',                                                              // First Media
  '45292',                                                             // MNC Play
  '139029','138589',                                                   // Iconnet (PLN)
  '38193',                                                             // Moratel
  '17553',                                                             // Linknet
  '23671',                                                             // LIFEMEDIA
  '131706',                                                            // Infrastruktur Terabit Jawa
]);

function inferNetworkByASN(asn, dl) {
  const a = String(asn || '');
  if (MOBILE_ASN.has(a)) return '4G/LTE';
  if (FIXED_ASN.has(a)) {
    if (dl >= 500) return 'Fiber 10G';
    if (dl >= 50)  return 'Fiber';
    return 'Cable/HFC';
  }
  // Fallback ke heuristik kecepatan untuk ASN tidak dikenal
  if (dl >= 500) return 'Fiber 10G';
  if (dl >= 100) return 'Fiber';
  if (dl >= 20)  return 'Cable/HFC';
  if (dl >= 5)   return 'DSL';
  return 'Unknown';
}
const DIY_KAB  = new Set(['sleman','bantul','kulon progo','gunungkidul','yogyakarta']);
const DIY_CITY = new Set(['sleman','bantul','kulon progo','gunungkidul','yogyakarta',
  'kota yogyakarta','kabupaten bantul','kabupaten sleman',
  'kabupaten kulon progo','kabupaten gunungkidul']);

function fixRegion(region, kabupaten, city) {
  if (DIY_KAB.has((kabupaten || '').toLowerCase())) return 'Yogyakarta';
  if (DIY_CITY.has((city     || '').toLowerCase())) return 'Yogyakarta';
  return region;
}
async function fetchRegionalContext(city, ispAsn, supabaseUrl, serviceKey) {
  if (!supabaseUrl || !serviceKey || !city) return null;
  try {
    const headers = { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` };
    const since   = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const base    = `${supabaseUrl}/rest/v1/test_samples`;
    const filter  = `created_at=gte.${since}&is_valid_sample=eq.true&limit=500`;

    const [cityRes, ispRes] = await Promise.all([
      fetch(`${base}?select=download_mbps,idle_ping_ms&city=eq.${encodeURIComponent(city)}&${filter}`,
        { headers, signal: AbortSignal.timeout(2000) }),
      fetch(`${base}?select=download_mbps&city=eq.${encodeURIComponent(city)}&isp_asn=eq.${ispAsn}&${filter}`,
        { headers, signal: AbortSignal.timeout(2000) }),
    ]);

    const cityRows = cityRes.ok ? await cityRes.json() : [];
    const ispRows  = ispRes.ok  ? await ispRes.json()  : [];
    if (cityRows.length < 3) return null;

    const avg = (arr, key) => arr.reduce((s, r) => s + (parseFloat(r[key]) || 0), 0) / arr.length;
    return {
      city_avg_dl:   +(avg(cityRows, 'download_mbps')).toFixed(1),
      city_avg_ping: +(avg(cityRows, 'idle_ping_ms')).toFixed(0),
      city_n:        cityRows.length,
      isp_avg_dl:    ispRows.length >= 3 ? +(avg(ispRows, 'download_mbps')).toFixed(1) : null,
      isp_n:         ispRows.length,
    };
  } catch { return null; }
}



function sanitize(d) {
  const dl   = parseFloat(d.download_mbps);
  const ul   = parseFloat(d.upload_mbps);
  const ping = parseFloat(d.idle_ping_ms);
  if (isNaN(dl)   || dl   < 0 || dl   > 10000) throw new Error('bad_download');
  if (isNaN(ul)   || ul   < 0 || ul   > 10000) throw new Error('bad_upload');
  if (isNaN(ping) || ping <= 0 || ping > 10000) throw new Error('bad_ping');
  return { dl, ul, ping };
}

/** Reverse geocode using Nominatim (OpenStreetMap) — free, no API key.
 *  Two parallel calls:
 *  - zoom=16 → kelurahan + kecamatan (neighbourhood/district detail)
 *  - zoom=8  → kabupaten/kota (Nominatim zoom=8 reliably returns admin_level 6
 *               for Indonesia, i.e. the correct kabupaten/kota boundary,
 *               without cross-referencing neighbouring cities)
 */
async function reverseGeocode(lat, lon) {
  if (lat == null || lon == null) return {};
  try {
    const headers = { 'User-Agent': 'SlololoW/2.0 (open-source speed test; github.com/slololow)' };
    const base = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=id&addressdetails=1`;

    // Run both zoom levels in parallel — same coordinate, different admin depth
    const [r16, r8] = await Promise.all([
      fetch(`${base}&zoom=16`, { headers, signal: AbortSignal.timeout(4000) }),
      fetch(`${base}&zoom=8`,  { headers, signal: AbortSignal.timeout(4000) }),
    ]);

    const d16 = r16.ok ? await r16.json() : {};
    const d8  = r8.ok  ? await r8.json()  : {};
    const a16 = d16.address || {};
    const a8  = d8.address  || {};

    // zoom=8: 'name' is the place name at kabupaten level; fallback to address fields
    const rawKab = d8.name || a8.county || a8.city || a8.state_district || null;
    const kabupaten = rawKab
      ? rawKab.replace(/^(Kabupaten |Kota )\s*/i, '').trim() || rawKab
      : null;

    return {
      kelurahan:    a16.village || a16.suburb || a16.quarter || a16.neighbourhood || null,
      kecamatan:    a16.city_district || a16.municipality || null,
      kabupaten,
      display_addr: d16.display_name || null,
    };
  } catch {
    return {};
  }
}

function quantizedKey(asn, city, dl, ping, bloat) {
  const dlB    = Math.round(dl   / 10) * 10;
  const pingB  = Math.round(ping / 10) * 10;
  return `ai_diag:${asn}:${city}:${dlB}:${pingB}:${bloat || 'X'}`;
}

async function callGemini(payload, apiKey) {
  const schema = {
    type: 'OBJECT',
    properties: {
      diagnosis:    { type: 'STRING' },
      tip:          { type: 'STRING' },
      streaming_4k: { type: 'STRING', enum: ['Excellent','Good','Fair','Poor'] },
      video_call:   { type: 'STRING', enum: ['Excellent','Good','Fair','Poor'] },
      gaming:       { type: 'STRING', enum: ['Excellent','Good','Fair','Poor'] },
      score:        { type: 'NUMBER' },
    },
    required: ['diagnosis','tip','streaming_4k','video_call','gaming','score'],
  };
  const body = {
    contents: [{ parts: [{ text: payload }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0.3,
      maxOutputTokens: 400,
    },
  };
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(4500) }
  );
  if (!r.ok) throw new Error(`gemini_${r.status}`);
  const d = await r.json();
  return JSON.parse(d.candidates[0].content.parts[0].text);
}

function fallbackDiagnosis(d, cf, lang) {
  const dl = d.download_mbps;
  const ping = d.idle_ping_ms;
  const isEN = lang === 'en';
  const grade = dl > 100
    ? (isEN ? 'very good' : 'sangat baik')
    : dl > 25 ? (isEN ? 'good' : 'baik')
    : dl > 5  ? (isEN ? 'fair' : 'cukup')
    : (isEN ? 'slow' : 'lambat');
  const isp = cf.isp_name || (isEN ? 'Your ISP' : 'ISP Anda');
  return {
    diagnosis: isEN
      ? `${isp} connection shows ${grade} performance with ${dl.toFixed(1)} Mbps download and ${ping.toFixed(0)} ms latency.`
      : `Koneksi ${isp} menunjukkan performa ${grade} dengan unduhan ${dl.toFixed(1)} Mbps dan latensi ${ping.toFixed(0)} ms.`,
    tip: ping > 100
      ? (isEN ? 'High latency — try restarting your router or contact your ISP.' : 'Latensi tinggi — coba restart router atau hubungi ISP.')
      : (isEN ? 'Connection stable. Make sure your router is not blocked by solid objects.' : 'Koneksi stabil. Pastikan router tidak terhalang benda padat.'),
    streaming_4k: dl > 25 ? 'Good' : 'Poor',
    video_call:   ping < 80 ? 'Good' : 'Fair',
    gaming:       ping < 50 && d.bufferbloat_grade <= 'B' ? 'Good' : 'Fair',
    score: Math.min(100, Math.round((dl / 100) * 50 + (1 - ping / 200) * 50)),
  };
}

async function saveToSupabase(row, url, key) {
  await fetch(`${url}/rest/v1/test_samples`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': key,
      'Authorization': `Bearer ${key}`,
      'Prefer': 'return=minimal',
    },
    body: JSON.stringify(row),
  });
}

/* ── Main handler ─────────────────────────────────────────────── */

export async function onRequestPost({ request, env, waitUntil }) {
  const clientIP = request.headers.get('CF-Connecting-IP') || '0.0.0.0';
  const cf = request.cf || {};
  const cfRay = request.headers.get("CF-Ray") || "";
  const coloFromRay = cfRay.includes("-") ? cfRay.split("-").pop() : null;

  let body;
  try { body = await request.json(); }
  catch { return err(400, 'bad_json'); }

  // 1. Turnstile
  try { await verifyTurnstile(body.turnstile_token, env.TURNSTILE_SECRET, clientIP); }
  catch (e) { return err(403, e.message); }

  // 2. HMAC nonce
  try { await verifyNonce(body.nonce_token, env.HMAC_SECRET); }
  catch (e) { return err(403, e.message); }

  // 3. Rate limit
  const ipHash = await hashIP(clientIP, env.HMAC_SECRET || 'fallback');
  try { await checkRateLimit(ipHash); }
  catch (e) {
    const ra = e.retryAfter || 60;
    return new Response(JSON.stringify({ ok: false, error: 'rate_limited', retry_after: ra }), {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Retry-After': String(ra),
      },
    });
  }

  // 4. Sanitize
  let metrics;
  try { metrics = sanitize(body); }
  catch (e) { return err(422, e.message); }

  const lang = body.lang === 'en' ? 'en' : 'id';

  const lang = body.lang === 'en' ? 'en' : 'id';

  // 5. CF geo (all available fields)
  const geo = {
    isp_name:     cf.asOrganization ?? body.isp_name ?? null,
    isp_asn:      String(cf.asn ?? body.isp_asn ?? ''),
    city:         cf.city           ?? body.city    ?? null,
    region:       cf.region         ?? null,
    region_code:  cf.regionCode     ?? null,
    country:      cf.country        ?? null,
    postal_code:  cf.postalCode     ?? null,
    latitude:     cf.latitude  != null ? parseFloat(cf.latitude)  : null,
    longitude:    cf.longitude != null ? parseFloat(cf.longitude) : null,
    timezone:     cf.timezone       ?? null,
    http_protocol:cf.httpProtocol   ?? null,
    edge_colo:    cf.colo || coloFromRay || null,
  };

  // 6. Encrypt IP (non-blocking on failure)
  const ip_encrypted = await encryptIP(clientIP, env.AES_KEY).catch(() => null);

  // 7. Pilih koordinat terbaik: GPS user (akurat) → CF city-level (fallback)
  const gpsLat = parseFloat(body.gps_latitude);
  const gpsLon = parseFloat(body.gps_longitude);
  const hasGPS = !isNaN(gpsLat) && !isNaN(gpsLon);

  const finalLat = hasGPS ? gpsLat : geo.latitude;
  const finalLon = hasGPS ? gpsLon : geo.longitude;
  const locationSource = body.location_source || (hasGPS ? 'gps' : 'cf');

  // Override geo coords jika GPS tersedia
  if (hasGPS) {
    geo.latitude  = gpsLat;
    geo.longitude = gpsLon;
  }

  // Reverse geocode (Nominatim) — 3s timeout, fails gracefully
  const revGeo = await reverseGeocode(finalLat, finalLon);

  // 8. Quantized AI cache
  const cacheKey = quantizedKey(geo.isp_asn, geo.city, metrics.dl, metrics.ping, body.bufferbloat_grade) + `:${lang}`;
  const cache = caches.default;
  const cachedResp = await cache.match(`https://cache/${cacheKey}`);
  let diag, fromCache = false;

  if (cachedResp) {
    diag = await cachedResp.json();
    fromCache = true;
  } else {
    // 9. Fetch konteks regional (parallel-safe, timeout 2s, fails gracefully)
    const queryCity = revGeo.kabupaten || geo.city;
    const ctx = await fetchRegionalContext(queryCity, geo.isp_asn, env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY);

    // 10. Build Gemini prompt dengan konteks regional
    const isEN = lang === 'en';
    const ctxEN = ctx
      ? `\nRegional comparison (last 24h, ${ctx.city_n} samples in ${queryCity}):
- City avg download (all ISPs): ${ctx.city_avg_dl} Mbps
- City avg ping: ${ctx.city_avg_ping} ms${ctx.isp_avg_dl ? `
- Same ISP avg download in this city (${ctx.isp_n} samples): ${ctx.isp_avg_dl} Mbps` : ''}`
      : '';
    const ctxID = ctx
      ? `\nPerbandingan regional (24 jam terakhir, ${ctx.city_n} sampel di ${queryCity}):
- Rata-rata download kota ini (semua ISP): ${ctx.city_avg_dl} Mbps
- Rata-rata ping kota ini: ${ctx.city_avg_ping} ms${ctx.isp_avg_dl ? `
- Rata-rata download ISP yang sama di kota ini (${ctx.isp_n} sampel): ${ctx.isp_avg_dl} Mbps` : ''}`
      : '';

    const prompt = isEN
      ? `You are a network quality analyst. Diagnose the following connection in English and give a short recommendation.

Connection data:
- ISP: ${geo.isp_name} (ASN ${geo.isp_asn})
- Location: ${revGeo.kelurahan || ''} ${revGeo.kecamatan || ''} ${geo.city || ''} ${geo.region || ''}, ${geo.country || ''}
- Download: ${metrics.dl.toFixed(1)} Mbps
- Upload: ${metrics.ul.toFixed(1)} Mbps
- Idle ping: ${metrics.ping.toFixed(0)} ms
- Jitter: ${parseFloat(body.jitter_ms||0).toFixed(1)} ms
- Packet loss: ${parseFloat(body.packet_loss_pct||0).toFixed(1)}%
- Bufferbloat: Grade ${body.bufferbloat_grade || 'N/A'}
- Protocol: ${geo.http_protocol || 'N/A'}
- Network type: ${inferNetworkByASN(geo.isp_asn, metrics.dl)}${ctxEN}

Provide a concise diagnosis (max 3 sentences), one practical tip, quality ratings for 4K streaming / video call / gaming, and a quality score 0–100. If regional comparison data is available, mention whether the connection is above or below average for the city.`
      : `Kamu adalah analis jaringan internet. Diagnosis koneksi berikut dalam Bahasa Indonesia dan berikan saran singkat.

Data koneksi:
- ISP: ${geo.isp_name} (ASN ${geo.isp_asn})
- Lokasi: ${revGeo.kelurahan || ''} ${revGeo.kecamatan || ''} ${geo.city || ''} ${geo.region || ''}, ${geo.country || ''}
- Download: ${metrics.dl.toFixed(1)} Mbps
- Upload: ${metrics.ul.toFixed(1)} Mbps
- Ping idle: ${metrics.ping.toFixed(0)} ms
- Jitter: ${parseFloat(body.jitter_ms||0).toFixed(1)} ms
- Packet loss: ${parseFloat(body.packet_loss_pct||0).toFixed(1)}%
- Bufferbloat: Grade ${body.bufferbloat_grade || 'N/A'}
- Protokol: ${geo.http_protocol || 'N/A'}
- Jenis jaringan: ${inferNetworkByASN(geo.isp_asn, metrics.dl)}${ctxID}

Berikan diagnosis ringkas (maks 3 kalimat), satu tip praktis, rating kualitas untuk 4K streaming / video call / gaming, dan skor kualitas 0–100. Jika tersedia data perbandingan regional, sebutkan apakah koneksi ini di atas atau di bawah rata-rata kota.`;

    try {
      diag = await callGemini(prompt, env.GEMINI_API_KEY);
    } catch (geminiErr) {
      reportToSentry(env.SENTRY_DSN, geminiErr, { endpoint: 'analyze', step: 'gemini' });
      diag = fallbackDiagnosis({ ...body, download_mbps: metrics.dl, idle_ping_ms: metrics.ping }, geo, lang);
    }

    // Store in CF cache for 1 hour
    await cache.put(`https://cache/${cacheKey}`, new Response(JSON.stringify(diag), {
      headers: { 'Cache-Control': 'max-age=3600', 'Content-Type': 'application/json' }
    }));
  }

  // 10. Supabase insert (non-blocking)
  const sampleId = crypto.randomUUID();
  const row = {
    id: sampleId,
    ip_daily_hash:           ipHash,
    ip_encrypted:            ip_encrypted,
    isp_asn:                 geo.isp_asn,
    isp_name:                geo.isp_name,
    city:                    revGeo.kabupaten ?? geo.city,
    region:                  fixRegion(geo.region, revGeo.kabupaten, geo.city),
    region_code:             geo.region_code,
    country:                 geo.country,
    postal_code:             geo.postal_code,
    latitude:                geo.latitude,
    longitude:               geo.longitude,
    timezone:                geo.timezone,
    kelurahan:               revGeo.kelurahan   ?? null,
    kecamatan:               revGeo.kecamatan   ?? null,
    kabupaten:               revGeo.kabupaten   ?? null,
    display_address:         revGeo.display_addr ?? null,
    location_source:         locationSource,
    gps_accuracy_m:          hasGPS ? (parseFloat(body.gps_accuracy_m) || null) : null,
    http_protocol:           geo.http_protocol,
    edge_colo:               geo.edge_colo,
    idle_ping_ms:            metrics.ping,
    jitter_ms:               parseFloat(body.jitter_ms) || null,
    download_loaded_ping_ms: parseFloat(body.download_loaded_ping_ms) || null,
    upload_loaded_ping_ms:   parseFloat(body.upload_loaded_ping_ms)   || null,
    download_mbps:           metrics.dl,
    upload_mbps:             metrics.ul,
    bufferbloat_grade:       body.bufferbloat_grade || null,
    packet_loss_pct:         parseFloat(body.packet_loss_pct) || null,
    inferred_network:        inferNetworkByASN(geo.isp_asn, metrics.dl),
    hardware_concurrency:    parseInt(body.hardware_concurrency) || null,
    device_memory_gb:        parseFloat(body.device_memory_gb)   || null,
    is_valid_sample:         isValidSample(metrics.dl, metrics.ul, metrics.ping, parseFloat(body.packet_loss_pct)),
    ai_diagnosis:            diag,
  };

  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) {
    waitUntil(saveToSupabase(row, env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY));
  }

  const invalidReason = outlierReason(metrics.dl, metrics.ul, metrics.ping, parseFloat(body.packet_loss_pct));
  return new Response(JSON.stringify({
    ok: true,
    diagnosis: diag,
    geo: { ...geo, ...revGeo },
    inferred_network: inferNetworkByASN(geo.isp_asn, metrics.dl),
    from_cache: fromCache,
    sample_id: sampleId,
    invalid_reason: invalidReason ? (lang === 'en' ? invalidReason.en : invalidReason.id) : undefined,
  }), {
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'X-Cache': fromCache ? 'HIT' : 'MISS',
    }
  });
}

export async function onRequestOptions() {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
  });
}

function err(status, msg) {
  return new Response(JSON.stringify({ ok: false, error: msg }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
  });
}
