/**
 * /api/stats-trend — Edge-cached (10 min) daily trend per province (30 days)
 * Reads from Supabase view: public_province_trend
 * Zero npm dependencies
 */

export async function onRequest(context) {
  const { env } = context;

  const SEC_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options':        'DENY',
    'Referrer-Policy':        'strict-origin-when-cross-origin',
  };

  const cache    = await caches.open('isp-stats');
  const cacheKey = new Request('https://cache/isp-stats-trend-30d-v2');
  const hit      = await cache.match(cacheKey);
  if (hit) {
    return new Response(hit.body, {
      headers: {
        'Content-Type':  'application/json',
        'Cache-Control': 'public, max-age=600',
        'X-Cache':       'HIT',
        ...SEC_HEADERS,
      }
    });
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    return new Response('[]', {
      headers: { 'Content-Type': 'application/json', ...SEC_HEADERS }
    });
  }

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/public_province_trend?select=*&order=day.asc`,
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
    const body = JSON.stringify(data);

    context.waitUntil(
      cache.put(cacheKey, new Response(body, {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=600' }
      }))
    );

    return new Response(body, {
      headers: {
        'Content-Type':  'application/json',
        'Cache-Control': 'public, max-age=600',
        'X-Cache':       'MISS',
        ...SEC_HEADERS,
      }
    });
  } catch (err) {
    console.error('Stats trend error:', err.message);
    return new Response('[]', {
      headers: { 'Content-Type': 'application/json', ...SEC_HEADERS }
    });
  }
}
