/**
 * /api/stats-national — Edge-cached (10 min) national ISP leaderboard (7 days)
 * Reads from Supabase view: public_isp_national
 * Zero npm dependencies
 */

import { SEC_HEADERS, publicJson } from '../../_lib/response.js';
import { sbHeaders }              from '../../_lib/supabase.js';

export async function onRequest(context) {
  const { env } = context;

  const cache    = await caches.open('isp-stats');
  const cacheKey = new Request('https://cache/isp-stats-national-7d');
  const hit      = await cache.match(cacheKey);
  if (hit) {
    return new Response(hit.body, {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600', 'X-Cache': 'HIT', ...SEC_HEADERS },
    });
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY)
    return publicJson(200, []);

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/public_isp_national?select=*&limit=50`,
      { headers: sbHeaders(env.SUPABASE_ANON_KEY), signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) throw new Error(`supabase_${res.status}`);
    const body = JSON.stringify(await res.json());
    context.waitUntil(
      cache.put(cacheKey, new Response(body, {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=600' },
      }))
    );
    return new Response(body, {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600', 'X-Cache': 'MISS', ...SEC_HEADERS },
    });
  } catch (err) {
    console.error('Stats national error:', err.message);
    return publicJson(200, []);
  }
}
