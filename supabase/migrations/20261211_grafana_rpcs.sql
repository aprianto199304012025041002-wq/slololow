-- ============================================================
-- SlololoW — Grafana Public Dashboard RPCs
-- Jalankan di Supabase SQL Editor (idempotent: CREATE OR REPLACE)
--
-- Tujuan: ekspos data agregat anonim ke Grafana via PostgreSQL
-- datasource, tanpa memberi akses ke raw rows / nama ISP.
--
-- LANGKAH SETELAH JALANKAN SQL INI:
--   1. Ganti 'GANTI_PASSWORD_AMAN' dengan password acak yang kuat
--   2. Simpan password itu untuk diisi di Grafana datasource
-- ============================================================

-- ── Dedicated read-only role untuk Grafana ───────────────────
-- Role tanpa login (hak akses dikumpulkan di sini)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'grafana_reader') THEN
    CREATE ROLE grafana_reader NOLOGIN;
  END IF;
END $$;

-- User login yang dipakai Grafana (ganti password-nya!)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'grafana_user') THEN
    CREATE USER grafana_user WITH PASSWORD 'GANTI_PASSWORD_AMAN';
  END IF;
END $$;
GRANT grafana_reader TO grafana_user;

-- Pastikan grafana_user tidak bisa SELECT tabel langsung
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM grafana_reader;
REVOKE ALL ON SCHEMA public FROM grafana_reader;
GRANT USAGE ON SCHEMA public TO grafana_reader;
-- (hanya bisa memanggil fungsi grafana_* di bawah)


-- ── 1. Ringkasan nasional (stat panels) ─────────────────────
-- Cocok untuk panel: Total Tes, Avg Download, Avg Ping
CREATE OR REPLACE FUNCTION grafana_national_summary(p_hours int DEFAULT 24)
RETURNS TABLE(
  total_tests      bigint,
  avg_dl           numeric,
  avg_ul           numeric,
  avg_ping         numeric,
  avg_jitter       numeric,
  active_provinces bigint,
  active_cities    bigint
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    COUNT(*)                                                        AS total_tests,
    ROUND(AVG(download_mbps)::numeric,  1)                         AS avg_dl,
    ROUND(AVG(upload_mbps)::numeric,    1)                         AS avg_ul,
    ROUND(AVG(idle_ping_ms)::numeric,   0)                         AS avg_ping,
    ROUND(AVG(jitter_ms)::numeric,      1)                         AS avg_jitter,
    COUNT(DISTINCT region)                                          AS active_provinces,
    COUNT(DISTINCT COALESCE(kabupaten, city))                       AS active_cities
  FROM test_samples
  WHERE created_at >= now() - (p_hours || ' hours')::interval
    AND is_valid_sample = true
$$;
GRANT EXECUTE ON FUNCTION grafana_national_summary(int) TO grafana_reader, anon;


-- ── 2. Tren nasional per jam (time series panel) ─────────────
-- Kolom `time` wajib untuk Grafana time series
CREATE OR REPLACE FUNCTION grafana_hourly_trend(p_hours int DEFAULT 24)
RETURNS TABLE(
  time        timestamptz,
  avg_dl      numeric,
  avg_ul      numeric,
  avg_ping    numeric,
  total_tests bigint
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    DATE_TRUNC('hour', created_at) AS time,
    ROUND(AVG(download_mbps)::numeric, 1),
    ROUND(AVG(upload_mbps)::numeric,   1),
    ROUND(AVG(idle_ping_ms)::numeric,  0),
    COUNT(*)
  FROM test_samples
  WHERE created_at >= now() - (p_hours || ' hours')::interval
    AND is_valid_sample = true
  GROUP BY 1
  ORDER BY 1 ASC
$$;
GRANT EXECUTE ON FUNCTION grafana_hourly_trend(int) TO grafana_reader, anon;


-- ── 3. Tren per provinsi per jam (multi-line chart) ──────────
-- Grafana: gunakan "Format as: Time series", field time + region + avg_dl
CREATE OR REPLACE FUNCTION grafana_province_hourly(
  p_hours  int DEFAULT 24,
  p_top_n  int DEFAULT 5
)
RETURNS TABLE(
  time        timestamptz,
  region      text,
  avg_dl      numeric,
  total_tests bigint
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  WITH top_regions AS (
    SELECT
      CASE
        WHEN kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
          THEN 'Yogyakarta'
        ELSE r.region
      END AS region,
      COUNT(*) AS n
    FROM test_samples r
    WHERE created_at >= now() - (p_hours || ' hours')::interval
      AND region IS NOT NULL
      AND is_valid_sample = true
    GROUP BY 1
    ORDER BY n DESC
    LIMIT p_top_n
  )
  SELECT
    DATE_TRUNC('hour', ts.created_at) AS time,
    CASE
      WHEN ts.kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
        THEN 'Yogyakarta'
      ELSE ts.region
    END AS region,
    ROUND(AVG(ts.download_mbps)::numeric, 1) AS avg_dl,
    COUNT(*) AS total_tests
  FROM test_samples ts
  JOIN top_regions tr ON (
    CASE
      WHEN ts.kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
        THEN 'Yogyakarta'
      ELSE ts.region
    END = tr.region
  )
  WHERE ts.created_at >= now() - (p_hours || ' hours')::interval
    AND ts.is_valid_sample = true
  GROUP BY 1, 2
  ORDER BY 1 ASC, 2 ASC
$$;
GRANT EXECUTE ON FUNCTION grafana_province_hourly(int, int) TO grafana_reader, anon;


-- ── 4. Statistik per provinsi (table / bar chart) ────────────
CREATE OR REPLACE FUNCTION grafana_province_stats(p_hours int DEFAULT 24)
RETURNS TABLE(
  region      text,
  avg_dl      numeric,
  avg_ul      numeric,
  avg_ping    numeric,
  avg_jitter  numeric,
  avg_loss    numeric,
  total_tests bigint
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    CASE
      WHEN kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
        THEN 'Yogyakarta'
      ELSE region
    END AS region,
    ROUND(AVG(download_mbps)::numeric,   1) AS avg_dl,
    ROUND(AVG(upload_mbps)::numeric,     1) AS avg_ul,
    ROUND(AVG(idle_ping_ms)::numeric,    0) AS avg_ping,
    ROUND(AVG(jitter_ms)::numeric,       1) AS avg_jitter,
    ROUND(AVG(packet_loss_pct)::numeric, 2) AS avg_loss,
    COUNT(*)                                AS total_tests
  FROM test_samples
  WHERE created_at >= now() - (p_hours || ' hours')::interval
    AND region IS NOT NULL
    AND is_valid_sample = true
  GROUP BY 1
  HAVING COUNT(*) >= 3
  ORDER BY total_tests DESC
$$;
GRANT EXECUTE ON FUNCTION grafana_province_stats(int) TO grafana_reader, anon;


-- ── 5. Statistik per kota top-50 (table panel) ───────────────
CREATE OR REPLACE FUNCTION grafana_city_stats(p_hours int DEFAULT 24)
RETURNS TABLE(
  city        text,
  region      text,
  avg_dl      numeric,
  avg_ul      numeric,
  avg_ping    numeric,
  total_tests bigint
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    REGEXP_REPLACE(COALESCE(kabupaten, city), '^(Kota |Kabupaten )', '', 'i') AS city,
    CASE
      WHEN kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
        THEN 'Yogyakarta'
      ELSE region
    END AS region,
    ROUND(AVG(download_mbps)::numeric, 1) AS avg_dl,
    ROUND(AVG(upload_mbps)::numeric,   1) AS avg_ul,
    ROUND(AVG(idle_ping_ms)::numeric,  0) AS avg_ping,
    COUNT(*) AS total_tests
  FROM test_samples
  WHERE created_at >= now() - (p_hours || ' hours')::interval
    AND is_valid_sample = true
    AND (kabupaten IS NOT NULL OR city IS NOT NULL)
  GROUP BY 1, 2
  HAVING COUNT(*) >= 3
  ORDER BY total_tests DESC
  LIMIT 50
$$;
GRANT EXECUTE ON FUNCTION grafana_city_stats(int) TO grafana_reader, anon;


-- ── 6. Distribusi bufferbloat grade (pie / bar chart) ────────
CREATE OR REPLACE FUNCTION grafana_bufferbloat_dist(p_hours int DEFAULT 24)
RETURNS TABLE(
  grade text,
  count bigint,
  pct   numeric
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  WITH total AS (
    SELECT COUNT(*) AS n
    FROM test_samples
    WHERE created_at >= now() - (p_hours || ' hours')::interval
      AND bufferbloat_grade IS NOT NULL
      AND is_valid_sample = true
  )
  SELECT
    bufferbloat_grade AS grade,
    COUNT(*) AS count,
    ROUND(COUNT(*) * 100.0 / NULLIF((SELECT n FROM total), 0), 1) AS pct
  FROM test_samples
  WHERE created_at >= now() - (p_hours || ' hours')::interval
    AND bufferbloat_grade IS NOT NULL
    AND is_valid_sample = true
  GROUP BY bufferbloat_grade
  ORDER BY grade
$$;
GRANT EXECUTE ON FUNCTION grafana_bufferbloat_dist(int) TO grafana_reader, anon;


-- ── 7. Distribusi tipe jaringan (pie chart) ──────────────────
CREATE OR REPLACE FUNCTION grafana_network_dist(p_hours int DEFAULT 24)
RETURNS TABLE(
  network_type text,
  count        bigint,
  avg_dl       numeric
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    COALESCE(inferred_network, 'Unknown') AS network_type,
    COUNT(*) AS count,
    ROUND(AVG(download_mbps)::numeric, 1) AS avg_dl
  FROM test_samples
  WHERE created_at >= now() - (p_hours || ' hours')::interval
    AND is_valid_sample = true
  GROUP BY inferred_network
  ORDER BY count DESC
$$;
GRANT EXECUTE ON FUNCTION grafana_network_dist(int) TO grafana_reader, anon;


-- ── 8. Pola aktivitas per jam dalam sehari (heatmap) ─────────
-- Cocok untuk Grafana Heatmap panel (jam 0-23 vs hari)
CREATE OR REPLACE FUNCTION grafana_activity_pattern(p_days int DEFAULT 7)
RETURNS TABLE(
  hour_of_day int,
  total_tests bigint,
  avg_dl      numeric
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    EXTRACT(HOUR FROM created_at AT TIME ZONE 'Asia/Jakarta')::int AS hour_of_day,
    COUNT(*) AS total_tests,
    ROUND(AVG(download_mbps)::numeric, 1) AS avg_dl
  FROM test_samples
  WHERE created_at >= now() - (p_days || ' days')::interval
    AND is_valid_sample = true
  GROUP BY 1
  ORDER BY 1
$$;
GRANT EXECUTE ON FUNCTION grafana_activity_pattern(int) TO grafana_reader, anon;


-- ── Verifikasi: test semua fungsi ────────────────────────────
-- Jalankan baris ini satu per satu untuk memastikan berhasil:
-- SELECT * FROM grafana_national_summary();
-- SELECT * FROM grafana_hourly_trend(24) LIMIT 5;
-- SELECT * FROM grafana_province_hourly(24, 5) LIMIT 10;
-- SELECT * FROM grafana_province_stats(24);
-- SELECT * FROM grafana_city_stats(24) LIMIT 10;
-- SELECT * FROM grafana_bufferbloat_dist(24);
-- SELECT * FROM grafana_network_dist(24);
-- SELECT * FROM grafana_activity_pattern(7);
