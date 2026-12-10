/**
 * GET /api/admin/stats
 * Protected: X-Admin-Token header atau ?token= param
 * Query params: ?token=&period=1d (1d|7d|30d, default 1d)
 * Returns: ISP leaderboard + summary + province count
 */
export async function onRequestGet({ request, env }) {
  if (!checkToken(request, env)) return unauth();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return json(503, { ok: false, error: 'supabase_not_configured' });

  const url    = new URL(request.url);
  const period = url.searchParams.get('period') || '1d';
  const hours  = period === '30d' ? 720 : period === '7d' ? 168 : 24; // 1d default
  const since  = new Date(Date.now() - hours * 3600_000).toISOString();

  const headers = {
    'apikey': env.SUPABASE_SERVICE_KEY,
    'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
  };

  // Koreksi region DIY: kabupaten/kota DIY kadang masuk Central Java di raw data
  const DIY_KAB  = new Set(['sleman','bantul','kulon progo','gunungkidul','yogyakarta']);
  const DIY_CITY = new Set(['sleman','bantul','kulon progo','gunungkidul','yogyakarta',
    'kota yogyakarta','kabupaten bantul','kabupaten sleman',
    'kabupaten kulon progo','kabupaten gunungkidul']);
  function fixRegion(region, kabupaten, city) {
    if (DIY_KAB.has((kabupaten || '').toLowerCase())) return 'Yogyakarta';
    if (DIY_CITY.has((city || '').toLowerCase())) return 'Yogyakarta';
    return region;
  }

  // ISP leaderboard dari test_samples langsung (biar support filter period)
  const ispQs = new URLSearchParams({
    select: 'isp_name,region,kabupaten,city,download_mbps,upload_mbps,idle_ping_ms,packet_loss_pct,bufferbloat_grade',
    created_at: `gte.${since}`,
    is_valid_sample: 'eq.true',
  });

  let rawRows, provRows;
  try {
    const [ispRes, provRes] = await Promise.all([
      fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?${ispQs}`, {
        headers, signal: AbortSignal.timeout(10000),
      }),
      fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?select=region,kabupaten,city&created_at=gte.${encodeURIComponent(since)}&is_valid_sample=eq.true`, {
        headers, signal: AbortSignal.timeout(8000),
      }),
    ]);
    if (!ispRes.ok) return json(502, { ok: false, error: 'supabase_error' });
    rawRows  = await ispRes.json();
    provRows = provRes.ok ? await provRes.json() : [];
  } catch (err) {
    return json(502, { ok: false, error: 'supabase_timeout' });
  }

  // Aggregate per ISP
  const ispMap = {};
  for (const r of rawRows) {
    const correctedRegion = fixRegion(r.region, r.kabupaten, r.city);
    const key = r.isp_name || 'Unknown';
    if (!ispMap[key]) ispMap[key] = { isp_name: key, region: correctedRegion, city: r.city, dl: [], ul: [], ping: [], loss: [], bloat: {} };
    const m = ispMap[key];
    if (r.download_mbps)    m.dl.push(r.download_mbps);
    if (r.upload_mbps)      m.ul.push(r.upload_mbps);
    if (r.idle_ping_ms)     m.ping.push(r.idle_ping_ms);
    if (r.packet_loss_pct != null) m.loss.push(r.packet_loss_pct);
    if (r.bufferbloat_grade) m.bloat[r.bufferbloat_grade] = (m.bloat[r.bufferbloat_grade] || 0) + 1;
  }

  const avg = arr => arr.length ? +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(2) : null;
  const topBloat = bloat => Object.entries(bloat).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  const national = Object.values(ispMap)
    .map(m => ({
      isp_name: m.isp_name,
      region: m.region,
      city: m.city,
      avg_download_mbps: avg(m.dl),
      avg_upload_mbps:   avg(m.ul),
      avg_idle_ping_ms:  avg(m.ping),
      avg_packet_loss_pct: avg(m.loss),
      common_bloat_grade: topBloat(m.bloat),
      total_samples: m.dl.length,
    }))
    .sort((a, b) => (b.avg_download_mbps || 0) - (a.avg_download_mbps || 0));

  const totalSamples  = rawRows.length;
  const activeIsps    = Object.keys(ispMap).length;
  const activeProvs   = new Set(provRows.map(r => fixRegion(r.region, r.kabupaten, r.city)).filter(Boolean)).size;

  return json(200, {
    ok: true,
    national,
    meta: {
      total_samples: totalSamples,
      active_isps: activeIsps,
      active_provinces: activeProvs,
      period,
      since,
    },
  });
}

function checkToken(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const url   = new URL(request.url);
  const token = request.headers.get('X-Admin-Token') || url.searchParams.get('token');
  return token === env.ADMIN_TOKEN;
}
function unauth() { return json(401, { ok: false, error: 'unauthorized' }); }
function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' },
  });
}
