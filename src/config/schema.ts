import { z } from "zod";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:MM");
const url = z.url();
const positiveInt = z.number().int().positive();

export const configSchema = z.strictObject({
  ownerTelegramId: positiveInt,
  services: z.strictObject({
    sonarrUrl: url,
    radarrUrl: url,
    runnerUrl: url,
  }),
  models: z.strictObject({
    home: z.string().min(1),
    web: z.string().min(1),
    reflect: z.string().min(1),
  }),
  paths: z.strictObject({
    dataDir: z.string().min(1),
    stacksDir: z.string().min(1),
    authoredSkillsDir: z.string().min(1),
  }),
  limits: z.strictObject({
    maxTurnsHome: positiveInt,
    maxTurnsWeb: positiveInt,
    maxTurnsReflect: positiveInt,
    maxBudgetUsdPerRequest: z.number().positive(),
    maxBudgetUsdReflect: z.number().positive(),
    maxBudgetUsdWeb: z.number().positive().default(1),
    dailyWebTasks: positiveInt.default(20),
    dailyRequestCap: positiveInt,
    maxFacts: positiveInt,
    maxLearnedSkills: positiveInt,
  }),
  schedule: z.strictObject({
    reflectionTime: hhmm,
    digestDay: z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]),
    digestTime: hhmm,
  }),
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
  timeZone: z.string().min(1),
  claudeTokenIssued: z.iso.date().nullable(),
});

export type Config = z.infer<typeof configSchema>;
