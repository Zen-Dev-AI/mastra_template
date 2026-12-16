/**
 * Base URL of the NestJS API. The app is an SPA, so this only runs in the
 * browser; `VITE_API_URL` is inlined at build time.
 */
export const apiUrl: string =
  import.meta.env.VITE_API_URL ?? 'http://localhost:3001';

/**
 * Base URL of the Mastra server (agents, workflows). The browser calls it
 * directly: streaming chat via AI SDK UI, everything else via the Mastra
 * client SDK.
 */
export const mastraUrl: string =
  import.meta.env.VITE_MASTRA_URL ?? 'http://localhost:4111';
