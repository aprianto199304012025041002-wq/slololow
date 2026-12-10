/**
 * GET /api/admin/report?period=7d&region=Yogyakarta
 * Generate narasi eksekutif kualitas internet dari Gemini
 * Auth: Authorization: Bearer <ADMIN_TOKEN>
 */

export async function onRequestGet({ request, env }) {
  // Auth
  const auth = request.headers.get('Authorization') || '';
  if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`)
    return json(401, { error: 'unauthorized' });

  const url    = new URL(request.url);
  const period = url.searchParams.get('period') || '7d';
  const region = url.searchParams.get('region') || null;

  const days = period === '30d' ? 30 : period === '24h' ? 1 : 7;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY)
    return json(500, { error: 'supabase_not_configured' });
  if (!env.GEMINI_API_KEY)
    return json(500, { error: 'gemini_not_configured' });

  try {
    // Ambil agregat per ISP
    const headers = {
      'apikey': env.SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
    };
    const regionFilter = region ? `&region=eq.${encodeURIComponent(region)}` : '';
    const r = await fetch(
      `${env.SUPABASE_URL}/rest/v1/test_samples?select=isp_name,region,download_mbps,upload_mbps,idle_ping_ms,bufferbloat_grade,is_valid_sample&created_at=gte.${since}&is_valid_sample=eq.true${regionFilter}&limit=2000`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    if (!r.ok) return json(502, { error: 'supabase_error' });

    const rows = await r.json();
    if (rows.length < 5) return json(200, { report: null, reason: 'insufficient_data', n: rows.length });

    // Agregat per ISP
    const ispMap = {};
    for (const row of rows) {
      const k = row.isp_name || 'Unknown';
      if (!ispMap[k]) ispMap[k] = { dl: [], ul: [], ping: [], bloat: {} };
      ispMap[k].dl.push(parseFloat(row.download_mbps) || 0);
      ispMap[k].ul.push(parseFloat(row.upload_mbps)   || 0);
      ispMap[k].ping.push(parseFloat(row.idle_ping_ms) || 0);
      const g = row.bufferbloat_grade || 'N/A';
      ispMap[k].bloat[g] = (ispMap[k].bloat[g] || 0) + 1;
    }

    const avg = arr => arr.length ? (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1) : '—';
    const ispSummary = Object.entries(ispMap)
      .sort((a, b) => b[1].dl.length - a[1].dl.length)
      .slice(0, 8)
      .map(([isp, d]) => {
        const topBloat = Object.entries(d.bloat).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
        return `- ${isp}: ${d.dl.length} sampel, avg DL ${avg(d.dl)} Mbps, avg ping ${avg(d.ping)} ms, bufferbloat dominan: Grade ${topBloat}`;
      }).join('\n');

    // Agregat per region
    const regMap = {};
    for (const row of rows) {
      const k = row.region || 'Unknown';
      if (!regMap[k]) regMap[k] = { dl: [] };
      regMap[k].dl.push(parseFloat(row.download_mbps) || 0);
    }
    const regSummary = Object.entries(regMap)
      .sort((a, b) => b[1].dl.length - a[1].dl.length)
      .slice(0, 10)
      .map(([reg, d]) => `- ${reg}: ${d.dl.length} sampel, avg DL ${avg(d.dl)} Mbps`)
      .join('\n');

    const totalAvgDl   = avg(rows.map(r => parseFloat(r.download_mbps) || 0));
    const totalAvgPing = avg(rows.map(r => parseFloat(r.idle_ping_ms)  || 0));
    const periodLabel  = period === '24h' ? '24 jam terakhir' : period === '30d' ? '30 hari terakhir' : '7 hari terakhir';
    const regionLabel  = region || 'Nasional';

    const prompt = `Kamu adalah analis kualitas internet untuk PBS Komdigi. Buat laporan eksekutif singkat dalam Bahasa Indonesia berdasarkan data berikut.

Periode: ${periodLabel}
Cakupan: ${regionLabel}
Total sampel valid: ${rows.length}
Rata-rata download nasional: ${totalAvgDl} Mbps
Rata-rata ping nasional: ${totalAvgPing} ms

Performa per ISP:
${ispSummary}

Performa per Provinsi:
${regSummary}

Tulis laporan eksekutif dalam format berikut:
1. Ringkasan umum kualitas internet (2-3 kalimat)
2. ISP dengan performa terbaik dan terburuk (dengan angka konkret)
3. Provinsi yang perlu perhatian (download di bawah rata-rata nasional)
4. Rekomendasi kebijakan singkat (1-2 poin)

Gunakan bahasa formal, padat, dan berbasis data. Maksimum 250 kata.`;

    const GEMINI_URL = `https://generativelanguage.googleapis.com/v1/models/gemini-3.8-flash:generateContent?key=${env.GEMINI_API_KEY}`;
    const GEMINI_BODY = JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 600 },
    });
    let geminiRes = await fetch(GEMINI_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: GEMINI_BODY, signal: AbortSignal.timeout(12000),
    });
    // Retry sekali jika 503 (overload sementara)
    if (geminiRes.status === 503) {
      await new Promise(r => setTimeout(r, 2500));
      geminiRes = await fetch(GEMINI_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: GEMINI_BODY, signal: AbortSignal.timeout(12000),
      });
    }
    if (!geminiRes.ok) {
      const errBody = await geminiRes.text().catch(() => "");
      return json(502, { error: `gemini_${geminiRes.status}`, detail: errBody.slice(0, 300) });
    }

    const gd     = await geminiRes.json();
    const report = gd.candidates?.[0]?.content?.parts?.[0]?.text || null;

    return json(200, {
      ok: true,
      report,
      meta: { period, region: regionLabel, n: rows.length, avg_dl: totalAvgDl, avg_ping: totalAvgPing },
    });
  } catch (e) {
    return json(500, { error: String(e.message) });
  }
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
