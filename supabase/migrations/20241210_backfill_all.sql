-- Backfill komprehensif — jalankan di Supabase SQL Editor
-- Aman dijalankan berulang (idempotent via WHERE condition)

-- ============================================================
-- 1. FIX REGION DIY
--    Bantul/Sleman/Gunungkidul/Kulon Progo selalu masuk Yogyakarta
-- ============================================================

UPDATE test_samples
SET region = 'Yogyakarta'
WHERE (
  LOWER(kabupaten) IN ('sleman','bantul','kulon progo','gunungkidul','yogyakarta',
                        'kota yogyakarta','kabupaten bantul','kabupaten sleman',
                        'kabupaten gunungkidul','kabupaten kulon progo')
  OR
  LOWER(city) IN ('sleman','bantul','kulon progo','gunungkidul','yogyakarta',
                   'kota yogyakarta','kabupaten bantul','kabupaten sleman',
                   'kabupaten gunungkidul','kabupaten kulon progo')
)
AND region <> 'Yogyakarta';

-- ============================================================
-- 2. FIX INFERRED_NETWORK — Mobile ASN → 4G/LTE
-- ============================================================

UPDATE test_samples
SET inferred_network = '4G/LTE'
WHERE isp_asn IN (
  '17974','132897','10021','135671','141833','23693',  -- Telkomsel
  '24203','55836','138474','4761',                      -- Indosat Ooredoo / IOH B2B
  '24278','138527','133798',                            -- XL Axiata / XLSMART
  '10005','135773',                                     -- Tri Hutchison
  '38783','138731'                                      -- Smartfren
);

-- ============================================================
-- 3. FIX INFERRED_NETWORK — Fixed broadband ASN → Fiber/Cable
-- ============================================================

UPDATE test_samples
SET inferred_network = CASE
  WHEN download_mbps >= 500 THEN 'Fiber 10G'
  WHEN download_mbps >= 50  THEN 'Fiber'
  ELSE 'Cable/HFC'
END
WHERE isp_asn IN (
  '7713','17451',       -- Telkom / IndiHome
  '55699','134823',     -- Biznet
  '45727',              -- MyRepublic
  '9341',               -- First Media
  '45292',              -- MNC Play
  '139029','138589',    -- Iconnet (PLN)
  '38193',              -- Moratel
  '17553',              -- Linknet
  '23671',              -- LIFEMEDIA
  '131706'              -- Infrastruktur Terabit Jawa
);

-- ============================================================
-- 4. FIX INFERRED_NETWORK — ASN tidak dikenal → heuristik kecepatan
-- ============================================================

UPDATE test_samples
SET inferred_network = CASE
  WHEN download_mbps >= 500 THEN 'Fiber 10G'
  WHEN download_mbps >= 100 THEN 'Fiber'
  WHEN download_mbps >= 20  THEN 'Cable/HFC'
  WHEN download_mbps >= 5   THEN 'DSL'
  ELSE 'Unknown'
END
WHERE isp_asn NOT IN (
  '17974','132897','10021','135671','141833','23693',
  '24203','55836','138474','4761',
  '24278','138527','133798',
  '10005','135773',
  '38783','138731',
  '7713','17451',
  '55699','134823',
  '45727',
  '9341',
  '45292',
  '139029','138589',
  '38193',
  '17553',
  '23671',
  '131706'
);

-- ============================================================
-- VERIFIKASI
-- ============================================================

SELECT 'region DIY' AS check, COUNT(*) AS total_fixed
FROM test_samples WHERE region = 'Yogyakarta';

SELECT 'inferred_network' AS check, inferred_network, COUNT(*) AS n
FROM test_samples
GROUP BY inferred_network
ORDER BY n DESC;
