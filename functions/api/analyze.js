/**
 * POST /api/analyze
 * Full pipeline:
 *   Turnstile → HMAC nonce → rate limit → reverse geocode (Nominatim) →
 *   Supabase insert (non-blocking) → response
 */

import { fixRegion, inferNetworkByASN } from '../_lib/geo.js';
import { sbJsonHeaders }               from '../_lib/supabase.js';
import { reverseGeocode }              from '../_lib/nominatim.js';
import { makeLogger }                  from '../_lib/logger.js';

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

function outlierReason(dl, ul, ping, loss, jitter) {
  if (ul != null && ul === 0)       return { id: 'Upload tidak terdeteksi — koneksi mungkin terputus saat tes. Coba ulangi tes di tempat yang sama.', en: 'Upload was zero — connection may have dropped during the test. Please try again.', code: 'ul_zero' };
  if (loss != null && loss >= 100)  return { id: 'Packet loss 100% — koneksi terputus selama tes berlangsung. Periksa kabel/WiFi lalu ulangi.', en: '100% packet loss — connection dropped during the test. Check your cable/WiFi and retry.', code: 'loss_100' };
  if (dl != null && dl > 1000)      return { id: `Download tidak realistis (${dl.toFixed(0)} Mbps) — kemungkinan kesalahan pengukuran.`, en: `Download unrealistic (${dl.toFixed(0)} Mbps) — likely a measurement error.`, code: 'dl_unrealistic' };
  if (ping != null && ping < 2)     return { id: `Ping tidak realistis (${ping.toFixed(1)} ms) — kemungkinan kesalahan pengukuran.`, en: `Ping unrealistic (${ping.toFixed(1)} ms) — likely a measurement error.`, code: 'ping_unrealistic' };
  if (dl != null && dl < 0.5)       return { id: `Download sangat rendah (${dl.toFixed(2)} Mbps) — sinyal lemah atau interferensi tinggi. Coba pindah lokasi atau hubungi ISP.`, en: `Download extremely low (${dl.toFixed(2)} Mbps) — weak signal or heavy interference. Try moving closer to your router or contact your ISP.`, code: 'dl_low' };
  if (ping != null && ping > 5000)  return { id: `Ping timeout (${ping.toFixed(0)} ms) — server tidak terjangkau dengan baik. Periksa koneksi dan coba lagi.`, en: `Ping timeout (${ping.toFixed(0)} ms) — server unreachable. Check your connection and retry.`, code: 'ping_timeout' };
  if (ul != null && dl != null && dl > 0 && ul / dl < 0.01) return { id: `Upload sangat rendah dibanding download — koneksi tidak simetris atau gangguan upload.`, en: `Upload is less than 1% of download — asymmetric connection or upload interference.`, code: 'ul_ratio' };
  if (loss != null && loss > 50)    return { id: `Packet loss tinggi (${loss.toFixed(0)}%) — koneksi tidak stabil.`, en: `High packet loss (${loss.toFixed(0)}%) — unstable connection.`, code: 'high_loss' };
  return null;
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


async function saveToSupabase(row, url, key) {
  await fetch(`${url}/rest/v1/test_samples`, {
    method: 'POST',
    headers: { ...sbJsonHeaders(key), 'Prefer': 'return=minimal' },
    body: JSON.stringify(row),
  });
}

/* ── Main handler ─────────────────────────────────────────────── */

export async function onRequestPost({ request, env, waitUntil }) {
  const clientIP = request.headers.get('CF-Connecting-IP');
  const cf = request.cf || {};
  const cfRay = request.headers.get("CF-Ray") || "";
  const coloFromRay = cfRay.includes("-") ? cfRay.split("-").pop() : null;
  const log = makeLogger('analyze', cfRay);

  let body;
  try { body = await request.json(); }
  catch { return err(400, 'bad_json'); }

  // 1. Turnstile
  try { await verifyTurnstile(body.turnstile_token, env.TURNSTILE_SECRET, clientIP || ''); }
  catch (e) { log.warn('turnstile_fail', { reason: e.message }); return err(403, e.message); }

  // 2. HMAC nonce
  try { await verifyNonce(body.nonce_token, env.HMAC_SECRET); }
  catch (e) { return err(403, e.message); }

  // 3. Rate limit — skipped when CF-Connecting-IP is unavailable (local dev)
  if (clientIP) {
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
  const ip_encrypted = clientIP
    ? await encryptIP(clientIP, env.AES_KEY).catch(() => null)
    : null;

  // 7. Koordinat terbaik: GPS user → CF city-level fallback
  const gpsLat      = parseFloat(body.gps_latitude);
  const gpsLon      = parseFloat(body.gps_longitude);
  const gpsAccuracy = parseFloat(body.gps_accuracy_m) || null;
  // GPS accuracy > 500m (indoor/sinyal lemah) tidak lebih baik dari CF city-level
  const hasGPS = !isNaN(gpsLat) && !isNaN(gpsLon) && (gpsAccuracy === null || gpsAccuracy <= 500);

  const finalLat = hasGPS ? gpsLat : geo.latitude;
  const finalLon = hasGPS ? gpsLon : geo.longitude;
  const locationSource = hasGPS ? 'gps' : (body.location_source === 'gps' ? 'gps_low_accuracy' : 'cf');

  if (hasGPS) {
    geo.latitude  = gpsLat;
    geo.longitude = gpsLon;
  }

  // 8. Reverse geocode (Nominatim)
  let revGeo = await reverseGeocode(finalLat, finalLon, env);

  // Retry sekali jika semua geo field null (Nominatim unreachable)
  if (finalLat != null && !revGeo.kabupaten && !revGeo.kecamatan && !revGeo.kelurahan) {
    await new Promise(r => setTimeout(r, 2000));
    const retried = await reverseGeocode(finalLat, finalLon, env);
    if (retried.kabupaten || retried.kecamatan || retried.kelurahan) revGeo = retried;
  }

  // 9. Compute derived fields once
  const ipHash        = clientIP ? await hashIP(clientIP, env.HMAC_SECRET || 'fallback') : null;
  const lossRaw       = parseFloat(body.packet_loss_pct);
  const networkType   = inferNetworkByASN(geo.isp_asn, metrics.dl);
  const jitterRaw     = parseFloat(body.idle_jitter_ms) || null;
  const invalidReason = outlierReason(metrics.dl, metrics.ul, metrics.ping, lossRaw, jitterRaw);
  if (invalidReason) log.warn('invalid_sample', { code: invalidReason.code, dl: metrics.dl, ul: metrics.ul, ping: metrics.ping, loss: lossRaw });
  if (!revGeo.kecamatan && finalLat != null) log.warn('nominatim_miss', { lat: finalLat, lon: finalLon });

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
    display_address:         revGeo.displayAddress ?? null,
    location_source:         locationSource,
    gps_accuracy_m:          hasGPS ? (parseFloat(body.gps_accuracy_m) || 0) : 0,
    http_protocol:           geo.http_protocol,
    edge_colo:               geo.edge_colo,
    idle_ping_ms:            metrics.ping,
    jitter_ms:               jitterRaw,
    download_loaded_ping_ms: parseFloat(body.download_loaded_ping_ms) || null,
    upload_loaded_ping_ms:   parseFloat(body.upload_loaded_ping_ms)   || null,
    download_mbps:           metrics.dl,
    upload_mbps:             metrics.ul,
    bufferbloat_grade:       body.bufferbloat_grade || null,
    packet_loss_pct:         isNaN(lossRaw) ? null : lossRaw,
    inferred_network:        networkType,
    hardware_concurrency:    parseInt(body.hardware_concurrency) || null,
    device_memory_gb:        parseFloat(body.device_memory_gb)   || 0,
    is_valid_sample:         invalidReason === null,
    invalid_reason:          invalidReason?.code ?? null,
    geo_source:              (revGeo.kelurahan || revGeo.kecamatan || revGeo.kabupaten)
                               ? 'nominatim' : 'cf_fallback',
  };

  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) {
    const t0 = Date.now();
    waitUntil(
      saveToSupabase(row, env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
        .then(() => log.info('insert_ok', { ms: Date.now() - t0 }))
        .catch(e  => log.error('insert_fail', { reason: e.message }))
    );
  }

  log.info('ok', { dl: metrics.dl, ul: metrics.ul, ping: metrics.ping, network: networkType, valid: invalidReason === null });
  return new Response(JSON.stringify({
    ok: true,
    geo: { ...geo, ...revGeo },
    inferred_network: networkType,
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
