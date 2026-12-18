# Glossary

**Owner**: the one person who may use an instance of the assistant. Nobody else is supported on that instance.

**Instance**: one running copy of the assistant with its own config, its own credentials and one owner. Other people may run their own instance from the same repo.

**Assistant**: the whole system the owner talks to, by text or voice.

**Request**: one thing the owner asks the assistant to do.

**Live data**: what Sonarr, Radarr and Docker report at the moment of a request, for example the quality profiles, root folders or stacks that exist right now.

**Safety limit**: a rule fixed in code or config that the model cannot change: which write kinds exist, the confirmation rules, validation against live data, which tools each part may use, size caps, warning targets and secrets handling. Everything else the model works out from live data and the owner's words.

**Read action**: something that only looks and changes nothing, for example searching a show, listing quality profiles, checking a queue, listing container status, browsing a menu. Runs without asking.

**Write action**: something that changes the NAS or what the assistant may do. In version 1 only: add or remove a show or movie in Sonarr or Radarr, update or restart a container or a stack, and add one path to the read allowlist. Removing deletes the files too, unless the owner says to keep them. New kinds of write action come only as reviewed code, never by chat.

**Read allowlist**: the Sonarr and Radarr read paths the assistant may use. Paths that hold secrets can never be on it. The owner can add one path a day, with a confirmation.

**Stack**: a group of containers that belong together and are managed as one, for example the media stack. Any stack on the NAS may be restarted or updated, except the assistant's own.

**Pending action**: a write action that the assistant has described back to the owner and has not yet done.

**Readback**: the description of a pending action sent to the owner. It is written by code from checked values, never by the model.

**Confirmation**: a plain "yes" from the owner, given within 2 minutes of a pending action. Anything else cancels it.

**Channel**: a way the owner talks to the assistant, for example Telegram text now and a satellite later. The assistant behaves the same on every channel.

**Web task**: a request that needs the open web, such as finding a menu. Its answer goes straight to the owner and can never lead to a write action, an owner fact or a skill.

**Owner fact**: one short thing the assistant remembers about the owner, such as the delivery area, a taste or a default quality. Saved only from the owner's own words. The owner can see the facts and ask to forget one.

**Memory**: the small file of owner facts.

**Skill**: a short how-to text for one topic, for example how adding a show works on this NAS. Skills are guidance only and can never give the assistant new powers or change a safety limit.

**Authored skill**: a skill written by a person, the developer or the owner. The assistant can read it but never change it.

**Learned skill**: a skill written by the assistant itself, automatically while it works, when the owner asks, or in the reflection job. It can be corrected, undone or forgotten.

**Evidence**: what a learned skill may be based on: the owner's own words, or structured data (IDs, names, statuses, errors) reported by Sonarr, Radarr or Docker. Never web pages and never free-text descriptions of shows or movies from outside databases.

**Draft**: a proposal for a new write power that the assistant writes into a file for the owner to review and merge as code. The assistant never reads drafts back or runs them.

**Reflection job**: a short nightly run that tidies and corrects learned skills from the day's record. It cannot change anything else.

**Weekly digest**: a short weekly message to the owner with what the assistant learned or changed.

**Audit log**: the record of every tool call, every pending action, every confirmation and every memory or skill change, kept so the owner can see what the assistant did and why.

**Ideas**: the running list of future features, kept so they are not forgotten.

**Satellite**: a speaker with a microphone that listens for the wake word and carries speech to and from the assistant.

**Wake word**: the word or name that makes a satellite start listening.

**Impact note**: a short line the assistant adds to a readback when it judges that the action could affect the owner in a big way. It never replaces the action text and never replaces the confirmation.
