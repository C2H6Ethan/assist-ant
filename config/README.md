# Config

Every setting has a default, so `{}` is a working setup. Put your changes in a `config.json` (git ignores it) and point `CONFIG_PATH` at it. `config.example.json` shows the usual ones. Unknown keys are refused.

| Key | Meaning | Default |
| --- | --- | --- |
| `timeZone` | Time zone for schedules, for example `Europe/Zurich`. Set it in a container, which usually says UTC. | the computer's |
| `ownerTelegramId` | Your numeric Telegram user ID. Only needed with a Telegram token; the assistant answers only this account. | none |
| `web.browserUrl` | The browser for web tasks. Leave `web` out and web tasks are off. `web.lanTargets` lists addresses the browser must not reach. | off |
| `dashboard` | `port` (8787), `allowedHosts` (extra names it answers to), `ownerTailscaleLogin`. | |
| `connectors` | Apps fixed by file instead of turned on in the Dashboard: `manifestPath`, `baseUrl`, `network`, `allowedAddresses`, `timeoutMs`. | none |
| `models` | `home` (chat), `web`, `reflect` (nightly), `writer` (connectors): exact model IDs. | Haiku, Sonnet, Haiku, Sonnet |
| `effort` | `home`, `web`, `writer`, `reflect`: `low`, `medium` or `high`. | low, medium, medium, low |
| `paths.dataDir` | Facts, skills, logs and saved keys. Back it up. | `/data` |
| `limits` | Turns and dollar guards per request, `dailyRequestCap` (100), `dailyWebTasks` (20), `maxFacts` (50), `maxLearnedSkills` (30). | |
| `schedule` | `reflectionTime` (03:00), `digestDay` (sun), `digestTime` (09:00). | |
