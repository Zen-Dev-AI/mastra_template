/** Default share of live docs-assistant answers that the judges score. */
export const DEFAULT_LIVE_SCORE_SAMPLE_RATE = 0.1;

/**
 * Parses a sample rate env var (0 to 1). An unset or empty value gives the
 * default; anything else invalid throws at startup instead of silently
 * scoring everything or nothing.
 */
export function parseSampleRate(
  raw: string | undefined,
  fallback = DEFAULT_LIVE_SCORE_SAMPLE_RATE,
): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const rate = Number(raw);
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new Error(`Sample rate must be a number from 0 to 1, got "${raw}".`);
  }
  return rate;
}
