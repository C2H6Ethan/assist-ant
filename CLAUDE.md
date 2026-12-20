# assist-ant

A voice and text assistant harness: the core knows nothing about specific apps; apps are connectors. Safety is enforced in code, outside the agent loop.

## Rules
- Code slices: test first (`tdd` skill), small interfaces (`codebase-design` skill), `code-review` after each slice.
- Every slice ends with a cleanup step: no file doing several jobs, no state spread over many flags, no duplicated logic. Behavior and tests stay the same; run the standards review on the result. Do it before the next slice starts.
- Never print, log or commit secrets. The Claude token lives in `~/.config/nas-assistant/token`; never read its contents.
- Hardcode only safety limits. The model works things out from live data.
- Every design decision goes in `docs/research.md` (with real sources) and, if hard to reverse, in an ADR.
- Dashboard and Talk page: follow `docs/dashboard-design-brief.md` (rules) and `docs/mockups/DESIGN-BRIEF.md` (research, latest); get mockups approved before coding.
- Keep answers to the owner short and plain; ask only for important decisions.

## Keeping docs small
- Do not grow one file. When a section passes about 60 lines or covers a new area, move it to its own file and leave a one-line link where it was.
- Put each new area in its own file: a decision in `docs/adr/`, a topic in `docs/<topic>.md`, a measurement in `docs/research.md`.
- `CLAUDE.md` stays under about 40 lines and only points to files; add a line to the map below for every new file.
- `docs/design.md` stays an overview with links; details live in the linked files.

## Where to look (open a file only when you need it)
- Overview and roadmap: `docs/design.md`
- One decision and its reasons: `docs/adr/` (file names say the topic)
- Terms: `GLOSSARY.md`
- Measurements and sources: `docs/research.md` (long; search it, do not read it whole)
- Web search test set and how to run it: `docs/web-evals.md`
- Future ideas: `docs/ideas.md`
- Decisions waiting for the owner: `docs/open-decisions.md` (add a line whenever a default is chosen for them)

## Commands
- `npm run check` runs lint, type check and the host-path check; `npm test` runs the tests.
