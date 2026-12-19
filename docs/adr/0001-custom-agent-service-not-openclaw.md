# 0001. Build our own agent service instead of using OpenClaw

Status: accepted, 2026-12-18

## Context
The owner wants an assistant on the NAS that can look things up, browse websites and change things on the NAS only after a confirmation. OpenClaw was already installed once (Telegram only, not running).

## Decision
Build a small service on the Claude Agent SDK, signed in with the owner's own Claude subscription. The agent gets only our own tools (fixed NAS operations) and a browser. It gets no shell.

## Alternatives
- **OpenClaw.** Very active, but the research found a poor security record (hundreds of 2026 advisories, including a one-click takeover and an approval bypass), and unclear support for subscription use.
- **Home Assistant's own Anthropic agent.** Needs a paid API key, has no real browser, and is built for smart-home commands.
- **browser-use.** Only a browser library, not an assistant, and it needs an API key with Claude.

## Consequences
- We write and test the safety rules ourselves. A write action can never run without the owner's confirmation, enforced in code and not only in the prompt.
- If Anthropic changes the rules for subscriptions, we switch the same service to an API key.
- Note 2026-12-18: others may run their own instance from this repo, each with one owner and that owner's own subscription token or API key. Anthropic is the only provider for now (research D2, D13).
- Note 2026-12-18 (third draft): the Agent SDK overview says third-party developers may not offer claude.ai login in their products without approval, and asks for API keys. For instances run by other people, a Console API key is the default; subscription sign-in through the Dashboard is an open research item (ADR 0012, research D19).

## Sources
Found by a research agent and not yet re-checked by hand. See docs/research.md.
