/**
 * /api/stats — Edge-cached (5 min) public 24-hour ISP statistics
 * Reads from Supabase view: public_isp_stats
 * Zero npm dependencies
 */

export async function onRequest(context) {
  const { env } = context;

  const SEC_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options':        'DENY',
    'Referrer-Policy':        'strict-origin-when-cross-origin',
  };

  // Check edge cache first (5-minute TTL)
  const cache    = await caches.open('isp-stats');
  const cacheKey = new Request('https://cache/isp-stats-24h');
  const hit      = await cache.match(cacheKey);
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

  // Fetch from Supabase view
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    return new Response('[]', {
      headers: { 'Content-Type': 'application/json', ...SEC_HEADERS }
    });
  }

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/public_isp_stats?select=*`,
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

    // Store in edge cache for 5 minutes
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
    console.error('Stats error:', err.message);
    return new Response('[]', {
      headers: { 'Content-Type': 'application/json', ...SEC_HEADERS }
    });
  }
}
