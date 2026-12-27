# Status (2026-12-19)

Local checks green: 875 tests, lint, types, host paths. GitHub CI is off until the billing block is fixed (owner: later).

## Built, reviewed and pushed
| Slice | What it is |
|---|---|
| S0 to S6 | Telegram front end, connector engine (secrets, audit, hosts), approval tiers, connector writes (Sonarr, Radarr), Docker runner (restart and update, tried on a throwaway stack) |
| S10 | Facts about you: saved from your own words, checked by code, "undo that", `/memory`, `/undo` |
| S11 | Learned skills: notes on how to do tasks, evidence rules, `/skills` |
| S12 | Nightly reflection (changes at most 5 skills, quietly; "What it knows" shows them) |
| S14 (part 1) | Watches: "tell me when X": code checks one value on a schedule, you confirm creating one (`/watches`) |
| S15 (parts) | Backup and restore without secrets (`node src/cli/backup.ts`), `/usage`, `/connectors` |
| S13 (Docker path) | Web tasks: browser and filtering proxy containers, network self-test, start-up check that turns web tasks off, `start_web_task`, tier 2 for personal details |
| S9a (part 1) | Talk page microphone: hold to talk, the NAS writes it down (speech container `--profile voice`, faster-whisper base.en), spoken words handled as voice. Answers to spoken requests are read aloud by the browser voice (Piper later); voice confirmations use the time the words were spoken |
| Install | `docs/install.md`, tried on a fresh clone with Docker control; all settings have defaults |
| Dashboard | Stay logged in, check of a new Claude key, ant logo |
| S8 | Add, turn on (with your OK), turn off, remove and change apps on the Dashboard |
| S7 parts 6-7 | Dashboard restore, change password, strict mode |
| S7 parts 4-5 | Dashboard Needs your OK (approve/refuse by id) and Backup (make, list, download) |
| S7 part 3 | Dashboard What it knows and History; confirmed actions now audited (proposed, started, ok/failed) |
| S7 part 2 | Dashboard Home and Connectors (read only), app runs without Telegram, `app.overview()` |
| S7 part 1 | Dashboard: first-run login, log in/out, Connect Claude page, credential read per request. Other pages follow the mockups |
| Example | Home Assistant connector: lights and switches only |
| S7 input | 15 Dashboard mockups in `docs/mockups/` (open `index.html`) |
| S17 input | `docs/naming.md`: name and plain-word research |

Slices have standards and spec reviews, security-critical ones also an Opus review. Gaps left open are listed in the ADRs.

## Waiting for you
See `docs/open-decisions.md`.

- **Drafted connectors (2026-12-19).** Ask for an app or web service; it is written from documentation, checked and turned on in the Dashboard, repaired when it fails, with nightly notes (ADR 0011, amendment). Run live with a weather service and SBB departures; notes not yet seen from a real night run.
- **Talk page (typed).** Type to the assistant in the Dashboard, no Telegram needed.
- **NAS.** Core and the Docker helper (2026-12-20), at Tailscale port 8444. Web search runs there since 2026-12-20: built in, on by default, self-test passing and one real search tried.

## Not done, and why
- **Real end-to-end run** with the real Telegram bot and your Claude token, and a **manual test on the NAS** (needs you present).
- **S13 rest:** web search peak RAM, Linux without Docker.
- **S9 voice** and the Rooms and Talk pages: need hardware tests with you.
- **Updates page:** needs release publishing first.
- **S16 native packaging.**
