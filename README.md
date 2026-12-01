# SlololoW — AI Internet Speed Test

Web-based speed test where **Gemini AI adaptively controls the measurement process** — not just writes analysis, but actually decides how many probe rounds to run, detects ISP throttling patterns, and terminates once it's statistically confident.

---

## How it works

```
Browser                      Backend (Node.js)              Gemini Flash
  │                               │                              │
  │── download probe (500 KB) ───►│                              │
  │◄─────── timing result ────────│                              │
  │── POST /api/ai-decision ─────►│── should I run more? ───────►│
  │◄─── continue? confidence? ────│◄─────── yes/no + speed ──────│
  │── download probe (2 MB) ─────►│                              │
  │◄─────── timing result ────────│                              │
  │── POST /api/ai-decision ─────►│── confident? ───────────────►│
  │◄─── stop, 94% confidence ─────│◄──── 94%, stop ──────────────│
  │                               │                              │
  │── POST /api/ai-analyze ──────►│── write analysis ───────────►│
  │◄──── score + prose + cases ───│◄─────── JSON report ──────────│
  │                               │── save to Supabase ──────────►│
```

### What makes it different from regular speed tests

| Feature | Regular test | SlololoW |
|---|---|---|
| Measurement rounds | Fixed (e.g. always 3) | AI decides based on variance |
| Termination | Time-based | Confidence-based (stops at 85%+) |
| ISP throttling detection | ❌ | ✅ AI spots speed drop patterns |
| Analysis | Generic tiers | Personalized by ISP + connection type |
| Data | Siloed | Open — stored in Supabase, queryable |

---

## Quick start

### 1. Clone and install

```bash
git clone https://github.com/aprianto199304012025041002-wq/slololow
cd slololow
npm install
```

### 2. Get API keys

**Gemini (free):**
1. Go to [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey)
2. Click "Create API key"
3. Copy the key

**Supabase (free):**
1. Go to [supabase.com](https://supabase.com) and create a project
2. Run `schema.sql` in your project's SQL Editor
3. Go to Settings → API and copy the Project URL and anon key

### 3. Configure

```bash
cp .env.example .env
# Edit .env and fill in your keys
```

### 4. Run

```bash
npm start
# Server on http://localhost:3000
```

---

## Project structure

```
slololow/
├── index.html      Frontend — gauge UI, adaptive probe logic, Gemini stream
├── server.js       Backend — Gemini API relay, Supabase storage, probe endpoints
├── schema.sql      Supabase table + RLS policies + aggregate views
├── package.json    Dependencies
├── .env.example    Environment variable template
└── README.md       This file
```

---

## Deployment (free options)

### Railway
```bash
# Install Railway CLI
npm install -g @railway/cli
railway login
railway init
railway up
# Set env vars in Railway dashboard
```

### Render
1. Connect your GitHub repo on [render.com](https://render.com)
2. Create a new Web Service, select Node
3. Build command: `npm install`
4. Start command: `npm start`
5. Add environment variables in the dashboard

### Vercel (serverless)
Rename `server.js` → `api/index.js` and add:
```js
module.exports = app; // at the end, instead of app.listen
```

---

## Database schema highlights

```sql
speed_tests (
  download_mbps, upload_mbps, ping_ms, jitter_ms, packet_loss_pct,
  dns_ms, ttfb_ms,
  dl_confidence, ul_confidence,   -- Gemini measurement confidence
  isp_name, isp_city, isp_country,
  connection_type, effective_type
)
```

Views included: `isp_stats_24h`, `hourly_trend` — ready for a public dashboard.

---

## API reference

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/probe?bytes=N` | GET | Download probe blob |
| `/api/probe-upload` | POST | Upload measurement |
| `/api/ping` | GET | Latency probe |
| `/api/ai-decision` | POST | Gemini adaptive probe decision |
| `/api/ai-analyze` | POST | Gemini final analysis + Supabase save |
| `/api/stats` | GET | Community aggregate stats (24h) |

### POST /api/ai-decision
```json
{
  "phase": "download",
  "probes": [{ "bytes": 500000, "durationMs": 312 }],
  "context": { "deviceInfo": {}, "ispInfo": {} }
}
```
Returns:
```json
{
  "continue": true,
  "confidence": 61,
  "speed": 12.82,
  "thinking": "High variance (CV 28%) after 1 probe — running another."
}
```

### POST /api/ai-analyze
```json
{
  "download": 85.3, "upload": 22.1, "ping": 18, "jitter": 3.2,
  "packetLoss": 0, "dns": 12, "ttfb": 45,
  "dlConfidence": 92, "ulConfidence": 87,
  "isp": { "isp": "Telkom Indonesia", "city": "Jakarta", "country": "Indonesia" },
  "device": { "connectionType": "wifi", "effectiveType": "4g" }
}
```
Returns:
```json
{
  "score": 78,
  "prose": "Your <strong>85.3 Mbps</strong> download via Telkom Indonesia ...",
  "cases": [
    { "label": "4K streaming", "great": true, "ok": true },
    ...
  ]
}
```

---

## Open source intent

All test results are stored in a shared Supabase database. The goal is a crowdsourced, open dataset of real-world ISP performance — no paywalls, no corporate obfuscation. The database schema uses RLS so individual IP addresses are never publicly exposed.

If you deploy your own instance, consider pointing it at a shared community Supabase project (or fork and run your own).

---

## License

MIT
