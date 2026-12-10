// /api/chat — AI follow-up tanya jawab setelah hasil tes
// POST { sample_id, question, context, lang }
// context: { dl, ul, ping, isp, city, score, diagnosis }
// Tidak menyimpan percakapan — stateless per request

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get('Origin') || '';
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/json',
  };

  if (!env.GEMINI_API_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'ai_unavailable' }), { status: 503, headers: cors });
  }

  let body;
  try { body = await request.json(); } catch { return new Response(JSON.stringify({ ok: false, error: 'bad_json' }), { status: 400, headers: cors }); }

  const question = (body.question || '').trim().slice(0, 500);
  if (!question) return new Response(JSON.stringify({ ok: false, error: 'empty_question' }), { status: 400, headers: cors });

  const lang = body.lang === 'en' ? 'en' : 'id';
  const ctx  = body.context || {};

  // Rate limit: max 5 chat per sample_id per session (trust client untuk ini karena server stateless)

  const ctxBlock = lang === 'en'
    ? `Connection test results:
- Download: ${ctx.dl ?? '?'} Mbps
- Upload: ${ctx.ul ?? '?'} Mbps
- Ping: ${ctx.ping ?? '?'} ms
- ISP: ${ctx.isp ?? 'Unknown'}
- Location: ${ctx.city ?? 'Unknown'}
- Quality score: ${ctx.score ?? '?'}/100
- AI diagnosis: ${ctx.diagnosis ?? '(not available)'}

User question: ${question}`
    : `Hasil tes koneksi:
- Download: ${ctx.dl ?? '?'} Mbps
- Upload: ${ctx.ul ?? '?'} Mbps
- Ping: ${ctx.ping ?? '?'} ms
- ISP: ${ctx.isp ?? 'Unknown'}
- Lokasi: ${ctx.city ?? 'Unknown'}
- Skor kualitas: ${ctx.score ?? '?'}/100
- Diagnosis AI: ${ctx.diagnosis ?? '(tidak tersedia)'}

Pertanyaan pengguna: ${question}`;

  const systemPrompt = lang === 'en'
    ? 'You are a helpful network quality assistant. Answer the user\'s question about their internet connection test results concisely (max 3 sentences). Be specific to their data. Do not repeat the full metrics in your answer.'
    : 'Kamu adalah asisten kualitas jaringan internet yang membantu. Jawab pertanyaan pengguna tentang hasil tes internet mereka secara ringkas (maks 3 kalimat). Jadikan jawaban spesifik terhadap data mereka. Jangan ulangi semua metrik di jawaban.';

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            { role: 'user',  parts: [{ text: systemPrompt }] },
            { role: 'model', parts: [{ text: lang === 'en' ? 'Understood. I will answer concisely based on their test data.' : 'Baik, saya akan menjawab ringkas berdasarkan data tes mereka.' }] },
            { role: 'user',  parts: [{ text: ctxBlock }] },
          ],
          generationConfig: { maxOutputTokens: 256, temperature: 0.4 },
        }),
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!r.ok) { const eb = await r.text().catch(() => ''); throw new Error(`gemini_${r.status}: ${eb.slice(0,100)}`); }
    const data = await r.json();
    const answer = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
    if (!answer) throw new Error('empty_response');
    return new Response(JSON.stringify({ ok: true, answer }), { headers: cors });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e.message }), { status: 502, headers: cors });
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
  });
}
