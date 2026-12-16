/** The parts of a `runEvals()` result the report uses. */
export interface EvalRunSummary {
  verdict?: 'passed' | 'scored' | 'failed';
  scores: Record<string, unknown>;
  summary: { totalItems: number; notScorable?: Record<string, number> };
  gateResults?: { id: string; passed: boolean; score: number }[];
  thresholdResults?: {
    id: string;
    passed: boolean;
    averageScore: number;
    threshold: number | { min?: number; max?: number };
  }[];
}

/** One golden item's per-scorer results, for finding what regressed. */
export interface EvalItemResult {
  id: string;
  question: string;
  answer: string;
  scores: Record<string, number | null>;
}

const formatThreshold = (
  threshold: number | { min?: number; max?: number },
): string =>
  typeof threshold === 'number'
    ? `>= ${threshold}`
    : [
        threshold.min !== undefined ? `>= ${threshold.min}` : null,
        threshold.max !== undefined ? `<= ${threshold.max}` : null,
      ]
        .filter(Boolean)
        .join(' and ');

/** A plain-text summary for the terminal. */
export function formatEvalReport(
  result: EvalRunSummary,
  items: EvalItemResult[],
): string {
  const lines = [
    `Verdict: ${result.verdict ?? 'none'} (${result.summary.totalItems} items)`,
    '',
    'Gates (must average 1.0):',
    ...(result.gateResults ?? []).map(
      (gate) =>
        `  ${gate.passed ? 'PASS' : 'FAIL'}  ${gate.id}  ${gate.score.toFixed(2)}`,
    ),
    '',
    'Judges:',
    ...(result.thresholdResults ?? []).map(
      (entry) =>
        `  ${entry.passed ? 'PASS' : 'FAIL'}  ${entry.id}  ${entry.averageScore.toFixed(2)} (needs ${formatThreshold(entry.threshold)})`,
    ),
  ];

  const notScorable = Object.entries(result.summary.notScorable ?? {});
  if (notScorable.length > 0) {
    lines.push(
      '',
      'Not scorable (left out of averages):',
      ...notScorable.map(([id, count]) => `  ${id}: ${count}`),
    );
  }

  const weak = items.filter((item) =>
    Object.values(item.scores).some((score) => score !== null && score < 1),
  );
  if (weak.length > 0) {
    lines.push(
      '',
      'Items below full marks:',
      ...weak.map(
        (item) =>
          `  ${item.id}: ${Object.entries(item.scores)
            .filter(([, score]) => score !== null && score < 1)
            .map(([id, score]) => `${id}=${score}`)
            .join(', ')}`,
      ),
    );
  }
  return lines.join('\n');
}
