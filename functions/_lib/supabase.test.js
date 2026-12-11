import { describe, it, expect } from 'vitest';
import { sbHeaders, sbJsonHeaders, periodToHours } from './supabase.js';

describe('sbHeaders', () => {
  it('return apikey dan Authorization Bearer', () => {
    const h = sbHeaders('test-key-123');
    expect(h['apikey']).toBe('test-key-123');
    expect(h['Authorization']).toBe('Bearer test-key-123');
  });

  it('tidak ada Content-Type', () => {
    const h = sbHeaders('key');
    expect(h['Content-Type']).toBeUndefined();
  });
});

describe('sbJsonHeaders', () => {
  it('include Content-Type application/json', () => {
    const h = sbJsonHeaders('key');
    expect(h['Content-Type']).toBe('application/json');
    expect(h['apikey']).toBe('key');
    expect(h['Authorization']).toBe('Bearer key');
  });
});

describe('periodToHours', () => {
  it('1d → 24', () => expect(periodToHours('1d')).toBe(24));
  it('7d → 168', () => expect(periodToHours('7d')).toBe(168));
  it('30d → 720', () => expect(periodToHours('30d')).toBe(720));
  it('unknown → default 24', () => {
    expect(periodToHours('90d')).toBe(24);
    expect(periodToHours('')).toBe(24);
    expect(periodToHours(null)).toBe(24);
    expect(periodToHours(undefined)).toBe(24);
  });
});
