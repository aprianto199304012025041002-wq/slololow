/**
 * GET /api/result?id=UUID
 * Public endpoint — kembalikan hasil tes tunggal untuk share link.
 * Menggunakan RPC get_test_result_public (SECURITY DEFINER) via anon key.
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

  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY)
    return json(503, { ok: false, error: 'not_configured' }, SEC);

  // Panggil RPC get_test_result_public — SECURITY DEFINER, bypass RLS,
  // hanya expose kolom non-sensitif. Tidak butuh service key.
  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/rpc/get_test_result_public`,
      {
        method: 'POST',
        headers: {
          'apikey': env.SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${env.SUPABASE_ANON_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_id: id }),
        signal: AbortSignal.timeout(5000),
      }
    );
    const rawText = await res.text();
    if (!res.ok) return json(502, { ok: false, error: 'supabase_error', detail: res.status }, SEC);
    // Supabase return null (teks "null") kalau record tidak ada
    if (!rawText || rawText === 'null') return json(404, { ok: false, error: 'not_found' }, SEC);
    let row;
    try { row = JSON.parse(rawText); } catch { return json(502, { ok: false, error: 'parse_error' }, SEC); }
    if (!row) return json(404, { ok: false, error: 'not_found' }, SEC);
    return json(200, { ok: true, result: row, _v: 2 }, SEC);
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
