-- RPC publik untuk data agregat per region (dipakai oleh map-summary.js)
-- SECURITY DEFINER: bypass RLS, anon key bisa akses
CREATE OR REPLACE FUNCTION public.get_map_summary_data(p_region TEXT, p_since TIMESTAMPTZ)
RETURNS JSON LANGUAGE SQL SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT json_build_object(
    'avg_dl',   ROUND(AVG(download_mbps)::numeric, 1),
    'avg_ul',   ROUND(AVG(upload_mbps)::numeric, 1),
    'avg_ping', ROUND(AVG(idle_ping_ms)::numeric, 0),
    'n',        COUNT(*)
  )
  FROM test_samples
  WHERE region = p_region
    AND created_at >= p_since
    AND is_valid_sample = true;
$$;

GRANT EXECUTE ON FUNCTION public.get_map_summary_data(TEXT, TIMESTAMPTZ) TO anon;
