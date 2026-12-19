import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIPv6 } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import type { HttpClient, Resolver } from "./engine.ts";

export interface HttpClientOptions {
  /** The body is cut here; the rest is never read. */
  maxBodyBytes?: number;
  timeoutMs?: number;
}

/**
 * The real network adapter for the connector engine. It connects to the address the
 * engine already checked, so a second DNS lookup cannot change where it goes.
 * It follows no redirects.
 */
export function createHttpClient(options: HttpClientOptions = {}): HttpClient {
  const maxBytes = options.maxBodyBytes ?? 1_000_000;
  const timeoutMs = options.timeoutMs ?? 15_000;
  return (req) =>
    new Promise((resolve, reject) => {
      const send = req.url.protocol === "https:" ? httpsRequest : httpRequest;
      const family = isIPv6(req.address) ? 6 : 4;
      const call = send(
        req.url,
        {
          method: req.method,
          headers: req.body === undefined ? req.headers : { ...req.headers, "content-length": String(Buffer.byteLength(req.body)) },
          timeout: req.timeoutMs ?? timeoutMs,
          // Use the checked address; never ask DNS again.
          lookup: (_host, lookupOptions, callback) => {
            if (lookupOptions.all) callback(null, [{ address: req.address, family }]);
            else callback(null, req.address, family);
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          const finish = () => {
            const headers: Record<string, string> = {};
            for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") headers[k] = v;
            resolve({
              status: res.statusCode ?? 0,
              headers,
              body: Buffer.concat(chunks).subarray(0, maxBytes).toString("utf8"),
            });
          };
          res.on("data", (chunk: Buffer) => {
            chunks.push(chunk);
            size += chunk.length;
            if (size >= maxBytes) {
              res.destroy();
              finish();
            }
          });
          res.on("end", finish);
          res.on("error", () => finish());
        },
      );
      call.on("timeout", () => call.destroy(new Error("the service did not answer in time")));
      call.on("error", reject);
      call.end(req.body);
    });
}

/** Look up every address of a name (the engine checks all of them). */
export const systemResolver: Resolver = async (hostname) => {
  const found = await dnsLookup(hostname, { all: true });
  return found.map((entry) => entry.address);
};
