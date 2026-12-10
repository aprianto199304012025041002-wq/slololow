/**
 * Supabase Edge Function: backfill-geocode
 * Jalankan SEKALI lewat Supabase Dashboard → Edge Functions → Invoke
 * atau curl. Setelah selesai, bisa dihapus.
 *
 * Reverse geocode Nominatim untuk baris test_samples
 * yang punya lat/lon tapi kabupaten null.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function reverseGeocode(lat: number, lon: number) {
  const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=id&zoom=16&addressdetails=1`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'SlololoW-backfill/1.0' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`nominatim_${res.status}`);
  const data = await res.json();
  const a = data.address || {};
  return {
    kabupaten: a.state_district || a.county || null,
    kecamatan: a.city_district || a.municipality || a.suburb || null,
    kelurahan: a.village || a.suburb || null,
    region:    a.state || null,
  };
}

Deno.serve(async (req) => {
  // Hanya izinkan dari service role
  const authHeader = req.headers.get('Authorization') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!authHeader.includes(serviceKey.slice(-20))) {
    return new Response('Unauthorized', { status: 401 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    serviceKey,
  );

  // Ambil baris yang perlu diupdate: punya lat/lon tapi kabupaten null
  const { data: rows, error } = await supabase
    .from('test_samples')
    .select('id, latitude, longitude')
    .not('latitude', 'is', null)
    .not('longitude', 'is', null)
    .is('kabupaten', null)
    .order('id', { ascending: true })
    .limit(500);

  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });

  const results = [];
  let ok = 0, skip = 0, err = 0;

  for (const row of rows ?? []) {
    try {
      const geo = await reverseGeocode(row.latitude, row.longitude);

      if (!geo.kabupaten && !geo.kecamatan) { skip++; continue; }

      const patch: Record<string, unknown> = {};
      if (geo.kabupaten) patch.kabupaten = geo.kabupaten;
      if (geo.kecamatan) patch.kecamatan = geo.kecamatan;
      if (geo.kelurahan) patch.kelurahan = geo.kelurahan;
      if (geo.region)    patch.region    = geo.region;

      await supabase.from('test_samples').update(patch).eq('id', row.id);
      results.push({ id: row.id, ...geo });
      ok++;
    } catch (e) {
      err++;
      results.push({ id: row.id, error: String(e) });
    }
    await sleep(1100); // Nominatim rate limit: 1 req/sec
  }

  return new Response(JSON.stringify({ ok, skip, err, results }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
