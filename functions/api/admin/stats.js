/**
 * GET /api/admin/stats
 * Protected: X-Admin-Token header atau ?token= param
 * Query params: ?token=&period=1d (1d|7d|30d, default 1d)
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

  // Query 1: valid samples for ISP leaderboard
  const ispQs = new URLSearchParams({
    select: 'isp_name,region,kabupaten,city,download_mbps,upload_mbps,idle_ping_ms,jitter_ms,download_loaded_ping_ms,packet_loss_pct,bufferbloat_grade',
    created_at: `gte.${since}`,
    is_valid_sample: 'eq.true',
    deleted_at: 'is.null',
  });

  // Query 2: all samples for distribution analytics (lighter select)
  const distQs = new URLSearchParams({
    select: 'is_valid_sample,invalid_reason,location_source,edge_colo,inferred_network,created_at,kabupaten,region,download_mbps',
    created_at: `gte.${since}`,
    deleted_at: 'is.null',
  });

  let rawRows, distRows;
  try {
    const [ispRes, distRes] = await Promise.all([
      fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?${ispQs}`, { headers, signal: AbortSignal.timeout(12000) }),
      fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?${distQs}`, { headers, signal: AbortSignal.timeout(12000) }),
    ]);
    if (!ispRes.ok || !distRes.ok) return adminJson(502, { ok: false, error: 'supabase_error' });
    [rawRows, distRows] = await Promise.all([ispRes.json(), distRes.json()]);
  } catch {
    return adminJson(502, { ok: false, error: 'supabase_timeout' });
  }

  // ── Aggregate valid samples per ISP ────────────────────────────────────────
  const ispMap = {};
  const activeProvSet = new Set();

  for (const r of rawRows) {
    const correctedRegion = fixRegion(r.region, r.kabupaten, r.city);
    if (correctedRegion) activeProvSet.add(correctedRegion);

    const key = r.isp_name || 'Unknown';
    if (!ispMap[key]) ispMap[key] = {
      isp_name: key, region: correctedRegion, city: r.city,
      dl: [], ul: [], ping: [], jitter: [], loaded_ping: [], loss: [], bloat: {},
    };
    const m = ispMap[key];
    if (r.download_mbps)              m.dl.push(r.download_mbps);
    if (r.upload_mbps)                m.ul.push(r.upload_mbps);
    if (r.idle_ping_ms)               m.ping.push(r.idle_ping_ms);
    if (r.jitter_ms != null)          m.jitter.push(r.jitter_ms);
    if (r.download_loaded_ping_ms)    m.loaded_ping.push(r.download_loaded_ping_ms);
    if (r.packet_loss_pct != null)    m.loss.push(r.packet_loss_pct);
    if (r.bufferbloat_grade)          m.bloat[r.bufferbloat_grade] = (m.bloat[r.bufferbloat_grade] || 0) + 1;
  }

  const avg      = arr => arr.length ? +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(2) : null;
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
      avg_loaded_ping_ms:  avg(m.loaded_ping),
      avg_packet_loss_pct: avg(m.loss),
      common_bloat_grade:  topBloat(m.bloat),
      bloat_dist:          m.bloat,
      total_samples:       m.dl.length,
    }))
    .sort((a, b) => (b.avg_download_mbps || 0) - (a.avg_download_mbps || 0));

  // ── Distribution analytics from ALL samples ────────────────────────────────
  const hourDist     = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0 }));
  const networkDist  = {};
  const edgeDist     = {};
  const kabMap       = {};
  let validCount = 0, invalidCount = 0;
  const invalidReasons  = {};
  const locationSources = {};

  for (const r of distRows) {
    // Hour distribution (local UTC+7 assumption — WIB)
    const h = (new Date(r.created_at).getUTCHours() + 7) % 24;
    hourDist[h].count++;

    // Network type
    const net = r.inferred_network || 'Unknown';
    networkDist[net] = (networkDist[net] || 0) + 1;

    // CF edge datacenter
    if (r.edge_colo) edgeDist[r.edge_colo] = (edgeDist[r.edge_colo] || 0) + 1;

    // Quality breakdown
    if (r.is_valid_sample) {
      validCount++;
    } else {
      invalidCount++;
      const reason = r.invalid_reason || 'unknown';
      invalidReasons[reason] = (invalidReasons[reason] || 0) + 1;
    }

    // Location source
    const loc = r.location_source || 'none';
    locationSources[loc] = (locationSources[loc] || 0) + 1;

    // Top kabupaten (by test volume)
    if (r.kabupaten) {
      if (!kabMap[r.kabupaten]) kabMap[r.kabupaten] = {
        kabupaten: r.kabupaten,
        region: fixRegion(r.region, r.kabupaten, null),
        count: 0, dl: [],
      };
      kabMap[r.kabupaten].count++;
      if (r.download_mbps) kabMap[r.kabupaten].dl.push(r.download_mbps);
    }
  }

  const topKabupaten = Object.values(kabMap)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map(k => ({ kabupaten: k.kabupaten, region: k.region, count: k.count, avg_dl: avg(k.dl) }));

  const topEdge = Object.entries(edgeDist)
    .sort((a, b) => b[1] - a[1]).slice(0, 12)
    .map(([colo, count]) => ({ colo, count }));

  const networkDistArr = Object.entries(networkDist)
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => ({ type, count }));

  return adminJson(200, {
    ok: true,
    national,
    meta: {
      total_samples:    distRows.length,
      valid_samples:    validCount,
      active_isps:      Object.keys(ispMap).length,
      active_provinces: activeProvSet.size,
      period,
      since,
    },
    dist: {
      hour:     hourDist,
      network:  networkDistArr,
      edge:     topEdge,
      quality:  { valid: validCount, invalid: invalidCount, reasons: invalidReasons, location: locationSources },
      kabupaten: topKabupaten,
    },
  });
}
