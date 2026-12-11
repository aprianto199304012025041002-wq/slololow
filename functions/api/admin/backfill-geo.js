import { sbHeaders, sbJsonHeaders }   from '../../_lib/supabase.js';
import { reverseGeocode }             from '../../_lib/nominatim.js';
import { checkToken, unauth, logAdminAccess } from '../../_lib/admin-auth.js';
import { SEC_HEADERS }                from '../../_lib/response.js';

export async function onRequestPost({ request, env }) {
  if (!checkToken(request, env)) return unauth(request);
  logAdminAccess(request, 200);

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return json(500, { error: 'supabase_not_configured' });

  const body  = await request.json().catch(() => ({}));
  const limit = Math.min(parseInt(body.limit || '50', 10), 200);

  const patchHeaders = { ...sbJsonHeaders(env.SUPABASE_SERVICE_KEY), 'Prefer': 'return=minimal' };

  // Semua location_source (gps, gps_low_accuracy, cf) yang masih null kecamatan/kelurahan
  const q = `${env.SUPABASE_URL}/rest/v1/test_samples`
    + `?select=id,latitude,longitude,location_source`
    + `&latitude=not.is.null&longitude=not.is.null`
    + `&or=(kecamatan.is.null,kelurahan.is.null,kabupaten.is.null)`
    + `&order=created_at.desc`
    + `&limit=${limit}`;

  const r = await fetch(q, { headers: sbHeaders(env.SUPABASE_SERVICE_KEY), signal: AbortSignal.timeout(10000) });
  if (!r.ok) return json(502, { error: 'supabase_fetch_failed' });
  const rows = await r.json();

  if (!rows.length) return json(200, { ok: true, updated: 0, message: 'Semua baris sudah lengkap' });

  let updated = 0, failed = 0;

  for (const row of rows) {
    try {
      // PostGIS tidak butuh delay; Nominatim perlu 1.1s rate limit
      const geo = await reverseGeocode(row.latitude, row.longitude, env);

      // Kalau PostGIS miss dan pakai Nominatim, tunggu rate limit
      if (!geo.kelurahan && !geo.kecamatan) {
        await new Promise(res => setTimeout(res, 1100));
        const retried = await reverseGeocode(row.latitude, row.longitude, env);
        Object.assign(geo, retried);
      }

      const patch = {};
      if (geo.kelurahan)      patch.kelurahan       = geo.kelurahan;
      if (geo.kecamatan)      patch.kecamatan       = geo.kecamatan;
      if (geo.kabupaten)      patch.kabupaten       = geo.kabupaten;
      if (geo.displayAddress) patch.display_address = geo.displayAddress;

      if (!Object.keys(patch).length) { failed++; continue; }

      const up = await fetch(
        `${env.SUPABASE_URL}/rest/v1/test_samples?id=eq.${row.id}`,
        { method: 'PATCH', headers: patchHeaders, body: JSON.stringify(patch), signal: AbortSignal.timeout(5000) }
      );
      if (up.ok) updated++; else failed++;
    } catch { failed++; }
  }

  return json(200, { ok: true, total: rows.length, updated, failed });
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS },
  });
}
