/**
 * GET /api/alert-check
 * Deteksi degradasi ISP otomatis → notifikasi Telegram.
 * Dilindungi X-Alert-Secret header atau ?secret= query param.
 * Dipanggil oleh cron eksternal (mis. cron-job.org) setiap 15–30 menit.
 *
 * Env vars yang dibutuhkan:
 *   SUPABASE_URL, SUPABASE_SERVICE_KEY  (sudah ada)
 *   ALERT_SECRET        — shared secret untuk lindungi endpoint ini dari abuse
 *   TELEGRAM_BOT_TOKEN  — dari @BotFather di Telegram
 *   TELEGRAM_CHAT_ID    — ID chat/channel tujuan (bisa negatif untuk grup/channel)
 *
 * Logika deteksi (di Supabase RPC `check_isp_degradation`):
 *   Window terbaru : 1 jam terakhir (min 2 sampel)
 *   Baseline       : 1–7 jam yang lalu (min 3 sampel)
 *   Trigger alert  : DL turun >30% ATAU ping naik >50%
 *
 * Cooldown: 2 jam per ISP via CF Cache (tidak spam alert ISP yang sama)
 */

import { publicJson }    from '../../_lib/response.js';
import { sbJsonHeaders, sbHeaders } from '../../_lib/supabase.js';
import { reverseGeocode } from '../../_lib/nominatim.js';
import { makeLogger }     from '../../_lib/logger.js';

async function sendTelegram(botToken, chatId, isp) {
  const lines = [
    `🚨 <b>Degradasi ISP Terdeteksi</b>`,
    ``,
    `ISP: <b>${isp.isp_name}</b>`,
  ];

  if (isp.dl_drop_pct > 0) {
    lines.push(
      `📉 Download: <b>${isp.recent_dl} Mbps</b> (baseline: ${isp.baseline_dl} Mbps) ` +
      `→ turun <b>${isp.dl_drop_pct}%</b>`
    );
  }
  if (isp.ping_increase_pct > 0) {
    lines.push(
      `⏱ Ping: <b>${isp.recent_ping} ms</b> (baseline: ${isp.baseline_ping} ms) ` +
      `→ naik <b>${isp.ping_increase_pct}%</b>`
    );
  }

  lines.push(`📊 Sampel: ${isp.recent_n} terbaru / ${isp.baseline_n} baseline`);
  lines.push(``);
  lines.push(`<a href="https://slololow.pages.dev/stats.html">Lihat statistik</a>`);

  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id:                  chatId,
      text:                     lines.join('\n'),
      parse_mode:               'HTML',
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(5000),
  });
}

export async function onRequestGet({ request, env }) {
  // ── Auth ────────────────────────────────────────────────────────────────────
  const url    = new URL(request.url);
  const secret = request.headers.get('X-Alert-Secret') || url.searchParams.get('secret');
  const log    = makeLogger('alert-check');

  if (env.ALERT_SECRET && secret !== env.ALERT_SECRET) {
    return json(401, { ok: false, error: 'unauthorized' });
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
    return json(503, { ok: false, error: 'supabase_not_configured' });
  }

  const cache = caches.default;
  const systemAlerts = [];

  // ── Cek kesehatan sistem ────────────────────────────────────────────────────

  // 1. Zero insert dalam 2 jam terakhir (hanya cek jam kerja 07:00–21:00 WIB = 00:00–14:00 UTC)
  const hourUTC = new Date().getUTCHours();
  if (hourUTC >= 0 && hourUTC <= 14) {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const recentRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/test_samples?select=id&created_at=gte.${twoHoursAgo}&limit=1`,
      { headers: sbHeaders(env.SUPABASE_SERVICE_KEY), signal: AbortSignal.timeout(5000) }
    ).catch(() => null);

    if (recentRes?.ok) {
      const recent = await recentRes.json().catch(() => []);
      if (Array.isArray(recent) && recent.length === 0) {
        const cooldownKey = 'https://alert-cooldown/system:zero_insert';
        if (!await cache.match(cooldownKey)) {
          systemAlerts.push('zero_insert_2h');
          log.warn('zero_insert_2h');
          await telegram(env, '⚠️ <b>Sistem</b>: Tidak ada data masuk dalam 2 jam terakhir (jam kerja). Periksa apakah aplikasi dapat diakses.');
          await cache.put(cooldownKey, new Response('alerted', { headers: { 'Cache-Control': 'max-age=14400' } }));
        }
      }
    }
  }

  // ── ISP degradation check ───────────────────────────────────────────────────
  let degraded;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/check_isp_degradation`, {
      method:  'POST',
      headers: sbJsonHeaders(env.SUPABASE_SERVICE_KEY),
      body:   '{}',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return json(500, { ok: false, error: `supabase_${res.status}`, detail: txt });
    }
    degraded = await res.json();
  } catch (e) {
    return json(500, { ok: false, error: e.message });
  }

  // ── Cooldown + kirim alert ISP ──────────────────────────────────────────────
  const sent    = [];
  const skipped = [];

  if (Array.isArray(degraded)) {
    for (const isp of degraded) {
      const cooldownKey = `https://alert-cooldown/${encodeURIComponent(isp.isp_name)}`;
      if (await cache.match(cooldownKey)) {
        skipped.push(isp.isp_name);
        continue;
      }

      if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
        await sendTelegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID, isp).catch(() => {});
      }

      await cache.put(cooldownKey, new Response('alerted', {
        headers: { 'Cache-Control': 'max-age=7200' },
      }));

      sent.push(isp.isp_name);
    }
  }

  // ── Backfill geo otomatis ───────────────────────────────────────────────────
  const backfillResult = await backfillGeoAuto(env).catch(() => ({ done: 0 }));

  log.info('ok', { isp_alerts: sent.length, system_alerts: systemAlerts, geo_backfilled: backfillResult.done });

  return json(200, {
    ok:               true,
    alerts_sent:      sent.length,
    sent,
    skipped_cooldown: skipped,
    degraded_total:   Array.isArray(degraded) ? degraded.length : 0,
    system_alerts:    systemAlerts,
    geo_backfilled:   backfillResult.done,
  });
}

async function backfillGeoAuto(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { done: 0 };

  const patchHeaders = { ...sbJsonHeaders(env.SUPABASE_SERVICE_KEY), 'Prefer': 'return=minimal' };
  const selectUrl = `${env.SUPABASE_URL}/rest/v1/test_samples`
    + `?select=id,latitude,longitude`
    + `&location_source=eq.gps&latitude=not.is.null&longitude=not.is.null`
    + `&or=(kecamatan.is.null,kelurahan.is.null,kabupaten.is.null,display_address.is.null)`
    + `&limit=5`;

  const listRes = await fetch(selectUrl, {
    headers: sbHeaders(env.SUPABASE_SERVICE_KEY),
    signal: AbortSignal.timeout(5000),
  });
  if (!listRes.ok) return { done: 0 };
  const rows = await listRes.json();
  if (!Array.isArray(rows) || !rows.length) return { done: 0 };

  let done = 0;
  for (const row of rows) {
    try {
      const geo = await reverseGeocode(row.latitude, row.longitude);
      if (!geo.kelurahan && !geo.kecamatan && !geo.kabupaten) continue;

      const patch = {};
      if (geo.kelurahan)      patch.kelurahan       = geo.kelurahan;
      if (geo.kecamatan)      patch.kecamatan       = geo.kecamatan;
      if (geo.kabupaten)      patch.kabupaten       = geo.kabupaten;
      if (geo.displayAddress) patch.display_address = geo.displayAddress;

      await fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?id=eq.${row.id}`, {
        method: 'PATCH', headers: patchHeaders, body: JSON.stringify(patch), signal: AbortSignal.timeout(5000),
      });
      done++;
    } catch { /* continue */ }
    await new Promise(r => setTimeout(r, 1100));
  }
  return { done };
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' },
  });
}

async function telegram(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: 'HTML', disable_web_page_preview: true }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}
