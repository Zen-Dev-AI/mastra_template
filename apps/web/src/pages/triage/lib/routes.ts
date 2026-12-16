import type { TriageRoute } from '@repo/contracts/mastra';

export const ROUTE_LABELS: Record<TriageRoute, string> = {
  'docs-question': 'Docs question',
  'summarize-page': 'Summarize a page',
  general: 'General answer',
};

export const ROUTE_DESCRIPTIONS: Record<TriageRoute, string> = {
  'docs-question': 'The docs assistant answers from the ingested pages.',
  'summarize-page': 'Fetch a web page and summarize it.',
  general: 'The learning coach answers at your level.',
};
