// Run by hand: `node tests/manual/credential-check.manual.ts [token-file]`. Prints verdicts only, never a key.
import { readFileSync } from "node:fs";
import { createCredentialCheck } from "../../src/agent/check-credential.ts";

const check = createCredentialCheck();
console.log("made-up API key:", await check({ ANTHROPIC_API_KEY: `sk-ant-api03-${"x".repeat(80)}` }));
console.log("made-up subscription key:", await check({ CLAUDE_CODE_OAUTH_TOKEN: `sk-ant-oat01-${"x".repeat(80)}` }));
const file = process.argv[2];
if (file) console.log("your saved token:", await check({ CLAUDE_CODE_OAUTH_TOKEN: readFileSync(file, "utf8").trim() }));
