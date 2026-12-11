/**
 * Shared admin authentication helpers.
 * Imported by admin/stats.js, admin/samples.js, admin/wilayah.js, admin/degradation.js.
 */

export function checkToken(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const url   = new URL(request.url);
  const token = request.headers.get('X-Admin-Token') || url.searchParams.get('token');
  return token === env.ADMIN_TOKEN;
}

export const unauth = () => adminJson(401, { ok: false, error: 'unauthorized' });

export function adminJson(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type':           'application/json',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control':          'no-store',
    },
  });
}
