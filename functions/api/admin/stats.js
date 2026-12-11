/**
 * GET /api/admin/stats
 * Protected: X-Admin-Token header atau ?token= param
 * Query params: ?token=&period=1d (1d|7d|30d, default 1d)
 * Returns: ISP leaderboard + summary + province count
 */
import { fixRegion } from '../../../_lib/geo.js';
import { checkToken, unauth, adminJson, logAdminAccess } from '../../../_lib/admin-auth.js';
import { sbHeaders, periodToHours } from '../../../_lib/supabase.js';

export async function onRequestGet({ request, env }) {
  if (!checkToken(request, env)) return unauth();
  logAdminAccess(request, 200);
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return adminJson(503, { ok: false, error: 'supabase_not_configured' });

  const url    = new URL(request.url);
  const period = url.searchParams.get('period') || '1d';
  const hours  = periodToHours(period);
  const since  = new Date(Date.now() - hours * 3600_000).toISOString();
  const headers = sbHeaders(env.SUPABASE_SERVICE_KEY);

  const ispQs = new URLSearchParams({
    select: 'isp_name,region,kabupaten,city,download_mbps,upload_mbps,idle_ping_ms,jitter_ms,packet_loss_pct,bufferbloat_grade',
    created_at: `gte.${since}`,
    is_valid_sample: 'eq.true',
    deleted_at: 'is.null',
  });

  let rawRows;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?${ispQs}`, {
      headers, signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return adminJson(502, { ok: false, error: 'supabase_error' });
    rawRows = await res.json();
  } catch {
    return adminJson(502, { ok: false, error: 'supabase_timeout' });
  }

  // Aggregate per ISP
  const ispMap = {};
  const activeProvSet = new Set();

  for (const r of rawRows) {
    const correctedRegion = fixRegion(r.region, r.kabupaten, r.city);
    if (correctedRegion) activeProvSet.add(correctedRegion);

    const key = r.isp_name || 'Unknown';
    if (!ispMap[key]) ispMap[key] = { isp_name: key, region: correctedRegion, city: r.city, dl: [], ul: [], ping: [], jitter: [], loss: [], bloat: {} };
    const m = ispMap[key];
    if (r.download_mbps)              m.dl.push(r.download_mbps);
    if (r.upload_mbps)                m.ul.push(r.upload_mbps);
    if (r.idle_ping_ms)               m.ping.push(r.idle_ping_ms);
    if (r.jitter_ms != null)          m.jitter.push(r.jitter_ms);
    if (r.packet_loss_pct != null)    m.loss.push(r.packet_loss_pct);
    if (r.bufferbloat_grade)          m.bloat[r.bufferbloat_grade] = (m.bloat[r.bufferbloat_grade] || 0) + 1;
  }

  const avg     = arr => arr.length ? +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(2) : null;
  const topBloat = bloat => Object.entries(bloat).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  const national = Object.values(ispMap)
    .map(m => ({
      isp_name:            m.isp_name,
      region:              m.region,
      city:                m.city,
      avg_download_mbps:   avg(m.dl),
      avg_upload_mbps:     avg(m.ul),
      avg_idle_ping_ms:    avg(m.ping),
      avg_jitter_ms:       avg(m.jitter),
      avg_packet_loss_pct: avg(m.loss),
      common_bloat_grade:  topBloat(m.bloat),
      total_samples:       m.dl.length,
    }))
    .sort((a, b) => (b.avg_download_mbps || 0) - (a.avg_download_mbps || 0));

  return adminJson(200, {
    ok: true,
    national,
    meta: {
      total_samples:    rawRows.length,
      active_isps:      Object.keys(ispMap).length,
      active_provinces: activeProvSet.size,
      period,
      since,
    },
  });
}
