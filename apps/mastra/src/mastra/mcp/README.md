# `mcp/`

MCP (Model Context Protocol) is a standard way for AI apps to use each other's tools. This folder does both sides: it **serves** docs search to other apps, and **uses** one outside server to fetch web pages.

## Files

| File              | What it does                                                              |
| ----------------- | ------------------------------------------------------------------------- |
| `docs-server.ts`  | Serves `searchDocs` at `/api/mcp/docs/mcp`                                |
| `vetted-fetch.ts` | The `fetch-web-page` tool: starts the outside server and wraps its tool   |
| `fetch-policy.ts` | The rules: allowed sites, size limits, the server's flags. Pure functions |

## Data flow

```text
SERVING    Claude Code or another client ─ HTTP ─► docs-server ─► search-docs ─► pgvector
                                                                   no role = guest, so public pages only

USING      learning coach ─► fetch-web-page
                               ├─ checkFetchUrl: https, allowed site?   no → error, nothing starts
                               ├─ start `uvx mcp-server-fetch` (first use only), talk over stdio
                               ├─ the server checks the same list again, redirects included
                               └─ cut to 8,000 characters, wrap in <untrusted_page>
```

## Key code

### Offering one tool

From `docs-server.ts`:

```ts
  tools: { searchDocs: searchDocsTool },
```

It's the same tool the docs assistant uses, so there's one search and one set of access rules. An MCP call carries no role, and a missing role means guest.

### Matching a host properly

From `fetch-policy.ts`:

```ts
const allowed = allowedHosts.some(
  (allowedHost) => host === allowedHost || host.endsWith(`.${allowedHost}`),
);
```

The dot matters. `endsWith('mastra.ai')` would also accept `evilmastra.ai`, which anyone can register.

### Marking what isn't yours

From `vetted-fetch.ts`:

```ts
      content: `<untrusted_page url="${check.url}">\n${capped.text}\n</untrusted_page>`,
```

The coach's instructions say that page content is reference material. The tags show the model where it starts and ends.

## Not obvious from the code

- **An outside MCP server is a program you run.** Over stdio, it's a process on your machine with your user's permissions. Treat adding one like adding a dependency: pin a version, read what it does, then decide.
- **Its tool descriptions are prompts.** They go into your model's context, so a malicious server can steer your agent without any tool being called. That's why only our wrapper, with our description, reaches the agent.
- **The version is pinned, and wasn't brand new when it was picked.** Harmful releases are often found within days. `latest` would install one automatically.
- **Checked on both sides for a reason.** Our check sees only the first URL. Redirects happen inside the server, where only its own list can stop them.
- **An allowlist here, a blocklist in [`lib/public-fetch.ts`](../lib/README.md).** There, a person picks the page and any public site is fine. Here, a model picks it and can be talked into things, so it gets a short list of sites.
- **API keys never reach the server.** It gets a minimal environment, not a copy of ours.
- **It starts on first use.** Importing the file costs nothing, so tests and the build don't need `uvx`. Its failure appears when the coach first fetches a page, not at startup.
- **`@` and not `==` in the pinned version.** On Windows, `==` didn't survive being passed to the process ([lesson 7](../../../../../docs/lessons-learned.md#7-uvx-pkgversion-breaks-on-windows)).
- **Installing the package opens a door.** `@mastra/mcp` adds an endpoint at `/api/mcp` that exposes everything. `index.ts` turns it off ([lesson 2](../../../../../docs/lessons-learned.md#2-installing-mastramcp-exposes-everything-at-apimcp)).
- **stdio or HTTP?** stdio suits a local helper with one user. HTTP suits a server that others connect to. This folder has one of each.

## Try it

With the dev server running, connect Claude Code to the docs search:

```bash
claude mcp add --transport http mastra-docs http://localhost:4111/api/mcp/docs/mcp
```

Then ask the learning coach to read a page on another site. It should explain that the site isn't allowed.

## Related

- [MCP](../../../../../docs/mcp.md): the full list of checks, and how to allow more sites.
