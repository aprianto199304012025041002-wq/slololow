/**
 * GET /api/keepalive — Supabase free tier anti-pause ping
 * Juga: verifikasi data retention (> 30 hari) dan DB size alert (> 400 MB).
 * Protected by X-Alert-Secret header or ?secret= param.
 * Call every 3 days via cron-job.org.
 */

import { sbHeaders } from '../../_lib/supabase.js';
import { makeLogger } from '../../_lib/logger.js';

const SEC = {
  'Content-Type': 'application/json',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const secret = request.headers.get('X-Alert-Secret') || url.searchParams.get('secret') || '';
  const log = makeLogger('keepalive');

  if (env.ALERT_SECRET && secret !== env.ALERT_SECRET) {
    return new Response(JSON.stringify({ ok: false, error: 'unauthorized' }), { status: 401, headers: SEC });
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'not_configured' }), { status: 503, headers: SEC });
  }

  const h = sbHeaders(env.SUPABASE_SERVICE_KEY);
  const t0 = Date.now();
  const warnings = [];

  try {
    // 1. Anti-pause ping
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/test_samples?select=id&limit=1&order=created_at.desc`,
      { headers: h, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) throw new Error(`supabase_${res.status}`);
    await res.json();

    // 2. Data retention: hitung baris > 31 hari yang belum terhapus
    const retentionRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/test_samples?select=id&created_at=lt.${daysAgoISO(31)}&limit=1`,
      { headers: h, signal: AbortSignal.timeout(8000) }
    ).catch(() => null);

    if (retentionRes?.ok) {
      const stale = await retentionRes.json();
      if (Array.isArray(stale) && stale.length > 0) {
        warnings.push('retention_overdue');
        log.warn('retention_overdue');
        await sendTelegram(env, '⚠️ <b>Data Retention</b>: Ada baris di test_samples yang lebih dari 30 hari belum terhapus. Periksa pg_cron job.');
      }
    }

    // 3. DB size: alert jika > 400 MB (mendekati free tier limit 500 MB)
    const sizeRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/rpc/get_db_size_mb`,
      { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5000) }
    ).catch(() => null);

    let sizeMb = null;
    if (sizeRes?.ok) {
      const sizeData = await sizeRes.json().catch(() => null);
      sizeMb = typeof sizeData === 'number' ? sizeData : null;
      if (sizeMb !== null && sizeMb > 400) {
        warnings.push('db_size_critical');
        log.warn('db_size_critical', { size_mb: sizeMb });
        await sendTelegram(env, `⚠️ <b>Supabase DB</b>: Ukuran database <b>${sizeMb.toFixed(0)} MB</b> — mendekati limit 500 MB free tier. Segera prune data lama.`);
      } else if (sizeMb !== null && sizeMb > 350) {
        warnings.push('db_size_warning');
        log.warn('db_size_warning', { size_mb: sizeMb });
      }
    }

    log.info('ok', { latency_ms: Date.now() - t0, size_mb: sizeMb, warnings });
    return new Response(JSON.stringify({
      ok: true,
      latency_ms: Date.now() - t0,
      message: 'Supabase alive',
      ts: new Date().toISOString(),
      db_size_mb: sizeMb,
      warnings,
    }), { headers: SEC });

  } catch (err) {
    log.error('keepalive_fail', { reason: err.message });
    return new Response(JSON.stringify({
      ok: false,
      error: err.message,
      latency_ms: Date.now() - t0,
    }), { status: 500, headers: SEC });
  }
}

function daysAgoISO(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

async function sendTelegram(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: 'HTML', disable_web_page_preview: true }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}
