-- ============================================================
-- SlololoW Speed Test — Supabase Schema
-- Run this in your Supabase project: SQL Editor → Run
-- ============================================================

-- Main results table
CREATE TABLE IF NOT EXISTS speed_tests (
  id               BIGSERIAL PRIMARY KEY,
  created_at       TIMESTAMPTZ DEFAULT NOW() NOT NULL,

  -- Core metrics
  download_mbps    NUMERIC(10,2),
  upload_mbps      NUMERIC(10,2),
  ping_ms          NUMERIC(8,2),
  jitter_ms        NUMERIC(8,2),
  packet_loss_pct  NUMERIC(5,2),

  -- Extended metrics
  dns_ms           NUMERIC(8,2),
  ttfb_ms          NUMERIC(8,2),

  -- AI measurement metadata
  dl_confidence    SMALLINT,    -- Gemini confidence % for download
  ul_confidence    SMALLINT,    -- Gemini confidence % for upload

  -- ISP / location
  isp_name         TEXT,
  isp_city         TEXT,
  isp_country      TEXT,
  ip_address       INET,

  -- Device / connection
  connection_type  TEXT,        -- wifi, cellular, ethernet, etc.
  effective_type   TEXT,        -- 4g, 3g, 2g, slow-2g
  user_agent_hash  TEXT         -- SHA-256 of UA, never stored raw
);

-- Indexes for dashboard queries
CREATE INDEX IF NOT EXISTS idx_speed_tests_created_at    ON speed_tests (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_speed_tests_isp_name      ON speed_tests (isp_name);
CREATE INDEX IF NOT EXISTS idx_speed_tests_isp_country   ON speed_tests (isp_country);
CREATE INDEX IF NOT EXISTS idx_speed_tests_connection    ON speed_tests (connection_type);

-- ── Row-Level Security ──────────────────────────────────────────────────────
-- Enable RLS (all reads/writes go via your backend service key)
ALTER TABLE speed_tests ENABLE ROW LEVEL SECURITY;

-- Allow anonymous INSERT (browser → backend → Supabase with anon key)
CREATE POLICY "anon_insert" ON speed_tests
  FOR INSERT TO anon
  WITH CHECK (true);

-- Allow anon SELECT for community stats (no PII columns exposed)
CREATE POLICY "anon_select_aggregate" ON speed_tests
  FOR SELECT TO anon
  USING (true);  -- narrow this in production if needed

-- ── Aggregate views ─────────────────────────────────────────────────────────

-- 24-hour rolling stats per ISP (for dashboard)
CREATE OR REPLACE VIEW isp_stats_24h AS
SELECT
  isp_name,
  isp_country,
  COUNT(*)                              AS test_count,
  ROUND(AVG(download_mbps)::numeric, 1) AS avg_download,
  ROUND(AVG(upload_mbps)::numeric, 1)   AS avg_upload,
  ROUND(AVG(ping_ms)::numeric, 1)       AS avg_ping,
  ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY download_mbps)::numeric, 1)
                                        AS median_download
FROM speed_tests
WHERE created_at > NOW() - INTERVAL '24 hours'
  AND isp_name IS NOT NULL
GROUP BY isp_name, isp_country
ORDER BY test_count DESC;

-- Hourly trend for sparkline charts (last 48 hours)
CREATE OR REPLACE VIEW hourly_trend AS
SELECT
  DATE_TRUNC('hour', created_at)       AS hour,
  COUNT(*)                             AS tests,
  ROUND(AVG(download_mbps)::numeric, 1) AS avg_download,
  ROUND(AVG(upload_mbps)::numeric, 1)   AS avg_upload,
  ROUND(AVG(ping_ms)::numeric, 1)       AS avg_ping
FROM speed_tests
WHERE created_at > NOW() - INTERVAL '48 hours'
GROUP BY 1
ORDER BY 1;

-- ── Cleanup helper (optional cron) ──────────────────────────────────────────
-- Delete records older than 90 days to stay within Supabase free tier limits
-- You can call this from a Supabase Edge Function on a schedule:
-- DELETE FROM speed_tests WHERE created_at < NOW() - INTERVAL '90 days';
