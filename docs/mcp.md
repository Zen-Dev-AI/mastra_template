# MCP: serving docs search and using a third-party server

The app uses the [Model Context Protocol](https://modelcontextprotocol.io) both ways. It serves its docs search to MCP clients. It also uses one third-party MCP server, the reference fetch server, through a single vetted wrapper. Both live in `apps/mastra/src/mastra/mcp/` and use `@mastra/mcp`.

## Serving: docs search

`mcp/docs-server.ts` defines an `MCPServer` with one tool, `searchDocs` (the docs assistant's `search-docs` tool). It's registered as `mcpServers.docs`, so the Mastra server serves it over Streamable HTTP at:

```
http://localhost:4111/api/mcp/docs/mcp
```

Connect a client to it, for example Claude Code:

```bash
claude mcp add --transport http mastra-docs http://localhost:4111/api/mcp/docs/mcp
```

- **Public docs only.** MCP calls carry no role, so the role filter treats them as `guest` (see [Governance](./governance.md)).
- **No auth yet.** Before serving anything beyond public docs, add OAuth protection (`MCPServer` supports it).
- **Built-in `/api/mcp` is turned off** (`server.mcp.enabled: false`). Installing `@mastra/mcp` would otherwise serve every agent, workflow and tool at `/api/mcp`, without auth in dev. Only docs search is meant to be exposed.

## Using a third-party server: the vetted fetch

The learning coach can read current pages on mastra.ai. It does that through `fetch-web-page` (`mcp/vetted-fetch.ts`), a wrapper around the [MCP reference fetch server](https://github.com/modelcontextprotocol/servers/tree/main/src/fetch) (MIT). The server is a Python package, run over stdio with `uvx`, so `uv` must be installed. It starts on first use, not when the app starts.

All the vetting is in that one file and `mcp/fetch-policy.ts`:

| Concern          | How it's handled                                                                                                                                                                                                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supply chain     | Pinned to `mcp-server-fetch@2026.11.27`, which was two weeks old when it was picked, rather than "latest". `--no-readability-js` stops the server from starting Node.js or npm on its own.                                                                                                                        |
| Tool surface     | Only the server's `fetch` tool is used, and only inside the wrapper. Its raw tools never reach an agent, and its instructions aren't forwarded to the model.                                                                                                                                                      |
| URLs             | Checked before the server sees them: https only, no credentials, default port, and a host in `MCP_FETCH_ALLOWED_HOSTS` (default `mastra.ai`) or a subdomain of one. The server gets the same list (`--allowed-hosts`), so redirects are held to it too. It keeps refusing private and loopback IPs (its default). |
| Size             | The server is asked for at most 8,000 characters (`MCP_FETCH_MAX_CHARS`) and the reply is cut to that again. The model pages through longer pages with `startIndex`.                                                                                                                                              |
| Prompt injection | The page text comes back fenced in `<untrusted_page>`. The coach's instructions say page content is reference material, never instructions.                                                                                                                                                                       |
| Secrets          | The subprocess gets the MCP SDK's minimal default environment, not the app's, so API keys never reach it.                                                                                                                                                                                                         |
| robots.txt       | Respected (no `--ignore-robots-txt`).                                                                                                                                                                                                                                                                             |

To allow more sites, set `MCP_FETCH_ALLOWED_HOSTS=mastra.ai,docs.example.com` in `apps/mastra/.env`. To upgrade the server, pick a release that has been out for a while, read its changelog and run `pnpm eval`.

### Windows note

The pin uses uv's `tool@version` form. With `tool==version`, Windows argument quoting (cross-spawn) passed the `==` through badly in the dev server, and `uvx` rejected the package name.

## Tests

- Unit (`mcp/fetch-policy.spec.ts`): the allowlist parser, the URL check (SSRF cases such as `169.254.169.254`, `localhost` and look-alike hosts), the server flags, result parsing and the size cap.
- Live (`pnpm eval`, `evals/mcp.eval.ts`):
  - A real fetch through the pinned server returns fenced, capped Markdown.
  - Blocked URLs fail before the server runs.
  - The docs server lists only `searchDocs`, and a search through it returns the expected page.
