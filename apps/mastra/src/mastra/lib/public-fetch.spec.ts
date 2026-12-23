import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPublicFetch,
  isPublicAddress,
  PrivateAddressError,
  publicFetch,
} from './public-fetch';

describe('isPublicAddress', () => {
  it.each(['1.1.1.1', '93.184.215.14', '172.32.0.1', '2606:4700:4700::1111'])(
    'accepts %s',
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );

  it.each([
    '127.0.0.1',
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001:db8::1',
    'localhost',
    '',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('publicFetch', () => {
  let server: Server;
  let port: number;
  const paths: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      paths.push(request.url ?? '');
      if (request.url === '/to-private-ip') {
        response.writeHead(302, {
          location: `http://127.0.0.2:${port}/secret`,
        });
      } else if (request.url === '/to-private-name') {
        response.writeHead(302, {
          location: `http://localhost:${port}/secret`,
        });
      } else if (request.url === '/to-page') {
        response.writeHead(302, { location: '/page' });
      }
      response.end('hello');
    });
    await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.close();
  });

  it.each([
    ['an IP address', '127.0.0.1'],
    ['an IP address in another notation', '2130706433'],
    ['an IPv6 address', '[::ffff:127.0.0.1]'],
    ['a name that resolves to one', 'localhost'],
  ])('never connects to a private host: %s', async (_name, host) => {
    paths.length = 0;
    await expect(publicFetch(`http://${host}:${port}/`)).rejects.toThrow(
      PrivateAddressError,
    );
    expect(paths).toEqual([]);
  });

  // 127.0.0.1 plays the public site here; everything else stays private.
  const siteFetch = createPublicFetch((address) => address === '127.0.0.1');

  it.each(['/to-private-ip', '/to-private-name'])(
    'checks where a redirect leads: %s',
    async (path) => {
      const strict = createPublicFetch(
        (() => {
          // The name resolves to the allowed address, so only the first
          // connection (the site itself) is let through.
          let seen = 0;
          return (address: string) =>
            address === '127.0.0.1' && (seen += 1) === 1;
        })(),
      );
      paths.length = 0;
      await expect(strict(`http://127.0.0.1:${port}${path}`)).rejects.toThrow(
        PrivateAddressError,
      );
      expect(paths).toEqual([path]);
    },
  );

  it('fetches an allowed site and follows its redirects', async () => {
    const response = await siteFetch(`http://127.0.0.1:${port}/to-page`);
    expect(await response.text()).toBe('hello');
    expect(response.url).toBe(`http://127.0.0.1:${port}/page`);
  });
});
