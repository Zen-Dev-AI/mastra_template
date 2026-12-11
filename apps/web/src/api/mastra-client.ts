import { MastraClient } from '@mastra/client-js';
import { mastraUrl } from '~/lib/config';

/**
 * Shared Mastra client SDK instance for every Mastra API module in this
 * folder. Retries are off, like the ky instance: TanStack Query owns retry
 * policy, and workflow runs must not be started twice.
 */
export const mastraClient = new MastraClient({
  baseUrl: mastraUrl,
  retries: 0,
});
