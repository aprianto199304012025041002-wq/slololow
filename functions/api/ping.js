/**
 * GET /api/ping
 * - Returns CF edge metadata (all available geo fields)
 * - On ?idle=1: generates a signed HMAC nonce token for the analyze endpoint
 */
import { SEC_HEADERS } from '../../_lib/response.js';

export async function onRequestGet({ request, env }) {
  const cfRay = request.headers.get("CF-Ray") || "";
  const coloFromRay = cfRay.includes("-") ? cfRay.split("-").pop() : null;
  const cf = request.cf || {};
  const url = new URL(request.url);
  const isIdle = url.searchParams.get('idle') === '1';

  const geo = {
    asn:         cf.asn            ?? null,
    isp_name:    cf.asOrganization ?? null,
    city:        cf.city           ?? null,
    region:      cf.region         ?? null,
    region_code: cf.regionCode     ?? null,
    country:     cf.country        ?? null,
    postal_code: cf.postalCode     ?? null,
    latitude:    cf.latitude       != null ? parseFloat(cf.latitude)  : null,
    longitude:   cf.longitude      != null ? parseFloat(cf.longitude) : null,
    timezone:    cf.timezone       ?? null,
    is_eu:       cf.isEUCountry    ?? false,
    http_protocol: cf.httpProtocol ?? null,
    colo:        cf.colo || coloFromRay || null,
  };

  let token = null;
  if (isIdle && env.HMAC_SECRET) {
    const nonce = crypto.randomUUID();
    const timestamp = Date.now();
    const msg = `${nonce}:${timestamp}`;
    const key = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(env.HMAC_SECRET),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
    );
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
    const sigHex = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2,'0')).join('');
    token = `${nonce}:${timestamp}:${sigHex}`;
  }

  return new Response(JSON.stringify({ ok: true, token, ...geo, ts: Date.now() }), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      ...SEC_HEADERS,
    }
  });
}
