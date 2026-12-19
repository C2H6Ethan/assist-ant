import { isIPv4, isIPv6 } from "node:net";

export type AddressClass = "forbidden" | "private" | "public";

/**
 * Where a pack's request may go. Forbidden always: link-local (which holds the cloud
 * metadata address), unspecified and multicast. Private (home network, loopback,
 * Tailscale) only for packs the owner marked "lan". Everything else is public.
 */
export function classifyAddress(address: string): AddressClass {
  if (isIPv4(address)) return classifyV4(address.split(".").map(Number) as [number, number, number, number]);
  if (isIPv6(address)) return classifyV6(address.toLowerCase());
  return "forbidden"; // not an IP address at all
}

function classifyV4([a, b]: [number, number, number, number]): AddressClass {
  if (a === 0 || a >= 224) return "forbidden"; // unspecified, multicast, reserved
  if (a === 169 && b === 254) return "forbidden"; // link-local, cloud metadata
  if (a === 10 || a === 127) return "private";
  if (a === 172 && b >= 16 && b <= 31) return "private";
  if (a === 192 && b === 168) return "private";
  if (a === 100 && b >= 64 && b <= 127) return "private"; // shared space, Tailscale
  return "public";
}

function classifyV6(address: string): AddressClass {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped?.[1]) return classifyAddress(mapped[1]);
  if (address === "::" || address.startsWith("ff")) return "forbidden";
  if (/^fe[89ab]/.test(address)) return "forbidden"; // fe80::/10 link-local
  if (address.startsWith("fd00:ec2:")) return "forbidden"; // cloud metadata
  if (address === "::1" || /^f[cd]/.test(address)) return "private";
  return "public";
}
