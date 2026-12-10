-- Backfill region untuk seluruh Jawa berdasarkan kabupaten/kota
-- Aman dijalankan berulang (idempotent)

-- ============================================================
-- DKI JAKARTA
-- ============================================================
UPDATE test_samples SET region = 'Jakarta'
WHERE LOWER(kabupaten) IN (
  'jakarta pusat','jakarta utara','jakarta selatan','jakarta barat','jakarta timur',
  'kepulauan seribu','kota jakarta pusat','kota jakarta utara','kota jakarta selatan',
  'kota jakarta barat','kota jakarta timur'
) OR LOWER(city) IN (
  'jakarta','jakarta pusat','jakarta utara','jakarta selatan','jakarta barat','jakarta timur',
  'north jakarta','south jakarta','west jakarta','east jakarta','central jakarta'
);

-- ============================================================
-- BANTEN
-- ============================================================
UPDATE test_samples SET region = 'Banten'
WHERE LOWER(kabupaten) IN (
  'tangerang','serang','lebak','pandeglang',
  'kota tangerang','kota tangerang selatan','kota serang','kota cilegon',
  'tangerang selatan','cilegon'
) OR LOWER(city) IN (
  'tangerang','serang','cilegon','lebak','pandeglang','tangerang selatan',
  'south tangerang'
);

-- ============================================================
-- JAWA BARAT
-- ============================================================
UPDATE test_samples SET region = 'West Java'
WHERE LOWER(kabupaten) IN (
  'bandung','bekasi','bogor','ciamis','cianjur','cirebon','depok','garut',
  'indramayu','karawang','kuningan','majalengka','pangandaran','purwakarta',
  'subang','sukabumi','sumedang','tasikmalaya',
  'kota bandung','kota bekasi','kota bogor','kota cirebon','kota depok',
  'kota sukabumi','kota tasikmalaya','kota cimahi','kota banjar',
  'cimahi','banjar'
) OR LOWER(city) IN (
  'bandung','bekasi','bogor','ciamis','cianjur','cirebon','depok','garut',
  'indramayu','karawang','kuningan','majalengka','pangandaran','purwakarta',
  'subang','sukabumi','sumedang','tasikmalaya','cimahi','banjar'
);

-- ============================================================
-- JAWA TENGAH
-- ============================================================
UPDATE test_samples SET region = 'Central Java'
WHERE LOWER(kabupaten) IN (
  'banjarnegara','banyumas','batang','blora','boyolali','brebes','cilacap',
  'demak','grobogan','jepara','karanganyar','kebumen','kendal','klaten',
  'kudus','magelang','pati','pekalongan','pemalang','purbalingga','purworejo',
  'rembang','semarang','sragen','sukoharjo','tegal','temanggung','wonogiri',
  'wonosobo',
  'kota semarang','kota surakarta','kota solo','kota magelang','kota pekalongan',
  'kota tegal','kota salatiga',
  'surakarta','solo','salatiga'
) OR LOWER(city) IN (
  'semarang','surakarta','solo','magelang','pekalongan','tegal','salatiga',
  'klaten','kudus','jepara','demak','kendal','batang','brebes','cilacap',
  'purwokerto','banyumas','kebumen','purworejo','wonosobo','temanggung',
  'boyolali','sragen','karanganyar','wonogiri','sukoharjo','blora','rembang',
  'pati','grobogan','purbalingga','banjarnegara','pemalang'
);

-- ============================================================
-- DIY — YOGYAKARTA
-- ============================================================
UPDATE test_samples SET region = 'Yogyakarta'
WHERE LOWER(kabupaten) IN (
  'sleman','bantul','kulon progo','gunungkidul','yogyakarta',
  'kota yogyakarta','kabupaten bantul','kabupaten sleman',
  'kabupaten gunungkidul','kabupaten kulon progo'
) OR LOWER(city) IN (
  'sleman','bantul','kulon progo','gunungkidul','yogyakarta',
  'kota yogyakarta','kabupaten bantul','kabupaten sleman',
  'kabupaten gunungkidul','kabupaten kulon progo'
);

-- ============================================================
-- JAWA TIMUR
-- ============================================================
UPDATE test_samples SET region = 'East Java'
WHERE LOWER(kabupaten) IN (
  'bangkalan','banyuwangi','blitar','bojonegoro','bondowoso','gresik',
  'jember','jombang','kediri','lamongan','lumajang','madiun','magetan',
  'malang','mojokerto','nganjuk','ngawi','pacitan','pamekasan','pasuruan',
  'ponorogo','probolinggo','sampang','sidoarjo','situbondo','sumenep',
  'trenggalek','tuban','tulungagung',
  'kota surabaya','kota malang','kota blitar','kota kediri','kota madiun',
  'kota mojokerto','kota pasuruan','kota probolinggo','kota batu',
  'surabaya','batu'
) OR LOWER(city) IN (
  'surabaya','malang','blitar','kediri','madiun','mojokerto','pasuruan',
  'probolinggo','batu','bangkalan','banyuwangi','bojonegoro','bondowoso',
  'gresik','jember','jombang','lamongan','lumajang','magetan','nganjuk',
  'ngawi','pacitan','pamekasan','ponorogo','sampang','sidoarjo','situbondo',
  'sumenep','trenggalek','tuban','tulungagung'
);

-- ============================================================
-- VERIFIKASI
-- ============================================================
SELECT region, COUNT(*) AS n
FROM test_samples
WHERE region IN ('Jakarta','Banten','West Java','Central Java','Yogyakarta','East Java')
GROUP BY region
ORDER BY n DESC;
