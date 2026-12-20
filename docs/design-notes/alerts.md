# Alerts to the owner's own channels

Status: **built** (2026-12-19; the owner agreed to all four questions and to "turning on is the approval"). Asked for: connect Discord and Telegram, say "tell me when this happens", be asked which one, get it on the phone.

## What exists (from the code)

- A watch is checked by code with no model (`src/watch/runner.ts`) and tells the owner only through AssistAnt's own channel.
- A connector write is confirmed every time (ADR 0003), so it cannot send an alert.
- Connector keys go in a header or as a bearer token only (`src/connectors/manifest.ts`), not in the address.
- A drafted connector's look-ups count as outside text, and `watch_create` refuses after outside text. So a watch on a drafted connector is refused when the model reads first, as the tool tells it to.

## How others do it

- Home Assistant: an automation names its notify target; the generic `notify.notify` takes the first one found, and the docs advise naming one [1].
- OpenClaw: a scheduled job stores a channel and target, else falls back to the last or only one [2].
- Apprise: one library for many services, each addressed by a URL that carries its token [3]. Telegram's API [4] and Discord webhooks [5] also put the key in the address.
- Link previews fetch addresses in a message, which leaks data an attacker put there [6][7].

## Proposal

1. **Ways to reach the owner:** the built-in Telegram, plus every connector that is on and has a send action. Turning it on is the approval, and the page says it sends there without asking.
2. A send action has exactly one free text parameter. Everything else, the destination included, is typed or fixed at set-up. Code checks this; the model cannot change where it goes.
3. The model is told which ways exist. With two or more and none named, it asks. The read-back names the way. A default is kept when the owner says "always".
4. When an alert fires, code sends it. On failure it tries again, then another way. History shows it either way.
5. Safety: only to the owner; addresses in alert text are broken up so nothing is previewed; a limit of 50 messages a day; turning the connector off withdraws it.

## Also needed

- A key in the address (`auth: path`), injected by the engine and scrubbed from errors and logs.
- Watches allowed after outside text, raised to the stricter confirmation like writes.
- The destination (such as a Telegram chat ID) asked for at set-up.

## Limits

Send only: a "yes" cannot be answered in Discord. Checks run every 15 minutes at most (web pages once a day, and web is off on the NAS), so this is not instant.

Rejected for now: Apprise as a dependency (Python, and a second way to connect services); its server could be connected like any service.

## Web answers sent on request (2026-12-20)

"Find a gift and send me the link" had no path: a web answer only reached the chat. `start_web_task` now takes `send`, and code sends the answer to the chosen way when it arrives; the model never sees it. Addresses stay whole, against rule 5 above, because a broken link is useless and the web agent of an ordinary task holds nothing private to leak through a preview (at most its own instruction). A task with approved personal details keeps them broken. Left over: a hostile page can choose which link lands on the phone, as it can in the chat.

## Sources

1. https://www.home-assistant.io/integrations/notify/
2. https://docs.openclaw.ai/automation/cron-jobs/delivery
3. https://github.com/caronc/apprise
4. https://core.telegram.org/bots/api
5. https://docs.discord.com/developers/resources/webhook
6. https://www.promptarmor.com/resources/llm-data-exfiltration-via-url-previews-%28with-openclaw-example-and-test%29
7. https://simonwillison.net/2024/Aug/21/dangers-of-ai-agents-unfurling

## Guarantees in code (after review, 2026-12-19)

The draft is written by a model from web pages, so it is treated as hostile: a send action must take its destination from something the owner typed (an asked value or the key in the path); turn-on and any later change show the whole request; a send action cannot go through the ordinary change tool; only the manifest's fixed values are filled, never the model's text; a new version cannot ask for new values.
