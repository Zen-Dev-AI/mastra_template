import { MCPServer } from '@mastra/mcp';
import { searchDocsTool } from '../agents/docs-assistant-agent';

/**
 * Docs search as an MCP server, served by the Mastra server at
 * /api/mcp/docs/mcp (Streamable HTTP). Only the search tool is exposed:
 * no agents, workflows or other tools.
 *
 * MCP calls carry no role, so the role filter treats them as guests: only
 * public docs come back (lib/access.ts).
 */
export const docsMcpServer = new MCPServer({
  id: 'docs',
  name: 'Docs search',
  version: '1.0.0',
  description:
    'Searches the ingested documentation pages (public ones only) and returns passages with their source URLs.',
  tools: { searchDocs: searchDocsTool },
});
