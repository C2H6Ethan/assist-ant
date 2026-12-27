# 0013. Approval tiers: a spoken yes, a spoken action phrase, or the Dashboard

Status: proposed default, agreed in principle by the owner, 2026-12-18; the owner reviews the table before the voice slice. Amends ADR 0003. Amended 2026-12-19 (fourth draft) by ADR 0016.

## Context
ADR 0003 has one rule: a plain "yes" from the owner's chat within 2 minutes. Voice is the main channel of the finished product, and voice is weaker: a satellite is not signed in to an account, and Home Assistant says it "can't tell who is speaking". The first aim of a confirmation is that the owner knows something is about to change and means it. A second, smaller aim is that a stray "yes" from a TV, a guest or the speaker itself does not count. Research showed a smart speaker can be made to run commands from audio it plays itself (Alexa versus Alexa). Google's smart home rules ask for a PIN, not a plain acknowledgement, for sensitive actions such as unlocking a door. The owner does not want to open the phone to confirm a delete; voice confirmation is the goal.

## Decision
Every write kind has a approval tier, fixed in code (for connectors, ADR 0011 sets the floor rule). `PendingAction` gains a tier and the list of channels allowed to confirm it. One table is used by every channel.

| Tier | What | How it is confirmed |
|---|---|---|
| 0 | Reads | No confirmation. |
| 1 | Reversible, low impact: add a show or movie, remove one but keep the files, restart one container, save or forget a fact by voice, undo | A spoken "yes" as the very next reply in the same satellite conversation (same satellite ID), within about 15 seconds. |
| 2 | Hard to undo or wide-reaching: remove with file deletion, update a container or a stack, restart a whole stack, anything with an impact note, giving a sensitive fact to the web agent, any future send or pay | A spoken action phrase. Code builds the confirmation from the validated action and ends it with a short phrase for that write kind, for example: "I will delete Severance and its 61 GB of files. Say 'delete it' to confirm." The phrase must be the very next reply in the same satellite conversation, within about 30 seconds. A plain "yes" or any other sentence cancels. |
| 3 | Install, remove or update a connector, enable a write operation, widen the read allowlist, add or change a secret | The Dashboard only (ADR 0012). Voice and chat may ask for it; the Dashboard shows it. Expires after about 10 minutes. |

**Tainted sessions.** A write proposed in a session that read outside text (an email, a show overview, any untrusted field) is raised to at least tier 2, whatever its own tier. Code does this from the session's taint flag, so the model cannot lower it. Reason: outside text could talk the model into proposing a write, and a stray "yes" from a TV or a guest must not be enough to confirm it. Decided by the owner, 2026-12-18. A scheduled task (design, S14) that read web text follows the same rule.

Action phrases are fixed per write kind and written in code, not by the model: "delete it" (remove with files), "update it" (container or stack update), "restart all" (whole stack), "share it" (a sensitive fact for the web agent). An action with an impact note uses the phrase of its kind; a tier 1 kind that gets an impact note uses "do it". Future send and pay kinds get their own phrases.

Rules for the voice channel, each with a test:
- The confirmation always says the actual action (what, which item, how much), so a stray "yes" does nothing for tier 2.
- A tier 1 confirmation never contains the word "yes". A confirmation never contains the confirm phrase of another write kind.
- Any other answer cancels a tier 1 or tier 2 action.
- A write proposed in a tainted session is never tier 1; a test reads untrusted text, proposes an add-show write and checks that "yes" cancels it and only the action phrase confirms.
- Half-duplex: audio captured while the assistant speaks is ignored, and listening starts only after a short quiet gap, so room echo of the confirmation cannot count. Code also refuses a confirmation that arrives before the confirmation could have finished playing. Without this the speaker could hear its own "Say 'delete it' to confirm" and confirm itself, which is the Alexa-versus-Alexa attack.

**Strict mode**, a setting per instance, off by default: tier 2 goes to the Dashboard (a tap on Approve) or to a Telegram button tied to the action ID instead of the action phrase. The speaker says it is waiting on the phone; the action expires after about 10 minutes.

**Telegram during development:** the typed "yes" within 2 minutes stays for tiers 1 and 2, so tests stay simple. Tier 3 goes to the Dashboard once it exists; before that there is no tier 3 action, because connectors cannot be installed yet. The tier of each action comes from the same table the voice channel uses.

**Remaining risks, accepted:** a TV saying "yes" inside the 15-second window can confirm a tier 1 action, which is reversible. Someone in the room who knows the phrase can say it, because the phrases are fixed and short. A TV is unlikely to say "delete it" in the 30 seconds after a confirmation, but it is possible.

## Alternatives
- **A plain spoken yes for everything.** Simple, but a TV, a guest or the speaker itself could confirm a file deletion.
- **Two random words chosen by code** (an earlier proposal of this revision). Harder to guess than a fixed phrase, but odd to say and easy to mishear. Not used.
- **A tap on the phone for every tier 2 action.** Safest against people in the room, but the owner rejected it for daily use. Kept as strict mode.
- **A spoken PIN.** Google's approach for doors and alarms. Anyone who hears it once can repeat it later, and it must be remembered.
- **Speaker verification (recognising the owner's voice).** Home Assistant does not provide it for satellites; building it ourselves is out of scope.
- **No voice writes at all.** Safe, but voice would only answer questions.

## Consequences
- The voice channel needs the satellite ID and conversation ID of every utterance, and the time the confirmation finished playing. Whether Home Assistant passes these to our conversation agent is checked in the voice spike.
- Half-duplex behaviour and the quiet gap of the chosen speaker must be checked before buying it.
- Speech-to-text must recognise the phrases reliably. Home Assistant's fast local engine (Speech-to-Phrase) understands only known sentences, so open-ended requests need Whisper or a cloud engine; this is measured in the spikes.
- Tier 3 today: restoring a backup (started by the owner on the Dashboard, origin `dashboard`; chat and voice cannot start or answer it). Connector changes, updates and login changes join it when they exist.
- One pending action at a time stays. A tier 3 or strict-mode action that waits on the Dashboard blocks new proposals until it is approved, denied or expires; the assistant says so.
- On voice, saving or forgetting a fact is tier 1, because the owner quote check cannot tell who spoke (ADR 0009 amendment). On Telegram the silent save stays.

## Amendment 2026-12-19 (fourth draft)
- **Why confirmations exist.** The confirmations make the owner aware that something is about to change, and let the owner say they mean it. That is the main purpose. A TV, a guest or the speaker itself saying "yes" is a risk the tiers also cover, but it is not the reason they exist. The tiers, the action phrases and the half-duplex rule stay as they are.
- **Rooms.** A voice confirmation is bound to a room (ADR 0016), not to a satellite ID. The reply must come from the same room, after playback end plus the measured output delay plus a quiet gap. An output that does not report playback end gets a longer gap.
- **Browser Talk page.** Push-to-talk is the first voice interface. Tier 1 and tier 2 phrases work the same way there. The rule "audio captured while the assistant speaks is ignored" applies to the Talk page too.
- The Home Assistant questions in "Consequences" (satellite ID, conversation ID, playback end) apply only to the Home Assistant channel plug-in; they no longer block the first voice slice.

## Sources
docs/research.md, D18, D24 and D25. Home Assistant voice troubleshooting (satellites cannot tell who is speaking), arXiv 2202.08619 (Alexa versus Alexa), Google Home secondary user verification.

**Amendment 2026-12-27:** by voice, a delete (phrase "delete it") may be confirmed up to 60 seconds after the confirmationText ended instead of 30. The owner needs time to weigh a delete; the exact phrase is unlikely to be said by accident. A phrase said too late is answered with "ran out of time".
