# 0003. Write actions are proposals; only the owner's "yes" runs them

Status: accepted, 2026-12-18. Amended 2026-12-18 (third draft) by ADR 0012 and ADR 0013: the single "yes within 2 minutes" rule became approval tiers, and the Dashboard became a second place that may confirm.

## Context
A write action must never run without the owner's confirmation, and the model must never be able to approve one itself. The Agent SDK offers its own approval path (`canUseTool`, `always_ask`), but auto-approval rules and permission modes can skip it, and it keeps the agent turn open while waiting.

## Decision
The model's write tools only record a pending action and return. The confirmation is rendered by code from the stored action. A separate executor runs the action, and the executor is called from one place only: the confirmation handler, which runs when the owner's chat sends a plain "yes" within 2 minutes. There is no code path from model output to the executor. Pending actions live in memory, one at a time.

## Alternatives
- **SDK `canUseTool` with `always_ask` tools.** Native, but safety would depend on the SDK's permission order and on our config never auto-approving a write tool. The agent process waits up to 2 minutes for each answer.
- **`PreToolUse` hook returning `defer`, resume later.** Works, but adds session resumption to the safety path.
- **Rules in the prompt.** Not enforcement.

## Consequences
- The rule is testable with a scripted fake model and no SDK.
- After a "yes", the result is reported by code, not by the model. The next agent turn gets a short note of what was done.
- A restart drops any pending action, which is the safe direction.
- A lint rule forbids tool modules from importing the executor, so the boundary cannot erode quietly.

## Amendment 2026-12-18 (third draft)
- ~~The executor is called from one place only: the confirmation handler, which runs when the owner's chat sends a plain "yes" within 2 minutes.~~ Superseded: each pending action has a approval tier and a list of channels allowed to confirm it (ADR 0013). A spoken "yes", a spoken action phrase such as "delete it", a typed "yes" (Telegram, development) or an Approve tap on the Dashboard (ADR 0012) all call the same `confirm(id)`. The executor is still called from that one place, and there is still no path from model output to it.
- Connector write operations (ADR 0011) are pending actions like the built-in ones. Their confirmation is rendered by code from the manifest template and, for generated connectors, also shows the raw request built by code.
- One pending action at a time stays. An action waiting on the Dashboard blocks new proposals until it is approved, denied or expires.

## Sources
docs/research.md, D2 and D3.
