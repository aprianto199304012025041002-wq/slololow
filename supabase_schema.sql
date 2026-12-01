-- ============================================================
-- SlololoW Speed Test v2 — Supabase Schema
-- Run in: Supabase Dashboard → SQL Editor → Run
-- ============================================================

-- Enable pg_cron extension (required for auto-rollup)
-- Note: Enable this in Supabase Dashboard → Extensions → pg_cron
-- CREATE EXTENSION IF NOT EXISTS pg_cron;

-- ── 1. Main table: test_samples ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS test_samples (
  id                       UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at               TIMESTAMPTZ   NOT NULL    DEFAULT now(),

  -- Privacy: hashed IP (daily rotating salt, never raw IP)
  ip_daily_hash            TEXT          NOT NULL,

  -- Cloudflare edge metadata (from request.cf)
  isp_asn                  TEXT,
  isp_name                 TEXT,
  city                     TEXT,
  region                   TEXT,
  http_protocol            TEXT,
  edge_colo                TEXT,

  -- Latency measurements
  idle_ping_ms             FLOAT8,
  jitter_ms                FLOAT8,
  download_loaded_ping_ms  FLOAT8,
  upload_loaded_ping_ms    FLOAT8,

  -- Throughput
  download_mbps            FLOAT8,
  upload_mbps              FLOAT8,

  -- AI-derived fields
  bufferbloat_grade        TEXT,
  inferred_network         TEXT,
  is_valid_sample          BOOLEAN       DEFAULT true,
  ai_diagnosis             JSONB,

  -- ── CHECK constraints (physics sanity) ───────────────────────────────────
  CONSTRAINT chk_download    CHECK (download_mbps    >= 0 AND download_mbps    <= 10000),
  CONSTRAINT chk_upload      CHECK (upload_mbps      >= 0 AND upload_mbps      <= 10000),
  CONSTRAINT chk_idle_ping   CHECK (idle_ping_ms     >  0 AND idle_ping_ms     <= 10000),
  CONSTRAINT chk_jitter      CHECK (jitter_ms        >= 0 AND jitter_ms        <= 5000),
  CONSTRAINT chk_loaded_ping CHECK (download_loaded_ping_ms IS NULL OR
                                    (download_loaded_ping_ms > 0 AND download_loaded_ping_ms <= 60000)),
  CONSTRAINT chk_bloat_grade CHECK (bufferbloat_grade IN ('A','B','C','D','F') OR bufferbloat_grade IS NULL)
);

-- Indexes for dashboard and rollup queries
CREATE INDEX IF NOT EXISTS idx_ts_created     ON test_samples (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ts_isp_name    ON test_samples (isp_name);
CREATE INDEX IF NOT EXISTS idx_ts_valid       ON test_samples (is_valid_sample, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ts_hash        ON test_samples (ip_daily_hash, created_at DESC);

-- ── 2. Row-Level Security ──────────────────────────────────────────────────────
ALTER TABLE test_samples ENABLE ROW LEVEL SECURITY;

-- Zero public policies on raw table (only service_role key bypasses RLS)
-- The anon key CANNOT read or write test_samples directly.
-- All writes happen server-side via service_role key in analyze.js.

-- ── 3. Public 24-hour aggregate view ─────────────────────────────────────────
CREATE OR REPLACE VIEW public_isp_stats AS
SELECT
  isp_name,
  COUNT(*)                                                             AS total_samples,
  ROUND(AVG(download_mbps)::numeric, 1)                               AS avg_download_mbps,
  ROUND(AVG(upload_mbps)::numeric, 1)                                 AS avg_upload_mbps,
  ROUND(AVG(idle_ping_ms)::numeric, 1)                                AS avg_idle_ping_ms,
  ROUND(AVG(download_loaded_ping_ms)::numeric, 1)                     AS avg_loaded_ping_ms,
  MODE() WITHIN GROUP (ORDER BY bufferbloat_grade)                    AS common_bloat_grade
FROM test_samples
WHERE is_valid_sample = true
  AND created_at      >= now() - INTERVAL '24 hours'
  AND isp_name        IS NOT NULL
GROUP BY isp_name
ORDER BY total_samples DESC
LIMIT 10;

-- Allow anon + authenticated to SELECT the view only (not raw table)
GRANT SELECT ON public_isp_stats TO anon, authenticated;

-- ── 4. Archive table for rollup ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS daily_isp_summary (
  id            BIGSERIAL    PRIMARY KEY,
  summary_date  DATE         NOT NULL,
  isp_name      TEXT         NOT NULL,
  city          TEXT,
  sample_count  INTEGER      NOT NULL,
  avg_download_mbps  FLOAT8,
  avg_upload_mbps    FLOAT8,
  avg_ping_ms        FLOAT8,
  UNIQUE (summary_date, isp_name, city)
);

CREATE INDEX IF NOT EXISTS idx_summary_date ON daily_isp_summary (summary_date DESC);

-- ── 5. Rollup function ────────────────────────────────────────────────────────
-- Rolls up samples older than 30 days into daily_isp_summary and deletes raw rows
-- Keeps free-tier 500 MB limit from ever being exceeded.
CREATE OR REPLACE FUNCTION rollup_and_prune_old_samples()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  cutoff TIMESTAMPTZ := now() - INTERVAL '30 days';
BEGIN
  -- Aggregate old samples by day+ISP+city
  INSERT INTO daily_isp_summary (summary_date, isp_name, city, sample_count,
                                  avg_download_mbps, avg_upload_mbps, avg_ping_ms)
  SELECT
    DATE(created_at),
    isp_name,
    city,
    COUNT(*),
    ROUND(AVG(download_mbps)::numeric, 2),
    ROUND(AVG(upload_mbps)::numeric, 2),
    ROUND(AVG(idle_ping_ms)::numeric, 2)
  FROM test_samples
  WHERE created_at < cutoff
    AND isp_name    IS NOT NULL
    AND is_valid_sample = true
  GROUP BY DATE(created_at), isp_name, city
  ON CONFLICT (summary_date, isp_name, city) DO UPDATE SET
    sample_count      = daily_isp_summary.sample_count + EXCLUDED.sample_count,
    avg_download_mbps = (daily_isp_summary.avg_download_mbps + EXCLUDED.avg_download_mbps) / 2,
    avg_upload_mbps   = (daily_isp_summary.avg_upload_mbps   + EXCLUDED.avg_upload_mbps)   / 2,
    avg_ping_ms       = (daily_isp_summary.avg_ping_ms        + EXCLUDED.avg_ping_ms)       / 2;

  -- Delete pruned raw rows
  DELETE FROM test_samples WHERE created_at < cutoff;

  RAISE NOTICE 'Rollup complete. Pruned rows older than %', cutoff;
END;
$$;

-- ── 6. pg_cron schedule ───────────────────────────────────────────────────────
-- Runs at 02:00 UTC every day
-- Requires pg_cron extension enabled in Supabase Dashboard → Extensions
-- Uncomment after enabling pg_cron:
/*
SELECT cron.schedule(
  'daily-rollup',
  '0 2 * * *',
  $$ SELECT rollup_and_prune_old_samples(); $$
);
*/
