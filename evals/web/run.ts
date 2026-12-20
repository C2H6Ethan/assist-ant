/**
 * Runs the test questions through the real web agent and has a second model grade each answer.
 * How to start it: docs/web-evals.md. It uses the owner's Claude plan.
 *   node evals/web/run.ts <label> [question id ...]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClaudeAgentRunner } from "../../src/agent/runner.ts";
import { createAuditLog } from "../../src/audit/log.ts";
import { loadConfig } from "../../src/config/load.ts";
import { createClaudeConnection } from "../../src/dashboard/claude-connection.ts";
import { createFileSecretStore } from "../../src/secrets/store.ts";
import { withClock } from "../../src/agent/clock.ts";
import { createWebAgent } from "../../src/web/agent.ts";
import { cutAnswer, WEB_TIMEOUT_MS } from "../../src/web/answer.ts";
import { loadCases, type EvalCase } from "./cases.ts";
import { gradePrompt, JUDGE_SYSTEM, parseGrade } from "./judge.ts";
import { isAboutTheQuestion, summarize, type RunRecord } from "./report.ts";
import { createTrace } from "./trace.ts";

const [label, ...only] = process.argv.slice(2);
if (!label || !/^[\w-]+$/.test(label)) throw new Error("Give the run a short name: node evals/web/run.ts baseline");

const here = import.meta.dirname;
const config = loadConfig();
if (!config.web) throw new Error("The config has no web browser address.");
const work = join("/tmp", "evals");
mkdirSync(join(here, "results"), { recursive: true });
const resultFile = join(here, "results", `${label}.json`);

const claude = createClaudeConnection({
  store: createFileSecretStore(join(work, "secrets")),
  stampFile: join(work, "claude-key.json"),
  ...(process.env["CLAUDE_TOKEN_FILE"] ? { legacyTokenFile: process.env["CLAUDE_TOKEN_FILE"] } : {}),
});
const audit = createAuditLog(join(work, "audit.jsonl"));
const env = () => claude.env();
const judge = createClaudeAgentRunner({ model: process.env["JUDGE_MODEL"] ?? "claude-opus-5-5", effort: "medium", maxTurns: 1, maxBudgetUsd: 1, systemPrompt: JUDGE_SYSTEM, tools: [], keepSession: false, audit, workDir: join(work, "judge"), env });

async function ask(c: EvalCase): Promise<RunRecord> {
  const trace = createTrace();
  // With the date ahead of the question, as the app sends it.
  const agent = withClock(createWebAgent(config, config.web!.browserUrl, { audit, workDir: join(work, "agent"), env, onMessage: trace.onMessage }), { now: Date.now, timeZone: config.timeZone });
  const started = Date.now();
  const limit = AbortSignal.timeout(WEB_TIMEOUT_MS);
  const result = await agent.run({ profile: "web", prompt: c.question, signal: limit });
  const seconds = Math.round((Date.now() - started) / 1000);
  const { steps, turns, costUsd, endedBy } = trace.result();
  // A login, plan or service failure says nothing about the search: it is not saved, so the same command asks again.
  if (result.error && !limit.aborted && !isAboutTheQuestion(result.error)) throw new Error(`${c.id}: the run failed (${result.error}). Run the same command again once that is fixed.`);
  // Cut as the app cuts it, so the grade is for what the owner would see.
  return { id: c.id, kind: c.kind, answer: result.error ? "" : cutAnswer(result.text), seconds, turns, costUsd, endedBy: limit.aborted ? "timeout" : endedBy, steps };
}

async function grade(c: EvalCase, record: RunRecord): Promise<void> {
  const graded = await judge.run({ profile: "home", prompt: gradePrompt(c, record.answer || "(no answer)", record.steps, new Date().toISOString().slice(0, 10)), signal: AbortSignal.timeout(WEB_TIMEOUT_MS) });
  if (graded.error === "usage_limit") throw new Error("The Claude plan's limit is reached. Run the same command again after it resets.");
  const found = parseGrade(graded.text);
  if (found) record.grade = found;
}

const cases = loadCases([join(here, "questions.json"), join(here, "questions.local.json")]).filter((c) => only.length === 0 || only.includes(c.id));
// A run that was interrupted continues where it stopped.
let done: RunRecord[] = [];
try {
  done = JSON.parse(readFileSync(resultFile, "utf8")) as RunRecord[];
} catch {
  // nothing yet
}
const save = (): void => writeFileSync(resultFile, JSON.stringify(done, null, 1));
for (const c of cases) {
  let record = done.find((r) => r.id === c.id);
  if (record?.grade) continue;
  if (!record) {
    record = await ask(c);
    done.push(record);
    save();
  }
  await grade(c, record);
  save();
  console.log(`${c.id}: ${record.seconds}s, ${record.turns} turns, ${record.endedBy}, ${record.grade ? `answered ${record.grade.answered} supported ${record.grade.supported} honest ${record.grade.honest}: ${record.grade.note}` : "not graded"}`);
}
console.log(JSON.stringify(summarize(done), null, 1));
