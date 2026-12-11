/**
 * Nominatim reverse geocoding helper.
 * Single source of truth: analyze.js, alert-check.js, admin/backfill-geo.js.
 *
 * Strategy: fetch zoom=16, 14, 12, 8 in parallel (no sequential delay).
 * - zoom=16 → kelurahan (village/desa level)
 * - zoom=14 → kecamatan (district level, most reliable for ID)
 * - zoom=12 → kecamatan fallback
 * - zoom=8  → kabupaten (regency level)
 *
 * OSM Indonesia quirks: kecamatan may appear as municipality, town, district,
 * city_district, borough, or subdistrict depending on how the boundary is tagged.
 */

const NOM_HEADERS = {
  'User-Agent': 'SlololoW/3.4 (PBS-Komdigi speed test; github.com/aprianto199304012025041002-wq/slololow)',
};

const kecFields = a =>
  a.city_district || a.municipality || a.town || a.district
  || a.subdistrict || a.borough || a.suburb || null;

const kelFields = a =>
  a.village || a.hamlet || a.quarter || a.neighbourhood || null;

export async function reverseGeocode(lat, lon) {
  if (lat == null || lon == null) return {};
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

    // Kelurahan: zoom=16 is most precise, suburb ok if village absent
    const kelurahan = kelFields(a16) || a16.suburb
      || kelFields(a14) || a14.suburb
      || null;

    // Kecamatan: zoom=14 is the sweet spot for ID kecamatan boundaries
    const kecamatan = kecFields(a14)
      || kecFields(a16)
      || kecFields(a12)
      || null;

    // Kabupaten: zoom=8 result name or county/regency fields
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
