# SlololoW — AI Internet Speed Test

A web-based internet speed test application with AI-powered analysis.

## Features

- 🌐 Animated circular gauge (download → upload → latency phases)
- 🤖 AI analysis with natural language interpretation
- 📊 Use-case compatibility check (4K, video calls, gaming, uploads)
- 🎯 Connection quality score (0–100)

## Live Demo

Open `index.html` in any browser — no build step required.

## Production Integration

Replace two functions in `index.html`:

1. **`simulate()`** → real speed measurements via:
   - [Cloudflare Speed API](https://speed.cloudflare.com)
   - iperf3 backend
   - [M-Lab NDT](https://www.measurementlab.net/tests/ndt/)

2. **`aiAnalyze()`** → Claude API call:
```js
const response = await fetch('/api/analyze', {
  method: 'POST',
  body: JSON.stringify({ download, upload, ping, jitter })
});
// backend calls claude.messages.create() and streams back
```

## Stack

- Vanilla HTML/CSS/JS — zero dependencies
- Fonts: Space Grotesk + Space Mono (Google Fonts)
- AI model: claude-sonnet-4-6
