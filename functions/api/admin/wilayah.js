/**
 * GET /api/admin/wilayah
 * Protected: X-Admin-Token header atau ?token= param
 * Returns: agregasi sampel per provinsi > kabupaten > kecamatan > kelurahan
 */
export async function onRequestGet({ request, env }) {
  if (!checkToken(request, env)) return unauth();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return json(503, { ok: false, error: 'supabase_not_configured' });

  const url    = new URL(request.url);
  const period = url.searchParams.get('period') || '30d';
  const hours  = period === '7d' ? 168 : period === '1d' ? 24 : 720;
  const since  = new Date(Date.now() - hours * 3600_000).toISOString();

  const headers = {
    'apikey': env.SUPABASE_SERVICE_KEY,
    'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
  };

  const qs = new URLSearchParams({
    select: 'region,kabupaten,kecamatan,kelurahan,download_mbps,is_valid_sample',
    created_at: `gte.${since}`,
    is_valid_sample: 'eq.true',
    limit: '5000',
  });

  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?${qs}`, {
    headers,
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) return json(502, { ok: false, error: 'supabase_error' });

  const rows = await res.json();

  // Build tree: region > kabupaten > kecamatan > kelurahan
  const tree = {};
  for (const r of rows) {
    const prov = r.region || '(unknown)';
    const kab  = r.kabupaten || '(unknown)';
    const kec  = r.kecamatan || '(unknown)';
    const kel  = r.kelurahan || '(unknown)';
    if (!tree[prov]) tree[prov] = {};
    if (!tree[prov][kab]) tree[prov][kab] = {};
    if (!tree[prov][kab][kec]) tree[prov][kab][kec] = {};
    if (!tree[prov][kab][kec][kel]) tree[prov][kab][kec][kel] = { n: 0, sumDl: 0 };
    tree[prov][kab][kec][kel].n++;
    tree[prov][kab][kec][kel].sumDl += (r.download_mbps || 0);
  }

  // Flatten to nested array structure
  const result = Object.entries(tree)
    .map(([prov, kabs]) => ({
      prov,
      n: countDeep(kabs),
      kabs: Object.entries(kabs)
        .map(([kab, kecs]) => ({
          kab,
          n: countDeep(kecs),
          kecs: Object.entries(kecs)
            .map(([kec, kels]) => ({
              kec,
              n: countDeep(kels),
              kels: Object.entries(kels)
                .map(([kel, s]) => ({ kel, n: s.n, avg_dl: s.sumDl / s.n }))
                .sort((a, b) => b.n - a.n),
            }))
            .sort((a, b) => b.n - a.n),
        }))
        .sort((a, b) => b.n - a.n),
    }))
    .sort((a, b) => b.n - a.n);

  return json(200, { ok: true, period, total: rows.length, tree: result });
}

function countDeep(obj) {
  let n = 0;
  for (const v of Object.values(obj)) {
    if (typeof v === 'object' && 'n' in v) n += v.n;
    else n += countDeep(v);
  }
  return n;
}

function checkToken(req, env) {
  const t = new URL(req.url).searchParams.get('token') || req.headers.get('x-admin-token') || '';
  return t && t === env.ADMIN_TOKEN;
}

const json = (s, b) => new Response(JSON.stringify(b), {
  status: s,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

const unauth = () => json(401, { ok: false, error: 'unauthorized' });
