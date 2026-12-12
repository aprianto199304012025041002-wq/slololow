#!/usr/bin/env node
/**
 * archive-to-storage.mjs
 * Export test_samples kemarin → Supabase Storage bucket archive-slololow
 * Jalankan via GitHub Actions cron tiap malam (setelah daily_isp_summary rollup)
 *
 * Env vars yang dibutuhkan:
 *   SUPABASE_URL, SUPABASE_SERVICE_KEY
 *   ARCHIVE_BUCKET (default: archive-slololow)
 *   RETENTION_DAYS (default: 90) — hapus dari test_samples setelah diarsip
 *   DRY_RUN=1 untuk test tanpa hapus/upload
 */

const SUPABASE_URL     = process.env.SUPABASE_URL;
const SERVICE_KEY      = process.env.SUPABASE_SERVICE_KEY;
const BUCKET           = process.env.ARCHIVE_BUCKET || 'archive-slololow';
const RETENTION_DAYS   = parseInt(process.env.RETENTION_DAYS || '90', 10);
const DRY_RUN          = process.env.DRY_RUN === '1';
const PAGE_SIZE        = 1000;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_KEY');
  process.exit(1);
}

const headers = {
  'apikey': SERVICE_KEY,
  'Authorization': `Bearer ${SERVICE_KEY}`,
  'Content-Type': 'application/json',
};

// Tanggal kemarin dalam format YYYY-MM-DD
const yesterday = new Date();
yesterday.setUTCDate(yesterday.getUTCDate() - 1);
const dateStr = yesterday.toISOString().slice(0, 10);
const rangeStart = `${dateStr}T00:00:00Z`;
const rangeEnd   = `${dateStr}T23:59:59.999Z`;

console.log(`[archive] Tanggal: ${dateStr}, Bucket: ${BUCKET}, Retention: ${RETENTION_DAYS}d, DryRun: ${DRY_RUN}`);

async function fetchPage(offset) {
  const url = `${SUPABASE_URL}/rest/v1/test_samples`
    + `?select=*`
    + `&created_at=gte.${rangeStart}`
    + `&created_at=lte.${rangeEnd}`
    + `&order=created_at.asc`
    + `&limit=${PAGE_SIZE}&offset=${offset}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Fetch page failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function uploadToStorage(filename, ndjson) {
  const url = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${filename}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'apikey': SERVICE_KEY,
      'Authorization': `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/x-ndjson',
      'x-upsert': 'true',
    },
    body: ndjson,
  });
  if (!res.ok) throw new Error(`Upload failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function purgeOldRows() {
  const cutoff = new Date();
  cutoff.setUTCDate(cutoff.getUTCDate() - RETENTION_DAYS);
  const cutoffStr = cutoff.toISOString();
  console.log(`[archive] Purge rows sebelum ${cutoffStr}`);

  const url = `${SUPABASE_URL}/rest/v1/test_samples?created_at=lt.${cutoffStr}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { ...headers, 'Prefer': 'return=minimal' },
  });
  if (!res.ok) throw new Error(`Purge failed: ${res.status} ${await res.text()}`);
  const count = res.headers.get('content-range') || 'unknown';
  console.log(`[archive] Purge selesai, content-range: ${count}`);
}

async function main() {
  // 1. Fetch semua rows kemarin (paginated)
  let offset = 0;
  const allRows = [];
  while (true) {
    const page = await fetchPage(offset);
    if (!page.length) break;
    allRows.push(...page);
    console.log(`[archive] Fetched ${allRows.length} rows...`);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  if (!allRows.length) {
    console.log(`[archive] Tidak ada data untuk ${dateStr}, skip.`);
    return;
  }

  console.log(`[archive] Total: ${allRows.length} rows`);

  // 2. Serialize ke NDJSON
  const ndjson = allRows.map(r => JSON.stringify(r)).join('\n');
  const filename = `test_samples/${dateStr}.ndjson`;
  const sizeKB = (Buffer.byteLength(ndjson, 'utf8') / 1024).toFixed(1);
  console.log(`[archive] File: ${filename} (${sizeKB} KB)`);

  // 3. Upload ke Supabase Storage
  if (!DRY_RUN) {
    await uploadToStorage(filename, ndjson);
    console.log(`[archive] Upload berhasil: ${filename}`);
  } else {
    console.log(`[archive] DRY RUN — skip upload`);
  }

  // 4. Purge rows > RETENTION_DAYS dari test_samples
  if (!DRY_RUN) {
    await purgeOldRows();
  } else {
    console.log(`[archive] DRY RUN — skip purge`);
  }

  console.log(`[archive] Selesai.`);
}

main().catch(err => { console.error('[archive] ERROR:', err); process.exit(1); });
