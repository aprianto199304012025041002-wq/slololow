/**
 * _lib/logger.js — Structured JSON logger untuk CF Workers
 * Output di-capture CF Workers Logs (Cloudflare dashboard).
 * Format: { level, fn, event, ms?, ray?, ...extra }
 */

export function makeLogger(fn, ray = '') {
  const base = { fn, ray: ray || undefined };

  return {
    info:  (event, extra = {}) => _emit('info',  base, event, extra),
    warn:  (event, extra = {}) => _emit('warn',  base, event, extra),
    error: (event, extra = {}) => _emit('error', base, event, extra),
  };
}

function _emit(level, base, event, extra) {
  // JSON satu baris — mudah di-query di CF Workers Logs
  console.log(JSON.stringify({ level, ...base, event, ...extra }));
}
