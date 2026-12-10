/**
 * GET /api/admin/samples
 * Protected: ?token= param
 * Returns: 50 raw samples terbaru dengan semua field lokasi
 * Query params: ?token=&hours=24&limit=50
 */
export async function onRequestGet({ request, env }) {
  if (!checkToken(request, env)) return unauth();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return json(503, { ok: false, error: 'supabase_not_configured' });

  const url    = new URL(request.url);
  const hours  = Math.min(parseInt(url.searchParams.get('hours') || '24'), 720);
  const limit  = Math.min(parseInt(url.searchParams.get('limit') || '50'), 200);

  const since  = new Date(Date.now() - hours * 3600_000).toISOString();
  const fields = [
    'id','created_at',
    'isp_name','isp_asn',
    'city','region','region_code','country',
    'kelurahan','kecamatan','kabupaten','display_address','location_source',
    'download_mbps','upload_mbps','idle_ping_ms','jitter_ms',
    'packet_loss_pct','bufferbloat_grade','download_loaded_ping_ms',
    'inferred_network','edge_colo','http_protocol',
    'ai_diagnosis',
  ].join(',');

  const qs = new URLSearchParams({
    select: fields,
    created_at: `gte.${since}`,
    order: 'created_at.desc',
    limit: String(limit),
  });

  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?${qs}`, {
    headers: {
      'apikey': env.SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
    },
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) return json(502, { ok: false, error: 'supabase_error' });

  const rows = await res.json();
  return json(200, { ok: true, rows, count: rows.length, since, hours });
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
