/**
 * Shared admin authentication helpers.
 * Imported by admin/stats.js, admin/samples.js, admin/wilayah.js, admin/degradation.js.
 */

import { makeLogger } from './logger.js';

const log = makeLogger('admin-auth');

export function checkToken(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const url   = new URL(request.url);
  const token = request.headers.get('X-Admin-Token') || url.searchParams.get('token');
  return token === env.ADMIN_TOKEN;
}

export const unauth = (request) => {
  log.warn('unauthorized', { path: new URL(request?.url || 'https://x/').pathname });
  return adminJson(401, { ok: false, error: 'unauthorized' });
};

/**
 * Catat akses admin ke CF Workers Logs (non-blocking, tidak butuh DB).
 * Token tidak di-log — hanya path dan status respons.
 */
export function logAdminAccess(request, status) {
  const url = new URL(request?.url || 'https://x/');
  log.info('access', {
    path:   url.pathname,
    status,
    ray:    request?.headers?.get('CF-Ray') || '',
  });
}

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
