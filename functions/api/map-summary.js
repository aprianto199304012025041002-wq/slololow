// GET /api/map-summary?region=<nama provinsi>&avg_dl=&avg_ul=&avg_ping=&n=
// Publik (tidak butuh auth) — data agregat anonim, tidak ada nama ISP
// Cache 30 menit per region di CF edge

export async function onRequestGet({ request, env }) {
  const cors = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  };

  const url    = new URL(request.url);
  const region = (url.searchParams.get('region') || '').trim().slice(0, 100);
  if (!region) {
    return new Response(JSON.stringify({ ok: false, error: 'missing_region' }), { status: 400, headers: cors });
  }

  // Cache 30 menit
  const cache    = caches.default;
  const cacheKey = `https://map-summary/${encodeURIComponent(region.toLowerCase())}`;
  const cached   = await cache.match(cacheKey);
  if (cached) {
    const data = await cached.json();
    return new Response(JSON.stringify({ ...data, from_cache: true }), { headers: cors });
  }

  if (!env.GEMINI_API_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'ai_unavailable' }), { status: 503, headers: cors });
  }

  // Data dari query params (sudah diagregasi oleh client dari data provinsi)
  const avgDl   = parseFloat(url.searchParams.get('avg_dl'))   || null;
  const avgUl   = parseFloat(url.searchParams.get('avg_ul'))   || null;
  const avgPing = parseFloat(url.searchParams.get('avg_ping')) || null;
  const n       = parseInt(url.searchParams.get('n'))          || null;

  // Jika tidak ada data, fetch dari Supabase via RPC publik (anon key)
  let dl = avgDl, ul = avgUl, ping = avgPing, samples = n;
  if ((!dl || !ping) && env.SUPABASE_URL && env.SUPABASE_ANON_KEY) {
    try {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/get_map_summary_data`, {
        method: 'POST',
        headers: {
          'apikey': env.SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${env.SUPABASE_ANON_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_region: region, p_since: since }),
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const d = await res.json();
        if (d && d.n > 0) {
          dl      = d.avg_dl;
          ul      = d.avg_ul;
          ping    = d.avg_ping;
          samples = d.n;
        }
      }
    } catch { /* gagal gracefully */ }
  }

  const dataBlock = dl
    ? `- Rata-rata download: ${dl} Mbps\n- Rata-rata upload: ${ul ?? '?'} Mbps\n- Rata-rata ping: ${ping ?? '?'} ms\n- Jumlah sampel (24 jam): ${samples ?? '?'}`
    : '(data tidak tersedia untuk wilayah ini)';

  const prompt = `Kamu adalah analis kualitas internet Indonesia untuk PBS Komdigi.
Buat ringkasan singkat kualitas internet di provinsi ${region} berdasarkan data crowdsource speed test 24 jam terakhir.

Data agregat anonim:
${dataBlock}

Berikan dalam Bahasa Indonesia formal (maks 4 kalimat):
1. Penilaian umum kualitas koneksi di provinsi ini
2. Kelayakan untuk kebutuhan umum (streaming, video call, browsing)
3. Konteks: apakah ini termasuk provinsi dengan koneksi baik/sedang/lemah di Indonesia
4. Satu catatan potensi perbaikan jika relevan

Jangan sebutkan nama ISP. Jadikan informatif untuk pembuat kebijakan.`;

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 250, temperature: 0.3 },
        }),
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!r.ok) { const eb = await r.text().catch(() => ''); throw new Error(`gemini_${r.status}: ${eb.slice(0,200)}`); }
    const data    = await r.json();
    const summary = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
    if (!summary) throw new Error('empty');

    const result = { ok: true, region, summary, meta: { dl, ul, ping, n: samples } };

    // Cache 30 menit
    await cache.put(cacheKey, new Response(JSON.stringify(result), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=1800' },
    }));

    return new Response(JSON.stringify(result), { headers: cors });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e.message }), { status: 502, headers: cors });
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    }
  });
}
