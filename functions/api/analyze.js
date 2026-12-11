/**
 * POST /api/analyze
 * Full pipeline:
 *   Turnstile → HMAC nonce → rate limit → reverse geocode (Nominatim) →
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
  return null;
}
function isValidSample(dl, ul, ping, loss) {
  return outlierReason(dl, ul, ping, loss) === null;
}

const MOBILE_ASN = new Set(['17974','132897','10021','135671','141833','23693',
  '24203','55836','138474','4761',
  '24278','138527','133798',
  '10005','135773',
  '38783','138731',
]);
const FIXED_ASN = new Set(['7713','17451',
  '55699','134823',
  '45727',
  '9341',
  '45292',
  '139029','138589',
  '38193',
  '17553',
  '23671',
  '131706',
]);

function inferNetworkByASN(asn, dl) {
  const a = String(asn || '');
  if (MOBILE_ASN.has(a)) return '4G/LTE';
  if (FIXED_ASN.has(a)) {
    if (dl >= 500) return 'Fiber 10G';
    if (dl >= 50)  return 'Fiber';
    return 'Cable/HFC';
  }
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

function sanitize(d) {
  const dl   = parseFloat(d.download_mbps);
  const ul   = parseFloat(d.upload_mbps);
  const ping = parseFloat(d.idle_ping_ms);
  if (isNaN(dl)   || dl   < 0 || dl   > 10000) throw new Error('bad_download');
  if (isNaN(ul)   || ul   < 0 || ul   > 10000) throw new Error('bad_upload');
  if (isNaN(ping) || ping <= 0 || ping > 10000) throw new Error('bad_ping');
  return { dl, ul, ping };
}

/** Reverse geocode via Nominatim — tiga zoom sekaligus untuk coverage max. */
async function reverseGeocode(lat, lon) {
  if (lat == null || lon == null) return {};
  const headers = { 'User-Agent': 'SlololoW/3.1 (PBS-Komdigi speed test; github.com/slololow)' };
  const base = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=id&addressdetails=1`;

  const parseGeo = (d16, d8, d12 = {}) => {
    const a16 = d16.address || {};
    const a8  = d8.address  || {};
    const a12 = d12.address || {};

    const kelurahan = a16.village || a16.suburb || a16.quarter
      || a16.neighbourhood || a16.hamlet
      || a12.village || a12.suburb || null;

    const kecamatan = a16.city_district || a16.municipality || a16.town
      || a16.district || a16.subdistrict
      || a12.city_district || a12.municipality || a12.town || a12.district || null;

    const rawKab = d8.name || a8.county || a8.regency || a8.city || a8.state_district || null;
    const kabupaten = rawKab
      ? rawKab.replace(/^(Kabupaten |Kota )\s*/i, '').trim() || rawKab
      : (a16.county || a16.city || null);

    return { kelurahan, kecamatan, kabupaten, display_addr: d16.display_name || d8.display_name || null };
  };

  try {
    const [r16, r8, r12] = await Promise.all([
      fetch(`${base}&zoom=16`, { headers, signal: AbortSignal.timeout(5000) }),
      fetch(`${base}&zoom=8`,  { headers, signal: AbortSignal.timeout(5000) }),
      fetch(`${base}&zoom=12`, { headers, signal: AbortSignal.timeout(5000) }),
    ]);
    const d16 = r16.ok ? await r16.json() : {};
    const d8  = r8.ok  ? await r8.json()  : {};
    const d12 = r12.ok ? await r12.json() : {};

    const result = parseGeo(d16, d8, d12);

    if (!result.kecamatan) {
      await new Promise(r => setTimeout(r, 1000));
      const r14 = await fetch(`${base}&zoom=14`, { headers, signal: AbortSignal.timeout(5000) }).catch(() => null);
      if (r14?.ok) {
        const d14 = await r14.json();
        const a14 = d14.address || {};
        result.kecamatan = a14.city_district || a14.municipality || a14.town
          || a14.district || a14.subdistrict || result.kecamatan;
        if (!result.kelurahan) result.kelurahan = a14.village || a14.suburb || a14.quarter || a14.neighbourhood || a14.hamlet || null;
        if (!result.display_addr) result.display_addr = d14.display_name || null;
      }
    }

    return result;
  } catch {
    return {};
  }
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

  // 5. CF geo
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

  // 6. Encrypt IP
  const ip_encrypted = await encryptIP(clientIP, env.AES_KEY).catch(() => null);

  // 7. Koordinat terbaik: GPS user → CF city-level fallback
  const gpsLat = parseFloat(body.gps_latitude);
  const gpsLon = parseFloat(body.gps_longitude);
  const hasGPS = !isNaN(gpsLat) && !isNaN(gpsLon);

  const finalLat = hasGPS ? gpsLat : geo.latitude;
  const finalLon = hasGPS ? gpsLon : geo.longitude;
  const locationSource = body.location_source || (hasGPS ? 'gps' : 'cf');

  if (hasGPS) {
    geo.latitude  = gpsLat;
    geo.longitude = gpsLon;
  }

  // 8. Reverse geocode (Nominatim)
  let revGeo = await reverseGeocode(finalLat, finalLon);

  // Retry sekali jika semua geo field null (Nominatim unreachable)
  if ((finalLat != null) && !revGeo.kabupaten && !revGeo.kecamatan && !revGeo.kelurahan) {
    await new Promise(r => setTimeout(r, 2000));
    const retried = await reverseGeocode(finalLat, finalLon);
    if (retried.kabupaten || retried.kecamatan || retried.kelurahan) revGeo = retried;
  }

  // 9. Supabase insert (non-blocking)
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
  };

  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) {
    waitUntil(saveToSupabase(row, env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY));
  }

  const invalidReason = outlierReason(metrics.dl, metrics.ul, metrics.ping, parseFloat(body.packet_loss_pct));
  return new Response(JSON.stringify({
    ok: true,
    geo: { ...geo, ...revGeo },
    inferred_network: inferNetworkByASN(geo.isp_asn, metrics.dl),
    sample_id: sampleId,
    invalid_reason: invalidReason ? (body.lang === 'en' ? invalidReason.en : invalidReason.id) : undefined,
  }), {
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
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
