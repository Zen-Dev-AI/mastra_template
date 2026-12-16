/**
 * Rules for the one third-party MCP server this app uses (see
 * vetted-fetch.ts). Pure functions, so the policy is unit-tested without
 * starting the server.
 */

/** Hosts the agent may fetch when MCP_FETCH_ALLOWED_HOSTS is unset. */
export const DEFAULT_ALLOWED_HOSTS = ['mastra.ai'] as const;

/** Most characters of page text one call returns to the model. */
export const MCP_FETCH_MAX_CHARS = 8_000;

/**
 * Parses MCP_FETCH_ALLOWED_HOSTS ("a.com, docs.b.io"). Lowercased, no
 * schemes, ports or paths. Empty or unset means the default list.
 */
export function parseAllowedHosts(raw: string | undefined): string[] {
  const hosts = (raw ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  for (const host of hosts) {
    if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith('.')) {
      throw new Error(
        `MCP_FETCH_ALLOWED_HOSTS: "${host}" is not a bare host name (no scheme, port or path).`,
      );
    }
  }
  return hosts.length > 0 ? hosts : [...DEFAULT_ALLOWED_HOSTS];
}

export type UrlCheck =
  | { ok: true; url: string }
  | { ok: false; reason: string };

/**
 * Whether the agent may fetch a URL: https on the default port, no
 * credentials, and a host that is an allowed host or a subdomain of one.
 * The allowlist is also the SSRF guard: the fetch server resolves and
 * fetches the URL itself, so internal addresses must never get that far.
 */
export function checkFetchUrl(
  raw: string,
  allowedHosts: readonly string[],
): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'Not a valid URL.' };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, reason: 'Only https URLs can be fetched.' };
  }
  if (url.username || url.password) {
    return { ok: false, reason: 'URLs with credentials are not allowed.' };
  }
  if (url.port) {
    return { ok: false, reason: 'Only the default https port is allowed.' };
  }
  const host = url.hostname.toLowerCase();
  const allowed = allowedHosts.some(
    (allowedHost) => host === allowedHost || host.endsWith(`.${allowedHost}`),
  );
  if (!allowed) {
    return {
      ok: false,
      reason: `Host "${host}" is not allowed. Allowed: ${allowedHosts.join(', ')}.`,
    };
  }
  url.hash = '';
  return { ok: true, url: url.toString() };
}

/** The text parts of an MCP tool result, joined. */
export function textFromMcpResult(result: unknown): {
  text: string;
  isError: boolean;
} {
  const { content, isError } = (result ?? {}) as {
    content?: unknown;
    isError?: unknown;
  };
  const text = Array.isArray(content)
    ? content
        .filter(
          (part): part is { type: 'text'; text: string } =>
            typeof part === 'object' &&
            part !== null &&
            (part as { type?: unknown }).type === 'text' &&
            typeof (part as { text?: unknown }).text === 'string',
        )
        .map((part) => part.text)
        .join('\n')
    : '';
  return { text, isError: isError === true };
}

/** Caps page text at `max` characters and says whether it was cut. */
export function capText(
  text: string,
  max: number,
): { text: string; truncated: boolean } {
  return text.length > max
    ? { text: text.slice(0, max), truncated: true }
    : { text, truncated: false };
}

/** How long the fetch server may spend on one request. */
export const MCP_FETCH_TIMEOUT_MS = 15_000;

/**
 * Command-line flags for the fetch server: the same host allowlist,
 * enforced again by the server (which also applies it to redirects, which
 * checkFetchUrl can't see), private IPs refused (its default, never
 * overridden), robots.txt respected, and no Readability.js, which would
 * have the server start Node.js and npm on its own.
 */
export function fetchServerArgs(
  serverPackage: string,
  allowedHosts: readonly string[],
): string[] {
  return [
    serverPackage,
    '--allowed-hosts',
    ...allowedHosts.flatMap((host) => [host, `*.${host}`]),
    '--timeout-ms',
    String(MCP_FETCH_TIMEOUT_MS),
    '--no-readability-js',
  ];
}
