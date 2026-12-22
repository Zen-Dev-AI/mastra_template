import { MastraClient } from '@mastra/client-js';
import ky from 'ky';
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

/**
 * Plain HTTP to the Mastra server, for the custom routes it registers
 * (`server.apiRoutes`, e.g. GET /metrics/docs-assistant), which the client
 * SDK doesn't cover. Same retry policy as the SDK.
 */
export const mastraHttp = ky.create({ prefixUrl: mastraUrl, retry: 0 });
