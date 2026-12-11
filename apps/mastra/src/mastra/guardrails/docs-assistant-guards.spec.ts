import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_RUN_COST_USD,
  parseMaxRunCost,
} from './docs-assistant-guards';

describe('parseMaxRunCost', () => {
  it('uses the default when unset', () => {
    expect(parseMaxRunCost(undefined)).toBe(DEFAULT_MAX_RUN_COST_USD);
    expect(parseMaxRunCost('')).toBe(DEFAULT_MAX_RUN_COST_USD);
  });

  it('accepts a positive number', () => {
    expect(parseMaxRunCost('0.2')).toBe(0.2);
  });

  it('rejects zero, negatives and text', () => {
    expect(() => parseMaxRunCost('0')).toThrow(/positive/);
    expect(() => parseMaxRunCost('-1')).toThrow(/positive/);
    expect(() => parseMaxRunCost('cheap')).toThrow(/positive/);
  });
});
