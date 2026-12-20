import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

const caseSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.string().min(1),
  question: z.string().min(1),
  /** What a good answer does. Never a fixed price or date: those change. */
  checks: z.array(z.string().min(1)).min(1),
});

export type EvalCase = z.infer<typeof caseSchema>;

/** The questions of every file that exists, in order. A missing file is skipped, so the owner's own file is optional. */
export function loadCases(paths: string[]): EvalCase[] {
  const cases = paths.filter((p) => existsSync(p)).flatMap((p) => z.array(caseSchema).parse(JSON.parse(readFileSync(p, "utf8"))));
  const seen = new Set<string>();
  for (const { id } of cases) {
    if (seen.has(id)) throw new Error(`The question id "${id}" is there twice.`);
    seen.add(id);
  }
  return cases;
}
