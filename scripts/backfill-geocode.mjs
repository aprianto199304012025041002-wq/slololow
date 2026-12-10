/**
 * Backfill kecamatan/city dari Nominatim untuk baris test_samples
 * yang punya latitude/longitude tapi kecamatan-nya null atau source-nya 'cf'.
 *
 * Usage:
 *   SUPABASE_URL=https://xxx.supabase.co \
 *   SUPABASE_SERVICE_KEY=eyJ... \
 *   node scripts/backfill-geocode.mjs
 *
 * Rate limit Nominatim: 1 req/detik — script otomatis throttle.
 */

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Set env: SUPABASE_URL dan SUPABASE_SERVICE_KEY');
  process.exit(1);
}

const headers = {
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  'Content-Type': 'application/json',
};

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function reverseGeocode(lat, lon) {
  const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=id&zoom=16&addressdetails=1`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'SlololoW-backfill/1.0 (speed test app)' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`nominatim_${res.status}`);
  const data = await res.json();
  const a = data.address || {};
  return {
    city:      a.city || a.town || a.county || a.state_district || null,
    kecamatan: a.city_district || a.municipality || a.suburb || null,
    region:    a.state || null,
  };
}

async function fetchRows() {
  // Ambil baris yang punya lat/lon, kecamatan null ATAU source = 'cf'
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/test_samples` +
    `?select=id,latitude,longitude,kecamatan,location_source` +
    `&latitude=not.is.null&longitude=not.is.null` +
    `&or=(kecamatan.is.null,location_source.eq.cf)` +
    `&order=id.asc&limit=1000`,
    { headers }
  );
  if (!res.ok) throw new Error(`fetch_rows_${res.status}: ${await res.text()}`);
  return res.json();
}

async function updateRow(id, patch) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/test_samples?id=eq.${id}`,
    { method: 'PATCH', headers, body: JSON.stringify(patch) }
  );
  if (!res.ok) throw new Error(`update_${id}_${res.status}`);
}

async function main() {
  console.log('Mengambil baris yang perlu di-backfill...');
  const rows = await fetchRows();
  console.log(`Ditemukan ${rows.length} baris.\n`);

  let ok = 0, skip = 0, err = 0;

  for (const row of rows) {
    process.stdout.write(`[${row.id}] (${row.latitude}, ${row.longitude}) → `);
    try {
      const geo = await reverseGeocode(row.latitude, row.longitude);
      const patch = {};
      if (geo.city)      patch.city = geo.city;
      if (geo.kecamatan) patch.kecamatan = geo.kecamatan;
      if (geo.region)    patch.region = geo.region;
      patch.location_source = 'gps';

      if (Object.keys(patch).length <= 1) {
        console.log('skip (nominatim kosong)');
        skip++;
      } else {
        await updateRow(row.id, patch);
        console.log(`${geo.kecamatan || '-'}, ${geo.city || '-'}, ${geo.region || '-'} ✓`);
        ok++;
      }
    } catch (e) {
      console.log(`ERROR: ${e.message}`);
      err++;
    }
    // Throttle 1.1 detik agar tidak kena rate limit Nominatim
    await sleep(1100);
  }

  console.log(`\nSelesai. OK: ${ok}, Skip: ${skip}, Error: ${err}`);
}

main().catch(e => { console.error(e); process.exit(1); });
