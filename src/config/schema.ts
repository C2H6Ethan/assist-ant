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
    dailyRequestCap: positiveInt,
    maxFacts: positiveInt,
    maxLearnedSkills: positiveInt,
  }),
  schedule: z.strictObject({
    reflectionTime: hhmm,
    digestDay: z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]),
    digestTime: hhmm,
  }),
  timeZone: z.string().min(1),
  claudeTokenIssued: z.iso.date().nullable(),
});

export type Config = z.infer<typeof configSchema>;
