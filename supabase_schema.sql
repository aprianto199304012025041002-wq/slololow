-- ============================================================
-- SlololoW v2 — Supabase Schema
-- Run this in Supabase SQL Editor (once, top to bottom)
-- ============================================================

-- ── Extensions (wajib sebelum ll_to_earth dipakai di index) ──
CREATE EXTENSION IF NOT EXISTS cube;
CREATE EXTENSION IF NOT EXISTS earthdistance;

-- ── Main table ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS test_samples (
  -- Identity
  id                       UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at               TIMESTAMPTZ   NOT NULL    DEFAULT now(),

  -- Privacy
  ip_daily_hash            TEXT          NOT NULL,         -- SHA-256(IP:secret:YYYY-MM-DD), 16 hex chars
  ip_encrypted             TEXT,                           -- AES-256-GCM encrypted IP (base64), server-only

  -- ISP
  isp_asn                  TEXT,
  isp_name                 TEXT,

  -- Geography (Cloudflare edge — city-level)
  city                     TEXT,
  region                   TEXT,
  region_code              TEXT,
  country                  TEXT,
  postal_code              TEXT,
  latitude                 FLOAT8,
  longitude                FLOAT8,
  timezone                 TEXT,

  -- Geography (Nominatim reverse geocode — subdistrict-level)
  kelurahan                TEXT,                           -- suburb / village
  kecamatan                TEXT,                           -- city_district / town
  kabupaten                TEXT,                           -- county / regency
  display_address          TEXT,                           -- full display_name from Nominatim
  location_source          TEXT,                           -- 'gps' | 'gps_low_accuracy' | 'cf' | 'none'
  gps_accuracy_m           FLOAT4,                         -- GPS accuracy radius (meter), null jika CF fallback

  -- Network layer
  http_protocol            TEXT,
  edge_colo                TEXT,                           -- Cloudflare datacenter code

  -- Measurements
  idle_ping_ms             FLOAT8,
  jitter_ms                FLOAT8,
  download_loaded_ping_ms  FLOAT8,
  upload_loaded_ping_ms    FLOAT8,
  download_mbps            FLOAT8,
  upload_mbps              FLOAT8,
  bufferbloat_grade        TEXT,
  packet_loss_pct          FLOAT8,
  inferred_network         TEXT,                           -- Fiber / 4G / DSL / etc.

  -- Hardware telemetry (from navigator)
  hardware_concurrency     SMALLINT,
  device_memory_gb         FLOAT4,

  -- Quality flag
  is_valid_sample          BOOLEAN       DEFAULT true

  -- Physics constraints
  CONSTRAINT chk_download    CHECK (download_mbps    IS NULL OR (download_mbps    >= 0 AND download_mbps    <= 10000)),
  CONSTRAINT chk_upload      CHECK (upload_mbps      IS NULL OR (upload_mbps      >= 0 AND upload_mbps      <= 10000)),
  CONSTRAINT chk_idle_ping   CHECK (idle_ping_ms     IS NULL OR (idle_ping_ms     >  0 AND idle_ping_ms     <= 10000)),
  CONSTRAINT chk_jitter      CHECK (jitter_ms        IS NULL OR (jitter_ms        >= 0 AND jitter_ms        <= 5000)),
  CONSTRAINT chk_pkt_loss    CHECK (packet_loss_pct  IS NULL OR (packet_loss_pct  >= 0 AND packet_loss_pct  <= 100)),
  CONSTRAINT chk_bloat_grade CHECK (bufferbloat_grade IS NULL OR bufferbloat_grade IN ('A','B','C','D','F')),
  CONSTRAINT chk_lat         CHECK (latitude  IS NULL OR (latitude  BETWEEN -90  AND  90)),
  CONSTRAINT chk_lon         CHECK (longitude IS NULL OR (longitude BETWEEN -180 AND 180))
);

-- Indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_ts_created     ON test_samples (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ts_isp         ON test_samples (isp_name, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ts_city        ON test_samples (city, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ts_kecamatan   ON test_samples (kecamatan, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ts_country     ON test_samples (country, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ts_valid       ON test_samples (is_valid_sample, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ts_latlon      ON test_samples USING gist (
  ll_to_earth(latitude, longitude)
) WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- Row-Level Security — zero public write access
ALTER TABLE test_samples ENABLE ROW LEVEL SECURITY;
-- (no SELECT policy = anon cannot read raw rows)
-- (service_role key bypasses RLS automatically)

-- ── Public stats view (safe for anon) ────────────────────────
-- DROP dulu karena urutan kolom berubah (CASCADE untuk hapus dependensi)
DROP VIEW IF EXISTS public_isp_stats CASCADE;

CREATE VIEW public_isp_stats AS
WITH corrected AS (
  SELECT *,
    CASE
      WHEN kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
        THEN 'Yogyakarta'
      ELSE region
    END AS region_fixed,
    REGEXP_REPLACE(COALESCE(kabupaten, city), '^(Kota |Kabupaten )', '', 'i') AS city_fixed
  FROM test_samples
  WHERE created_at >= now() - INTERVAL '24 hours'
    AND isp_name IS NOT NULL
    AND is_valid_sample = true
)
SELECT
  isp_name,
  city_fixed                                                      AS city,
  region_fixed                                                    AS region,
  kecamatan,
  kelurahan,
  COUNT(*)                                                        AS total_samples,
  ROUND(AVG(download_mbps)::numeric,          1)                 AS avg_download_mbps,
  ROUND(AVG(upload_mbps)::numeric,            1)                 AS avg_upload_mbps,
  ROUND(AVG(idle_ping_ms)::numeric,           1)                 AS avg_idle_ping_ms,
  ROUND(AVG(download_loaded_ping_ms)::numeric,1)                 AS avg_loaded_ping_ms,
  ROUND(AVG(packet_loss_pct)::numeric,        2)                 AS avg_packet_loss_pct,
  MODE() WITHIN GROUP (ORDER BY bufferbloat_grade)               AS common_bloat_grade,
  MODE() WITHIN GROUP (ORDER BY inferred_network)                AS common_network_type,
  MODE() WITHIN GROUP (ORDER BY location_source)                 AS location_source
FROM corrected
GROUP BY isp_name, city_fixed, region_fixed, kecamatan, kelurahan
ORDER BY total_samples DESC;

GRANT SELECT ON public_isp_stats TO anon, authenticated;

-- ── Archive table (for rows > 30 days old) ───────────────────
CREATE TABLE IF NOT EXISTS daily_isp_summary (
  id                 BIGSERIAL    PRIMARY KEY,
  summary_date       DATE         NOT NULL,
  isp_name           TEXT         NOT NULL,
  city               TEXT,
  kecamatan          TEXT,
  kabupaten          TEXT,
  country            TEXT,
  sample_count       INTEGER      NOT NULL,
  avg_download_mbps  FLOAT8,
  avg_upload_mbps    FLOAT8,
  avg_ping_ms        FLOAT8,
  avg_jitter_ms      FLOAT8,
  avg_packet_loss    FLOAT8,
  common_bloat_grade TEXT,
  UNIQUE (summary_date, isp_name, city, kecamatan)
);

-- ── Rollup + prune function ───────────────────────────────────
CREATE OR REPLACE FUNCTION rollup_and_prune_old_samples()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  cutoff TIMESTAMPTZ := now() - INTERVAL '30 days';
BEGIN
  INSERT INTO daily_isp_summary (
    summary_date, isp_name, city, kecamatan, kabupaten, country,
    sample_count, avg_download_mbps, avg_upload_mbps, avg_ping_ms,
    avg_jitter_ms, avg_packet_loss, common_bloat_grade
  )
  SELECT
    DATE(created_at),
    isp_name, city, kecamatan, kabupaten, country,
    COUNT(*),
    ROUND(AVG(download_mbps)::numeric, 2),
    ROUND(AVG(upload_mbps)::numeric,   2),
    ROUND(AVG(idle_ping_ms)::numeric,  2),
    ROUND(AVG(jitter_ms)::numeric,     2),
    ROUND(AVG(packet_loss_pct)::numeric,2),
    MODE() WITHIN GROUP (ORDER BY bufferbloat_grade)
  FROM  test_samples
  WHERE created_at < cutoff
    AND isp_name   IS NOT NULL
    AND is_valid_sample = true
  GROUP BY DATE(created_at), isp_name, city, kecamatan, kabupaten, country
  ON CONFLICT (summary_date, isp_name, city, kecamatan)
  DO UPDATE SET
    sample_count      = EXCLUDED.sample_count,
    avg_download_mbps = EXCLUDED.avg_download_mbps,
    avg_upload_mbps   = EXCLUDED.avg_upload_mbps,
    avg_ping_ms       = EXCLUDED.avg_ping_ms,
    avg_jitter_ms     = EXCLUDED.avg_jitter_ms,
    avg_packet_loss   = EXCLUDED.avg_packet_loss,
    common_bloat_grade= EXCLUDED.common_bloat_grade;

  DELETE FROM test_samples WHERE created_at < cutoff;
END;
$$;

-- Enable pg_cron extension first in Supabase dashboard, then run:
-- SELECT cron.schedule('rollup-daily', '0 2 * * *', 'SELECT rollup_and_prune_old_samples()');

-- ── New env vars required ─────────────────────────────────────
-- AES_KEY   = 32-byte random hex key for IP encryption
--             Generate: openssl rand -hex 32
-- (existing: HMAC_SECRET, TURNSTILE_SECRET,
--            SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY)
-- ============================================================
-- v2.0 — Halaman statistik publik: leaderboard nasional + tren provinsi
-- Aman untuk di-run ulang (idempotent): CREATE OR REPLACE / IF NOT EXISTS
-- ============================================================

-- Tambah kolom region ke arsip harian (province, dari CF regionCode)
ALTER TABLE daily_isp_summary ADD COLUMN IF NOT EXISTS region TEXT;

-- Update rollup function agar region ikut diarsipkan
CREATE OR REPLACE FUNCTION rollup_and_prune_old_samples()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  cutoff TIMESTAMPTZ := now() - INTERVAL '30 days';
BEGIN
  INSERT INTO daily_isp_summary (
    summary_date, isp_name, city, kecamatan, kabupaten, country, region,
    sample_count, avg_download_mbps, avg_upload_mbps, avg_ping_ms,
    avg_jitter_ms, avg_packet_loss, common_bloat_grade
  )
  SELECT
    DATE(created_at),
    isp_name, city, kecamatan, kabupaten, country, region,
    COUNT(*),
    ROUND(AVG(download_mbps)::numeric, 2),
    ROUND(AVG(upload_mbps)::numeric,   2),
    ROUND(AVG(idle_ping_ms)::numeric,  2),
    ROUND(AVG(jitter_ms)::numeric,     2),
    ROUND(AVG(packet_loss_pct)::numeric,2),
    MODE() WITHIN GROUP (ORDER BY bufferbloat_grade)
  FROM  test_samples
  WHERE created_at < cutoff
    AND isp_name   IS NOT NULL
    AND is_valid_sample = true
  GROUP BY DATE(created_at), isp_name, city, kecamatan, kabupaten, country, region
  ON CONFLICT (summary_date, isp_name, city, kecamatan)
  DO UPDATE SET
    sample_count      = EXCLUDED.sample_count,
    avg_download_mbps = EXCLUDED.avg_download_mbps,
    avg_upload_mbps   = EXCLUDED.avg_upload_mbps,
    avg_ping_ms       = EXCLUDED.avg_ping_ms,
    avg_jitter_ms     = EXCLUDED.avg_jitter_ms,
    avg_packet_loss   = EXCLUDED.avg_packet_loss,
    common_bloat_grade= EXCLUDED.common_bloat_grade,
    region            = EXCLUDED.region;

  DELETE FROM test_samples WHERE created_at < cutoff;
END;
$$;

-- Leaderboard ISP nasional (7 hari terakhir, lintas kota/provinsi)
CREATE OR REPLACE VIEW public_isp_national AS
SELECT
  isp_name,
  COUNT(*)                                             AS total_samples,
  ROUND(AVG(download_mbps)::numeric,         1)        AS avg_download_mbps,
  ROUND(AVG(upload_mbps)::numeric,           1)        AS avg_upload_mbps,
  ROUND(AVG(idle_ping_ms)::numeric,          1)        AS avg_idle_ping_ms,
  ROUND(AVG(packet_loss_pct)::numeric,       2)        AS avg_packet_loss_pct,
  MODE() WITHIN GROUP (ORDER BY bufferbloat_grade)     AS common_bloat_grade
FROM  test_samples
WHERE created_at   >= now() - INTERVAL '7 days'
  AND isp_name     IS NOT NULL
  AND is_valid_sample = true
GROUP BY isp_name
ORDER BY avg_download_mbps DESC;

GRANT SELECT ON public_isp_national TO anon, authenticated;

-- Tren harian per provinsi (dari raw test_samples, retensi 30 hari)
DROP VIEW IF EXISTS public_province_trend CASCADE;

CREATE VIEW public_province_trend AS
SELECT
  DATE(created_at) AS day,
  CASE
    WHEN kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
      THEN 'Yogyakarta'
    WHEN city IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta',
                  'Kota Yogyakarta','Kabupaten Bantul','Kabupaten Sleman',
                  'Kabupaten Kulon Progo','Kabupaten Gunungkidul')
      THEN 'Yogyakarta'
    ELSE region
  END AS region,
  COUNT(*)                                      AS total_samples,
  ROUND(AVG(download_mbps)::numeric, 2)         AS avg_download_mbps,
  ROUND(AVG(upload_mbps)::numeric, 2)           AS avg_upload_mbps,
  ROUND(AVG(idle_ping_ms)::numeric, 1)          AS avg_idle_ping_ms
FROM test_samples
WHERE created_at >= now() - INTERVAL '30 days'
  AND download_mbps IS NOT NULL
  AND region IS NOT NULL
  AND is_valid_sample = true
  AND deleted_at IS NULL
GROUP BY DATE(created_at), 2
HAVING COUNT(*) >= 3
ORDER BY day ASC, region ASC;

GRANT SELECT ON public_province_trend TO anon, authenticated;

-- RPC: tren per jam per provinsi (dipakai stats-trend?hours<=48)
-- Region dikoreksi: kabupaten DIY → 'Yogyakarta' (sama seperti public_province_trend)
CREATE OR REPLACE FUNCTION get_province_trend_hourly(p_since timestamptz)
RETURNS TABLE(hour timestamptz, region text, avg_download_mbps numeric,
  avg_upload_mbps numeric, avg_idle_ping_ms numeric, total_samples bigint)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    DATE_TRUNC('hour', created_at),
    CASE
      WHEN kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
        THEN 'Yogyakarta'
      WHEN city IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta',
                    'Kota Yogyakarta','Kabupaten Bantul','Kabupaten Sleman',
                    'Kabupaten Kulon Progo','Kabupaten Gunungkidul')
        THEN 'Yogyakarta'
      ELSE region
    END AS region,
    ROUND(AVG(download_mbps)::numeric, 2),
    ROUND(AVG(upload_mbps)::numeric, 2),
    ROUND(AVG(idle_ping_ms)::numeric, 2),
    COUNT(*)
  FROM test_samples
  WHERE created_at >= p_since
    AND region IS NOT NULL
    AND is_valid_sample = true
  GROUP BY 1, 2
  ORDER BY 1 ASC;
$$;
GRANT EXECUTE ON FUNCTION get_province_trend_hourly(timestamptz) TO anon;


-- ============================================================
-- v2.0 — Alert: fungsi deteksi degradasi ISP
-- ============================================================
CREATE OR REPLACE FUNCTION check_isp_degradation()
RETURNS TABLE(
  isp_name          TEXT,
  recent_dl         NUMERIC,
  recent_ping       NUMERIC,
  recent_n          BIGINT,
  baseline_dl       NUMERIC,
  baseline_ping     NUMERIC,
  baseline_n        BIGINT,
  dl_drop_pct       NUMERIC,
  ping_increase_pct NUMERIC
) LANGUAGE sql SECURITY DEFINER AS $$
  WITH recent AS (
    SELECT isp_name,
           ROUND(AVG(download_mbps)::numeric, 1) AS dl,
           ROUND(AVG(idle_ping_ms)::numeric,  1) AS ping,
           COUNT(*)                               AS n
    FROM   test_samples
    WHERE  created_at >= now() - INTERVAL '1 hour'
      AND  is_valid_sample = true
      AND  isp_name IS NOT NULL
    GROUP  BY isp_name
    HAVING COUNT(*) >= 2
  ),
  baseline AS (
    SELECT isp_name,
           ROUND(AVG(download_mbps)::numeric, 1) AS dl,
           ROUND(AVG(idle_ping_ms)::numeric,  1) AS ping,
           COUNT(*)                               AS n
    FROM   test_samples
    WHERE  created_at BETWEEN now() - INTERVAL '7 hours' AND now() - INTERVAL '1 hour'
      AND  is_valid_sample = true
      AND  isp_name IS NOT NULL
    GROUP  BY isp_name
    HAVING COUNT(*) >= 3
  )
  SELECT r.isp_name,
         r.dl,
         r.ping,
         r.n,
         b.dl,
         b.ping,
         b.n,
         ROUND(((b.dl  - r.dl)   / NULLIF(b.dl,  0) * 100)::numeric, 1),
         ROUND(((r.ping - b.ping) / NULLIF(b.ping, 0) * 100)::numeric, 1)
  FROM   recent r
  JOIN   baseline b USING (isp_name)
  WHERE  r.dl  < b.dl  * 0.7      -- download turun >30%
     OR  r.ping > b.ping * 1.5    -- ping naik >50%
  ORDER  BY ((b.dl - r.dl) / NULLIF(b.dl, 0)) DESC NULLS LAST;
$$;

GRANT EXECUTE ON FUNCTION check_isp_degradation() TO service_role;

-- ============================================================
-- v3.4 — Hapus kolom ai_diagnosis (idempotent)
-- ============================================================

ALTER TABLE test_samples DROP COLUMN IF EXISTS ai_diagnosis CASCADE;

-- Recreate view setelah DROP CASCADE (view public_isp_stats ikut terhapus)
DROP VIEW IF EXISTS public_isp_stats CASCADE;
CREATE VIEW public_isp_stats AS
WITH corrected AS (
  SELECT *,
    CASE
      WHEN kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
        THEN 'Yogyakarta'
      ELSE region
    END AS region_fixed,
    REGEXP_REPLACE(COALESCE(kabupaten, city), '^(Kota |Kabupaten )', '', 'i') AS city_fixed
  FROM test_samples
  WHERE created_at >= now() - INTERVAL '24 hours'
    AND isp_name IS NOT NULL
    AND is_valid_sample = true
    AND deleted_at IS NULL
)
SELECT
  isp_name,
  city_fixed                                                      AS city,
  region_fixed                                                    AS region,
  kecamatan,
  kelurahan,
  COUNT(*)                                                        AS total_samples,
  ROUND(AVG(download_mbps)::numeric,          1)                 AS avg_download_mbps,
  ROUND(AVG(upload_mbps)::numeric,            1)                 AS avg_upload_mbps,
  ROUND(AVG(idle_ping_ms)::numeric,           1)                 AS avg_idle_ping_ms,
  ROUND(AVG(download_loaded_ping_ms)::numeric,1)                 AS avg_loaded_ping_ms,
  ROUND(AVG(packet_loss_pct)::numeric,        2)                 AS avg_packet_loss_pct,
  MODE() WITHIN GROUP (ORDER BY bufferbloat_grade)               AS common_bloat_grade,
  MODE() WITHIN GROUP (ORDER BY inferred_network)                AS common_network_type,
  MODE() WITHIN GROUP (ORDER BY location_source)                 AS location_source
FROM corrected
GROUP BY isp_name, city_fixed, region_fixed, kecamatan, kelurahan
HAVING COUNT(*) >= 2
ORDER BY total_samples DESC;

GRANT SELECT ON public_isp_stats TO anon, authenticated;

-- ── Migration 20261211: Data Quality ─────────────────────────
-- (lihat supabase/migrations/20261211_data_quality.sql untuk detail)

ALTER TABLE test_samples ADD COLUMN IF NOT EXISTS geo_source    TEXT;
ALTER TABLE test_samples ADD COLUMN IF NOT EXISTS invalid_reason TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_valid_sample_per_minute
  ON test_samples (ip_daily_hash, DATE_TRUNC('minute', created_at))
  WHERE is_valid_sample = true AND ip_daily_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION get_db_size_mb()
RETURNS float8
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT pg_database_size(current_database())::float8 / 1024 / 1024;
$$;
GRANT EXECUTE ON FUNCTION get_db_size_mb() TO service_role;

-- ── Grafana Public Dashboard RPCs (20261211_grafana_rpcs.sql) ─
-- Role: grafana_reader (NOLOGIN), grafana_user (login, password di Supabase)
-- Fungsi (semua SECURITY DEFINER, bisa dipanggil grafana_reader & anon):
--   grafana_national_summary(p_hours int)    → ringkasan nasional
--   grafana_hourly_trend(p_hours int)        → time series nasional per jam
--   grafana_province_hourly(p_hours, p_top_n)→ time series per provinsi (top N)
--   grafana_province_stats(p_hours int)      → tabel per provinsi
--   grafana_city_stats(p_hours int)          → tabel top-50 kota
--   grafana_bufferbloat_dist(p_hours int)    → distribusi bufferbloat grade
--   grafana_network_dist(p_hours int)        → distribusi tipe jaringan
--   grafana_activity_pattern(p_days int)     → pola aktivitas per jam (WIB)

-- ── PostGIS + GADM Level 4 (20261211_postgis_gadm.sql) ───────
-- Prasyarat: Extensions → postgis → Enable

CREATE TABLE IF NOT EXISTS gadm_id4 (
  gid       SERIAL PRIMARY KEY,
  name_1    TEXT,   -- Provinsi
  name_2    TEXT,   -- Kabupaten/Kota
  name_3    TEXT,   -- Kecamatan
  name_4    TEXT,   -- Kelurahan/Desa
  geom      geometry(MultiPolygon, 4326)
);

CREATE INDEX IF NOT EXISTS idx_gadm_geom ON gadm_id4 USING GIST(geom);

CREATE OR REPLACE FUNCTION postgis_reverse_geocode(p_lat float8, p_lon float8)
RETURNS TABLE(kelurahan text, kecamatan text, kabupaten text)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT name_4, name_3,
    REGEXP_REPLACE(name_2, '^(Kabupaten |Kota )\s*', '', 'i')
  FROM gadm_id4
  WHERE ST_Contains(geom, ST_SetSRID(ST_Point(p_lon, p_lat), 4326))
  LIMIT 1;
$$;
GRANT EXECUTE ON FUNCTION postgis_reverse_geocode(float8, float8) TO anon, authenticated;

-- location_source values: 'gps' | 'gps_low_accuracy' | 'cf' | 'none'
-- GPS accuracy > 500m → downgrade ke CF fallback (location_source = 'gps_low_accuracy')
