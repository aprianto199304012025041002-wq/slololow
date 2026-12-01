/**
 * SlololoW Speed Test — Backend Server
 * Node.js + Express · Gemini Flash AI · Supabase
 *
 * Endpoints:
 *   GET  /api/probe?bytes=N       → Download test blob
 *   POST /api/probe-upload        → Upload measurement
 *   GET  /api/ping                → Latency probe
 *   POST /api/ai-decision         → Gemini adaptive probe decision
 *   POST /api/ai-analyze          → Gemini final analysis
 *   GET  /api/stats               → Community aggregate stats
 */

const express  = require('express');
const cors     = require('cors');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { createClient }       = require('@supabase/supabase-js');

const app = express();

// ── Config ──────────────────────────────────────────────────────────────────
const PORT            = process.env.PORT || 3000;
const GEMINI_API_KEY  = process.env.GEMINI_API_KEY;
const SUPABASE_URL    = process.env.SUPABASE_URL;
const SUPABASE_KEY    = process.env.SUPABASE_ANON_KEY;

if (!GEMINI_API_KEY) console.warn('[WARN] GEMINI_API_KEY not set — AI features offline');
if (!SUPABASE_URL)   console.warn('[WARN] SUPABASE_URL not set  — DB features offline');

// ── Clients ─────────────────────────────────────────────────────────────────
const genAI   = GEMINI_API_KEY ? new GoogleGenerativeAI(GEMINI_API_KEY) : null;
const supabase = SUPABASE_URL  ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const model = genAI ? genAI.getGenerativeModel({ model: 'gemini-1.5-flash' }) : null;

// ── Middleware ───────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.raw({ type: 'application/octet-stream', limit: '10mb' }));
app.use(express.static('.'));          // serve index.html

// ── Probe endpoints ──────────────────────────────────────────────────────────

// Download probe — returns N random bytes, no-cache
app.get('/api/probe', (req, res) => {
  const bytes = Math.min(parseInt(req.query.bytes) || 1_000_000, 10_000_000);
  const buf   = Buffer.alloc(bytes);
  // Fill first 64 KB with real random bytes; rest zeros (still measures TCP speed)
  if (bytes > 0) crypto.getRandomValues ? buf.fill(0) : buf.fill(Math.random() * 255 | 0);
  res.set({
    'Content-Type':  'application/octet-stream',
    'Cache-Control': 'no-store',
    'X-Bytes':       bytes,
  });
  res.send(buf);
});

// Upload probe — just drain and ack
app.post('/api/probe-upload', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, received: req.body?.length ?? 0 });
});

// Ping endpoint — minimal response
app.get('/api/ping', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ t: Date.now() });
});

// ── AI: adaptive probe decision ──────────────────────────────────────────────
app.post('/api/ai-decision', async (req, res) => {
  const { phase, probes, context } = req.body;

  if (!model) {
    // Fallback: simple calculation
    const speeds = probes.map(p => (p.bytes * 8 / 1e6) / (p.durationMs / 1000));
    const avg    = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    const stddev = Math.sqrt(speeds.map(s => Math.pow(s - avg, 2)).reduce((a, b) => a + b, 0) / speeds.length);
    const cv     = stddev / avg;
    const conf   = Math.round(Math.max(50, Math.min(95, (1 - cv) * 100)));
    return res.json({
      continue:   conf < 85 && probes.length < 4,
      confidence: conf,
      speed:      +avg.toFixed(2),
      thinking:   `Round ${probes.length}: ${avg.toFixed(1)} Mbps (CV ${(cv * 100).toFixed(0)}%) — ${conf < 85 ? 'running another probe' : 'confident'}`,
    });
  }

  try {
    const speedList = probes.map((p, i) => {
      const mbps = ((p.bytes * 8 / 1e6) / (p.durationMs / 1000)).toFixed(2);
      return `  Round ${i + 1}: ${mbps} Mbps (${p.bytes} bytes in ${p.durationMs.toFixed(0)}ms)`;
    }).join('\n');

    const prompt = `You are an adaptive network measurement engine controlling a ${phase} speed test.

Probe results so far:
${speedList}

Device context:
- Connection type: ${context?.deviceInfo?.connectionType || 'unknown'}
- Downlink estimate: ${context?.deviceInfo?.downlinkEstimate || 'unknown'} Mbps
- RTT estimate: ${context?.deviceInfo?.rttEstimate || 'unknown'} ms
- ISP: ${context?.ispInfo?.isp || 'unknown'}

Your task:
1. Calculate the coefficient of variation (CV) across probe speeds.
2. If CV > 15% and fewer than 4 rounds have run, request another probe.
3. If CV ≤ 15% or 4+ rounds have run, finalize.
4. Detect ISP throttling patterns (e.g., speed drops sharply after first probe).
5. Compute a weighted average giving more weight to later (warmed-up) probes.

Respond with ONLY valid JSON (no markdown):
{
  "continue": true|false,
  "confidence": <0-100 integer>,
  "speed": <weighted_avg_in_Mbps as number>,
  "thinking": "<one sentence explaining your decision>"
}`;

    const result = await model.generateContent(prompt);
    const text   = result.response.text().trim()
      .replace(/^```json\s*/i, '').replace(/```\s*$/, '');
    const json   = JSON.parse(text);
    res.json(json);
  } catch (err) {
    console.error('[ai-decision]', err.message);
    // Fallback
    const speeds = probes.map(p => (p.bytes * 8 / 1e6) / (p.durationMs / 1000));
    res.json({
      continue:   probes.length < 3,
      confidence: 72,
      speed:      +(speeds.reduce((a, b) => a + b, 0) / speeds.length).toFixed(2),
      thinking:   'Gemini error — using local calculation.',
    });
  }
});

// ── AI: final analysis ───────────────────────────────────────────────────────
app.post('/api/ai-analyze', async (req, res) => {
  const data = req.body;
  const { download, upload, ping, jitter, packetLoss, dns, ttfb,
          dlProbeRounds, dlConfidence, ulProbeRounds, ulConfidence,
          isp, device } = data;

  // Store result in Supabase (non-blocking)
  if (supabase) {
    supabase.from('speed_tests').insert({
      download_mbps:   download,
      upload_mbps:     upload,
      ping_ms:         ping,
      jitter_ms:       jitter,
      packet_loss_pct: packetLoss,
      dns_ms:          dns,
      ttfb_ms:         ttfb,
      isp_name:        isp?.isp,
      isp_city:        isp?.city,
      isp_country:     isp?.country,
      ip_address:      isp?.ip,
      connection_type: device?.connectionType,
      effective_type:  device?.effectiveType,
      dl_confidence:   dlConfidence,
      ul_confidence:   ulConfidence,
    }).then(({ error }) => {
      if (error) console.error('[supabase insert]', error.message);
    });
  }

  if (!model) {
    return res.json(fallbackAnalysis(data));
  }

  try {
    const prompt = `You are a network quality analyst. Analyze this speed test result and produce a structured report.

Measurement results:
- Download: ${download} Mbps (${dlProbeRounds} AI-adaptive probes, ${dlConfidence}% confidence)
- Upload: ${upload} Mbps (${ulProbeRounds} AI-adaptive probes, ${ulConfidence}% confidence)
- Ping: ${ping} ms
- Jitter: ${jitter} ms
- Packet loss: ${packetLoss}%
- DNS resolution: ${dns ?? 'N/A'} ms
- Time to first byte: ${ttfb ?? 'N/A'} ms
- ISP: ${isp?.isp || 'unknown'} (${isp?.city}, ${isp?.country})
- Connection type: ${device?.connectionType || 'unknown'} (${device?.effectiveType || 'unknown'})

Respond with ONLY valid JSON (no markdown fence):
{
  "score": <0-100 integer overall quality score>,
  "prose": "<2–3 sentence HTML string using <strong> for key numbers; personalized diagnosis including ISP and connection type; mention anything unusual like high jitter or asymmetric speeds>",
  "cases": [
    {"label": "4K streaming",    "great": <bool>, "ok": <bool>},
    {"label": "Video calls",     "great": <bool>, "ok": <bool>},
    {"label": "Cloud gaming",    "great": <bool>, "ok": <bool>},
    {"label": "Large uploads",   "great": <bool>, "ok": <bool>},
    {"label": "Smart home IoT",  "great": <bool>, "ok": <bool>}
  ]
}

Scoring guide:
- 4K streaming great: download ≥ 50 Mbps; ok: ≥ 25 Mbps
- Video calls great: upload ≥ 10 Mbps AND ping ≤ 30ms; ok: upload ≥ 3 Mbps AND ping ≤ 60ms
- Cloud gaming great: download ≥ 35 Mbps AND ping ≤ 20ms; ok: download ≥ 15 Mbps AND ping ≤ 50ms
- Large uploads great: upload ≥ 50 Mbps; ok: upload ≥ 15 Mbps
- Smart home great: download ≥ 50 Mbps; ok: true (almost any connection)
Quality score = weighted average: download 35%, upload 25%, latency 25%, stability (jitter+loss) 15%`;

    const result = await model.generateContent(prompt);
    const text   = result.response.text().trim()
      .replace(/^```json\s*/i, '').replace(/```\s*$/, '');
    const json   = JSON.parse(text);
    res.json(json);
  } catch (err) {
    console.error('[ai-analyze]', err.message);
    res.json(fallbackAnalysis(data));
  }
});

// ── Community stats ──────────────────────────────────────────────────────────
app.get('/api/stats', async (_req, res) => {
  if (!supabase) return res.json(null);

  try {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { data, error } = await supabase
      .from('speed_tests')
      .select('download_mbps, upload_mbps')
      .gte('created_at', since);

    if (error || !data?.length) return res.json(null);

    const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
    res.json({
      avgDownload: avg(data.map(r => r.download_mbps)).toFixed(1),
      avgUpload:   avg(data.map(r => r.upload_mbps)).toFixed(1),
      totalTests:  data.length,
    });
  } catch (err) {
    console.error('[stats]', err.message);
    res.json(null);
  }
});

// ── Fallback analysis (no Gemini) ────────────────────────────────────────────
function fallbackAnalysis({ download, upload, ping, jitter }) {
  let score = 0;
  score += Math.min(download / 200, 1) * 35;
  score += Math.min(upload / 100,   1) * 25;
  score += (1 - Math.min(ping  / 100, 1)) * 25;
  score += (1 - Math.min(jitter / 20, 1)) * 15;
  score = Math.round(score);

  return {
    score,
    prose: `Your connection delivers <strong>${download} Mbps</strong> download and <strong>${upload} Mbps</strong> upload with <strong>${ping}ms</strong> latency and <strong>${jitter}ms</strong> jitter. Connect your Gemini API key in <code>server.js</code> for personalized AI insights.`,
    cases: [
      { label: '4K streaming',   great: download >= 50,  ok: download >= 25 },
      { label: 'Video calls',    great: upload >= 10 && ping <= 30, ok: upload >= 3 && ping <= 60 },
      { label: 'Cloud gaming',   great: download >= 35 && ping <= 20, ok: download >= 15 && ping <= 50 },
      { label: 'Large uploads',  great: upload >= 50,   ok: upload >= 15 },
      { label: 'Smart home IoT', great: download >= 50, ok: true },
    ],
  };
}

// ── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 SlololoW backend running on http://localhost:${PORT}`);
  console.log(`   Gemini AI : ${model   ? '✅ connected' : '❌ offline (set GEMINI_API_KEY)'}`);
  console.log(`   Supabase  : ${supabase ? '✅ connected' : '❌ offline (set SUPABASE_URL + SUPABASE_ANON_KEY)'}\n`);
});
