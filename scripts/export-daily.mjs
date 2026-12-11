#!/usr/bin/env node
/**
 * scripts/export-daily.mjs — Disaster Recovery export
 *
 * Export test_samples (30 hari terakhir) + daily_isp_summary (semua) ke JSON.
 * Jalankan manual atau via cron lokal untuk backup sebelum migrasi/major changes.
 *
 * Usage:
 *   SUPABASE_URL=https://xxx.supabase.co \
 *   SUPABASE_SERVICE_KEY=eyJ... \
 *   node scripts/export-daily.mjs
 *
 * Output: backups/YYYY-MM-DD_test_samples.json
 *         backups/YYYY-MM-DD_daily_isp_summary.json
 */

import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';

const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error('Error: Set SUPABASE_URL dan SUPABASE_SERVICE_KEY di environment.');
  process.exit(1);
}

const headers = {
  'apikey': SUPABASE_SERVICE_KEY,
  'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
};

const date = new Date().toISOString().slice(0, 10);
const outDir = join(process.cwd(), 'backups');
mkdirSync(outDir, { recursive: true });

async function exportTable(table, query = '') {
  const url = `${SUPABASE_URL}/rest/v1/${table}?${query}&limit=100000`;
  console.log(`Fetching ${table}...`);
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${table}: HTTP ${res.status} — ${await res.text()}`);
  const rows = await res.json();
  const outPath = join(outDir, `${date}_${table}.json`);
  writeFileSync(outPath, JSON.stringify(rows, null, 2));
  console.log(`✓ ${table}: ${rows.length} rows → ${outPath}`);
  return rows.length;
}

try {
  const since30d = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();

  const samplesCount = await exportTable(
    'test_samples',
    `created_at=gte.${since30d}&order=created_at.desc&select=*`
  );

  const summaryCount = await exportTable(
    'daily_isp_summary',
    'order=summary_date.desc&select=*'
  );

  console.log(`\nSelesai. Total: ${samplesCount} samples + ${summaryCount} summary rows.`);
  console.log(`Backup tersimpan di: ${outDir}/`);
} catch (err) {
  console.error('Export gagal:', err.message);
  process.exit(1);
}
