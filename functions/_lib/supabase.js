/**
 * Shared Supabase helpers.
 * Imported by any function that talks to Supabase.
 */

/** Build standard Supabase REST auth headers for a given key. */
export function sbHeaders(key) {
  return {
    'apikey':        key,
    'Authorization': `Bearer ${key}`,
  };
}

/** Build Supabase REST auth headers with Content-Type (for POST/PATCH). */
export function sbJsonHeaders(key) {
  return {
    'Content-Type':  'application/json',
    'apikey':        key,
    'Authorization': `Bearer ${key}`,
  };
}

/** Convert period string to hours. */
export function periodToHours(period) {
  return period === '30d' ? 720 : period === '7d' ? 168 : 24;
}
