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

async function generateDegradationNarrative(isp, geminiApiKey) {
  if (!geminiApiKey) return null;
  const prompt = `Kamu adalah analis jaringan internet PBS Komdigi Indonesia.
Terdeteksi degradasi performa ISP berdasarkan data crowdsource speed test:

ISP: ${isp.isp_name}
${isp.dl_drop_pct > 0 ? `- Download turun ${isp.dl_drop_pct}%: dari ${isp.baseline_dl} Mbps → ${isp.recent_dl} Mbps` : ''}
${isp.ping_increase_pct > 0 ? `- Ping naik ${isp.ping_increase_pct}%: dari ${isp.baseline_ping} ms → ${isp.recent_ping} ms` : ''}
- Sampel terbaru: ${isp.recent_n}, baseline: ${isp.baseline_n}
- Window terbaru: 1 jam terakhir vs baseline 1–7 jam sebelumnya

Berikan dalam Bahasa Indonesia formal (maks 3 kalimat):
1. Analisis penyebab paling mungkin (gangguan jaringan, maintenance, lonjakan trafik, dll)
2. Potensi dampak ke pengguna
3. Satu rekomendasi aksi tim teknis ISP/PBS

Jawab langsung tanpa heading.`;

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${geminiApiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 200, temperature: 0.3 },
        }),
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!r.ok) return null;
    const data = await r.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  } catch { return null; }
}

async function sendTelegram(botToken, chatId, isp, narrative) {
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

  if (narrative) {
    lines.push(``);
    lines.push(`🤖 <b>Analisis AI:</b>`);
    lines.push(narrative);
  }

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
  if (env.ALERT_SECRET && secret !== env.ALERT_SECRET) {
    return json(401, { ok: false, error: 'unauthorized' });
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
    return json(503, { ok: false, error: 'supabase_not_configured' });
  }

  // ── Panggil Supabase RPC ────────────────────────────────────────────────────
  let degraded;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/check_isp_degradation`, {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'apikey':        env.SUPABASE_SERVICE_KEY,
        'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
      },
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

  if (!Array.isArray(degraded) || !degraded.length) {
    return json(200, { ok: true, alerts_sent: 0, message: 'No degradation detected' });
  }

  // ── Cooldown + kirim alert ──────────────────────────────────────────────────
  const cache   = caches.default;
  const sent    = [];
  const skipped = [];

  for (const isp of degraded) {
    const cooldownKey = `https://alert-cooldown/${encodeURIComponent(isp.isp_name)}`;
    if (await cache.match(cooldownKey)) {
      skipped.push(isp.isp_name);
      continue;
    }

    if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
      const narrative = await generateDegradationNarrative(isp, env.GEMINI_API_KEY);
      await sendTelegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID, isp, narrative).catch(() => {});
    }

    // Cooldown 2 jam — jangan re-alert ISP yang sama terlalu cepat
    await cache.put(cooldownKey, new Response('alerted', {
      headers: { 'Cache-Control': 'max-age=7200' },
    }));

    sent.push(isp.isp_name);
  }

  // ── Backfill geo otomatis (5 baris per run, 1.1s delay Nominatim) ───────────
  const backfillResult = await backfillGeoAuto(env).catch(() => ({ done: 0 }));

  return json(200, {
    ok:              true,
    alerts_sent:     sent.length,
    sent,
    skipped_cooldown: skipped,
    degraded_total:  degraded.length,
    geo_backfilled:  backfillResult.done,
  });
}

async function backfillGeoAuto(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { done: 0 };

  const sbHeaders = {
    'Content-Type':  'application/json',
    'apikey':        env.SUPABASE_SERVICE_KEY,
    'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
    'Prefer':        'return=minimal',
  };

  const selectUrl = `${env.SUPABASE_URL}/rest/v1/test_samples`
    + `?select=id,latitude,longitude`
    + `&location_source=eq.gps`
    + `&latitude=not.is.null`
    + `&longitude=not.is.null`
    + `&or=(kecamatan.is.null,kelurahan.is.null,kabupaten.is.null,display_address.is.null)`
    + `&limit=5`;

  const listRes = await fetch(selectUrl, {
    headers: { ...sbHeaders, 'Prefer': 'return=representation' },
    signal: AbortSignal.timeout(5000),
  });
  if (!listRes.ok) return { done: 0 };
  const rows = await listRes.json();
  if (!Array.isArray(rows) || !rows.length) return { done: 0 };

  let done = 0;
  const nomHeaders = { 'User-Agent': 'SlololoW/3.1 (PBS-Komdigi speed test; github.com/slololow)' };

  for (const row of rows) {
    try {
      const lat = row.latitude, lon = row.longitude;
      const base = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=id&addressdetails=1`;
      const [r16, r8] = await Promise.all([
        fetch(`${base}&zoom=16`, { headers: nomHeaders, signal: AbortSignal.timeout(5000) }),
        fetch(`${base}&zoom=8`,  { headers: nomHeaders, signal: AbortSignal.timeout(5000) }),
      ]);
      const d16 = r16.ok ? await r16.json() : {};
      const d8  = r8.ok  ? await r8.json()  : {};
      const a16 = d16.address || {};
      const a8  = d8.address  || {};

      const kelurahan   = a16.village || a16.suburb || a16.quarter || a16.neighbourhood || a16.hamlet || null;
      const kecamatan   = a16.city_district || a16.municipality || a16.town || a16.district || a16.subdistrict || null;
      const rawKab      = d8.name || a8.county || a8.regency || a8.city || a8.state_district || null;
      const kabupaten   = rawKab ? rawKab.replace(/^(Kabupaten |Kota )\s*/i, '').trim() || rawKab : (a16.county || a16.city || null);
      const displayAddr = d16.display_name || d8.display_name || null;

      if (!kelurahan && !kecamatan && !kabupaten) continue;

      const patch = {};
      if (kelurahan)   patch.kelurahan       = kelurahan;
      if (kecamatan)   patch.kecamatan       = kecamatan;
      if (kabupaten)   patch.kabupaten       = kabupaten;
      if (displayAddr) patch.display_address = displayAddr;

      await fetch(`${env.SUPABASE_URL}/rest/v1/test_samples?id=eq.${row.id}`, {
        method:  'PATCH',
        headers: sbHeaders,
        body:    JSON.stringify(patch),
        signal:  AbortSignal.timeout(5000),
      });

      done++;
    } catch { /* lanjut ke baris berikutnya */ }

    await new Promise(r => setTimeout(r, 1100));
  }

  return { done };
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type':           'application/json',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
