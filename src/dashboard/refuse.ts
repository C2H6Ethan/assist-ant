import { lookup } from "node:dns/promises";

const addresses = async (name: string): Promise<string[]> => (await lookup(name, { all: true })).map((a) => a.address);

/**
 * The web search browser shares a network with the core. A page that took it over could skip the proxy and open the
 * Dashboard directly, so requests from that container are not answered at all (ADR 0006).
 */
export function createRefusal(name: string, find: (name: string) => Promise<string[]> = addresses): (from: string) => Promise<boolean> {
  let known: string[] = [];
  return async (from) => {
    try {
      known = await find(name);
    } catch {
      // keep the last answer: a name that fails for a moment must not open the door
    }
    return known.includes(from.replace(/^::ffff:/, ""));
  };
}
