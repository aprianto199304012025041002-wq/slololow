-- RPC: get_regional_context
-- Dipanggil oleh analyze.js via anon key (SECURITY DEFINER bypass RLS).
-- Return rata-rata DL/ping kota + ISP yang sama dalam 24 jam terakhir.
CREATE OR REPLACE FUNCTION public.get_regional_context(
  p_city   TEXT,
  p_asn    TEXT,
  p_since  TIMESTAMPTZ
)
RETURNS JSON
LANGUAGE SQL
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT json_build_object(
    'city_avg_dl',   ROUND(AVG(download_mbps)::numeric, 1),
    'city_avg_ping', ROUND(AVG(idle_ping_ms)::numeric, 0),
    'city_n',        COUNT(*),
    'isp_avg_dl',    ROUND(AVG(CASE WHEN isp_asn = p_asn THEN download_mbps END)::numeric, 1),
    'isp_n',         COUNT(CASE WHEN isp_asn = p_asn THEN 1 END)
  )
  FROM test_samples
  WHERE city = p_city
    AND created_at >= p_since
    AND is_valid_sample = true;
$$;

GRANT EXECUTE ON FUNCTION public.get_regional_context(TEXT, TEXT, TIMESTAMPTZ) TO anon;
