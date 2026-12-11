/**
 * GET /api/admin/degradation
 * Protected: X-Admin-Token header atau ?token= param
 * Returns: status degradasi ISP saat ini dari check_isp_degradation()
 */
import { checkToken, unauth, adminJson } from '../../../_lib/admin-auth.js';

export async function onRequestGet({ request, env }) {
  if (!checkToken(request, env)) return unauth();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return adminJson(503, { ok: false, error: 'supabase_not_configured' });

  let res;
  try {
    res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/check_isp_degradation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': env.SUPABASE_SERVICE_KEY,
        'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
      },
      body: '{}',
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return adminJson(502, { ok: false, error: 'supabase_timeout' });
  }

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    return adminJson(502, { ok: false, error: `supabase_${res.status}`, detail: txt });
  }

  const degraded = await res.json();
  return adminJson(200, {
    ok: true,
    degraded: Array.isArray(degraded) ? degraded : [],
    checked_at: new Date().toISOString(),
  });
}
