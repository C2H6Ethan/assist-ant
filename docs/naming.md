# Naming: project name and plain words for every term

Status: research for the owner, 2026-12-19. The owner makes the final picks. No trademark legal advice: conflicts below are only obvious ones I could see on pages I opened.

What was checked, for every name: GitHub repository search (name match, stars, last push) and GitHub org/user search, the npm registry, `.com` via Verisign RDAP, `.app` and `.dev` via Google's registry RDAP, web search for existing products, a few pages opened by hand. Terms were collected from `GLOSSARY.md`, `docs/panel-design-brief.md`, `README.md` and the ADR headings.

## 1. Project name

What the name must carry: a voice and text helper that lives at home, uses your apps, and asks before it changes anything. Non-technical people will say it out loud ("ask Homehand"), so it should be short, easy to spell and easy to say in English and German.

### Checks

How to read the columns. npm: free means the registry returned 404. Domains: "taken" means the registry says it is registered, "free" means the registry says not found (the registry check is not a registrar quote; confirm before buying). GitHub: repos with this name and the biggest one.

| # | Name | npm | .com / .app / .dev | GitHub | Existing products and meaning |
|---|---|---|---|---|---|
| 1 | **Homehand** | free | taken (wall-hook shop) / free / free | 36 repos, biggest 3 stars, nothing relevant; user `Homehand` has 0 repos | No assistant product found. `homehand.com` is a decor shop (opened). Plain compound: "a hand around the home". No bad meaning I know of; not checked in German/French/Italian dictionaries |
| 2 | **Hearthside** | free | taken (fireplace retailer) / taken (page empty when fetched) / taken | 103 repos, biggest 4 stars; a few empty orgs. One small AI-companion repo (4 stars) | No product found with this exact name. Very close to **Hearth**, a local AI assistant harness (see row 5). English: "area around the fireplace", no offensive sense (Wiktionary) |
| 3 | **Dooryard** | free | taken / taken / free | 4 repos, 0 stars (one is a Claude Code mod) | No product found. Rare US/Canadian word for the yard by the door (Wiktionary). Hard for non-native speakers; no translation to judge |
| 4 | **Hearthkeeper** | free | taken / taken / free | 17 repos, 0 stars | Gamified chores app "Hearthkeeper" on Google Play, updated 2026-11-05, and similar "Hearthkeep" and "HearthLog" apps. Crowded |
| 5 | **Hearth** | taken (old test-data tool) | taken / taken / taken | 9,000+ results, mostly Hearthstone | Several products in the same space: a local open-source AI assistant harness ("Hearth"), an "AI Household OS" for Home Assistant users, Hearth Display family organiser, an AI receptionist. **Clash, rule out** |
| 6 | **Steward** | taken (old) | taken / taken / taken | `brooqs/steward` is a self-hosted AI assistant with voice satellites (MIT); `scala-steward` 1,200 stars | **Clash, rule out**: same kind of product |
| 7 | **Housemate** | free | taken / taken / taken | `RaYYeR220/housemate`, 56 stars, pushed 2026-11-10: "Hands-free Hermes in every room", also a Hermes marketplace plugin | **Clash, rule out**: same idea (room voice for an agent) |
| 8 | **Porch** | taken (old) | taken / taken / taken | 1,879 repos; `porch-pirate`, `front-porch-AI` (103 stars, local AI chat) | Only registry and GitHub data checked; no product page opened. Not recommended because I could not check it properly (porch.com is registered, which is likely a large home-services business, but I did not verify) |

### Top 3

1. **Homehand**: cleanest search results, nothing in the assistant space, easy to say and spell, npm and two domains free, and it says what it is (a hand at home).
2. **Hearthside**: warm and homely, no direct product with the exact name. Weakness: near "Hearth", an AI assistant harness that could confuse searches, and the `.com` belongs to a fireplace shop.
3. **Dooryard**: unique and calm. Weakness: obscure word, hard for many speakers, no sense of "assistant".

### Recommendation

**Homehand.** Before committing: buy `homehand.app` or `.dev`, reserve the npm scope or name, create the GitHub org, say it aloud in German once, and run a trademark search at your national office.

### Not checked

- Trademark registers (USPTO, EUIPO, Swiss IGE): not searched.
- Meaning in German, French, Italian: only English Wiktionary was opened (hearthside, dooryard). For the others I rely on common knowledge, not a source.
- Domain price or availability at a registrar: only registry "registered / not found" answers.
- App Store and Google Play search for Homehand beyond one web search (no match found).
- Rate limits stopped nothing in the final runs; all registry answers listed above were received.

## 2. Plain words for terms

Format: recommended word first. "Why" is for a non-technical home user. Pattern used: say what the thing does or what the person does, not how it works inside. Keep the old word in code, ADRs and the glossary as a "formerly" note; change user-facing words and the README first.

Two clashes found while checking: **skill** is already an Amazon product word (an Alexa skill is an app-like program run as a cloud service [A]); **pack** is the name of the Cloud Native Buildpacks command-line tool [B]. **Satellite** is Home Assistant's own word for a room voice device [C], so it is known to hobbyists but not to a sibling.

### Core ideas

**pack** (a small file describing which API calls the assistant may use)
1. **Connector**: "connect Sonarr"; a connector links the assistant to one app.
2. Integration: Home Assistant users know it, and the panel brief already says "Integrations"; but it is vague and heavy.
3. Add-on: easy; but Home Assistant uses "add-on" for installed software, which this is not.

**catalogue pack** (reviewed, signed, tier 1)
1. **Reviewed connector** (from the "Library"): says someone checked it.
2. Official connector: short; but "official" sounds like the vendor made it.
3. Verified connector: familiar; but "verified" promises more than a review does.

**tier 0 to 3** (how far a pack is trusted; avoid numbers for users)
1. **Built in / Reviewed / Made by your assistant / Outside tool**: labels say where it came from.
2. Included / Library / Drafted / External: shorter; "Drafted" is unclear.
3. Safe level 1 to 4: numbers; users cannot guess what 3 means and "safe" over-promises.

**confirmation tiers 1 to 3** (name them by what the person does)
1. **Say yes / Say the phrase / Approve on screen**.
2. Quick OK / Careful OK / Screen OK: shorter, less clear.
3. Level 1, 2, 3: needs a legend.

**readback** (sentence read aloud before a change)
1. **Preview**: "Here is the preview of what will change."
2. Check sentence: says what to do with it; awkward.
3. Read-back: used in banking and aviation; fine, but sounds technical.

**pending action**
1. **Waiting for your OK** (a thing waiting is an "approval"): matches the Approvals menu in the panel brief.
2. Open request: neutral; does not say whose move it is.
3. Proposed change: exact; sounds like source control.

**panel** (the private setup web page)
1. **Settings**: everyone knows it; fine because Talk is separate.
2. Setup page: honest for first run; wrong later when it holds approvals and activity.
3. Control page: suggests more power than it has.

**host-control pack / runner** (restarts or updates services on the host)
1. **Server connector** ("Server connector for Docker"): same family as every other connector. "Runner" stays an internal word.
2. Server helper: friendly; does not say it is a connector.
3. NAS manager: clear for NAS owners; wrong on Mac or PC.

**taint / untrusted field**
1. **Outside text**: "this reply included outside text (a show's overview, an email)".
2. Unchecked text: simple; but text is not "wrong", just not trusted.
3. Web text: short; too narrow (emails are not the web).

**tainted session**
1. **Careful chat**: "this chat read outside text, so it will not save memories and asks for a stronger OK."
2. Locked chat: strong image; sounds broken.
3. Read-only chat: short; not exactly true (it can still propose changes).

**strict mode**
1. **Screen approval only**: says what it does.
2. Extra check: short; vague.
3. Strict mode: keep for contributors only.

### What the assistant remembers and learns

**facts / memory**
1. **What I remember** (list of "things I remember about you").
2. Memory: short; fine as a menu name.
3. Notes about you: friendly; sounds like a diary.

**skills** (learned know-how notes)
1. **How-to notes** (written by you, by a developer, or learned): says what it is and avoids the Alexa word.
2. Tips: very short; sounds optional or trivial.
3. Playbooks: clear for work teams; heavy for a home.

**evidence** (what a learned note may be based on)
1. **Source**: "based on: your own words, app data".
2. Basis: precise; formal.
3. Proof: strong; over-promises.

**reflection job**
1. **Nightly tidy-up**: says when and what.
2. Night review: neutral; sounds like it looks for mistakes only.
3. Daily cleanup: simple; "daily" is wrong (it runs at night).

**digest**
1. **Weekly summary**.
2. Weekly update: fine; sounds like software updates.
3. Weekly note: friendly; vague.

### Doing things

**web task**
1. **Web lookup**: it only looks things up; the name carries the safety promise.
2. Web errand: friendly; implies it does something.
3. Online search: very plain; hides that it is a separate safe path.

**watch** (scheduled check)
1. **Alert** ("tell me when the price drops"): everyday word.
2. Watch: short; clashes with watches and the Apple Watch.
3. Scheduled check: clear; clumsy.

### Devices and pages

**satellite**
1. **Room speaker** (mic + speaker): ties to Room, which already exists.
2. Voice speaker: simple; unclear that it listens.
3. Satellite: known to Home Assistant users [C]; confusing to anyone else.

**Talk page**
1. **Talk**: already short and clear; keep.
2. Voice page: fine; excludes typing.
3. Chat page: familiar; suggests text.

**claim code**
1. **Setup code**: "enter the setup code shown on your computer".
2. Pairing code: known from Bluetooth; suggests a device.
3. Start code: plain; can sound like a licence key.

### Inside the project (for contributors)

**harness / core**
1. **Core**: for contributors; users only say "the assistant".
2. Engine: simple; implies speed.
3. Base: neutral; vague. ("Harness" clashes with "test harness".)

### Other words worth fixing

| Now | Recommended | Why |
|---|---|---|
| action phrase | **confirmation phrase** | the person says it to confirm |
| permission summary | **What it can do** | plain sentence on the connector card |
| generated pack | **Assistant-made connector** | says who made it; starts read-only |
| impact note | **Heads-up** | everyday word |
| catalogue | **Library** | people know libraries; "catalogue" is British and formal |
| second channel | **Second check** | what it is for |
| read action / write action | **Looks only / Changes something** | matches the question a person asks |
| instance | **Your assistant** | owns one copy at home |
| owner | **You** in the UI; "owner" in docs | |

## 3. README outline

The current README is long and mixes status, safety and roadmap. A rewrite for a first-time reader (headings and one line each):

1. **Name and one sentence**: "Homehand is a voice and text assistant that runs at home and uses your own apps. It always asks before it changes anything."
2. **What it can do**: three examples (ask a question, add a show, restart a container), each with the preview and the OK.
3. **Why it is safe**: the three kinds of OK in plain words; never changes anything without you.
4. **What you need**: a NAS, Mac or PC; a Claude account; a microphone is optional.
5. **Install**: one command or one compose file; the setup code; what happens next.
6. **Connectors**: what they are, how to add one, the Library, how reviewed connectors differ from assistant-made ones.
7. **Talk to it**: Talk page and room speakers.
8. **Your data**: what it remembers, where it is stored, how to see and delete it.
9. **Status and roadmap**: current slice and what is next.
10. **For contributors**: docs map (design, ADRs, glossary, naming), how to write a connector.
11. **Licence**.

## Sources

Checks run on 2026-12-19. Registry answers came from direct requests; the others are pages opened or searched.

- npm registry: `https://registry.npmjs.org/<name>` (all names in table 1)
- Verisign RDAP (.com): `https://rdap.verisign.com/com/v1/domain/<name>.com`
- Google registry RDAP (.app, .dev): `https://pubapi.registry.google/rdap/domain/<name>.<tld>`
- GitHub search: `https://github.com/search?q=homehand&type=repositories`, same for each name; `https://api.github.com/search/repositories`, `https://api.github.com/search/users`
- `https://homehand.com` (decor shop), `https://hearthside.com` (fireplace retailer)
- Wiktionary: `https://en.wiktionary.org/wiki/hearthside`, `https://en.wiktionary.org/wiki/dooryard`
- Hearth products: `https://community.home-assistant.io/t/hearth-an-ai-household-os/1014671`, `https://apps.apple.com/app/id6498717775` (Hearth Companion App), `https://gethearth.com`, `https://aiindigo.com/tool/hearth`, `https://github.com/chrisuthe/hearth` (YAHK home kiosk, MIT)
- Steward: `https://github.com/brooqs/steward`
- Housemate: `https://hermes-agent.nousresearch.com/marketplace/housemate`, `https://github.com/RaYYeR220/housemate`
- Hearthkeeper: `https://chrome-stats.com/d/com.hearthkeeper`, `https://apps.apple.com/app/id6779967392`
- [A] Alexa skill: `https://developer.amazon.com/en-US/docs/alexa/ask-overviews/what-is-the-alexa-skills-kit.html`
- [B] Buildpacks `pack` CLI: `https://buildpacks.io/docs/for-platform-operators/how-to/integrate-ci/pack/`
- [C] Home Assistant voice satellites: `https://www.home-assistant.io/voice_control/about_wake_word/`
- Home Assistant blueprints (for "integration" and "blueprint" wording): `https://www.home-assistant.io/docs/blueprint/`
- Project docs: `docs/design.md`, `README.md`, `GLOSSARY.md`, `docs/panel-design-brief.md`, `docs/adr/*.md`

## Round 2 names (2026-12-19, Sonnet agent)
Pattern: "<Name> Dashboard". Best checked: **Lampwick** (no npm package, nothing found on the web), **Kitchen Table** (no npm package), **Tinkerly** (small iOS app overlap). Porchlight is warm but its npm name is taken. Taken or clashing: Windowsill, Larder, Mantel, Latchkey, Alcove, Thimble. Other ideas: Hearthside, Dooryard, Fireside, Lantern, Nook, Threshold, Kettle, Pip, Kiln, Relay, Tether, Loom, Otto, Milo, Alder, Moss. Trademarks and German meanings are not checked.
