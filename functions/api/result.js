/**
 * GET /api/result?id=UUID
 * Public endpoint — kembalikan hasil tes tunggal untuk share link.
 * Field sensitif (IP, koordinat GPS, hardware) tidak dikembalikan.
 */
export async function onRequestGet({ request, env }) {
  const SEC = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Access-Control-Allow-Origin': '*',
  };

  const id = new URL(request.url).searchParams.get('id') || '';
  if (!id || !/^[0-9a-f-]{36}$/i.test(id))
    return json(400, { ok: false, error: 'invalid_id' }, SEC);

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return json(503, { ok: false, error: 'not_configured' }, SEC);

  const fields = [
    'id','created_at',
    'isp_name','city','kabupaten','kecamatan','kelurahan','region','country','location_source',
    'download_mbps','upload_mbps','idle_ping_ms','jitter_ms',
    'download_loaded_ping_ms','upload_loaded_ping_ms',
    'packet_loss_pct','bufferbloat_grade','inferred_network',
    'is_valid_sample','ai_diagnosis',
  ].join(',');

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/test_samples?id=eq.${encodeURIComponent(id)}&select=${fields}&limit=1`,
      {
        headers: {
          'apikey': env.SUPABASE_SERVICE_KEY,
          'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return json(502, { ok: false, error: 'supabase_error' }, SEC);
    const rows = await res.json();
    if (!rows.length) return json(404, { ok: false, error: 'not_found' }, SEC);
    return json(200, { ok: true, result: rows[0] }, SEC);
  } catch {
    return json(502, { ok: false, error: 'timeout' }, SEC);
  }
}

function json(status, body, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}
