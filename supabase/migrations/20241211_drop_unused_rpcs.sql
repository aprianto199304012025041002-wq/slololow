-- v3.4: hapus RPC yang sudah tidak dipakai setelah penghapusan fitur AI
-- Kedua fungsi ini tidak dipanggil dari kode manapun; revoke anon access terlebih dulu.

REVOKE EXECUTE ON FUNCTION public.get_regional_context(text, text, text) FROM anon, authenticated;
DROP FUNCTION IF EXISTS public.get_regional_context(text, text, text);

REVOKE EXECUTE ON FUNCTION public.get_map_summary_data(text) FROM anon, authenticated;
DROP FUNCTION IF EXISTS public.get_map_summary_data(text);
