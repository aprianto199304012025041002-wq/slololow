/**
 * /api/download — Adaptive streaming payload generator
 * Hard cap: 25 MB max · 4s server-side stream budget
 * Zero npm dependencies
 */

import { SEC_HEADERS } from '../../_lib/response.js';

export async function onRequest({ request }) {
  const url   = new URL(request.url);
  const bytes = Math.min(parseInt(url.searchParams.get('bytes') || '5000000'), 25_000_000);

  let sent = 0;
  const CHUNK = 65_536;
  const start = Date.now();

  const stream = new ReadableStream({
    pull(controller) {
      if (sent >= bytes || Date.now() - start > 4000) {
        controller.close();
        return;
      }
      const remaining = bytes - sent;
      const size      = Math.min(CHUNK, remaining);
      const chunk = new Uint8Array(size);
      for (let i = 0; i < size; i += 4) {
        const r = Math.imul(0x9e3779b9, i + sent + 1) >>> 0;
        chunk[i]     = r & 0xff;
        chunk[i + 1] = (r >> 8)  & 0xff;
        chunk[i + 2] = (r >> 16) & 0xff;
        chunk[i + 3] = (r >> 24) & 0xff;
      }
      controller.enqueue(chunk);
      sent += size;
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type':   'application/octet-stream',
      'Content-Length': String(bytes),
      'Cache-Control':  'no-store',
      ...SEC_HEADERS,
    }
  });
}
