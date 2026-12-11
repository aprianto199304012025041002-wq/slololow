import { describe, it, expect } from 'vitest';
import { fixRegion, inferNetworkByASN } from './geo.js';

// ── fixRegion ─────────────────────────────────────────────────────────────────

describe('fixRegion', () => {
  it('koreksi kabupaten DIY ke Yogyakarta', () => {
    expect(fixRegion('Central Java', 'Sleman',      null)).toBe('Yogyakarta');
    expect(fixRegion('Central Java', 'Bantul',      null)).toBe('Yogyakarta');
    expect(fixRegion('Central Java', 'Kulon Progo', null)).toBe('Yogyakarta');
    expect(fixRegion('Central Java', 'Gunungkidul', null)).toBe('Yogyakarta');
    expect(fixRegion('Central Java', 'Yogyakarta',  null)).toBe('Yogyakarta');
  });

  it('koreksi city DIY ke Yogyakarta jika kabupaten null', () => {
    expect(fixRegion('Central Java', null, 'Kota Yogyakarta')).toBe('Yogyakarta');
    expect(fixRegion('Central Java', null, 'Kabupaten Sleman')).toBe('Yogyakarta');
    expect(fixRegion('Central Java', null, 'Sleman')).toBe('Yogyakarta');
  });

  it('case-insensitive', () => {
    expect(fixRegion('Central Java', 'SLEMAN', null)).toBe('Yogyakarta');
    expect(fixRegion('Central Java', null, 'kota yogyakarta')).toBe('Yogyakarta');
  });

  it('tidak mengubah region non-DIY', () => {
    expect(fixRegion('West Java',    'Bandung',  null)).toBe('West Java');
    expect(fixRegion('East Java',    'Surabaya', null)).toBe('East Java');
    expect(fixRegion('Central Java', 'Semarang', null)).toBe('Central Java');
  });

  it('return region apa adanya jika kabupaten dan city null', () => {
    expect(fixRegion('Central Java', null, null)).toBe('Central Java');
    expect(fixRegion(null,           null, null)).toBe(null);
  });

  it('kabupaten takes precedence over city', () => {
    // kabupaten Sleman (DIY) tapi city Jakarta — harus jadi Yogyakarta
    expect(fixRegion('Central Java', 'Sleman', 'Jakarta')).toBe('Yogyakarta');
  });
});

// ── inferNetworkByASN ─────────────────────────────────────────────────────────

describe('inferNetworkByASN', () => {
  it('ASN mobile → 4G/LTE', () => {
    expect(inferNetworkByASN('17974', 20)).toBe('4G/LTE');  // Telkomsel
    expect(inferNetworkByASN('10021', 50)).toBe('4G/LTE');  // Indosat
    expect(inferNetworkByASN('23693', 5)).toBe('4G/LTE');   // XL
  });

  it('ASN fixed dengan speed tinggi → Fiber', () => {
    expect(inferNetworkByASN('7713', 200)).toBe('Fiber');   // Telkom IndiHome
    expect(inferNetworkByASN('7713', 600)).toBe('Fiber 10G');
    expect(inferNetworkByASN('7713', 30)).toBe('Cable/HFC');
  });

  it('ASN unknown — klasifikasi by speed', () => {
    expect(inferNetworkByASN('99999', 600)).toBe('Fiber 10G');
    expect(inferNetworkByASN('99999', 150)).toBe('Fiber');
    expect(inferNetworkByASN('99999', 50)).toBe('Cable/HFC');
    expect(inferNetworkByASN('99999', 10)).toBe('DSL');
    expect(inferNetworkByASN('99999', 2)).toBe('Unknown');
  });

  it('boundary speed tepat', () => {
    expect(inferNetworkByASN('99999', 500)).toBe('Fiber 10G'); // >= 500
    expect(inferNetworkByASN('99999', 499)).toBe('Fiber');
    expect(inferNetworkByASN('99999', 100)).toBe('Fiber');     // >= 100
    expect(inferNetworkByASN('99999', 99)).toBe('Cable/HFC');
    expect(inferNetworkByASN('99999', 20)).toBe('Cable/HFC');  // >= 20
    expect(inferNetworkByASN('99999', 19)).toBe('DSL');
    expect(inferNetworkByASN('99999', 5)).toBe('DSL');         // >= 5
    expect(inferNetworkByASN('99999', 4)).toBe('Unknown');
  });

  it('ASN null/undefined/kosong → klasifikasi by speed', () => {
    expect(inferNetworkByASN(null, 150)).toBe('Fiber');
    expect(inferNetworkByASN(undefined, 10)).toBe('DSL');
    expect(inferNetworkByASN('', 2)).toBe('Unknown');
  });
});
