/**
 * GET /api/public/isp — Public developer API: query aggregated ISP stats
 * Reads from Supabase view: public_isp_stats (per city/kecamatan, 24h window)
 * Zero npm dependencies. CORS open (read-only, already-aggregated data).
 *
 * Query params:
 *   city   (optional) — partial match, case-insensitive
 *   isp    (optional) — partial match, case-insensitive
 *   limit  (optional) — default 20, max 100
 */

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  const SEC_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options':        'DENY',
    'Referrer-Policy':        'strict-origin-when-cross-origin',
    'Access-Control-Allow-Origin': '*',
  };

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        ...SEC_HEADERS,
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      }
    });
  }

  const city  = url.searchParams.get('city');
  const isp   = url.searchParams.get('isp');
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '20', 10) || 20, 1), 100);

  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'not_configured' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', ...SEC_HEADERS }
    });
  }

  const cacheKeyStr = `https://cache/public-api-isp/${city || ''}/${isp || ''}/${limit}`;
  const cache = await caches.open('isp-stats');
  const cacheKey = new Request(cacheKeyStr);
  const hit = await cache.match(cacheKey);
  if (hit) {
    return new Response(hit.body, {
      headers: {
        'Content-Type':  'application/json',
        'Cache-Control': 'public, max-age=300',
        'X-Cache':       'HIT',
        ...SEC_HEADERS,
      }
    });
  }

  let filter = '';
  if (city) filter += `&city=ilike.*${encodeURIComponent(city)}*`;
  if (isp)  filter += `&isp_name=ilike.*${encodeURIComponent(isp)}*`;

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/public_isp_stats?select=*${filter}&order=total_samples.desc&limit=${limit}`,
      {
        headers: {
          'apikey':        env.SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${env.SUPABASE_ANON_KEY}`,
        },
        signal: AbortSignal.timeout(5000),
      }
    );

    if (!res.ok) throw new Error(`supabase_${res.status}`);
    const data = await res.json();
    const body = JSON.stringify({
      ok: true,
      window: '24h',
      count: data.length,
      results: data,
    });

    context.waitUntil(
      cache.put(cacheKey, new Response(body, {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=300' }
      }))
    );

    return new Response(body, {
      headers: {
        'Content-Type':  'application/json',
        'Cache-Control': 'public, max-age=300',
        'X-Cache':       'MISS',
        ...SEC_HEADERS,
      }
    });
  } catch (err) {
    console.error('Public ISP API error:', err.message);
    return new Response(JSON.stringify({ ok: false, error: 'internal_error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', ...SEC_HEADERS }
    });
  }
}
