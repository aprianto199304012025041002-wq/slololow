/**
 * /api/upload — Streaming upload sinkhole with byte verification
 * Hard cap: 2 MB per request
 * Zero npm dependencies
 */

export async function onRequest(context) {
  const { request } = context;

  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const MAX_BYTES = 2_000_000;
  let received    = 0;

  try {
    const reader = request.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_BYTES) {
        reader.cancel();
        break;
      }
    }
  } catch {
    // Client may abort mid-stream — that's fine
  }

  return new Response(JSON.stringify({ ok: true, received }), {
    headers: {
      'Content-Type':           'application/json',
      'Cache-Control':          'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options':        'DENY',
    }
  });
}
