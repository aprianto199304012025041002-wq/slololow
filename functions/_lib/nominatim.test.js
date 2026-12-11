import { describe, it, expect, vi, beforeEach } from 'vitest';
import { reverseGeocode } from './nominatim.js';

// Mock global fetch
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal('AbortSignal', { timeout: () => ({}) });
});

function mockFetch(zoom16 = {}, zoom14 = {}, zoom12 = {}, zoom8 = {}) {
  const makeResponse = data => ({
    ok: true,
    json: async () => data,
  });
  fetch.mockImplementation(url => {
    if (url.includes('zoom=16')) return Promise.resolve(makeResponse(zoom16));
    if (url.includes('zoom=14')) return Promise.resolve(makeResponse(zoom14));
    if (url.includes('zoom=12')) return Promise.resolve(makeResponse(zoom12));
    if (url.includes('zoom=8'))  return Promise.resolve(makeResponse(zoom8));
    return Promise.resolve(makeResponse({}));
  });
}

describe('reverseGeocode', () => {
  it('return {} jika lat atau lon null', async () => {
    expect(await reverseGeocode(null, 110)).toEqual({});
    expect(await reverseGeocode(-7.8, null)).toEqual({});
    expect(await reverseGeocode(null, null)).toEqual({});
  });

  it('ekstrak kelurahan, kecamatan, kabupaten dari response normal', async () => {
    mockFetch(
      { address: { village: 'Condongcatur', city_district: 'Depok' }, display_name: 'Condongcatur, Depok' },
      { address: { municipality: 'Depok' } },
      { address: { county: 'Sleman' } },
      { name: 'Sleman', address: { county: 'Kabupaten Sleman' } },
    );

    const r = await reverseGeocode(-7.75, 110.39);
    expect(r.kelurahan).toBe('Condongcatur');
    expect(r.kecamatan).toBe('Depok');   // zoom=14 municipality
    expect(r.kabupaten).toBe('Sleman');  // dari d8.name
    expect(r.displayAddress).toBe('Condongcatur, Depok');
  });

  it('kecamatan fallback ke zoom=16 jika zoom=14 kosong', async () => {
    mockFetch(
      { address: { village: 'Desa A', city_district: 'Kec B' } },
      { address: {} },
      { address: {} },
      { name: 'Kab C', address: {} },
    );

    const r = await reverseGeocode(-7.0, 110.0);
    expect(r.kecamatan).toBe('Kec B');
  });

  it('hapus prefix Kabupaten/Kota dari kabupaten', async () => {
    mockFetch(
      { address: {} }, { address: {} }, { address: {} },
      { name: 'Kabupaten Sleman', address: {} },
    );

    const r = await reverseGeocode(-7.75, 110.39);
    expect(r.kabupaten).toBe('Sleman');
  });

  it('return {} jika fetch throw', async () => {
    fetch.mockRejectedValue(new Error('network error'));
    const r = await reverseGeocode(-7.75, 110.39);
    expect(r).toEqual({});
  });

  it('kelurahan fallback ke suburb jika village null', async () => {
    mockFetch(
      { address: { suburb: 'Maguwoharjo' } },
      { address: {} }, { address: {} },
      { name: 'Sleman', address: {} },
    );

    const r = await reverseGeocode(-7.75, 110.39);
    expect(r.kelurahan).toBe('Maguwoharjo');
  });
});
