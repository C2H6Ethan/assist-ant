/**
 * Has the judge say which of two runs answered each question better, without knowing which run wrote which answer.
 *   node evals/web/compare.ts <first label> <second label>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadCases } from "./cases.ts";
import { comparePrompt, parseVerdict } from "./judge.ts";
import { createEvalKit } from "./judge-runner.ts";
import { pairs, winner, type RunRecord } from "./report.ts";

const [first, second] = process.argv.slice(2);
if (!first || !second) throw new Error("Name two runs: node evals/web/compare.ts before method");

const here = import.meta.dirname;
const read = (label: string): RunRecord[] => JSON.parse(readFileSync(join(here, "results", `${label}.json`), "utf8")) as RunRecord[];
const cases = loadCases([join(here, "questions.json"), join(here, "questions.local.json")]);
const { judged } = createEvalKit();

const wins = { [first]: 0, [second]: 0, same: 0, unread: 0 };
const verdicts = [];
for (const pair of pairs(read(first), read(second))) {
  const c = cases.find((one) => one.id === pair.id);
  if (!c) continue;
  const [a, b] = pair.swapped ? [pair.second, pair.first] : [pair.first, pair.second];
  const verdict = parseVerdict(await judged(comparePrompt(c, a, b)));
  const won = verdict ? winner(verdict.better, pair.swapped) : undefined;
  const name = won === "first" ? first : won === "second" ? second : (won ?? "unread");
  wins[name] = (wins[name] ?? 0) + 1;
  verdicts.push({ id: pair.id, winner: name, why: verdict?.why ?? "" });
  console.log(`${pair.id}: ${name}. ${verdict?.why ?? ""}`);
}
writeFileSync(join(here, "results", `${first}-vs-${second}.json`), JSON.stringify(verdicts, null, 1));
console.log(JSON.stringify(wins));
