-- ============================================================
-- Migration: Views Fix
-- 1. Tambah deleted_at IS NULL ke semua public views
-- 2. Tambah HAVING threshold (sudah dijalankan via data_quality tapi
--    supabase_schema.sql perlu disync — ini juga memastikan view live benar)
-- Jalankan di: Supabase Dashboard → SQL Editor
-- ============================================================

-- ── public_isp_stats ─────────────────────────────────────────
CREATE OR REPLACE VIEW public_isp_stats AS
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
HAVING COUNT(*) >= 5
ORDER BY total_samples DESC;

GRANT SELECT ON public_isp_stats TO anon, authenticated;

-- ── public_province_trend ─────────────────────────────────────
CREATE OR REPLACE VIEW public_province_trend AS
SELECT
  DATE(created_at)                                               AS day,
  CASE
    WHEN kabupaten IN ('Sleman','Bantul','Kulon Progo','Gunungkidul','Yogyakarta')
      THEN 'Yogyakarta'
    ELSE region
  END AS region,
  COUNT(*)                                                       AS total_samples,
  ROUND(AVG(download_mbps)::numeric, 1)                         AS avg_download_mbps,
  ROUND(AVG(upload_mbps)::numeric,   1)                         AS avg_upload_mbps,
  ROUND(AVG(idle_ping_ms)::numeric,  1)                         AS avg_idle_ping_ms
FROM test_samples
WHERE created_at >= now() - INTERVAL '30 days'
  AND is_valid_sample = true
  AND region IS NOT NULL
  AND deleted_at IS NULL
GROUP BY DATE(created_at), 2
HAVING COUNT(*) >= 3
ORDER BY day ASC, region ASC;

GRANT SELECT ON public_province_trend TO anon, authenticated;

-- ── public_isp_national ───────────────────────────────────────
-- (view ini mungkin juga ada, pastikan filter deleted_at)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.views
    WHERE table_schema = 'public' AND table_name = 'public_isp_national'
  ) THEN
    EXECUTE $v$
      CREATE OR REPLACE VIEW public_isp_national AS
      SELECT
        isp_name,
        COUNT(*)                                    AS total_samples,
        ROUND(AVG(download_mbps)::numeric,  1)     AS avg_download_mbps,
        ROUND(AVG(upload_mbps)::numeric,    1)     AS avg_upload_mbps,
        ROUND(AVG(idle_ping_ms)::numeric,   1)     AS avg_idle_ping_ms,
        ROUND(AVG(packet_loss_pct)::numeric,2)     AS avg_packet_loss_pct,
        MODE() WITHIN GROUP (ORDER BY inferred_network) AS common_network_type
      FROM test_samples
      WHERE created_at >= now() - INTERVAL '7 days'
        AND is_valid_sample = true
        AND isp_name IS NOT NULL
        AND deleted_at IS NULL
      GROUP BY isp_name
      HAVING COUNT(*) >= 5
      ORDER BY avg_download_mbps DESC NULLS LAST;

      GRANT SELECT ON public_isp_national TO anon, authenticated;
    $v$;
  END IF;
END $$;

-- Verifikasi:
-- SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewname LIKE 'public_%';
