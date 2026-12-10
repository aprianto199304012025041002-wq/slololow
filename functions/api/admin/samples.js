/**
 * GET /api/admin/samples
 * Protected: ?token= param or X-Admin-Token header
 * Query params: ?token=&hours=24&limit=500&search=&region=&loc=gps|cf
 */
export async function onRequestGet({ request, env }) {
  if (!checkToken(request, env)) return unauth();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return json(503, { ok: false, error: 'supabase_not_configured' });

  const url    = new URL(request.url);
  const hours  = Math.min(Math.max(parseInt(url.searchParams.get('hours') || '24', 10) || 24, 1), 2160);
  const limit  = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '200', 10) || 200, 1), 500);
  const search = (url.searchParams.get('search') || '').trim();
  const region = (url.searchParams.get('region') || '').trim();
  const loc    = (url.searchParams.get('loc') || '').trim(); // 'gps' | 'cf' | ''

  const since  = new Date(Date.now() - hours * 3600_000).toISOString();
  const fields = [
    'id','created_at',
    'isp_name','isp_asn',
    'city','region','country',
    'kelurahan','kecamatan','kabupaten','location_source','gps_accuracy_m',
    'download_mbps','upload_mbps','idle_ping_ms','jitter_ms',
    'download_loaded_ping_ms','upload_loaded_ping_ms',
    'packet_loss_pct','bufferbloat_grade',
    'inferred_network','edge_colo','http_protocol',
    'hardware_concurrency','device_memory_gb',
    'ai_diagnosis','is_valid_sample',
  ].join(',');

  const qs = new URLSearchParams({
    select: fields,
    created_at: `gte.${since}`,
    order: 'created_at.desc',
    limit: String(limit),
  });
  // region filter dilakukan di JS setelah koreksi DIY (lihat bawah)
  if (loc === 'gps') qs.set('location_source', 'eq.gps');
  else if (loc === 'cf') qs.set('location_source', 'eq.cf');

  let rows;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?${qs}`, {
      headers: {
        'apikey': env.SUPABASE_SERVICE_KEY,
        'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return json(502, { ok: false, error: 'supabase_error' });
    rows = await res.json();
  } catch (err) {
    return json(502, { ok: false, error: 'supabase_timeout' });
  }

  // Koreksi region DIY: kabupaten/kota DIY kadang masuk Central Java di raw data
  const DIY_KAB  = new Set(['sleman','bantul','kulon progo','gunungkidul','yogyakarta']);
  const DIY_CITY = new Set(['sleman','bantul','kulon progo','gunungkidul','yogyakarta',
    'kota yogyakarta','kabupaten bantul','kabupaten sleman',
    'kabupaten kulon progo','kabupaten gunungkidul']);
  rows = rows.map(r => {
    let corrected = r.region;
    if (DIY_KAB.has((r.kabupaten || '').toLowerCase())) corrected = 'Yogyakarta';
    else if (DIY_CITY.has((r.city || '').toLowerCase())) corrected = 'Yogyakarta';
    return corrected !== r.region ? { ...r, region: corrected } : r;
  });

  // Filter region setelah koreksi (Supabase filter region=eq.X tidak bisa pakai raw value yang salah)
  if (region) {
    rows = rows.filter(r => (r.region || '') === region);
  }

  // Client-side search filter (Supabase free tier tidak support OR ilike gabungan)
  if (search) {
    const q = search.toLowerCase();
    rows = rows.filter(r =>
      (r.isp_name   || '').toLowerCase().includes(q) ||
      (r.city       || '').toLowerCase().includes(q) ||
      (r.kabupaten  || '').toLowerCase().includes(q) ||
      (r.kecamatan  || '').toLowerCase().includes(q) ||
      (r.kelurahan  || '').toLowerCase().includes(q) ||
      (r.region     || '').toLowerCase().includes(q)
    );
  }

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
