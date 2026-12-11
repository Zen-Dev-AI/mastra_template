import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import { extractPageText } from '../lib/page-text';

const MAX_PAGE_CHARS = 20_000;
const FETCH_TIMEOUT_MS = 10_000;

export const urlInputSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
});

export const pageSchema = z.object({
  url: z.string(),
  title: z.string().nullable(),
  text: z.string(),
  truncated: z.boolean(),
});

const summarySchema = z.object({
  summary: z.string(),
  keyPoints: z.array(z.string()),
});

export const pageSummarySchema = summarySchema.extend({
  url: z.string(),
  title: z.string().nullable(),
});

export const fetchPage = createStep({
  id: 'fetch-page',
  description: 'Downloads the page and extracts its title and plain text.',
  inputSchema: urlInputSchema,
  outputSchema: pageSchema,
  // Network calls fail transiently: retry just this step.
  retries: 3,
  execute: async ({ inputData }) => {
    const response = await fetch(inputData.url, {
      headers: { accept: 'text/html, text/plain;q=0.9' },
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Fetching ${inputData.url} failed: ${response.status}`);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!/text\/(html|plain)/i.test(contentType)) {
      throw new Error(`Unsupported content type: ${contentType || 'none'}`);
    }

    const { title, text, truncated } = extractPageText(
      await response.text(),
      MAX_PAGE_CHARS,
    );
    if (!text) {
      throw new Error(`No readable text at ${inputData.url}`);
    }

    return { url: response.url || inputData.url, title, text, truncated };
  },
});

export const summarize = createStep({
  id: 'summarize',
  description: 'Asks the summarizer agent for a summary and key points.',
  inputSchema: pageSchema,
  outputSchema: pageSummarySchema,
  retries: 2,
  execute: async ({ inputData, mastra }) => {
    const prompt = [
      `Title: ${inputData.title ?? '(none)'}`,
      `URL: ${inputData.url}`,
      inputData.truncated ? 'Note: the text below is cut off.' : '',
      '',
      inputData.text,
    ].join('\n');

    const response = await mastra
      .getAgent('summarizer')
      .generate(prompt, { structuredOutput: { schema: summarySchema } });

    return { url: inputData.url, title: inputData.title, ...response.object };
  },
});

/** Fetches a web page, then has the summarizer agent summarize it. */
export const pageSummaryWorkflow = createWorkflow({
  id: 'page-summary',
  description: 'Fetches a web page and summarizes it.',
  inputSchema: urlInputSchema,
  outputSchema: pageSummarySchema,
})
  .then(fetchPage)
  .then(summarize)
  .commit();
