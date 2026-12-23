import { lookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent, buildConnector, fetch } from 'undici';

/**
 * Fetching URLs that users type in (SSRF guard). Any public site is fine,
 * but a private address would let a user read what only this server can
 * reach: its own localhost, the internal network, cloud metadata.
 *
 * The address is checked when the socket connects, not when the URL comes
 * in. That one place covers redirects, hostnames that resolve to a private
 * address, and DNS answers that change between a check and the request.
 */

const V4_RESERVED: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4],
];

// Inside the public range 2000::/3, but reserved or carrying an IPv4 address.
const V6_RESERVED: [string, number][] = [
  ['2001::', 23], // includes Teredo
  ['2001:db8::', 32],
  ['2002::', 16], // 6to4
  ['3fff::', 20],
];

const reserved = new BlockList();
for (const [net, prefix] of V4_RESERVED) {
  reserved.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of V6_RESERVED) {
  reserved.addSubnet(net, prefix, 'ipv6');
}
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');

/** Whether an IP address is on the public internet. */
export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !reserved.check(address, 'ipv4');
    case 6:
      return (
        publicV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6')
      );
    default:
      return false;
  }
}

/** The request would have reached an address that isn't public. */
export class PrivateAddressError extends Error {
  override readonly name = 'PrivateAddressError';
  constructor(host: string) {
    super(
      `"${host}" is a private or local address. Only public web pages can be fetched.`,
    );
  }
}

/**
 * A fetch that only connects to addresses `isAllowed` accepts. The predicate
 * is a parameter so the tests can use a local server.
 */
export function createPublicFetch(
  isAllowed: (address: string) => boolean = isPublicAddress,
) {
  // Hostnames: every resolved address has to be allowed, and the socket
  // connects to exactly the addresses checked here.
  const guardedLookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, '');
        return;
      }
      const [first] = addresses;
      if (!first || !addresses.every(({ address }) => isAllowed(address))) {
        callback(new PrivateAddressError(hostname), '');
        return;
      }
      if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, first.address, first.family);
      }
    });
  };

  const connect = buildConnector({ lookup: guardedLookup } as Parameters<
    typeof buildConnector
  >[0]);
  const dispatcher = new Agent({
    connect: (options, callback) => {
      // IP addresses never go through the lookup, so they are checked here.
      const host = options.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) && !isAllowed(host)) {
        callback(new PrivateAddressError(host), null);
        return;
      }
      connect(options, callback);
    },
  });

  return async (
    url: string,
    init: { headers?: Record<string, string>; signal?: AbortSignal } = {},
  ) => {
    try {
      return await fetch(url, { ...init, redirect: 'follow', dispatcher });
    } catch (error) {
      // fetch() reports any connection problem as "fetch failed".
      if (
        error instanceof Error &&
        error.cause instanceof PrivateAddressError
      ) {
        throw error.cause;
      }
      throw error;
    }
  };
}

export const publicFetch = createPublicFetch();
