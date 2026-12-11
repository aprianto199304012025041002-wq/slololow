/**
 * Nominatim reverse geocoding helper.
 * Single source of truth: analyze.js, alert-check.js, admin/backfill-geo.js.
 */

const NOM_HEADERS = {
  'User-Agent': 'SlololoW/3.4 (PBS-Komdigi speed test; github.com/aprianto199304012025041002-wq/slololow)',
};

/**
 * Reverse geocode a lat/lon pair using 3 parallel Nominatim zoom levels
 * plus a fallback zoom=14 request if kecamatan is still missing.
 * Returns { kelurahan, kecamatan, kabupaten, displayAddress } — all nullable.
 */
export async function reverseGeocode(lat, lon) {
  if (lat == null || lon == null) return {};
  const base = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=id&addressdetails=1`;

  const parse = (d16, d8, d12 = {}) => {
    const a16 = d16.address || {};
    const a8  = d8.address  || {};
    const a12 = d12.address || {};

    const kelurahan = a16.village || a16.suburb || a16.quarter
      || a16.neighbourhood || a16.hamlet
      || a12.village || a12.suburb || null;

    const kecamatan = a16.city_district || a16.municipality || a16.town
      || a16.district || a16.subdistrict
      || a12.city_district || a12.municipality || a12.town || a12.district || null;

    const rawKab  = d8.name || a8.county || a8.regency || a8.city || a8.state_district || null;
    const kabupaten = rawKab
      ? rawKab.replace(/^(Kabupaten |Kota )\s*/i, '').trim() || rawKab
      : (a16.county || a16.city || null);

    const displayAddress = d16.display_name || d8.display_name || null;
    return { kelurahan, kecamatan, kabupaten, displayAddress };
  };

  try {
    const [r16, r8, r12] = await Promise.all([
      fetch(`${base}&zoom=16`, { headers: NOM_HEADERS, signal: AbortSignal.timeout(5000) }),
      fetch(`${base}&zoom=8`,  { headers: NOM_HEADERS, signal: AbortSignal.timeout(5000) }),
      fetch(`${base}&zoom=12`, { headers: NOM_HEADERS, signal: AbortSignal.timeout(5000) }),
    ]);
    const d16 = r16.ok ? await r16.json() : {};
    const d8  = r8.ok  ? await r8.json()  : {};
    const d12 = r12.ok ? await r12.json() : {};
    const geo = parse(d16, d8, d12);

    if (!geo.kecamatan) {
      await new Promise(r => setTimeout(r, 1000));
      const r14 = await fetch(`${base}&zoom=14`, { headers: NOM_HEADERS, signal: AbortSignal.timeout(5000) }).catch(() => null);
      if (r14?.ok) {
        const a14 = (await r14.json()).address || {};
        geo.kecamatan = a14.city_district || a14.municipality || a14.town
          || a14.district || a14.subdistrict || geo.kecamatan;
        if (!geo.kelurahan) geo.kelurahan = a14.village || a14.suburb || a14.quarter || a14.neighbourhood || a14.hamlet || null;
      }
    }

    return geo;
  } catch {
    return {};
  }
}
