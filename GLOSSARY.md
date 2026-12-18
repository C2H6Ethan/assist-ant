# Glossary

**Owner**: the one person who may use the assistant. Nobody else is supported.

**Assistant**: the whole system the owner talks to, by text or voice.

**Request**: one thing the owner asks the assistant to do.

**Read action**: something that only looks and changes nothing, for example searching a show, checking a queue, listing container status, browsing a menu. Runs without asking.

**Write action**: something that changes the NAS. In version 1 only: add or remove a show or movie in Sonarr or Radarr, and update or restart a container or a stack.

**Stack**: a group of containers that belong together and are managed as one, for example the media stack.

**Pending action**: a write action that the assistant has described back to the owner and has not yet done.

**Confirmation**: a plain "yes" from the owner, given within 2 minutes of a pending action. Anything else cancels it.

**Channel**: a way the owner talks to the assistant, for example Telegram text now and a satellite later. The assistant behaves the same on every channel.

**Web task**: a request that needs the open web, such as finding a menu. Its answer goes straight to the owner and can never lead to a write action.

**Audit log**: the record of every tool call, every pending action and every confirmation, kept so the owner can see what the assistant did and why.

**Notes**: a plain text file with things the assistant should know about the owner, such as the delivery area and food preferences. The owner can read and edit it.

**Ideas**: the running list of future features, kept so they are not forgotten.

**Satellite**: a speaker with a microphone that listens for the wake word and carries speech to and from the assistant.

**Wake word**: the word or name that makes a satellite start listening.
