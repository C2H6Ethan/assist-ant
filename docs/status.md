# Status (2026-12-19, end of the night session)

All checks green: 547 tests, lint, types, CI on Linux.

## Built, reviewed and pushed
| Slice | What it is |
|---|---|
| S0 to S6 | Telegram front end, connector engine (secrets, audit, hosts), approval tiers, connector writes (Sonarr, Radarr), Docker runner (restart and update, tried on a throwaway stack) |
| S10 | Facts about you: saved from your own words, checked by code, "undo that", `/memory`, `/undo` |
| S11 | Learned skills: notes on how to do tasks, evidence rules, `/skills` |
| S12 | Nightly reflection (changes at most 5 skills, tells you by code) and a weekly digest (`/digest`) |
| S14 (part 1) | Watches: "tell me when X": code checks one value on a schedule, you confirm creating one (`/watches`) |
| S15 (parts) | Backup and restore without secrets (`node src/cli/backup.ts`), `/usage`, daily request cap, `/connectors` |
| S13 (Docker path) | Web tasks: browser and filtering proxy containers, network self-test, start-up check that turns web tasks off, `start_web_task`, tier 2 for personal details |
| S7 parts 4-5 | Dashboard Needs your OK (approve/refuse by id) and Backup (make, list, download) |
| S7 part 3 | Dashboard What it knows and History; confirmed actions now audited (proposed, started, ok/failed) |
| S7 part 2 | Dashboard Home and Connectors (read only), app runs without Telegram, `app.overview()` |
| S7 part 1 | Dashboard: first-run login, log in/out, Connect Claude page, credential read per request. Other pages follow the mockups |
| Example | Home Assistant connector: lights and switches only |
| S7 input | 15 Dashboard mockups in `docs/mockups/` (open `index.html`) |
| S17 input | `docs/naming.md`: name and plain-word research |

Every slice had a standards review, a spec review and an Opus security review; all findings were fixed test first.

## Waiting for you (see `docs/open-decisions.md`, items 1 to 17)
1. **Approve or change the mockups** in `docs/mockups/index.html`. The Dashboard (S7) is not coded until you do.
2. **Pick the name and the plain words** (decision 14). Recommended: Homehand, "connector" for connector. Then the README is rewritten and everything is renamed in one pass (S17).
3. Decisions 15 to 17 are explanations of choices I made (memory checks, skills and untrusted titles, Home Assistant scope). Say if you want any of them different.

## Not done, and why
- **Real end-to-end run** with the real Telegram bot and your Claude token, and a **manual test on the NAS** (needs the Sonarr key stored with you present).
- **S13 web tasks** (browser and proxy containers) and **S9 voice**: need the Dashboard and hardware tests with you.
- **S8 install flow** (Dashboard only, tier 3) and **S16 native packaging**: wait for the Dashboard.
- The web part of watches and the model re-check of a broken watch wait for S13.
