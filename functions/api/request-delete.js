/**
 * POST /api/request-delete
 * Hak hapus data pribadi sesuai UU PDP Indonesia pasal 33.
 *
 * Body JSON: { id: "UUID" }
 *
 * Verifikasi kepemilikan: bandingkan ip_daily_hash dari request
 * dengan yang tersimpan di DB — tanpa expose IP plain text.
 *
 * Jika match: soft delete — null-kan field PII, set deleted_at.
 * Row tetap ada untuk statistik agregat (download_mbps dll tetap).
 */

import { sbHeaders, sbJsonHeaders } from '../../_lib/supabase.js';
import { makeLogger }               from '../../_lib/logger.js';
import { SEC_HEADERS }              from '../../_lib/response.js';

const CORS = { ...SEC_HEADERS, 'Access-Control-Allow-Origin': '*' };

async function hashIP(ip, hmacKey) {
  const date = new Date().toISOString().slice(0, 10);
  const data = new TextEncoder().encode(`${ip}:${hmacKey}:${date}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

export async function onRequestPost({ request, env }) {
  const log = makeLogger('request-delete', request.headers.get('CF-Ray') || '');

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return res(503, { ok: false, error: 'not_configured' });

  let body;
  try { body = await request.json(); }
  catch { return res(400, { ok: false, error: 'bad_json' }); }

  const id = body?.id || '';
  if (!id || !/^[0-9a-f-]{36}$/i.test(id))
    return res(400, { ok: false, error: 'invalid_id' });

  // Ambil baris — hanya field yang perlu untuk verifikasi
  const selectRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/test_samples?id=eq.${id}&select=id,ip_daily_hash,deleted_at`,
    { headers: sbHeaders(env.SUPABASE_SERVICE_KEY), signal: AbortSignal.timeout(5000) }
  ).catch(() => null);

  if (!selectRes?.ok) return res(502, { ok: false, error: 'db_error' });

  const rows = await selectRes.json().catch(() => []);
  if (!Array.isArray(rows) || rows.length === 0)
    return res(404, { ok: false, error: 'not_found' });

  const row = rows[0];

  if (row.deleted_at)
    return res(410, { ok: false, error: 'already_deleted' });

  // Verifikasi kepemilikan — hash IP request harus cocok dengan yang di DB
  const clientIP = request.headers.get('CF-Connecting-IP');
  if (clientIP && env.HMAC_SECRET && row.ip_daily_hash) {
    const reqHash = await hashIP(clientIP, env.HMAC_SECRET);
    if (reqHash !== row.ip_daily_hash) {
      log.warn('delete_ownership_fail', { id });
      return res(403, { ok: false, error: 'ownership_mismatch',
        message: 'IP yang digunakan tidak cocok dengan IP saat tes dijalankan.' });
    }
  }

  // Soft delete — null-kan semua field PII, pertahankan metrik untuk statistik
  const patch = {
    deleted_at:   new Date().toISOString(),
    ip_encrypted: null,
    ip_daily_hash: null,
    latitude:     null,
    longitude:    null,
    gps_accuracy_m: null,
    display_address: null,
  };

  const patchRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/test_samples?id=eq.${id}`,
    {
      method: 'PATCH',
      headers: { ...sbJsonHeaders(env.SUPABASE_SERVICE_KEY), 'Prefer': 'return=minimal' },
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(5000),
    }
  ).catch(() => null);

  if (!patchRes?.ok) return res(502, { ok: false, error: 'delete_failed' });

  log.info('deleted', { id });
  return res(200, {
    ok: true,
    message: 'Data pribadi kamu telah dihapus. Hasil pengukuran (kecepatan, ping) tetap digunakan secara anonim untuk statistik wilayah.',
  });
}

export async function onRequestOptions() {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

function res(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}
