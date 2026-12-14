import net from 'net';

/**
 * SSRF protection helpers.
 *
 * User-submitted URLs are fetched by the worker, so they must never be allowed to reach
 * loopback, private networks, link-local (e.g. cloud metadata at 169.254.169.254) or
 * other non-public address space. Set ALLOW_PRIVATE_NETWORK_SCRAPING=true only for
 * local development against fixtures you control.
 */

const blockList = new net.BlockList();

// IPv4 non-public ranges
[
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local / cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
].forEach(([addr, prefix]) => blockList.addSubnet(addr, prefix, 'ipv4'));

// IPv6 non-public ranges
[
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
  ['2001:db8::', 32], // documentation
  ['100::', 64], // discard-only
].forEach(([addr, prefix]) => blockList.addSubnet(addr, prefix, 'ipv6'));

/**
 * Extracts an IPv4 address embedded in an IPv6 address (IPv4-mapped ::ffff:a.b.c.d,
 * IPv4-compatible ::a.b.c.d, or NAT64 64:ff9b::a.b.c.d), so it can be checked as IPv4.
 * @param {string} ip
 * @returns {string|null}
 */
function embeddedIpv4(ip) {
  const lower = ip.toLowerCase();
  const dotted = lower.match(/^(?:::ffff:|::|64:ff9b::)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) return dotted[1];

  // Hex form, e.g. ::ffff:7f00:1
  const hex = lower.match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return null;
}

/**
 * @returns {boolean} true when private/internal destinations are explicitly allowed
 */
export function isPrivateNetworkScrapingAllowed() {
  return process.env.ALLOW_PRIVATE_NETWORK_SCRAPING === 'true';
}

/**
 * Returns true if the IP address is not a public, routable unicast address.
 * Unparseable input is treated as blocked.
 * @param {string} ip
 * @returns {boolean}
 */
export function isBlockedIp(ip) {
  if (typeof ip !== 'string') return true;
  const clean = ip.replace(/^\[|\]$/g, '').split('%')[0];
  const family = net.isIP(clean);
  if (family === 4) return blockList.check(clean, 'ipv4');
  if (family === 6) {
    const v4 = embeddedIpv4(clean);
    if (v4) return blockList.check(v4, 'ipv4');
    return blockList.check(clean, 'ipv6');
  }
  return true;
}

/**
 * Checks a hostname without DNS resolution: blocks localhost names and literal
 * non-public IPs. Hostnames that need DNS are allowed here and must be checked again
 * at connect time (see the worker's safe HTTP client).
 * @param {string} hostname
 * @returns {boolean}
 */
export function isBlockedHostLiteral(hostname) {
  if (!hostname || typeof hostname !== 'string') return true;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (net.isIP(host)) return isBlockedIp(host);
  return false;
}

/**
 * Returns a reason string if the URL must not be fetched, or null if it passes the
 * static (pre-DNS) checks.
 * @param {string} rawUrl
 * @returns {string|null}
 */
export function getUnsafeUrlReason(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return 'URL is not valid';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Only http and https URLs are allowed';
  }
  if (parsed.username || parsed.password) {
    return 'URLs with embedded credentials are not allowed';
  }
  if (!isPrivateNetworkScrapingAllowed() && isBlockedHostLiteral(parsed.hostname)) {
    return 'URL points to a private, loopback, or internal address';
  }
  return null;
}
