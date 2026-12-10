/**
 * GET /api/keepalive — Supabase free tier anti-pause ping
 * Runs a lightweight query to prevent Supabase from pausing after 7 days inactivity.
 * Protected by X-Alert-Secret header or ?secret= param (reuses ALERT_SECRET env var).
 * Call this every 3 days via cron-job.org.
 */

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const secret = request.headers.get('X-Alert-Secret') || url.searchParams.get('secret') || '';

  const SEC = {
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };

  if (env.ALERT_SECRET && secret !== env.ALERT_SECRET) {
    return new Response(JSON.stringify({ ok: false, error: 'unauthorized' }), { status: 401, headers: SEC });
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'not_configured' }), { status: 503, headers: SEC });
  }

  const t0 = Date.now();
  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/test_samples?select=id&limit=1&order=created_at.desc`,
      {
        headers: {
          'apikey':        env.SUPABASE_SERVICE_KEY,
          'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
        },
        signal: AbortSignal.timeout(8000),
      }
    );

    if (!res.ok) throw new Error(`supabase_${res.status}`);
    await res.json(); // drain body

    return new Response(JSON.stringify({
      ok: true,
      latency_ms: Date.now() - t0,
      message: 'Supabase alive',
      ts: new Date().toISOString(),
    }), { headers: SEC });

  } catch (err) {
    console.error('Keepalive error:', err.message);
    return new Response(JSON.stringify({
      ok: false,
      error: err.message,
      latency_ms: Date.now() - t0,
    }), { status: 500, headers: SEC });
  }
}
