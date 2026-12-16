import { describe, expect, it } from 'vitest';
import {
  capText,
  checkFetchUrl,
  DEFAULT_ALLOWED_HOSTS,
  fetchServerArgs,
  parseAllowedHosts,
  textFromMcpResult,
} from './fetch-policy';

describe('parseAllowedHosts', () => {
  it('defaults when unset or empty', () => {
    expect(parseAllowedHosts(undefined)).toEqual([...DEFAULT_ALLOWED_HOSTS]);
    expect(parseAllowedHosts(' , ')).toEqual([...DEFAULT_ALLOWED_HOSTS]);
  });

  it('parses a comma-separated list', () => {
    expect(parseAllowedHosts('Mastra.ai, docs.example.com')).toEqual([
      'mastra.ai',
      'docs.example.com',
    ]);
  });

  it('rejects anything that is not a bare host', () => {
    expect(() => parseAllowedHosts('https://mastra.ai')).toThrow(/bare host/);
    expect(() => parseAllowedHosts('mastra.ai:8443')).toThrow(/bare host/);
    expect(() => parseAllowedHosts('.mastra.ai')).toThrow(/bare host/);
  });
});

describe('checkFetchUrl', () => {
  const hosts = ['mastra.ai'];

  it('allows https on an allowed host or its subdomains, without the fragment', () => {
    expect(checkFetchUrl('https://mastra.ai/docs#top', hosts)).toEqual({
      ok: true,
      url: 'https://mastra.ai/docs',
    });
    expect(checkFetchUrl('https://docs.mastra.ai/x', hosts).ok).toBe(true);
  });

  it.each([
    ['http://mastra.ai/docs', /https/],
    ['https://evilmastra.ai/', /not allowed/],
    ['https://mastra.ai.evil.com/', /not allowed/],
    ['https://localhost/', /not allowed/],
    ['https://169.254.169.254/latest/meta-data', /not allowed/],
    ['https://user:pw@mastra.ai/', /credentials/],
    ['https://mastra.ai:8443/', /default https port/],
    ['file:///etc/passwd', /https/],
    ['not a url', /valid URL/],
  ])('blocks %s', (url, reason) => {
    const check = checkFetchUrl(url, hosts);
    expect(check.ok).toBe(false);
    expect(check.ok ? '' : check.reason).toMatch(reason);
  });
});

describe('textFromMcpResult', () => {
  it('joins the text parts and reads the error flag', () => {
    expect(
      textFromMcpResult({
        content: [
          { type: 'text', text: 'a' },
          { type: 'image', data: 'x' },
          { type: 'text', text: 'b' },
        ],
      }),
    ).toEqual({ text: 'a\nb', isError: false });
    expect(
      textFromMcpResult({
        content: [{ type: 'text', text: 'boom' }],
        isError: true,
      }),
    ).toEqual({
      text: 'boom',
      isError: true,
    });
    expect(textFromMcpResult(undefined)).toEqual({ text: '', isError: false });
  });
});

describe('capText', () => {
  it('cuts text over the limit and says so', () => {
    expect(capText('abcdef', 4)).toEqual({ text: 'abcd', truncated: true });
    expect(capText('abc', 4)).toEqual({ text: 'abc', truncated: false });
  });
});

describe('fetchServerArgs', () => {
  it('passes the allowlist (with subdomains), a timeout and no Readability.js', () => {
    const args = fetchServerArgs('pkg@1.0', ['mastra.ai']);
    expect(args).toEqual([
      'pkg@1.0',
      '--allowed-hosts',
      'mastra.ai',
      '*.mastra.ai',
      '--timeout-ms',
      '15000',
      '--no-readability-js',
    ]);
    expect(args).not.toContain('--allow-private-ips');
    expect(args).not.toContain('--ignore-robots-txt');
  });
});
