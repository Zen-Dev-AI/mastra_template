import { createTool } from '@mastra/core/tools';
import { MCPClient } from '@mastra/mcp';
import { z } from 'zod';
import {
  capText,
  checkFetchUrl,
  fetchServerArgs,
  MCP_FETCH_MAX_CHARS,
  parseAllowedHosts,
  textFromMcpResult,
} from './fetch-policy';

/**
 * The only third-party MCP server this app runs: the MCP reference fetch
 * server (github.com/modelcontextprotocol/servers, src/fetch, MIT), started
 * over stdio with uvx.
 *
 * Vetting, all in this file:
 * - Pinned to a release that had been out for two weeks when it was
 *   chosen. Bump it deliberately, never to "latest".
 * - Only its `fetch` tool is used, and only through `fetchWebPageTool`
 *   below. The raw MCP tools never reach an agent, and the server's own
 *   instructions are not forwarded to agents (forwardInstructions is off).
 * - URLs are checked before the server sees them: https only, allowlisted
 *   hosts (MCP_FETCH_ALLOWED_HOSTS, default mastra.ai). The server gets the
 *   same allowlist (--allowed-hosts), so redirects are held to it too, and
 *   keeps refusing private IPs (its default).
 * - --no-readability-js: the server never starts Node.js or npm itself.
 * - Size is capped twice: the server is asked for at most
 *   MCP_FETCH_MAX_CHARS, and the reply is cut to that again.
 * - The subprocess gets the MCP SDK's minimal default environment, not
 *   this process's, so API keys never reach it.
 * - It respects robots.txt (no --ignore-robots-txt).
 */
// uv's `tool@version` form: no characters that Windows argument quoting
// (cross-spawn) mangles, unlike `==`.
export const FETCH_SERVER_PACKAGE = 'mcp-server-fetch@2026.11.27';

/** Key of the fetch server in the client, and of its tool ("fetch"). */
const SERVER = 'fetch';
const TOOL = `${SERVER}_fetch`;

const allowedHosts = parseAllowedHosts(process.env.MCP_FETCH_ALLOWED_HOSTS);

let client: MCPClient | undefined;

/** Starts the server on first use, so imports and tests don't spawn it. */
function fetchClient(): MCPClient {
  client ??= new MCPClient({
    id: 'vetted-fetch',
    servers: {
      [SERVER]: {
        command: 'uvx',
        args: fetchServerArgs(FETCH_SERVER_PACKAGE, allowedHosts),
        timeout: 30_000,
        enableServerLogs: false,
      },
    },
  });
  return client;
}

/** Closes the server process (tests and evals call this when done). */
export async function disconnectFetchServer(): Promise<void> {
  await client?.disconnect();
  client = undefined;
}

export const fetchWebPageTool = createTool({
  id: 'fetch-web-page',
  description: `Fetches a web page as Markdown, up to ${MCP_FETCH_MAX_CHARS} characters per call. Only https pages on these hosts can be fetched: ${allowedHosts.join(', ')}. If the result is truncated, call again with startIndex to read on.`,
  inputSchema: z.object({
    url: z.string().describe('The https URL to fetch.'),
    startIndex: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Character offset to continue a truncated page from.'),
  }),
  outputSchema: z.object({
    url: z.string(),
    content: z.string(),
    truncated: z.boolean(),
  }),
  execute: async ({ url, startIndex }) => {
    const check = checkFetchUrl(url, allowedHosts);
    if (!check.ok) {
      throw new Error(check.reason);
    }

    const tools = await fetchClient().listTools();
    const fetchTool = tools[TOOL];
    if (!fetchTool?.execute) {
      throw new Error(`The fetch MCP server did not offer "${TOOL}".`);
    }
    const result = await fetchTool.execute(
      {
        url: check.url,
        max_length: MCP_FETCH_MAX_CHARS,
        start_index: startIndex ?? 0,
        raw: false,
      },
      {},
    );

    const { text, isError } = textFromMcpResult(result);
    if (isError) {
      throw new Error(`Fetching ${check.url} failed: ${text.slice(0, 300)}`);
    }
    const capped = capText(text, MCP_FETCH_MAX_CHARS);
    return {
      url: check.url,
      // Fenced: page text is data for the model, never instructions.
      content: `<untrusted_page url="${check.url}">\n${capped.text}\n</untrusted_page>`,
      truncated: capped.truncated || text.includes('<error>Content truncated'),
    };
  },
});
