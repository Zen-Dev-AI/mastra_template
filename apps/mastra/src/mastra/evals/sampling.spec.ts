import { describe, expect, it } from 'vitest';
import { DEFAULT_LIVE_SCORE_SAMPLE_RATE, parseSampleRate } from './sampling';

describe('parseSampleRate', () => {
  it('uses the default when unset or empty', () => {
    expect(parseSampleRate(undefined)).toBe(DEFAULT_LIVE_SCORE_SAMPLE_RATE);
    expect(parseSampleRate('  ')).toBe(DEFAULT_LIVE_SCORE_SAMPLE_RATE);
  });

  it('accepts 0 to 1', () => {
    expect(parseSampleRate('0')).toBe(0);
    expect(parseSampleRate('0.25')).toBe(0.25);
    expect(parseSampleRate('1')).toBe(1);
  });

  it('throws on anything else', () => {
    expect(() => parseSampleRate('1.5')).toThrow(/0 to 1/);
    expect(() => parseSampleRate('-0.1')).toThrow(/0 to 1/);
    expect(() => parseSampleRate('half')).toThrow(/0 to 1/);
  });
});
