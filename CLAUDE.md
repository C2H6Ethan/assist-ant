# nas-assistant

A voice and text assistant harness: the core knows nothing about specific apps; apps are packs. Safety is enforced in code, outside the agent loop.

## Rules
- Code slices: test first (`tdd` skill), small interfaces (`codebase-design` skill), `code-review` after each slice.
- Never print, log or commit secrets. The Claude token lives in `~/.config/nas-assistant/token`; never read its contents.
- Hardcode only safety limits. The model works things out from live data.
- Every design decision goes in `docs/research.md` (with real sources) and, if hard to reverse, in an ADR.
- Panel and Talk page: follow `docs/panel-design-brief.md`; get mockups approved before coding.
- Keep answers to the owner short and plain; ask only for important decisions.

## Where to look (open a file only when you need it)
- Overview and roadmap: `docs/design.md`
- One decision and its reasons: `docs/adr/` (file names say the topic)
- Terms: `GLOSSARY.md`
- Measurements and sources: `docs/research.md` (long; search it, do not read it whole)
- Future ideas: `docs/ideas.md`

## Commands
- `npm run check` runs lint, type check and the host-path check; `npm test` runs the tests.
