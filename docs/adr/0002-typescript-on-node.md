# 0002. Write the whole service in TypeScript on Node

Status: accepted, 2026-12-18

## Context
The agent runs on the Claude Agent SDK, which exists for TypeScript and Python. The browser (Playwright MCP) is a Node project. The safety rules depend on SDK details such as tool permission policies and how tools return data.

## Decision
TypeScript on the current Node LTS for the core, the runner and the tests. Node runs the `.ts` files directly; CI type-checks with `tsc --noEmit`.

## Alternatives
- **Python.** Equal on agent memory, since both SDKs bundle the same Claude Code binary. But the Python SDK lacks per-tool permission policies and structured tool results, and needs a workaround for permission callbacks. The browser would still be Node, so two languages.

## Consequences
- One language, one test tool (Vitest), one lint setup.
- Code must avoid TypeScript features that Node cannot strip (enums, namespaces with code, parameter properties, decorators).
- Switching language later means a rewrite, so this is fixed for the life of the project.

## Sources
docs/research.md, D1.
