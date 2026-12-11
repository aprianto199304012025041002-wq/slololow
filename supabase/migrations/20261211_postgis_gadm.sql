-- ============================================================
-- SlololoW v3.6 — PostGIS spatial geocoding
-- Jalankan di Supabase SQL Editor (idempotent)
--
-- Prasyarat:
--   1. Extensions → postgis → Enable (di Supabase dashboard)
--   2. Tabel gadm_id4 sudah ter-import (lihat ROADMAP.md v3.6)
-- ============================================================

-- ── 1. Tabel batas wilayah GADM Level 4 ─────────────────────
CREATE TABLE IF NOT EXISTS gadm_id4 (
  gid       SERIAL PRIMARY KEY,
  name_1    TEXT,   -- Provinsi
  name_2    TEXT,   -- Kabupaten/Kota
  name_3    TEXT,   -- Kecamatan
  name_4    TEXT,   -- Kelurahan/Desa
  geom      geometry(MultiPolygon, 4326)
);

CREATE INDEX IF NOT EXISTS idx_gadm_geom ON gadm_id4 USING GIST(geom);

-- ── 2. RPC: reverse geocode via PostGIS ─────────────────────
-- Dipanggil oleh analyze.js sebagai primary lookup
-- Fallback ke Nominatim jika tidak ada hasil
CREATE OR REPLACE FUNCTION postgis_reverse_geocode(p_lat float8, p_lon float8)
RETURNS TABLE(kelurahan text, kecamatan text, kabupaten text)
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT
    name_4,
    name_3,
    REGEXP_REPLACE(name_2, '^(Kabupaten |Kota )\s*', '', 'i')
  FROM gadm_id4
  WHERE ST_Contains(geom, ST_SetSRID(ST_Point(p_lon, p_lat), 4326))
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION postgis_reverse_geocode(float8, float8) TO anon, authenticated;

-- ── 3. Backfill data lama yang null ─────────────────────────
-- Jalankan SETELAH gadm_id4 ter-import
-- UPDATE test_samples t
-- SET
--   kelurahan = g.name_4,
--   kecamatan = g.name_3,
--   kabupaten = REGEXP_REPLACE(g.name_2, '^(Kabupaten |Kota )', '', 'i')
-- FROM gadm_id4 g
-- WHERE ST_Contains(g.geom, ST_SetSRID(ST_Point(t.longitude, t.latitude), 4326))
--   AND t.latitude  IS NOT NULL
--   AND t.longitude IS NOT NULL
--   AND t.kecamatan IS NULL;
