/**
 * /api/ping — Edge RTT probe + Cloudflare metadata + HMAC Nonce issuer
 * Zero npm dependencies — native CF Workers runtime only
 */

export async function onRequest(context) {
  const { request, env } = context;

  // Security headers on all responses
  const secHeaders = {
    'Cache-Control':             'no-store',
    'X-Content-Type-Options':    'nosniff',
    'X-Frame-Options':           'DENY',
    'Referrer-Policy':           'strict-origin-when-cross-origin',
  };

  // ── Extract Cloudflare edge metadata ───────────────────────────────────────
  const cf  = request.cf || {};
  const meta = {
    asn:           cf.asn           || null,
    isp_name:      cf.asOrganization || null,
    city:          cf.city          || null,
    region:        cf.region        || null,
    country:       cf.country       || null,
    http_protocol: cf.httpProtocol  || null,
    colo:          cf.colo          || null,
  };

  // ── Generate HMAC nonce ────────────────────────────────────────────────────
  // Only issue nonce on non-loaded probes (idle=1 param)
  const url   = new URL(request.url);
  let nonce   = null;
  let token   = null;

  if (url.searchParams.get('idle') === '1' && env.HMAC_SECRET_KEY) {
    nonce = crypto.randomUUID();
    const timestamp = Date.now();
    const message   = `${nonce}:${timestamp}`;
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(env.HMAC_SECRET_KEY),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
    const sigHex = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
    token = `${nonce}:${timestamp}:${sigHex}`;
  }

  const t1 = Date.now();

  return new Response(JSON.stringify({
    ok:             true,
    server_time_ms: 1,          // RTT is measured client-side
    t:              t1,
    nonce,
    token,
    ...meta,
  }), {
    headers: {
      'Content-Type':  'application/json',
      'X-RTT-MS':      '1',
      ...secHeaders,
    }
  });
}
