import { BlockList, isIP } from 'node:net';

/** Cloudflare's published addresses: cloudflare.com/ips-v4 and /ips-v6, read on 24 December 2026. */
const cloudflareNetworks = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
];
const cloudflare = new BlockList();
for (const network of cloudflareNetworks) {
  const [address, bits] = network.split('/') as [string, string];
  cloudflare.addSubnet(address, Number(bits), isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

/** One spelling for each address, or null. An IPv4 address inside an IPv6 one counts as IPv4. */
export function normalizeProxyClientIp(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64 || /[\u0000-\u001f\u007f\s%]/.test(trimmed)) return null;
  if (isIP(trimmed) === 4) return trimmed;
  if (isIP(trimmed) !== 6) return null;
  let canonical: string;
  try {
    const parsed = new URL(`http://[${trimmed.toLowerCase()}]/`).hostname;
    if (!parsed.startsWith('[') || !parsed.endsWith(']')) return null;
    canonical = parsed.slice(1, -1).toLowerCase();
  } catch {
    return null;
  }
  const mappedDotted = canonical.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted && isIP(mappedDotted[1]!) === 4) return mappedDotted[1]!;
  const mappedHex = canonical.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = Number.parseInt(mappedHex[1]!, 16);
    const lo = Number.parseInt(mappedHex[2]!, 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    if (isIP(ipv4) === 4) return ipv4;
  }
  return isIP(canonical) === 6 ? canonical : null;
}

/** The first 64 bits of an IPv6 address. One home or office normally owns all addresses in it. */
function network(address: string): string | null {
  if (isIP(address) !== 6) return address;
  const [head = '', tail] = address.split('::');
  const start = head.split(':').filter(Boolean);
  const end = tail?.split(':').filter(Boolean) ?? [];
  const groups = [...start, ...Array(8 - start.length - end.length).fill('0'), ...end];
  return normalizeProxyClientIp(`${groups.slice(0, 4).join(':')}::`);
}

/**
 * Who is calling, for limits that count by address. `caller` is the address that connected to us.
 *
 * Behind Cloudflare that is one of Cloudflare's servers, which many strangers share, and Cloudflare
 * names the visitor in `cf-connecting-ip`. Anyone can send that header straight to the host, so it
 * counts only when the caller really is Cloudflare.
 */
export function visitorAddress(caller: string, cloudflareVisitor: string | null): string {
  if (!cloudflare.check(caller, isIP(caller) === 6 ? 'ipv6' : 'ipv4')) return caller;
  const visitor = normalizeProxyClientIp(cloudflareVisitor);
  return (visitor && network(visitor)) ?? caller;
}
