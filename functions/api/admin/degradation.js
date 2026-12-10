/**
 * GET /api/admin/degradation
 * Protected: X-Admin-Token header atau ?token= param
 * Returns: status degradasi ISP saat ini dari check_isp_degradation()
 */
export async function onRequestGet({ request, env }) {
  if (!checkToken(request, env)) return unauth();

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
    return json(503, { ok: false, error: 'supabase_not_configured' });
  }

  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/check_isp_degradation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': env.SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
    },
    body: '{}',
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    return json(502, { ok: false, error: `supabase_${res.status}`, detail: txt });
  }

  const degraded = await res.json();
  return json(200, { ok: true, degraded: Array.isArray(degraded) ? degraded : [], checked_at: new Date().toISOString() });
}

function checkToken(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const url   = new URL(request.url);
  const token = request.headers.get('X-Admin-Token') || url.searchParams.get('token');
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
