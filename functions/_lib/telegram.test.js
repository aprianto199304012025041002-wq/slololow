import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sendTelegram, formatIspAlert } from './telegram.js';

describe('formatIspAlert', () => {
  const baseIsp = {
    isp_name: 'ISP Test', dl_drop_pct: 35, recent_dl: 10, baseline_dl: 15,
    ping_increase_pct: 60, recent_ping: 80, baseline_ping: 50,
    recent_n: 5, baseline_n: 10,
  };

  it('mengandung nama ISP', () => {
    expect(formatIspAlert(baseIsp)).toContain('ISP Test');
  });

  it('mengandung persen drop download', () => {
    expect(formatIspAlert(baseIsp)).toContain('35%');
  });

  it('mengandung persen naik ping', () => {
    expect(formatIspAlert(baseIsp)).toContain('60%');
  });

  it('pakai statsUrl default', () => {
    expect(formatIspAlert(baseIsp)).toContain('slololow.pages.dev');
  });

  it('pakai statsUrl custom', () => {
    expect(formatIspAlert(baseIsp, 'https://custom.example.com/stats')).toContain('custom.example.com');
  });

  it('tidak tampilkan download jika dl_drop_pct = 0', () => {
    const isp = { ...baseIsp, dl_drop_pct: 0 };
    expect(formatIspAlert(isp)).not.toContain('Download');
  });

  it('tidak tampilkan ping jika ping_increase_pct = 0', () => {
    const isp = { ...baseIsp, ping_increase_pct: 0 };
    expect(formatIspAlert(isp)).not.toContain('Ping');
  });
});

describe('sendTelegram', () => {
  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('tidak fetch jika token kosong', async () => {
    await sendTelegram({}, 'pesan');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('tidak fetch jika chat_id kosong', async () => {
    await sendTelegram({ TELEGRAM_BOT_TOKEN: 'tok' }, 'pesan');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fetch ke API Telegram jika env lengkap', async () => {
    const env = { TELEGRAM_BOT_TOKEN: 'tok123', TELEGRAM_CHAT_ID: '-100' };
    await sendTelegram(env, 'halo');
    expect(global.fetch).toHaveBeenCalledOnce();
    expect(global.fetch.mock.calls[0][0]).toContain('tok123');
  });

  it('tidak throw jika fetch gagal', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('network'));
    const env = { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '-1' };
    await expect(sendTelegram(env, 'test')).resolves.toBeUndefined();
  });
});
