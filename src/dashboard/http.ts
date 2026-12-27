import { createReadStream, fstatSync, openSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

export interface Reply {
  status: number;
  body?: string;
  /** Sound or other bytes, sent instead of `body`. */
  bytes?: Uint8Array;
  type?: string;
  location?: string;
  cookies?: string[];
  /** A file to send instead of a body. The caller has already checked that the name is one it may give out. */
  file?: { path: string; name: string };
}

export const page = (status: number, body: string): Reply => ({ status, body, type: "text/html; charset=utf-8" });
export const redirect = (location: string, cookies?: string[]): Reply => ({ status: 303, location, ...(cookies ? { cookies } : {}) });
export const plain = (status: number, text: string): Reply => ({ status, body: text, type: "text/plain; charset=utf-8" });
export const json = (status: number, value: unknown): Reply => ({ status, body: JSON.stringify(value), type: "application/json; charset=utf-8" });

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'none'; style-src 'self'; img-src 'self'; media-src blob:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; script-src 'self'; connect-src 'self'",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  // Not "no-referrer": a browser then sends "Origin: null" with our own forms, and they are refused.
  "referrer-policy": "same-origin",
};

export function send(res: ServerResponse, reply: Reply): void {
  if (reply.file) {
    // Open first: a file that vanished or cannot be read becomes a plain answer, and a later read error closes the connection instead of stopping the program.
    let fd: number;
    try {
      fd = openSync(reply.file.path, "r");
    } catch {
      return send(res, plain(404, "There is no such backup."));
    }
    res.writeHead(reply.status, {
      ...SECURITY_HEADERS,
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${reply.file.name}"`,
      "content-length": String(fstatSync(fd).size),
    });
    createReadStream("", { fd }).on("error", () => res.destroy()).pipe(res);
    return;
  }
  res.writeHead(reply.status, {
    ...SECURITY_HEADERS,
    ...(reply.type ? { "content-type": reply.type } : {}),
    ...(reply.location ? { location: reply.location } : {}),
    ...(reply.cookies ? { "set-cookie": reply.cookies } : {}),
  });
  res.end(reply.bytes ?? reply.body ?? "");
}

/** The name in a Host header without its port, lowercase. */
export const hostName = (header: string | undefined): string => (header ?? "").toLowerCase().replace(/:\d+$/, "");

/**
 * Was this form sent from a page of the Dashboard itself? A browser always says where a form came from: an Origin header
 * (which must be exactly this address, port included) or, failing that, `Sec-Fetch-Site: same-origin`. A POST that says
 * neither, or that comes from another site, another port or "null", is refused.
 */
export function sentFromThisPage(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin) {
    try {
      return new URL(origin).host.toLowerCase() === (req.headers.host ?? "").toLowerCase();
    } catch {
      return false;
    }
  }
  return req.headers["sec-fetch-site"] === "same-origin";
}

/** True when the request came to us over HTTPS, as Tailscale Serve does (it tells us in this header). */
export const isSecure = (req: IncomingMessage): boolean => req.headers["x-forwarded-proto"] === "https";

export function readCookie(req: IncomingMessage, ...names: string[]): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key && names.includes(key)) return rest.join("=");
  }
  return undefined;
}

/** A cookie the page's scripts cannot read and other sites cannot send. Over HTTPS it also gets `Secure` and the `__Host-` prefix. */
export function cookie(name: string, value: string, options: { secure: boolean; maxAgeSeconds?: number }): string {
  const full = options.secure ? `__Host-${name}` : name;
  const age = options.maxAgeSeconds === undefined ? "" : `; Max-Age=${options.maxAgeSeconds}`; // none: gone when the browser closes
  return `${full}=${value}; HttpOnly; SameSite=Strict; Path=/${age}${options.secure ? "; Secure" : ""}`;
}

const MAX_BODY = 16 * 1024;
const MAX_DRAIN = 1024 * 1024;

export type Form = Record<string, string>;
export type FormResult = { ok: true; form: Form } | { ok: false; status: 413 | 415 };

/** Reads an ordinary HTML form. Bigger than 16 KB is refused (the rest is read and thrown away so the browser gets an answer). */
export async function readForm(req: IncomingMessage): Promise<FormResult> {
  if (!/^application\/x-www-form-urlencoded\b/i.test(req.headers["content-type"] ?? "")) return { ok: false, status: 415 };
  let size = 0;
  let tooBig = false;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_DRAIN) {
      req.destroy();
      return { ok: false, status: 413 };
    }
    if (size > MAX_BODY) tooBig = true;
    else chunks.push(chunk);
  }
  if (tooBig) return { ok: false, status: 413 };
  return { ok: true, form: Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8"))) };
}

/** Reads a body of at most `max` bytes. A body that announces more is refused unread; one that turns out bigger than twice `max` is cut off. */
export async function readBytes(req: IncomingMessage, max: number): Promise<{ ok: true; body: Buffer } | { ok: false; status: 413 }> {
  if (Number(req.headers["content-length"] ?? 0) > max * 2) return { ok: false, status: 413 };
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max * 2) {
      req.destroy();
      return { ok: false, status: 413 };
    }
    if (size <= max) chunks.push(chunk);
  }
  return size > max ? { ok: false, status: 413 } : { ok: true, body: Buffer.concat(chunks) };
}

/** One value from the address's query string, or undefined. */
export const queryValue = (req: IncomingMessage, name: string): string | undefined => new URL(req.url ?? "/", "http://dashboard").searchParams.get(name) ?? undefined;
