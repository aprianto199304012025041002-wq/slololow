/**
 * GET /api/admin/samples
 * Protected: ?token= param or X-Admin-Token header
 * Query params: ?token=&hours=24&limit=500&search=&region=&loc=gps|cf
 */
import { fixRegion } from '../../../_lib/geo.js';
import { checkToken, unauth, adminJson, logAdminAccess } from '../../../_lib/admin-auth.js';
import { sbHeaders } from '../../../_lib/supabase.js';

export async function onRequestGet({ request, env }) {
  if (!checkToken(request, env)) return unauth();
  logAdminAccess(request, 200);
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return adminJson(503, { ok: false, error: 'supabase_not_configured' });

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
    'is_valid_sample','geo_source','invalid_reason',
  ].join(',');

  const qs = new URLSearchParams({
    select: fields,
    created_at: `gte.${since}`,
    order: 'created_at.desc',
    limit: String(limit),
  });
  qs.set('deleted_at', 'is.null');
  if (loc === 'gps') qs.set('location_source', 'eq.gps');
  else if (loc === 'cf') qs.set('location_source', 'eq.cf');

  let rows;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?${qs}`, {
      headers: sbHeaders(env.SUPABASE_SERVICE_KEY),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return adminJson(502, { ok: false, error: 'supabase_error' });
    rows = await res.json();
  } catch {
    return adminJson(502, { ok: false, error: 'supabase_timeout' });
  }

  // Koreksi region DIY dan filter
  rows = rows.map(r => {
    const corrected = fixRegion(r.region, r.kabupaten, r.city);
    return corrected !== r.region ? { ...r, region: corrected } : r;
  });

  if (region) {
    rows = rows.filter(r => (r.region || '') === region);
  }

  if (search) {
    const q = search.toLowerCase();
    rows = rows.filter(r =>
      (r.isp_name  || '').toLowerCase().includes(q) ||
      (r.city      || '').toLowerCase().includes(q) ||
      (r.kabupaten || '').toLowerCase().includes(q) ||
      (r.kecamatan || '').toLowerCase().includes(q) ||
      (r.kelurahan || '').toLowerCase().includes(q) ||
      (r.region    || '').toLowerCase().includes(q)
    );
  }

  return adminJson(200, { ok: true, rows, count: rows.length, since, hours });
}
