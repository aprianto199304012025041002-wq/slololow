/**
 * Reverse geocoding helper.
 * Single source of truth: analyze.js, alert-check.js, admin/backfill-geo.js.
 *
 * Strategy (priority order):
 * 1. PostGIS spatial lookup via Supabase RPC postgis_reverse_geocode()
 *    — akurat, deterministik, offline, 83k+ polygon GADM Level 4
 * 2. Nominatim fallback — jika PostGIS miss atau tabel belum ada
 *
 * Nominatim zoom strategy:
 * - zoom=16 → kelurahan (village/desa level)
 * - zoom=14 → kecamatan (district level, most reliable for ID)
 * - zoom=12 → kecamatan fallback
 * - zoom=8  → kabupaten (regency level)
 *
 * OSM Indonesia quirks: kecamatan may appear as municipality, town, district,
 * city_district, borough, or subdistrict depending on how the boundary is tagged.
 */

const NOM_HEADERS = {
  'User-Agent': 'SlololoW/3.6 (PBS-Komdigi speed test; github.com/aprianto199304012025041002-wq/slololow)',
};

const kecFields = a =>
  a.city_district || a.municipality || a.town || a.district
  || a.subdistrict || a.borough || a.suburb || null;

const kelFields = a =>
  a.village || a.hamlet || a.quarter || a.neighbourhood || null;

// ── PostGIS lookup via Supabase RPC ──────────────────────────
async function postgisGeocode(lat, lon, supabaseUrl, supabaseAnonKey) {
  if (!supabaseUrl || !supabaseAnonKey) return null;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/rpc/postgis_reverse_geocode`,
      {
        method:  'POST',
        headers: {
          'Content-Type':  'application/json',
          'apikey':        supabaseAnonKey,
          'Authorization': `Bearer ${supabaseAnonKey}`,
        },
        body:   JSON.stringify({ p_lat: lat, p_lon: lon }),
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) return null;
    const rows = await res.json();
    if (!rows?.length) return null;
    const r = rows[0];
    if (!r.kecamatan && !r.kabupaten) return null; // tabel kosong/belum import
    return {
      kelurahan:    r.kelurahan    || null,
      kecamatan:   r.kecamatan   || null,
      kabupaten:   r.kabupaten   || null,
      displayAddress: null, // PostGIS tidak return display_name
    };
  } catch {
    return null;
  }
}

// ── Nominatim lookup ─────────────────────────────────────────
async function nominatimGeocode(lat, lon) {
  const base = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=id&addressdetails=1`;
  try {
    const [r16, r14, r12, r8] = await Promise.all([
      fetch(`${base}&zoom=16`, { headers: NOM_HEADERS, signal: AbortSignal.timeout(6000) }),
      fetch(`${base}&zoom=14`, { headers: NOM_HEADERS, signal: AbortSignal.timeout(6000) }),
      fetch(`${base}&zoom=12`, { headers: NOM_HEADERS, signal: AbortSignal.timeout(6000) }),
      fetch(`${base}&zoom=8`,  { headers: NOM_HEADERS, signal: AbortSignal.timeout(6000) }),
    ]);
    const d16 = r16.ok ? await r16.json() : {};
    const d14 = r14.ok ? await r14.json() : {};
    const d12 = r12.ok ? await r12.json() : {};
    const d8  = r8.ok  ? await r8.json()  : {};

    const a16 = d16.address || {};
    const a14 = d14.address || {};
    const a12 = d12.address || {};
    const a8  = d8.address  || {};

    const kelurahan = kelFields(a16) || a16.suburb
      || kelFields(a14) || a14.suburb
      || null;

    const kecamatan = kecFields(a14)
      || kecFields(a16)
      || kecFields(a12)
      || null;

    const rawKab = d8.name || a8.county || a8.regency || a8.city || a8.state_district
      || a12.county || a12.regency || null;
    const kabupaten = rawKab
      ? rawKab.replace(/^(Kabupaten |Kota )\s*/i, '').trim() || rawKab
      : (a16.county || a16.city || null);

    const displayAddress = d16.display_name || d14.display_name || d8.display_name || null;

    return { kelurahan, kecamatan, kabupaten, displayAddress };
  } catch {
    return {};
  }
}

// ── Public API ───────────────────────────────────────────────
// env optional — kalau ada SUPABASE_URL + SUPABASE_ANON_KEY, coba PostGIS dulu
export async function reverseGeocode(lat, lon, env = {}) {
  if (lat == null || lon == null) return {};

  // 1. PostGIS (primary)
  const pgResult = await postgisGeocode(lat, lon, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  if (pgResult) return pgResult;

  // 2. Nominatim (fallback)
  return nominatimGeocode(lat, lon);
}
