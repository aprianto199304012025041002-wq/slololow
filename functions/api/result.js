/**
 * GET /api/result?id=UUID
 * Public endpoint — kembalikan hasil tes tunggal untuk share link.
 * Menggunakan RPC get_test_result_public (SECURITY DEFINER) via anon key.
 * Field sensitif (IP, koordinat GPS, hardware) tidak dikembalikan.
 */
import { SEC_HEADERS }    from '../../_lib/response.js';
import { sbJsonHeaders }  from '../../_lib/supabase.js';

const CORS_HEADERS = { ...SEC_HEADERS, 'Access-Control-Allow-Origin': '*' };

export async function onRequestGet({ request, env }) {
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!id || !/^[0-9a-f-]{36}$/i.test(id))
    return json(400, { ok: false, error: 'invalid_id' });

  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY)
    return json(503, { ok: false, error: 'not_configured' });

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/rpc/get_test_result_public`,
      {
        method: 'POST',
        headers: sbJsonHeaders(env.SUPABASE_ANON_KEY),
        body: JSON.stringify({ p_id: id }),
        signal: AbortSignal.timeout(5000),
      }
    );
    const rawText = await res.text();
    if (!res.ok) return json(502, { ok: false, error: 'supabase_error', detail: res.status });
    if (!rawText || rawText === 'null') return json(404, { ok: false, error: 'not_found' });
    let row;
    try { row = JSON.parse(rawText); } catch { return json(502, { ok: false, error: 'parse_error' }); }
    if (!row) return json(404, { ok: false, error: 'not_found' });
    return json(200, { ok: true, result: row, _v: 2 });
  } catch {
    return json(502, { ok: false, error: 'timeout' });
  }
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}
