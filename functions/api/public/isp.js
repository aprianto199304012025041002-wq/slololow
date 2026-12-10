/**
 * GET /api/public/isp — Public developer API: query aggregated internet stats per region
 * Data is aggregated by city/kecamatan, 24h window. ISP names are not exposed.
 * Reads from Supabase view: public_isp_stats
 * Zero npm dependencies. CORS open (read-only, aggregated data only).
 *
 * Query params:
 *   city   (optional) — partial match, case-insensitive
 *   limit  (optional) — default 20, max 100
 *
 * NOTE (PBS Komdigi): ISP name and isp filter removed — platform must not expose
 * individual ISP rankings publicly per data neutrality policy.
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
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '20', 10) || 20, 1), 100);

  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'not_configured' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', ...SEC_HEADERS }
    });
  }

  const cacheKeyStr = `https://cache/public-api-isp/${city || ''}/${limit}`;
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

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/public_isp_stats?select=city,region,kecamatan,kelurahan,location_source,avg_download_mbps,avg_upload_mbps,avg_idle_ping_ms,total_samples${filter}&order=total_samples.desc&limit=${limit}`,
      {
        headers: {
          'apikey':        env.SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${env.SUPABASE_ANON_KEY}`,
        },
        signal: AbortSignal.timeout(5000),
      }
    );

    if (!res.ok) throw new Error(`supabase_${res.status}`);
    const rows = await res.json();

    // Aggregate by city+kecamatan+kelurahan — merge multiple ISPs per lokasi
    const acc = {};
    for (const r of rows) {
      const key = `${r.city || ''}::${r.kecamatan || ''}::${r.kelurahan || ''}`;
      if (!acc[key]) acc[key] = { city: r.city, region: r.region, kecamatan: r.kecamatan, kelurahan: r.kelurahan, location_source: r.location_source, sumDl: 0, sumUl: 0, sumPing: 0, n: 0 };
      acc[key].sumDl   += (r.avg_download_mbps || 0) * r.total_samples;
      acc[key].sumUl   += (r.avg_upload_mbps   || 0) * r.total_samples;
      acc[key].sumPing += (r.avg_idle_ping_ms  || 0) * r.total_samples;
      acc[key].n       += r.total_samples;
    }

    const results = Object.values(acc).map(a => ({
      city:              a.city,
      region:            a.region,
      kecamatan:         a.kecamatan,
      kelurahan:         a.kelurahan,
      location_source:   a.location_source,
      avg_download_mbps: a.n ? Math.round(a.sumDl   / a.n * 10) / 10 : null,
      avg_upload_mbps:   a.n ? Math.round(a.sumUl   / a.n * 10) / 10 : null,
      avg_idle_ping_ms:  a.n ? Math.round(a.sumPing / a.n)           : null,
      total_samples:     a.n,
    })).sort((a, b) => b.total_samples - a.total_samples);

    const body = JSON.stringify({
      ok: true,
      window: '24h',
      note: 'Aggregated by city. ISP names are not exposed per platform data neutrality policy.',
      count: results.length,
      results,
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
