-- RPC: get_test_result_public
-- Dipanggil oleh result.js via anon key (SECURITY DEFINER bypass RLS).
-- Hanya expose kolom non-sensitif — IP, koordinat GPS, hardware tidak termasuk.
CREATE OR REPLACE FUNCTION public.get_test_result_public(p_id UUID)
RETURNS JSON
LANGUAGE SQL
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT row_to_json(r)
  FROM (
    SELECT
      id, created_at,
      isp_name, city, kabupaten, kecamatan, kelurahan, region, country,
      location_source,
      download_mbps, upload_mbps,
      idle_ping_ms, jitter_ms,
      download_loaded_ping_ms, upload_loaded_ping_ms,
      packet_loss_pct, bufferbloat_grade, inferred_network,
      is_valid_sample, ai_diagnosis
    FROM test_samples
    WHERE id = p_id
    LIMIT 1
  ) r;
$$;

-- Izinkan anon role memanggil function ini
GRANT EXECUTE ON FUNCTION public.get_test_result_public(UUID) TO anon;
