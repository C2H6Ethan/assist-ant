import { isIPv4, isIPv6 } from "node:net";

export type AddressClass = "forbidden" | "private" | "public";

/** The 4 or 16 bytes of an IP address, or undefined when it is not a plain address (zone ids are refused). */
export function addressBytes(address: string): number[] | undefined {
  if (isIPv4(address)) {
    const parts = address.split(".").map(Number);
    return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? parts : undefined;
  }
  if (!isIPv6(address) || address.includes("%")) return undefined;
  return parseV6(address);
}

/** One spelling per address, so two spellings of the same address compare equal. */
export function canonicalAddress(address: string): string | undefined {
  const bytes = addressBytes(address);
  return bytes?.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Where a connector's request may go. Forbidden always: link-local (which holds the cloud
 * metadata address), unspecified, multicast, reserved and documentation ranges, and
 * every IPv6 form that wraps one of those. Private (home network, loopback, Tailscale)
 * only for connectors the owner marked "lan". Everything else is public.
 */
export function classifyAddress(address: string): AddressClass {
  const bytes = addressBytes(address);
  if (!bytes) return "forbidden";
  return bytes.length === 4 ? classifyV4(bytes) : classifyV6(bytes);
}

/** True for any spelling of loopback, including IPv6 forms that wrap an IPv4 loopback (mapped, NAT64, 6to4). */
export function isLoopback(address: string): boolean {
  const b = addressBytes(address);
  if (!b) return false;
  if (b.length === 4) return b[0] === 127;
  const zeros = (from: number, to: number): boolean => b.slice(from, to).every((x) => x === 0);
  if (zeros(0, 15) && b[15] === 1) return true; // ::1
  if (zeros(0, 10) && b[10] === 0xff && b[11] === 0xff) return b[12] === 127; // ::ffff:a.b.c.d
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zeros(4, 12)) return b[12] === 127; // 64:ff9b::/96
  if (b[0] === 0x20 && b[1] === 0x02) return b[2] === 127; // 2002:a.b.c.d::/48
  return false;
}

function parseV6(address: string): number[] | undefined {
  let text = address.toLowerCase();
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail?.[1]) {
    const v4 = addressBytes(tail[1]);
    if (!v4) return undefined;
    const hi = ((v4[0] ?? 0) << 8) | (v4[1] ?? 0);
    const lo = ((v4[2] ?? 0) << 8) | (v4[3] ?? 0);
    text = `${text.slice(0, -tail[1].length)}${hi.toString(16)}:${lo.toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return undefined;
  const groups = [...left, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...right];
  const bytes: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return undefined;
    const value = parseInt(group, 16);
    bytes.push(value >> 8, value & 0xff);
  }
  return bytes.length === 16 ? bytes : undefined;
}

function classifyV4(bytes: number[]): AddressClass {
  const [a = 0, b = 0, c = 0] = bytes;
  if (a === 0 || a >= 224) return "forbidden"; // unspecified, multicast, reserved
  if (a === 169 && b === 254) return "forbidden"; // link-local, cloud metadata
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return "forbidden"; // protocol assignments, documentation
  if (a === 198 && (b === 18 || b === 19)) return "forbidden"; // benchmarking
  if (a === 198 && b === 51 && c === 100) return "forbidden"; // documentation
  if (a === 203 && b === 0 && c === 113) return "forbidden"; // documentation
  if (a === 10 || a === 127) return "private";
  if (a === 172 && b >= 16 && b <= 31) return "private";
  if (a === 192 && b === 168) return "private";
  if (a === 100 && b >= 64 && b <= 127) return "private"; // shared space, Tailscale
  return "public";
}

const WORSE: Record<AddressClass, number> = { public: 0, private: 1, forbidden: 2 };
const worst = (x: AddressClass, y: AddressClass): AddressClass => (WORSE[x] >= WORSE[y] ? x : y);

function classifyV6(b: number[]): AddressClass {
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4 = (at: number) => classifyV4(b.slice(at, at + 4));
  if (zero(0, 15) && (b[15] === 0 || b[15] === 1)) return b[15] === 1 ? "private" : "forbidden"; // :: and ::1
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return v4(12); // ::ffff:a.b.c.d
  if (zero(0, 12)) return worst("forbidden", v4(12)); // old IPv4-compatible form: never needed
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) return v4(12); // NAT64
  if (b[0] === 0x20 && b[1] === 0x02) return v4(2); // 6to4
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return "forbidden"; // Teredo
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return "forbidden"; // documentation
  if (b[0] === 0xff) return "forbidden"; // multicast
  if (b[0] === 0xfe && ((b[1] ?? 0) & 0xc0) === 0x80) return "forbidden"; // fe80::/10 link-local
  if (b[0] === 0xfd && b[1] === 0x00 && b[2] === 0x0e && b[3] === 0xc2) return "forbidden"; // cloud metadata
  if (((b[0] ?? 0) & 0xfe) === 0xfc) return "private"; // fc00::/7
  return "public";
}

/** The one rule for what an app's address may look like. Where it leads is judged separately. */
export function parseAppAddress(text: string): { ok: true; url: URL } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: "That is not a web address. It should start with http:// or https://." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: "The address must start with http:// or https://." };
  if (url.username || url.password) return { ok: false, error: "The address must not contain a name or password." };
  return { ok: true, url };
}
