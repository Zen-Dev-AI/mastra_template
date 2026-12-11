import { IngestPagesResultSchema } from '@repo/contracts/mastra';
import type { Mastra } from '@mastra/core/mastra';

/**
 * Ingests the golden corpus, so a live eval doesn't depend on what happens
 * to be in the local index. Re-ingesting replaces a page's old chunks.
 */
export async function ingestCorpus(
  mastra: Mastra,
  urls: string[],
): Promise<void> {
  const run = await mastra.getWorkflow('ingestPagesWorkflow').createRun();
  const result = await run.start({ inputData: { urls } });
  if (result.status !== 'success') {
    throw new Error(`Ingesting the corpus failed: ${result.status}`);
  }
  IngestPagesResultSchema.parse(result.result);
}
