/**
 * SlololoW — Measurement Engine v2
 * Idle + Loaded Latency / Bufferbloat detection
 * Multi-stream download / upload
 * Hardware telemetry context
 */

'use strict';

// ── Arc constants ─────────────────────────────────────────────────────────────
const ARC   = 556.07;
const gFill = document.getElementById('gFill');
gFill.style.strokeDasharray  = `${ARC} 741`;
gFill.style.strokeDashoffset = ARC;

// ── State ─────────────────────────────────────────────────────────────────────
let busy           = false;
let turnstileToken = null;
let probeNonce     = null;   // {nonce, token} from /api/ping

// ── Turnstile callback ────────────────────────────────────────────────────────
function onTurnstile(token) { turnstileToken = token; }

// ── UI helpers ────────────────────────────────────────────────────────────────
const $  = id => document.getElementById(id);
const ui = {
  num:    n  => { $('gNum').textContent = Math.round(n); },
  unit:   s  => { $('gUnit').textContent = s; },
  phase:  s  => { $('gPhase').textContent = s; },
  conf:   s  => { const el = $('gConf'); el.textContent = s; el.style.opacity = s ? '1' : '0'; },
  status: s  => { $('statusMsg').textContent = s; },
  think:  s  => { $('thinkBox').classList.toggle('hidden', !s); $('thinkText').textContent = s || ''; },
  color:  id => { gFill.setAttribute('stroke', `url(#${id})`); },
  arc:    (val, max) => {
    gFill.style.strokeDashoffset = ARC * (1 - Math.min(val / max, 1));
    ui.num(val);
  },
  resetArc: () => { gFill.style.strokeDashoffset = ARC; $('gNum').textContent = '0'; },
  prog:   (pct, label) => {
    $('progBars').classList.remove('hidden');
    $('progLabel').textContent = label;
    $('progFill').style.width  = pct + '%';
    $('progPct').textContent   = Math.round(pct) + '%';
  },
  hideProg: () => { $('progBars').classList.add('hidden'); },
  lit:    id => { $(id).style.opacity = '1'; },
};

function animTo(target, max, ms) {
  return new Promise(resolve => {
    const t0 = performance.now();
    (function step(now) {
      const p = Math.min((now - t0) / ms, 1);
      const e = 1 - Math.pow(1 - p, 3);
      ui.arc(target * e, max);
      p < 1 ? requestAnimationFrame(step) : resolve();
    })(performance.now());
  });
}

const wait = ms => new Promise(r => setTimeout(r, ms));

// ── Error messages (user-facing, Bahasa Indonesia) ────────────────────────────
const ERROR_MESSAGES = {
  turnstile_failed:   ['Verifikasi keamanan gagal', 'Proteksi anti-bot (Turnstile) menolak permintaan. Coba muat ulang halaman.'],
  bad_nonce_format:   ['Sesi tidak valid', 'Token keamanan rusak. Muat ulang halaman dan coba lagi.'],
  missing_nonce:      ['Sesi tidak valid', 'Token keamanan hilang. Muat ulang halaman dan coba lagi.'],
  nonce_expired:      ['Sesi kedaluwarsa', 'Tes memakan waktu terlalu lama. Coba lagi dari awal.'],
  bad_nonce_sig:      ['Sesi tidak valid', 'Token keamanan tidak cocok. Muat ulang halaman dan coba lagi.'],
  nonce_replayed:     ['Permintaan ganda terdeteksi', 'Tes ini sudah diproses sebelumnya. Klik "Mulai Tes" untuk memulai sesi baru.'],
  rate_limited:       ['Terlalu banyak percobaan', null], // pesan dinamis dengan retry_after
  bad_download:       ['Data pengukuran tidak valid', 'Hasil unduhan di luar rentang wajar. Coba lagi.'],
  bad_upload:         ['Data pengukuran tidak valid', 'Hasil unggahan di luar rentang wajar. Coba lagi.'],
  bad_ping:           ['Data pengukuran tidak valid', 'Hasil ping di luar rentang wajar. Coba lagi.'],
  bad_json:           ['Permintaan tidak valid', 'Terjadi kesalahan internal saat mengirim data. Coba lagi.'],
  timeout:            ['Koneksi terlalu lambat', 'Permintaan memakan waktu terlalu lama dan dihentikan. Periksa koneksi internet kamu dan coba lagi.'],
  no_connection:      ['Tidak dapat terhubung ke server', 'Periksa koneksi internet kamu, lalu coba lagi.'],
  default:            ['Terjadi kesalahan', 'Sesuatu tidak berjalan sebagaimana mestinya. Coba lagi dalam beberapa saat.'],
};

function showError(code, detailOverride) {
  const [title, detail] = ERROR_MESSAGES[code] || ERROR_MESSAGES.default;
  $('errorTitle').textContent  = title;
  $('errorDetail').textContent = detailOverride || detail || '';
  const el = $('errorBanner');
  el.classList.remove('hidden');
  el.classList.add('flex', 'items-start');
}

function hideError() {
  const el = $('errorBanner');
  el.classList.add('hidden');
  el.classList.remove('flex', 'items-start');
}

// ── GPS location (with CF fallback) ───────────────────────────────────────────
/**
 * Request browser GPS. Resolves with {latitude, longitude, accuracy_m, source}
 * - source='gps'       → user allowed, koordinat tepat
 * - source='cf'        → user tolak/timeout, fallback ke koordinat Cloudflare (city-level)
 * - source='none'      → keduanya tidak tersedia
 *
 * Timeout 8s supaya tidak memblokir tes terlalu lama.
 */
async function getUserLocation(cfLat, cfLon) {
  if (!navigator.geolocation) {
    return cfLat != null
      ? { latitude: cfLat, longitude: cfLon, accuracy_m: null, source: 'cf' }
      : { latitude: null,  longitude: null,  accuracy_m: null, source: 'none' };
  }

  return new Promise(resolve => {
    const timer = setTimeout(() => {
      // Timeout → fallback ke CF
      resolve(cfLat != null
        ? { latitude: cfLat, longitude: cfLon, accuracy_m: null, source: 'cf' }
        : { latitude: null,  longitude: null,  accuracy_m: null, source: 'none' }
      );
    }, 8000);

    navigator.geolocation.getCurrentPosition(
      pos => {
        clearTimeout(timer);
        resolve({
          latitude:   pos.coords.latitude,
          longitude:  pos.coords.longitude,
          accuracy_m: Math.round(pos.coords.accuracy),
          source:     'gps',
        });
      },
      () => {
        // Ditolak user → fallback ke CF
        clearTimeout(timer);
        resolve(cfLat != null
          ? { latitude: cfLat, longitude: cfLon, accuracy_m: null, source: 'cf' }
          : { latitude: null,  longitude: null,  accuracy_m: null, source: 'none' }
        );
      },
      { enableHighAccuracy: true, timeout: 7500, maximumAge: 60000 }
    );
  });
}

// ── Hardware telemetry ─────────────────────────────────────────────────────────
function getHardwareTelemetry() {
  const conn = navigator.connection || {};
  return {
    cpu_cores:        navigator.hardwareConcurrency || null,
    device_memory_gb: navigator.deviceMemory || null,
    effective_type:   conn.effectiveType || null,
    downlink_estimate: conn.downlink || null,
    rtt_estimate:     conn.rtt || null,
    screen:           `${screen.width}x${screen.height}`,
    pixel_ratio:      devicePixelRatio,
  };
}

// ── Phase 1: Idle ping baseline (10 HEAD probes before any load) ───────────────
async function measureIdlePing(rounds = 10) {
  const times = [];
  // Fetch nonce from first probe
  const nonceRes = await fetch(`/api/ping?idle=1&_=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
  const nonceData = await nonceRes.json();
  if (nonceData.token) probeNonce = {
    token:     nonceData.token,
    latitude:  nonceData.latitude  ?? null,
    longitude: nonceData.longitude ?? null,
  };
  if (nonceData.colo) $('edgeColo').textContent = `Edge: ${nonceData.colo}`;
  times.push(nonceData.server_time_ms || nonceRes.headers.get('x-rtt-ms') || 20);

  for (let i = 1; i < rounds; i++) {
    const t0 = performance.now();
    try {
      await fetch(`/api/ping?_=${Date.now()}-${i}`, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    } catch {}
    times.push(performance.now() - t0);
    if (i % 2 === 0) ui.prog((i / rounds) * 100, t('prog_ping'));
    await wait(80);
  }

  times.sort((a, b) => a - b);
  const trimmed = times.slice(1, -1);
  const avg     = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
  const jitter  = Math.max(...trimmed) - Math.min(...trimmed);
  return { idle_ping_ms: +avg.toFixed(1), idle_jitter_ms: +jitter.toFixed(1) };
}

// ── Concurrent loaded ping (runs alongside download/upload) ───────────────────
async function runLoadedPings(abortSignal, rounds = 8) {
  const times = [];
  for (let i = 0; i < rounds; i++) {
    if (abortSignal.aborted) break;
    const t0 = performance.now();
    try {
      await fetch(`/api/ping?loaded=1&_=${Date.now()}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(2000)
      });
      times.push(performance.now() - t0);
    } catch {}
    await wait(200);
  }
  if (!times.length) return null;
  return +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(1);
}

// ── Phase 2: Download (multi-stream with early-stop at 5 MB / 4s) ─────────────
async function measureDownload() {
  const MAX_BYTES = 5_000_000;
  const MAX_MS    = 4000;
  const streams   = 3;

  const loadedPingCtrl = new AbortController();
  const loadedPingProm = runLoadedPings(loadedPingCtrl.signal);

  let totalBytes = 0;
  const t0 = performance.now();
  const progressInterval = setInterval(() => {
    const elapsed = performance.now() - t0;
    const pct = Math.min(elapsed / MAX_MS * 100, 95);
    const speedNow = totalBytes > 0 ? (totalBytes * 8 / 1e6) / (elapsed / 1000) : 0;
    ui.prog(pct, t('prog_dl'));
    ui.arc(speedNow, 500);
    ui.num(speedNow);
  }, 150);

  // Launch N parallel streams
  const streamWork = Array.from({ length: streams }, async () => {
    try {
      const res = await fetch(`/api/download?bytes=${Math.floor(MAX_BYTES / streams)}&_=${Date.now()}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(MAX_MS + 1000)
      });
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (performance.now() - t0 > MAX_MS) { reader.cancel(); break; }
      }
    } catch {}
  });

  await Promise.all(streamWork);
  clearInterval(progressInterval);
  loadedPingCtrl.abort();

  const elapsed = performance.now() - t0;
  const download_loaded_ping_ms = await loadedPingProm;
  const speed = +(totalBytes * 8 / 1e6 / (elapsed / 1000)).toFixed(2);
  return { speed, elapsed, bytes: totalBytes, download_loaded_ping_ms };
}

// ── Phase 3: Upload (early-stop at 2 MB / 4s) ────────────────────────────────
async function measureUpload() {
  const MAX_BYTES = 2_000_000;
  const MAX_MS    = 4000;
  const chunkSize = 100_000;

  const loadedPingCtrl = new AbortController();
  const loadedPingProm = runLoadedPings(loadedPingCtrl.signal);

  let totalBytes = 0;
  const t0 = performance.now();
  const progressInterval = setInterval(() => {
    const elapsed = performance.now() - t0;
    const pct = Math.min(elapsed / MAX_MS * 100, 95);
    const speedNow = totalBytes > 0 ? (totalBytes * 8 / 1e6) / (elapsed / 1000) : 0;
    ui.prog(pct, 'Upload');
    ui.arc(speedNow, 200);
    ui.num(speedNow);
  }, 150);

  while (totalBytes < MAX_BYTES && performance.now() - t0 < MAX_MS) {
    const remaining = MAX_BYTES - totalBytes;
    const chunk     = new Uint8Array(Math.min(chunkSize, remaining));
    // partial random fill
    if (chunk.byteLength <= 65536) crypto.getRandomValues(chunk);
    try {
      await fetch('/api/upload', {
        method: 'POST',
        body:   chunk,
        headers: { 'Content-Type': 'application/octet-stream', 'X-Chunk': totalBytes },
        cache:  'no-store',
        signal: AbortSignal.timeout(3000)
      });
      totalBytes += chunk.byteLength;
    } catch { break; }
  }

  clearInterval(progressInterval);
  loadedPingCtrl.abort();

  const elapsed = performance.now() - t0;
  const upload_loaded_ping_ms = await loadedPingProm;
  const speed = +(totalBytes * 8 / 1e6 / (elapsed / 1000)).toFixed(2);
  return { speed, elapsed, bytes: totalBytes, upload_loaded_ping_ms };
}

// ── Packet loss estimate ──────────────────────────────────────────────────────
async function estimatePacketLoss(rounds = 10) {
  let lost = 0;
  await Promise.all(Array.from({ length: rounds }, async (_, i) => {
    await wait(i * 60);
    try {
      await fetch(`/api/ping?loss=1&_=${Date.now()}-${i}`, {
        cache: 'no-store', signal: AbortSignal.timeout(2000)
      });
    } catch { lost++; }
  }));
  return +((lost / rounds) * 100).toFixed(1);
}

// ── Bufferbloat grader (pure client-side initial estimate) ───────────────────
function gradeBufferbloat(idle_ping, download_loaded_ping) {
  if (!download_loaded_ping) return null;
  const delta = download_loaded_ping - idle_ping;
  if (delta < 5)   return 'A';
  if (delta < 30)  return 'B';
  if (delta < 60)  return 'C';
  if (delta < 200) return 'D';
  return 'F';
}

// ── Render bufferbloat badge ──────────────────────────────────────────────────
function showBloatBadge(grade) {
  if (!grade) return;
  const el = $('bloatBadge');
  el.classList.remove('hidden');
  el.classList.add('flex');
  el.className = el.className.replace(/bloat-[A-F]/, '') + ` bloat-${grade}`;
  $('bloatGrade').textContent = `Grade ${grade}`;
}

// ── Render AI diagnosis card ──────────────────────────────────────────────────
function renderDiag(result) {
  const card = $('diagCard');
  if (card) card.classList.remove('hidden');

  const diag = result.diagnosis || {};

  $('diagProse').textContent   = diag.diagnosis || '—';
  $('diagTipText').textContent = diag.tip || '—';

  if (result.from_cache) $('cacheHit').classList.remove('hidden');

  // QoE ratings — field asli dari Gemini schema: streaming_4k, video_call, gaming
  const labels = {
    streaming_4k: t('qoe_4k'),
    video_call:   t('qoe_call'),
    gaming:       t('qoe_game'),
  };
  const colorMap = {
    Excellent: 'text-green-400',
    Good:      'text-blue-400',
    Fair:      'text-amber-400',
    Poor:      'text-red-400',
  };
  $('qoeList').innerHTML = Object.entries(labels).map(([k, label]) => {
    const rating = diag[k] || '—';
    const color  = colorMap[rating] || 'text-gray-400';
    return `<div class="bg-surface border border-border rounded-lg px-4 py-3 flex items-center justify-between">
      <span class="text-xs text-gray-300">${label}</span>
      <span class="text-xs font-semibold ${color}">${rating}</span>
    </div>`;
  }).join('');

  // Score — langsung dari Gemini (0-100), fallback 50 kalau tidak ada
  const score = Math.round(diag.score ?? 50);
  $('scoreNum').textContent = `${score}/100`;
  setTimeout(() => { $('scoreFill').style.width = score + '%'; }, 100);

  // Share link
  if (result.sample_id) {
    const shareUrl = `${location.origin}/result?id=${result.sample_id}`;
    const urlEl  = $('shareUrlInline');
    const rowEl  = $('shareRow');
    const openEl = $('shareOpenBtn');
    if (urlEl) urlEl.textContent = shareUrl;
    if (openEl) openEl.href = shareUrl;
    if (rowEl) rowEl.classList.remove('hidden');

    // Simpan ke history IndexedDB
    const geo = result.geo || {};
    saveHistory({
      sample_id:    result.sample_id,
      created_at:   new Date().toISOString(),
      download_mbps: result._dl ?? null,
      upload_mbps:   result._ul ?? null,
      ping:          result._ping ?? null,
      bloat:         result._bloat ?? null,
      score:         (result.diagnosis || {}).score ?? null,
      city:          geo.kabupaten || geo.city || null,
      region:        geo.region || null,
      isp:           geo.isp_name || null,
    }).then(() => loadAllHistory().then(entries => {
      const count = $('historyCount');
      if (count) count.textContent = entries.length ? `(${entries.length})` : '';
      // Re-render jika panel sedang terbuka
      if (!$('historyList')?.classList.contains('hidden')) renderHistory(entries);
    }));
  }

  // Outlier banner
  const banner = $('invalidBanner');
  if (banner) {
    if (result.invalid_reason) {
      banner.textContent = '⚠️ ' + result.invalid_reason;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  // Chat follow-up — siapkan konteks tes
  const chatWrap = $('chatWrap');
  if (chatWrap && result.sample_id) {
    const geo = result.geo || {};
    window._chatCtx = {
      dl:        (result._dl  ?? metrics?.dl)?.toFixed?.(1) ?? null,
      ul:        (result._ul  ?? metrics?.ul)?.toFixed?.(1) ?? null,
      ping:      (result._ping ?? metrics?.ping)?.toFixed?.(0) ?? null,
      isp:       geo.isp_name || null,
      city:      geo.kabupaten || geo.city || null,
      score:     (result.diagnosis || {}).score ?? null,
      diagnosis: (result.diagnosis || {}).diagnosis || null,
    };
    window._chatSampleId = result.sample_id;
    // Update placeholder bahasa
    const inp = $('chatInput');
    if (inp) inp.placeholder = t('chat_placeholder');
    chatWrap.classList.remove('hidden');
    $('chatHistory').innerHTML = '';
  }
}

function copyShareLink() {
  const url = document.getElementById('shareUrlInline')?.textContent || '';
  if (!url) return;
  navigator.clipboard.writeText(url).then(() => {
    const btn = document.getElementById('shareCopyBtn');
    if (btn) { btn.textContent = '✓'; setTimeout(() => { btn.textContent = t('share_copy'); }, 2000); }
  });
}

// ── Load activity summary (agregat tanpa nama ISP) ───────────────────────────
async function loadLeaderboard(showPanel = true) {
  try {
    const res  = await fetch('/api/stats');
    const data = await res.json();
    if (!data?.length) return;

    const totalTes  = data.reduce((s, r) => s + (r.total_samples || 0), 0);
    const totalKota = new Set(data.map(r => r.city).filter(Boolean)).size;
    const avgDl     = (data.reduce((s, r) => s + (r.avg_download_mbps || 0) * (r.total_samples || 0), 0) / (totalTes || 1)).toFixed(1);

    const pa = $('panelActivity');
    if (pa && showPanel) { pa.classList.add('show'); requestAnimationFrame(() => pa.classList.add('anim')); }
    $('activitySummary').innerHTML = [
      { value: totalTes,         label: t('stat_tests'),   color: 'text-indigo-400' },
      { value: totalKota || '—', label: t('stat_cities'),  color: 'text-teal-400'   },
      { value: avgDl + ' Mbps',  label: t('stat_avg_dl'), color: 'text-violet-400' },
    ].map(c => `
      <div>
        <div class="text-xl font-semibold font-mono ${c.color}">${c.value}</div>
        <div class="text-xs text-gray-500 mt-0.5">${c.label}</div>
      </div>`).join('');
  } catch {}
}

// ── Main test runner ──────────────────────────────────────────────────────────
async function startTest() {
  if (busy) return;
  busy = true;

  const btn = $('runBtn');
  btn.disabled = true;

  // Reset UI
  hideError();
  $('cacheHit').classList.add('hidden');
  $('bloatBadge').classList.add('hidden');
  $('bloatBadge').classList.remove('flex');
  $('ispPill').style.opacity = '0';
  $('extraRow').style.opacity = '0';
  ['cardDl', 'cardUl', 'cardPing'].forEach(id => $(id).style.opacity = '0.25');
  ['vDl','vUl','vPing','ciDl','ciUl','ciJitter'].forEach(id => $(id).textContent = '—');
  // Reset stage panels
  ['panelMetrics','panelDiag','panelActivity'].forEach(id => {
    const el = $(id);
    if (el) { el.classList.remove('show','anim'); }
  });
  // Transition hero to active (gauge shrinks, moves up)
  const hero = $('stageHero');
  if (hero) { hero.classList.remove('done'); hero.classList.add('active'); }
  ui.resetArc(); ui.think(null); ui.hideProg();

  try {
    const hw = getHardwareTelemetry();

    // ── 1. Idle ping ──────────────────────────────────────────────────────────
    ui.status(t('status_ping'));
    ui.phase('idle ping');
    ui.color('gPing');
    ui.unit('ms');
    $('gMax').textContent = '150';
    $('progBars').classList.remove('hidden');

    const { idle_ping_ms, idle_jitter_ms } = await measureIdlePing(10);
    await animTo(idle_ping_ms, 150, 600);

    $('vPing').textContent   = idle_ping_ms;
    $('ciJitter').textContent = `jitter ${idle_jitter_ms}ms`;
    $('cardPing').style.opacity = '1';

    // ── 1b. GPS (paralel saat idle ping selesai, CF coords sudah ada dari probeNonce) ─
    // Minta GPS sekarang — popup muncul di sini, tidak memblokir pengukuran karena
    // kita await-nya baru di step AI analysis (ada ~8s jendela untuk user respond)
    const cfLat = probeNonce?.latitude  ?? null;
    const cfLon = probeNonce?.longitude ?? null;
    const gpsPromise = getUserLocation(cfLat, cfLon);

    // ── 2. Download ───────────────────────────────────────────────────────────
    ui.status(t('status_dl'));
    ui.phase('download');
    ui.color('gDl');
    ui.unit('Mbps');
    $('gMax').textContent = '500';
    ui.resetArc();
    ui.think(t('think_dl'));

    const dl = await measureDownload();
    await animTo(dl.speed, 500, 400);
    ui.think(null);

    $('vDl').textContent = dl.speed.toFixed(1);
    $('cardDl').style.opacity = '1';

    // Client-side bufferbloat estimate
    const bloatEstimate = gradeBufferbloat(idle_ping_ms, dl.download_loaded_ping_ms);
    if (bloatEstimate) showBloatBadge(bloatEstimate);

    // ── 3. Upload ─────────────────────────────────────────────────────────────
    ui.status(t('status_ul'));
    ui.phase('upload');
    ui.color('gUl');
    ui.unit('Mbps');
    $('gMax').textContent = '200';
    ui.resetArc();
    ui.think(t('think_ul'));

    const ul = await measureUpload();
    await animTo(ul.speed, 200, 400);
    ui.think(null);

    $('vUl').textContent = ul.speed.toFixed(1);
    $('cardUl').style.opacity = '1';

    // ── 4. Packet loss ────────────────────────────────────────────────────────
    ui.status(t('status_loss'));
    ui.phase('packet loss');
    const pktLoss = await estimatePacketLoss(10);

    // Infer tipe jaringan dari kecepatan + effective_type
    const inferNetwork = (dl, ul, et) => {
      if (et === '4g' && dl < 50)  return '4G';
      if (et === '3g')              return '3G';
      if (et === '2g' || et === 'slow-2g') return '2G';
      if (dl >= 500 || ul >= 200)   return 'Fiber 10G';
      if (dl >= 100)                return 'Fiber';
      if (dl >= 20)                 return 'Cable/HFC';
      if (dl >= 5)                  return 'DSL';
      return 'Unknown';
    };
    const finalNetwork = inferNetwork(dl.speed, ul.speed, hw.effective_type);

    // Show extra row
    $('eLoadedPing').textContent = dl.download_loaded_ping_ms ? `${dl.download_loaded_ping_ms}ms` : '—';
    $('eJitter').textContent     = idle_jitter_ms;
    $('ePktLoss').textContent    = `${pktLoss}%`;
    $('eNetwork').textContent    = finalNetwork;
    $('extraRow').style.opacity  = '1';
    // Show metrics panel now that all numbers are ready
    const pm = $('panelMetrics');
    if (pm) { pm.classList.add('show'); requestAnimationFrame(() => pm.classList.add('anim')); }

    // ── 5. AI analysis ────────────────────────────────────────────────────────
    ui.status(t('status_ai'));
    ui.phase('analyzing');
    ui.think(t('think_ai'));

    // Tunggu GPS (sudah diminta sejak idle ping selesai, jadi ada ~8s window)
    const loc = await gpsPromise;

    // Hitung bufferbloat final (pakai loaded ping download)
    const finalBloatGrade = gradeBufferbloat(idle_ping_ms, dl.download_loaded_ping_ms);

    const payload = {
      idle_ping_ms,
      idle_jitter_ms,
      download_mbps:              dl.speed,
      upload_mbps:                ul.speed,
      download_loaded_ping_ms:    dl.download_loaded_ping_ms,
      upload_loaded_ping_ms:      ul.upload_loaded_ping_ms,
      packet_loss_pct:            pktLoss,
      bufferbloat_grade:          finalBloatGrade,
      inferred_network:           finalNetwork,
      hardware_concurrency:       hw.cpu_cores,
      device_memory_gb:           hw.device_memory_gb,
      // Lokasi: GPS jika diizinkan, CF city-level sebagai fallback
      gps_latitude:               loc.latitude,
      gps_longitude:              loc.longitude,
      gps_accuracy_m:             loc.accuracy_m,
      location_source:            loc.source,
      turnstile_token:            turnstileToken || '',
      nonce_token:                probeNonce?.token || '',
      lang:                       window._lang || 'id',
    };

    const analyzeRes = await fetch('/api/analyze', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(payload),
      signal:  AbortSignal.timeout(12000),
    });

    const result = await analyzeRes.json();
    ui.think(null);

    if (!result.ok) {
      const e = new Error(result.error || 'unknown');
      e.code = result.error;
      if (result.retry_after) e.retryAfter = result.retry_after;
      throw e;
    }

    // Show ISP pill from CF metadata (nested di result.geo)
    const geoInfo = result.geo || {};
    if (geoInfo.isp_name) {
      $('ispName').textContent   = geoInfo.isp_name;
      $('ispCity').textContent   = `${geoInfo.city || '—'}, ${geoInfo.country || '—'}`;
      $('ispProto').textContent  = geoInfo.http_protocol || '';
      if (geoInfo.edge_colo) $('edgeColo').textContent = `Edge: ${geoInfo.edge_colo}`;
      $('ispPill').style.opacity = '1';
      // Update network type dengan nilai server-side (ASN-based, lebih akurat)
      if (result.inferred_network) $('eNetwork').textContent = result.inferred_network;
    }

    // Location precision badge — show place name from reverse geocode
    const locSrc = geoInfo.location_source || (loc && loc.source) || 'cf';
    const locEl  = $('locBadge');
    if (locEl) {
      locEl.classList.remove('hidden');
      locEl.classList.add('flex');
      // Build place name: kelurahan/kecamatan (GPS) or city (CF)
      const placeParts = locSrc === 'gps'
        ? [geoInfo.kelurahan, geoInfo.kecamatan].filter(Boolean)
        : [geoInfo.city].filter(Boolean);
      const placeName = placeParts.slice(0, 2).join(', ');

      if (locSrc === 'gps') {
        $('locBadgeIcon').textContent = '📍';
        const accText = loc && loc.accuracy_m ? ` ±${Math.round(loc.accuracy_m)}m` : '';
        $('locBadgeText').textContent = placeName ? `${placeName}${accText}` : `${t('loc_gps')}${accText}`;
        locEl.className = locEl.className.replace(/border-\S+/g, '');
        locEl.classList.add('border-green-700', 'bg-green-900/30', 'text-green-300');
        locEl.title = placeName ? `${placeName} — ${t('loc_gps_title')}` : t('loc_gps_title');
      } else {
        $('locBadgeIcon').textContent = '🌐';
        $('locBadgeText').textContent = placeName || t('loc_city');
        locEl.className = locEl.className.replace(/border-\S+/g, '');
        locEl.classList.add('border-yellow-700', 'bg-yellow-900/20', 'text-yellow-400');
        locEl.title = t('loc_city_title');
      }
    }

    // Render diagnosis card — sisipkan metrik lokal agar tersedia di renderDiag (history)
    result._dl    = dl.speed;
    result._ul    = ul.speed;
    result._ping  = idle_ping_ms;
    result._bloat = finalBloatGrade;
    window._lastResult = result;
    renderDiag(result);
    // Show diag panel with stagger
    const pd = $('panelDiag');
    if (pd) setTimeout(() => { pd.classList.add('show'); requestAnimationFrame(() => pd.classList.add('anim')); }, 150);
    // Hero → done: hide gauge
    if (hero) { hero.classList.remove('active'); hero.classList.add('done'); }

    // Reset gauge to show download
    ui.color('gDl');
    ui.unit('Mbps');
    ui.phase('download');
    $('gMax').textContent = '500';
    ui.conf(null);
    ui.arc(dl.speed, 500);

    ui.status(t('status_done'));
    btn.textContent = t('retry');

  } catch (err) {
    console.error(err);
    if (window.Sentry) window.Sentry.captureException(err);
    ui.think(null);

    let code = err?.code;
    if (!code) {
      if (err?.name === 'AbortError') code = 'timeout';
      else if (err instanceof TypeError) code = 'no_connection';
    }
    let detailOverride = null;
    if (code === 'rate_limited' && err?.retryAfter) {
      const lang = window._lang || 'id';
      detailOverride = lang === 'en'
        ? `Too many attempts. Please wait ${err.retryAfter} seconds before trying again.`
        : `Terlalu banyak percobaan. Tunggu ${err.retryAfter} detik sebelum mencoba lagi.`;
    }
    showError(code || 'default', detailOverride);
    ui.status(t('status_stopped'));
    btn.textContent = t('start');
  } finally {
    busy    = false;
    btn.disabled = false;
    ui.hideProg();
    // Load leaderboard
    loadLeaderboard();
    // Reset Turnstile for next run
    if (window.turnstile) window.turnstile.reset();
    turnstileToken = null;
  }
}

// Pre-fetch leaderboard data on page load, but don't show panel yet
loadLeaderboard(false);

// ── History (IndexedDB) ───────────────────────────────────────────────────────
const HIST_DB   = 'slololow_history';
const HIST_STORE = 'tests';
const HIST_MAX  = 20;

function openHistDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HIST_DB, 1);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(HIST_STORE)) {
        const store = db.createObjectStore(HIST_STORE, { keyPath: 'sample_id' });
        store.createIndex('created_at', 'created_at', { unique: false });
      }
    };
    req.onsuccess = e => resolve(e.target.result);
    req.onerror   = () => reject(req.error);
  });
}

async function saveHistory(entry) {
  try {
    const db = await openHistDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(HIST_STORE, 'readwrite');
      tx.objectStore(HIST_STORE).put(entry);
      tx.oncomplete = resolve;
      tx.onerror    = () => reject(tx.error);
    });
    // Prune: hapus entry lebih dari HIST_MAX
    const all = await loadAllHistory();
    if (all.length > HIST_MAX) {
      const toDelete = all.slice(HIST_MAX);
      const tx2 = db.transaction(HIST_STORE, 'readwrite');
      toDelete.forEach(e => tx2.objectStore(HIST_STORE).delete(e.sample_id));
    }
  } catch (e) { console.warn('history save failed', e); }
}

async function loadAllHistory() {
  try {
    const db = await openHistDB();
    return await new Promise((resolve, reject) => {
      const tx    = db.transaction(HIST_STORE, 'readonly');
      const req   = tx.objectStore(HIST_STORE).index('created_at').getAll();
      req.onsuccess = () => resolve((req.result || []).reverse()); // newest first
      req.onerror   = () => reject(req.error);
    });
  } catch { return []; }
}

async function clearHistory() {
  try {
    const db = await openHistDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(HIST_STORE, 'readwrite');
      tx.objectStore(HIST_STORE).clear();
      tx.oncomplete = resolve;
      tx.onerror    = () => reject(tx.error);
    });
    renderHistory([]);
  } catch (e) { console.warn('history clear failed', e); }
}

function toggleHistory() {
  const list    = $('historyList');
  const chevron = $('historyChevron');
  const isOpen  = !list.classList.contains('hidden');
  list.classList.toggle('hidden', isOpen);
  if (chevron) chevron.textContent = isOpen ? '▸' : '▾';
  if (!isOpen) loadAllHistory().then(renderHistory);
}

function renderHistory(entries) {
  const list    = $('historyList');
  const count   = $('historyCount');
  const clearBtn = $('historyClearBtn');
  if (!list) return;
  if (count) count.textContent = entries.length ? `(${entries.length})` : '';
  if (clearBtn) clearBtn.classList.toggle('hidden', !entries.length);
  if (!entries.length) {
    list.innerHTML = `<p class="px-4 py-4 text-xs text-gray-600">${t('hist_empty')}</p>`;
    return;
  }
  const fmtDate = iso => {
    try { return new Date(iso).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }); }
    catch { return iso; }
  };
  const gradeColor = g => ({ A:'text-green-400', B:'text-indigo-400', C:'text-amber-400', D:'text-red-400', F:'text-red-500' })[g?.[0]] || 'text-gray-400';
  list.innerHTML = entries.map(e => `
    <a href="/result?id=${e.sample_id}" target="_blank" rel="noopener"
      class="flex items-center gap-3 px-4 py-3 border-b border-border/40 hover:bg-white/5 transition-colors group">
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-xs font-mono text-indigo-400">${e.download_mbps != null ? (+e.download_mbps).toFixed(1) : '—'} ↓</span>
          <span class="text-xs font-mono text-violet-400">${e.upload_mbps != null ? (+e.upload_mbps).toFixed(1) : '—'} ↑</span>
          <span class="text-xs font-mono text-teal-400">${e.ping != null ? Math.round(e.ping) : '—'} ms</span>
          ${e.bloat ? `<span class="text-xs font-bold ${gradeColor(e.bloat)}">${e.bloat}</span>` : ''}
          ${e.score != null ? `<span class="text-xs text-gray-500">${e.score}/100</span>` : ''}
        </div>
        <div class="text-[11px] text-gray-600 mt-0.5 truncate">${[e.city, e.region].filter(Boolean).join(', ') || '—'} · ${e.isp || '—'}</div>
      </div>
      <div class="text-[10px] text-gray-700 shrink-0">${fmtDate(e.created_at)}</div>
    </a>`).join('');
}

// Panggil saat halaman load — tampilkan count tanpa expand
(async () => {
  const entries = await loadAllHistory();
  const count   = $('historyCount');
  const panel   = $('panelHistory');
  if (count) count.textContent = entries.length ? `(${entries.length})` : '';
  if (panel) panel.classList.add('show');
})();

// ── Chat follow-up ──────────────────────────────────────────────────────────
let _chatBusy = false;
async function sendChat() {
  if (_chatBusy) return;
  const inp = $('chatInput');
  const hist = $('chatHistory');
  if (!inp || !hist) return;
  const q = inp.value.trim();
  if (!q) return;

  inp.value = '';
  hist.insertAdjacentHTML('beforeend',
    `<div class="text-right"><span class="inline-block bg-indigo-900/40 border border-indigo-800/40 rounded-lg px-2 py-1 text-gray-200">${q.replace(/</g,'&lt;')}</span></div>`);

  const thinking = document.createElement('div');
  thinking.className = 'text-left';
  thinking.innerHTML = '<span class="inline-block bg-surface border border-border rounded-lg px-2 py-1 text-gray-500 italic animate-pulse">…</span>';
  hist.appendChild(thinking);
  hist.scrollTop = hist.scrollHeight;

  _chatBusy = true;
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sample_id: window._chatSampleId,
        question: q,
        context: window._chatCtx || {},
        lang: window._lang || 'id',
      }),
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json();
    thinking.innerHTML = data.ok
      ? `<span class="inline-block bg-surface border border-border rounded-lg px-2 py-1 text-gray-200">${(data.answer||'').replace(/</g,'&lt;')}</span>`
      : `<span class="inline-block bg-red-950/40 border border-red-800/40 rounded-lg px-2 py-1 text-red-400">${t('chat_error')}</span>`;
  } catch {
    thinking.innerHTML = `<span class="inline-block bg-red-950/40 border border-red-800/40 rounded-lg px-2 py-1 text-red-400">${t('chat_error')}</span>`;
  } finally {
    _chatBusy = false;
    hist.scrollTop = hist.scrollHeight;
  }
}
