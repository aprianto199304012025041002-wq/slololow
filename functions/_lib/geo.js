/**
 * Shared geo utilities — region correction and network inference.
 * Single source of truth; imported by analyze.js, admin/stats.js, admin/samples.js.
 */

export const DIY_KAB = new Set([
  'sleman','bantul','kulon progo','gunungkidul','yogyakarta',
]);
export const DIY_CITY = new Set([
  'sleman','bantul','kulon progo','gunungkidul','yogyakarta',
  'kota yogyakarta','kabupaten bantul','kabupaten sleman',
  'kabupaten kulon progo','kabupaten gunungkidul',
]);

/** Koreksi region DIY — data Nominatim/CF kadang memasukkan ke "Central Java". */
export function fixRegion(region, kabupaten, city) {
  if (DIY_KAB.has((kabupaten || '').toLowerCase())) return 'Yogyakarta';
  if (DIY_CITY.has((city     || '').toLowerCase())) return 'Yogyakarta';
  return region;
}

export const MOBILE_ASN = new Set([
  '17974','132897','10021','135671','141833','23693',
  '24203','55836','138474','4761',
  '24278','138527','133798',
  '10005','135773',
  '38783','138731',
]);
export const FIXED_ASN = new Set([
  '7713','17451',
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

export function inferNetworkByASN(asn, dl) {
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
