-- ============================================================
-- Migration: Data Quality Improvements
-- Jalankan di: Supabase Dashboard → SQL Editor
-- Urutan: jalankan semuanya sekaligus (aman, idempotent)
-- ============================================================

-- ── 1. geo_source: lacak asal data geografis ─────────────────
-- Nilai: 'nominatim' | 'postgis' | 'manual' | 'cf_fallback'
ALTER TABLE test_samples
  ADD COLUMN IF NOT EXISTS geo_source TEXT;

-- Backfill baris yang sudah ada berdasarkan location_source
UPDATE test_samples
SET geo_source = CASE
  WHEN kelurahan IS NOT NULL OR kecamatan IS NOT NULL THEN 'nominatim'
  WHEN location_source = 'cf' THEN 'cf_fallback'
  ELSE 'cf_fallback'
END
WHERE geo_source IS NULL;

-- ── 2. invalid_reason: simpan kode alasan sampel tidak valid ─
-- Contoh: 'dl_unrealistic', 'ping_unrealistic', 'ul_zero', dll
ALTER TABLE test_samples
  ADD COLUMN IF NOT EXISTS invalid_reason TEXT;

-- ── 3. Deduplication: max 1 sampel valid per IP per menit ────
-- Mencegah spam/bot yang rotate IP atau kirim burst request.
-- ON CONFLICT di analyze.js akan return 429 jika index ini triggered.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_valid_sample_per_minute
  ON test_samples (ip_daily_hash, DATE_TRUNC('minute', created_at))
  WHERE is_valid_sample = true AND ip_daily_hash IS NOT NULL;

-- ── 4. RPC: get_db_size_mb (untuk keepalive.js DB size alert) ─
-- Mengembalikan ukuran database saat ini dalam MB.
CREATE OR REPLACE FUNCTION get_db_size_mb()
RETURNS float8
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT pg_database_size(current_database())::float8 / 1024 / 1024;
$$;

GRANT EXECUTE ON FUNCTION get_db_size_mb() TO service_role;

-- ── 5. Update view: public_isp_stats → min 5 sampel ──────────
-- Wilayah dengan < 5 sampel tidak ditampilkan ke publik.
-- Alasan: 1-4 sampel tidak statistically meaningful.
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
HAVING COUNT(*) >= 5
ORDER BY total_samples DESC;

GRANT SELECT ON public_isp_stats TO anon, authenticated;

-- ── 6. Update view: public_province_trend → min 3 sampel/hari ─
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
GROUP BY DATE(created_at), 2
HAVING COUNT(*) >= 3
ORDER BY day ASC, region ASC;

GRANT SELECT ON public_province_trend TO anon, authenticated;

-- ── Selesai ───────────────────────────────────────────────────
-- Verifikasi:
--   SELECT column_name FROM information_schema.columns WHERE table_name='test_samples' AND column_name IN ('geo_source','invalid_reason');
--   SELECT indexname FROM pg_indexes WHERE tablename='test_samples' AND indexname='uniq_valid_sample_per_minute';
--   SELECT get_db_size_mb();
