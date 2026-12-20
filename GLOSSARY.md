# Glossary

**Owner**: the one person who may use an instance of the assistant. Nobody else is supported on that instance.

**Instance**: one running copy of the assistant with its own config, its own credentials and one owner. Other people may run their own instance from the same repo.

**Harness**: the reusable, platform-neutral core: channels, agent runner, confirmation, connector engine, secret store, memory, scheduler, audit log and Dashboard. It knows nothing about media or Docker. Everything else is a connector or a plug-in.

**Assistant**: the whole system the owner talks to, by text or voice.

**Request**: one thing the owner asks the assistant to do.

**Live data**: what Sonarr, Radarr, Docker or another installed connector's service reports at the moment of a request, for example the quality profiles, root folders or stacks that exist right now.

**Safety limit**: a rule fixed in code or config that the model cannot change: how write actions are checked, confirmed and run, the confirmation tiers, validation against live data, which hosts a connector may reach, which tools each part may use, size caps and secrets handling. Everything else the model works out from live data and the owner's words.

**Fixed core**: the part of the harness that holds every safety limit, with two seams (platform adapter, audio devices). Neither the model nor a connector can change it; only reviewed code can.

**Read action**: something that only looks and changes nothing, for example searching a show, listing quality profiles, checking a queue, listing container status, browsing a menu. Runs without asking.

**Write action**: something that changes a service, the host, or what the assistant may do. Each has a confirmation tier. Examples from connectors: add or remove a show or movie (the arr connector; removing deletes the files too, unless the owner says to keep them), update or restart a container or a stack (the Docker host-control connector). Every write comes from an installed connector and is turned on by the owner. ~~New kinds of write action come only as reviewed code, never by chat.~~ (Superseded: connectors add them, see Connector.)

**Read allowlist**: the read operations a connector offers, for example the Sonarr and Radarr paths the assistant may use. Paths that hold secrets can never be on it. The owner can add one path a day, on the Dashboard.

**Platform adapter**: the seam that hides the operating system: service manager, secret backend (Keychain, Credential Manager, a file on Linux) and sandbox backend (Docker, else `srt`, else web tasks off).

**Host control connector**: a platform-specific tier 0 connector with reviewed code that restarts or updates services on the host. Off until enabled on the Dashboard. The Docker one comes first. It refuses the assistant's own stack.

**Stack**: a group of containers that belong together and are managed as one, for example the media stack. Any stack on the NAS may be restarted or updated, except the assistant's own.

**Pending action**: a write action that the assistant has described back to the owner and has not yet done.

**Confirmation** (formerly "readback"): the description of a pending action sent or spoken to the owner. It is written by code from checked values, never by the model. It always says the actual action.

**Approval**: the owner's go-ahead for a pending action. It makes sure the owner knows something will change and means it. given the way its confirmation tier asks for. Anything else cancels it. ~~A plain "yes" within 2 minutes.~~ (Superseded by confirmation tiers; still the rule on Telegram during development.)

**Approval tier**: how much confirmation a kind of action needs. Tier 0: none (reads). Tier 1: a spoken or typed "yes" (reversible actions). Tier 2: a short action phrase such as "delete it" (hard to undo). Tier 3: a tap on the Dashboard (connectors and secrets).

**Action phrase**: the short words the owner says to confirm a tier 2 action, chosen by code for that kind of action, for example "delete it" or "update it".

**Strict mode**: a setting that sends tier 2 actions to the Dashboard or a Telegram button instead of the action phrase.

**Second channel**: a way to confirm that is separate from the conversation the action came from, such as the Dashboard or a Telegram button tied to one action.

**Channel**: a way the owner talks to the assistant. Voice is the main channel, starting with the Talk page; Telegram text is for development and testing. The assistant behaves the same on every channel, apart from how confirmations are given.

**Web task**: a request that needs the open web, such as finding a menu. Its answer goes straight to the owner and can never lead to a write action, an owner fact or a skill.

**Owner fact**: one short thing the assistant remembers about the owner, such as the delivery area, a taste or a default quality. Saved only from the owner's own words. The owner can see the facts and ask to forget one.

**Memory**: the small file of owner facts.

**Skill**: a short how-to text for one topic, for example how adding a show works on this NAS. Skills are guidance only and can never give the assistant new powers or change a safety limit.

**Authored skill**: a skill written by a person, the developer or the owner. The assistant can read it but never change it.

**Learned skill**: a skill written by the assistant itself, automatically while it works, when the owner asks, or in the reflection job. It can be corrected, undone or forgotten.

**Evidence**: what a learned skill may be based on: the owner's own words, or structured data (IDs, names, statuses, errors) from built-in or catalogue connectors and Docker. Never web pages, never untrusted fields, never data from generated connectors.

**Draft**: a code suggestion the assistant writes into a file for a developer to review. The assistant never reads drafts back or runs them. Not the same as a generated connector.

**Reflection job**: a short nightly run that tidies and corrects learned skills from the day's record. It cannot change anything else.

**Weekly digest**: a short weekly message to the owner with what the assistant learned or changed.

**Audit log**: the record of every tool call, every pending action, every confirmation and every memory or skill change, kept so the owner can see what the assistant did and why.

**Ideas**: the running list of future features, kept so they are not forgotten.

**Room speaker**: a speaker with a microphone that listens for the wake word and carries speech to and from the assistant. Our own Room speaker program runs on a Mac, PC or Raspberry Pi.

**Room**: a set of audio inputs paired with the audio outputs they can hear. A voice confirmation is bound to the room it was asked in.

**Audio input**: a plug-in that gives utterances with timestamps: a browser microphone, a Room speaker, a Home Assistant voice device.

**Audio output**: a plug-in that plays audio and reports when playback started and, if it can, ended. Its delay is measured on the Devices page.

**Talk page**: the browser or phone page with push-to-talk. The first voice interface. It is the one Dashboard page that uses JavaScript, on its own path or origin.

**Devices page**: the Dashboard page that lists audio inputs and outputs, picks rooms, tests sound, calibrates delay and chooses the speech engine.

**Wake word**: the word or name that makes a Room speaker start listening.

**Impact note**: a short line the assistant adds to a readback when it judges that the action could affect the owner in a big way. It never replaces the action text and never replaces the confirmation.

**Connector** (formerly "pack"): a description, in data, of one service the assistant may use: which hosts it may reach, which keys it needs, what it may read and what it may propose to change. The fixed core runs it and enforces what it says. A connector never contains code written by the assistant.

**Helper**: a small program installed with the assistant that does what the core may not, such as controlling Docker. Its address and password belong to the installation, so the owner types neither. Only a connector that comes with the project may use one.

**Trust tier**: how far a connector is trusted, by where it comes from. Tier 0: shipped with the app and reviewed, such as host-control connectors. Tier 1: from the catalogue, reviewed and signed (the Sonarr and Radarr connector is one, and the CI reference connector). Tier 2: generated. Tier 3: an outside tool server, wrapped by the core (later).

**Catalogue**: a public list of reviewed, signed connectors that owners can install.

**Generated connector**: a connector the assistant drafts from a service's documentation at the owner's request. It starts read only, and its data never counts as evidence.

**Permission summary**: the description of what a connector may do (hosts, keys, reads, writes), written by code from the connector itself and shown before install or update.

**Untrusted field**: a part of a connector's answer that is free text from outside, such as a show's overview or an email body.

**Tainted session**: a conversation in which an untrusted field was read. It cannot save owner facts or skills, and any write proposed in it needs at least tier 2.

**Scheduled task**: a core feature, not a connector. A web task or a connector read that runs on a schedule and tells the owner when a condition is met, for example a price watch. Capped in number and frequency; it never starts a write without the normal confirmation.

**Dashboard** (formerly "panel"; full name "AssistAnt Dashboard"): the small private web page for setup (setup pages without JavaScript; the Talk page is the exception): connecting the Claude account, installing connectors, entering their keys, approving tier 3 actions, and viewing facts, skills and the audit log. It is not a chat.

**Milestone**: a group of slices that together leave the assistant usable in a new way, for example "Voice". The product is built once, milestone by milestone.

**Spike**: a short test that measures something unknown before the design depends on it.

**AssistAnt**: the name of the project. The web page for setup is the AssistAnt Dashboard.

**Way**: a means of reaching the owner outside the Dashboard: a connector that can send a message to a destination set by the owner, or the built-in chat. A watch names one.

**Watch**: a standing check of one value in a connector's answer, run on a schedule by code with no model call. When its condition is met the owner gets a message. Created only after the owner approves.

**Setup login**: the username and password the owner creates the first time the Dashboard is opened, like Sonarr and Radarr.

**Speech engine**: what turns the owner's voice into text, because Claude only reads text. The browser's own, one on the machine, or an online service. A room speaker has no browser, so it uses one of the other two.

**Change log**: a list of the names of what the assistant remembered or learned, used for the weekly digest. It never holds the text itself.

**Day log**: a short record of the last 48 hours of owner requests and read results, in a safe form, used only by the nightly reflection.

**Backup**: a file with the owner's facts, skills, watches and logs. It never holds secrets, and restoring needs the Dashboard.

**Daily request cap**: the most requests the assistant answers in one local day, to keep cost under control.

**Source label** (on a connector): "From the project" for connectors that ship with AssistAnt, "Added by you" for the owner's own.

