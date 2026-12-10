/**
 * /api/stats-trend — Edge-cached (10 min) trend per province
 * ?hours=24   → hourly granularity via RPC get_province_trend_hourly
 * ?hours=168  → daily granularity, view public_province_trend (7d)
 * ?hours=720  → daily granularity, view public_province_trend (30d, default)
 * Zero npm dependencies
 */

export async function onRequest(context) {
  const { env, request } = context;

  const SEC_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options':        'DENY',
    'Referrer-Policy':        'strict-origin-when-cross-origin',
  };

  const url   = new URL(request.url);
  const hours = Math.min(Math.max(parseInt(url.searchParams.get('hours') || '720'), 24), 2160);
  const useHourly = hours <= 48;

  const cache    = await caches.open('isp-stats');
  const cacheKey = new Request(`https://cache/isp-stats-trend-${hours}h-v4`);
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
    return new Response(JSON.stringify({ rows: [], granularity: useHourly ? 'hour' : 'day' }), {
      headers: { 'Content-Type': 'application/json', ...SEC_HEADERS }
    });
  }

  let useHourlyGran = useHourly;
  try {
    const since = new Date(Date.now() - hours * 3600_000).toISOString();
    let data;

    if (useHourly) {
      // Try hourly RPC first; fall back to daily view if RPC not yet created
      const rpcRes = await fetch(
        `${env.SUPABASE_URL}/rest/v1/rpc/get_province_trend_hourly`,
        {
          method: 'POST',
          headers: {
            'apikey':        env.SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${env.SUPABASE_ANON_KEY}`,
            'Content-Type':  'application/json',
          },
          body: JSON.stringify({ p_since: since }),
          signal: AbortSignal.timeout(6000),
        }
      );
      if (rpcRes.ok) {
        data = await rpcRes.json();
      }
      // Fallback to daily view if RPC failed or returned empty
      if (!rpcRes.ok || !data || !data.length) {
        const since2d = new Date(Date.now() - 2 * 24 * 3600_000).toISOString().slice(0, 10);
        const qs = new URLSearchParams({ select: '*', order: 'day.asc', day: `gte.${since2d}` });
        const fbRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/public_province_trend?${qs}`,
          {
            headers: {
              'apikey':        env.SUPABASE_ANON_KEY,
              'Authorization': `Bearer ${env.SUPABASE_ANON_KEY}`,
            },
            signal: AbortSignal.timeout(5000),
          }
        );
        if (!fbRes.ok) throw new Error(`supabase_fallback_${fbRes.status}`);
        data = await fbRes.json();
        useHourlyGran = false; // mark as daily granularity
      }
    } else {
      // Daily granularity via view
      const sinceDay = since.slice(0, 10);
      const qs  = new URLSearchParams({ select: '*', order: 'day.asc', day: `gte.${sinceDay}` });
      const res = await fetch(
        `${env.SUPABASE_URL}/rest/v1/public_province_trend?${qs}`,
        {
          headers: {
            'apikey':        env.SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${env.SUPABASE_ANON_KEY}`,
          },
          signal: AbortSignal.timeout(5000),
        }
      );
      if (!res.ok) throw new Error(`supabase_view_${res.status}`);
      data = await res.json();
    }

    const body = JSON.stringify({ rows: data, granularity: useHourlyGran ? 'hour' : 'day' });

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
    return new Response(JSON.stringify({ rows: [], granularity: useHourlyGran ? 'hour' : 'day' }), {
      headers: { 'Content-Type': 'application/json', ...SEC_HEADERS }
    });
  }
}
