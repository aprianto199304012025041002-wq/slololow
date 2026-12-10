/**
 * GET /api/admin/stats
 * Protected: X-Admin-Token header atau ?token= param
 * Returns: ISP leaderboard nasional (7 hari) + summary 24 jam
 */
export async function onRequestGet({ request, env }) {
  if (!checkToken(request, env)) return unauth();

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
    return json(503, { ok: false, error: 'supabase_not_configured' });
  }

  const headers = {
    'apikey': env.SUPABASE_SERVICE_KEY,
    'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
  };

  const [natRes, summaryRes, provRes] = await Promise.all([
    fetch(`${env.SUPABASE_URL}/rest/v1/public_isp_national?select=*&order=avg_download_mbps.desc`, {
      headers, signal: AbortSignal.timeout(8000),
    }),
    fetch(`${env.SUPABASE_URL}/rest/v1/public_isp_stats?select=isp_name,total_samples,avg_download_mbps,avg_upload_mbps,avg_idle_ping_ms,avg_packet_loss_pct,common_bloat_grade&order=avg_download_mbps.desc`, {
      headers, signal: AbortSignal.timeout(8000),
    }),
    fetch(`${env.SUPABASE_URL}/rest/v1/public_province_trend?select=region`, {
      headers, signal: AbortSignal.timeout(8000),
    }),
  ]);

  if (!natRes.ok || !summaryRes.ok) {
    return json(502, { ok: false, error: 'supabase_error' });
  }

  const [national, daily] = await Promise.all([natRes.json(), summaryRes.json()]);
  const provRows = provRes.ok ? await provRes.json() : [];

  const totalSamples24h = Array.isArray(daily) ? daily.reduce((s, r) => s + (r.total_samples || 0), 0) : 0;
  const activeIsps      = Array.isArray(national) ? national.length : 0;
  const activeProvinces = Array.isArray(provRows) ? new Set(provRows.map(r => r.region).filter(Boolean)).size : 0;

  return json(200, { ok: true, national, daily, meta: { total_samples_24h: totalSamples24h, active_isps: activeIsps, active_provinces: activeProvinces } });
}

function checkToken(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const url    = new URL(request.url);
  const token  = request.headers.get('X-Admin-Token') || url.searchParams.get('token');
  return token === env.ADMIN_TOKEN;
}

function unauth() {
  return json(401, { ok: false, error: 'unauthorized' });
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' },
  });
}
