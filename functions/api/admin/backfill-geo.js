/**
 * POST /api/admin/backfill-geo
 * Re-geocode baris GPS yang kecamatan/kelurahan/kabupaten/display_address masih null.
 * Auth: Authorization: Bearer <ADMIN_TOKEN>
 * Body: { limit: 50 } — max baris per run (Nominatim 1 req/detik)
 */

export async function onRequestPost({ request, env }) {
  const auth = request.headers.get('Authorization') || '';
  if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`)
    return json(401, { error: 'unauthorized' });

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return json(500, { error: 'supabase_not_configured' });

  const body  = await request.json().catch(() => ({}));
  const limit = Math.min(parseInt(body.limit || '30', 10), 100);

  const headers = {
    'apikey':        env.SUPABASE_SERVICE_KEY,
    'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
    'Content-Type':  'application/json',
    'Prefer':        'return=minimal',
  };

  // Ambil baris GPS yang lat/lon ada tapi geo detail null
  const q = `${env.SUPABASE_URL}/rest/v1/test_samples`
    + `?select=id,latitude,longitude`
    + `&location_source=eq.gps`
    + `&latitude=not.is.null`
    + `&longitude=not.is.null`
    + `&or=(kecamatan.is.null,kelurahan.is.null,kabupaten.is.null,display_address.is.null)`
    + `&limit=${limit}`;

  const r = await fetch(q, { headers: { 'apikey': env.SUPABASE_SERVICE_KEY, 'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}` }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) return json(502, { error: 'supabase_fetch_failed' });
  const rows = await r.json();

  if (!rows.length) return json(200, { ok: true, updated: 0, message: 'Semua baris GPS sudah lengkap' });

  let updated = 0, failed = 0;

  for (const row of rows) {
    try {
      // Nominatim reverse geocode — 1 req/detik agar tidak di-ban
      await new Promise(r => setTimeout(r, 1100));

      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${row.latitude}&lon=${row.longitude}&format=json&zoom=18&addressdetails=1`,
        {
          headers: { 'User-Agent': 'SlololoW-PBS-Komdigi/3.1 (backfill-geo)' },
          signal: AbortSignal.timeout(5000),
        }
      );
      if (!nomRes.ok) { failed++; continue; }

      const nom = await nomRes.json();
      const a   = nom.address || {};

      const kelurahan     = a.village || a.suburb || a.quarter || a.neighbourhood || null;
      const kecamatan     = a.city_district || a.municipality || a.town || null;
      const kabupaten     = a.county || a.regency
        || (a.city && a.city.startsWith('Kota ') ? a.city : null)
        || a.city || null;
      const display_address = nom.display_name || null;

      // Hanya update kolom yang masih null
      const patch = {};
      if (kelurahan)     patch.kelurahan     = kelurahan;
      if (kecamatan)     patch.kecamatan     = kecamatan;
      if (kabupaten)     patch.kabupaten     = kabupaten;
      if (display_address) patch.display_address = display_address;

      if (!Object.keys(patch).length) { failed++; continue; }

      const up = await fetch(
        `${env.SUPABASE_URL}/rest/v1/test_samples?id=eq.${row.id}`,
        { method: 'PATCH', headers, body: JSON.stringify(patch), signal: AbortSignal.timeout(5000) }
      );
      if (up.ok) updated++; else failed++;
    } catch { failed++; }
  }

  return json(200, { ok: true, total: rows.length, updated, failed });
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
