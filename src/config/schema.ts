import { z } from "zod";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:MM");
const url = z.url();
const positiveInt = z.number().int().positive();

const isTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** Every setting has a default, so an empty file is a working setup. */
export const configSchema = z.strictObject({
  /** Only needed for the Telegram channel. */
  ownerTelegramId: positiveInt.optional(),
  models: z
    .strictObject({
      home: z.string().min(1).default("claude-haiku-5-5"),
      web: z.string().min(1).default("claude-sonnet-5-5"),
      reflect: z.string().min(1).default("claude-haiku-5-5"),
      /** Writes and repairs connectors from documentation. */
      writer: z.string().min(1).default("claude-sonnet-5-5"),
    })
    .prefault({}),
  /** How hard a model thinks before it answers. */
  effort: z
    .strictObject({
      home: z.enum(["low", "medium", "high"]).default("low"),
      web: z.enum(["low", "medium", "high"]).default("medium"),
      writer: z.enum(["low", "medium", "high"]).default("medium"),
      reflect: z.enum(["low", "medium", "high"]).default("low"),
    })
    .prefault({}),
  paths: z.strictObject({ dataDir: z.string().min(1).default("/data") }).prefault({}),
  limits: z
    .strictObject({
      maxTurnsHome: positiveInt.default(10),
      maxTurnsWeb: positiveInt.default(25),
      maxTurnsReflect: positiveInt.default(15),
      maxBudgetUsdPerRequest: z.number().positive().default(0.5),
      maxBudgetUsdReflect: z.number().positive().default(0.5),
      maxBudgetUsdWeb: z.number().positive().default(1),
      dailyWebTasks: positiveInt.default(20),
      dailyRequestCap: positiveInt.default(100),
      maxFacts: positiveInt.default(50),
      maxLearnedSkills: positiveInt.default(30),
    })
    .prefault({}),
  schedule: z
    .strictObject({
      reflectionTime: hhmm.default("03:00"),
      digestDay: z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]).default("sun"),
      digestTime: hhmm.default("09:00"),
    })
    .prefault({}),
  /** Installed connectors: the manifest file, the one host it may call, and where that host is. */
  connectors: z
    .array(
      z.strictObject({
        manifestPath: z.string().min(1),
        baseUrl: url,
        network: z.enum(["lan", "internet"]),
        /** The addresses the owner confirmed for a "lan" connector. */
        allowedAddresses: z.array(z.string().min(1)).optional(),
        /** Wait this long for answers (ms). The Docker connector needs about 330000 for a stack update. Default 15000. */
        timeoutMs: z.number().int().min(1000).max(600_000).optional(),
      }),
    )
    .default([]),
  /** The browser server for web tasks. Leave it out and web tasks are off. */
  web: z.strictObject({ browserUrl: url, /** Addresses of your own router, NAS or LAN devices the browser must not reach. The self-test tries each one. */ lanTargets: z.array(z.string().min(1)).max(20).optional() }).optional(),
  /** The setup Dashboard. `allowedHosts` are extra names it answers to, for example the Tailscale name. `ownerTailscaleLogin` is your Tailscale login: requests that arrive through Tailscale Serve for anyone else are refused. */
  dashboard: z
    .strictObject({ port: z.number().int().min(1024).max(65535).default(8787), allowedHosts: z.array(z.string().min(1)).max(10).default([]), ownerTailscaleLogin: z.string().min(1).optional() })
    .prefault({}),
  /** Default: the time zone of the computer (a container usually says UTC, so set it there). */
  timeZone: z.string().refine(isTimeZone, "not a known time zone, for example Europe/Zurich").default(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
});

export type Config = z.infer<typeof configSchema>;
