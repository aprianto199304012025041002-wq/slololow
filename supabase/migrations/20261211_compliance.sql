-- ============================================================
-- Migration: Compliance — Hak Hapus Data (UU PDP pasal 33)
-- Jalankan di: Supabase Dashboard → SQL Editor
-- ============================================================

-- Kolom soft delete
ALTER TABLE test_samples
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;

-- Index untuk query cepat baris yang belum dihapus
CREATE INDEX IF NOT EXISTS idx_test_samples_not_deleted
  ON test_samples (created_at DESC)
  WHERE deleted_at IS NULL;

-- RPC get_test_result_public: exclude baris yang sudah di-soft-delete
-- (replace existing function)
CREATE OR REPLACE FUNCTION get_test_result_public(p_id uuid)
RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT row_to_json(r) FROM (
    SELECT
      id, created_at,
      isp_name, isp_asn, inferred_network,
      city, region, kecamatan, kelurahan, kabupaten, country,
      idle_ping_ms, jitter_ms, download_mbps, upload_mbps,
      download_loaded_ping_ms, upload_loaded_ping_ms,
      packet_loss_pct, bufferbloat_grade,
      is_valid_sample, location_source, edge_colo
    FROM test_samples
    WHERE id = p_id
      AND deleted_at IS NULL
  ) r;
$$;

GRANT EXECUTE ON FUNCTION get_test_result_public(uuid) TO anon, authenticated;

-- Verifikasi:
-- SELECT column_name FROM information_schema.columns WHERE table_name='test_samples' AND column_name='deleted_at';
