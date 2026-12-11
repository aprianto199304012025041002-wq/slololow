/**
 * Shared Telegram notification helper.
 * Dipakai oleh alert-check.js dan keepalive.js.
 */

/**
 * Kirim pesan teks HTML ke Telegram.
 * Tidak throw — gagal diam-diam agar tidak break caller.
 */
export async function sendTelegram(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id:                  env.TELEGRAM_CHAT_ID,
      text,
      parse_mode:               'HTML',
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

/**
 * Format pesan degradasi ISP untuk Telegram.
 */
export function formatIspAlert(isp, statsUrl = 'https://slololow.pages.dev/stats.html') {
  const lines = [
    `🚨 <b>Degradasi ISP Terdeteksi</b>`,
    ``,
    `ISP: <b>${isp.isp_name}</b>`,
  ];
  if (isp.dl_drop_pct > 0) {
    lines.push(
      `📉 Download: <b>${isp.recent_dl} Mbps</b> (baseline: ${isp.baseline_dl} Mbps) ` +
      `→ turun <b>${isp.dl_drop_pct}%</b>`
    );
  }
  if (isp.ping_increase_pct > 0) {
    lines.push(
      `⏱ Ping: <b>${isp.recent_ping} ms</b> (baseline: ${isp.baseline_ping} ms) ` +
      `→ naik <b>${isp.ping_increase_pct}%</b>`
    );
  }
  lines.push(`📊 Sampel: ${isp.recent_n} terbaru / ${isp.baseline_n} baseline`);
  lines.push(``);
  lines.push(`<a href="${statsUrl}">Lihat statistik</a>`);
  return lines.join('\n');
}
