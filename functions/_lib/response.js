/**
 * Shared response helpers for public API endpoints.
 * Imported by stats.js, stats-national.js, stats-trend.js, public/isp.js, result.js.
 */

export const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options':        'DENY',
  'Referrer-Policy':        'strict-origin-when-cross-origin',
};

export function publicJson(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...SEC_HEADERS,
      ...extraHeaders,
    },
  });
}
