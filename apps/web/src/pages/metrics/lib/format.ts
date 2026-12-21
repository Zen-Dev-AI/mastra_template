/** Formatting for the metrics page. Values come from the report as-is. */

export function formatUsd(value: number | null): string {
  if (value === null) {
    return '—';
  }
  // Runs cost fractions of a cent, so show enough digits to compare them.
  const digits = value !== 0 && Math.abs(value) < 0.01 ? 4 : 2;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function formatMs(value: number | null): string {
  if (value === null) {
    return '—';
  }
  return value >= 1000
    ? `${(value / 1000).toFixed(1)} s`
    : `${Math.round(value)} ms`;
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

/** Share of a part in a whole, as a whole-number percentage. */
export function formatShare(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';
}
