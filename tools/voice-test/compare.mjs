// Sends the recorded clips to a speech engine and prints what it heard. Temporary tool.
// Run: node tools/voice-test/compare.mjs http://localhost:9000 [label]
import { readFileSync, existsSync } from "node:fs";

const [base, label = "engine"] = process.argv.slice(2);
if (!base) throw new Error("Usage: node tools/voice-test/compare.mjs <speech engine url> [label]");
const dir = new URL("./clips/", import.meta.url);
const sentences = JSON.parse(readFileSync(new URL("sentences.json", dir), "utf8"));
const HINT = "yes, cancel, delete it, update it, restart all, do it, share it";
const NAMES = process.env.NAMES_HINT; // optional: a list of names sent as the hint with every sentence that is not a confirmation
const norm = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
let right = 0, total = 0;
for (const [n, s] of sentences.entries()) {
  const file = new URL(`${String(n).padStart(2, "0")}.wav`, dir);
  if (!existsSync(file)) continue;
  const started = Date.now();
  const reply = await fetch(`${base}/transcribe${s.confirm ? `?hint=${encodeURIComponent(HINT)}` : NAMES ? `?hint=${encodeURIComponent(NAMES)}` : ""}`, { method: "POST", headers: { "content-type": "audio/wav" }, body: readFileSync(file) });
  const heard = reply.ok ? ((await reply.json()).text ?? "") : `(error ${reply.status})`;
  const same = norm(heard) === norm(s.text);
  total++; if (same) right++;
  console.log(`${same ? "OK  " : "MISS"} ${String(Date.now() - started).padStart(5)} ms  said: ${s.text}  |  heard: ${heard}`);
}
console.log(`\n${label}: ${right} of ${total} exactly right`);
