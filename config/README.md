# Config

Copy `config.example.json` to `config.json` (git ignores it), fill in your values, and point `CONFIG_PATH` at it. JSON has no comments, so every key is explained here. Unknown keys are refused, and so are missing ones. The values in the example are placeholders; the numbers for limits are starting guesses, not measured.

Paths are paths as the core container sees them. The host folders behind them are set in the compose file through variables, so no host path appears in code or in the example.

| Key | Meaning |
| --- | --- |
| `ownerTelegramId` | Your numeric Telegram user ID. The assistant answers only this account, in a private chat. |
| `services.sonarrUrl`, `radarrUrl` | Base URLs of Sonarr and Radarr as reachable from the core container. |
| `services.runnerUrl` | Base URL of the runner container that does Docker operations (from slice S4). |
| `models.home` | Model ID for the home profile (routing, NAS reads, write proposals). Pin an exact ID, not an alias. |
| `models.web` | Model ID for the web profile (browsing). |
| `models.reflect` | Model ID for the nightly reflection job. |
| `paths.dataDir` | Where facts, learned skills, the change log and the audit log live. Back it up. |
| `paths.stacksDir` | The folder with your Docker Compose stacks (read only for the runner). |
| `paths.authoredSkillsDir` | Your own how-to texts, read only for the assistant. |
| `limits.maxTurnsHome`, `maxTurnsWeb`, `maxTurnsReflect` | Most agent turns per request for each profile. |
| `limits.maxBudgetUsdPerRequest` | Runaway guard per request, in US dollars (a client-side estimate). |
| `limits.maxBudgetUsdReflect` | Same guard for one reflection run. |
| `limits.dailyRequestCap` | Most requests per day. |
| `limits.maxFacts` | Most owner facts kept. |
| `limits.maxLearnedSkills` | Most learned skills kept. |
| `schedule.reflectionTime` | Time of day (HH:MM, in `timeZone`) the reflection job runs. |
| `schedule.digestDay` | Weekday of the weekly digest: `mon` to `sun`. |
| `schedule.digestTime` | Time of day (HH:MM) of the weekly digest. |
| `timeZone` | IANA time zone name for the schedule. |
| `claudeTokenIssued` | Date (`YYYY-MM-DD`) you made the Claude token, so the assistant can remind you before it expires. `null` if you use an API key. |
