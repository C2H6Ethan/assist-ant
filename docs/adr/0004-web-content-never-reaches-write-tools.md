# 0004. Web content never reaches the agent that can propose writes

Status: accepted, 2026-12-18

## Context
A web page the agent reads must never be able to cause a write. Confirmation (ADR 0003) is the last guard, but a page could still try to steer the agent into proposing a harmful action and phrasing it so the owner says yes.

## Decision
Two agent profiles in separate sessions. The home agent has NAS read tools, write proposals and a `start_web_task` tool, but no browser and no web search. The web agent has the browser and web search, and no NAS tools and no write tools. When a request needs the web, the home agent hands over an instruction and ends its turn. The web agent then runs, and code sends its answer straight to the owner. The home agent only learns that a web task ran and what it was asked, never what the pages said.

## Alternatives
- **One agent with all tools, relying on confirmation.** Simplest, but injected text would sit in the same context as the write tools.
- **Browsing as a subagent.** The subagent's report flows back into the parent's context.
- **Block write tools for the rest of a session after any browsing.** Works, but confusing when the owner switches topic in the same chat.

## Consequences
- A request like "add the movie that article mentions" takes two steps: the owner reads the web answer, then asks for the add. This is on purpose.
- One request runs at a time, which keeps memory down. A web search (own container, no tools of ours) may run beside it, one at a time with one waiting (2026-12-21).
- Since ADR 0009 the web agent also has no memory or skill tools, so a page cannot plant an owner fact or a skill. It sees only the instruction the home agent wrote.
- Sonarr and Radarr metadata (titles, overviews from TVDB and TMDB) is also outside text, and it does reach the home agent. The tools pass only titles, years and IDs, and confirmation covers the rest.

## Note 2026-12-18 (third draft)
Two later features touch this rule. A price watch is a use of scheduled tasks (design, S14, not a connector); its answer still goes only to the owner and a scheduled task starts no write by itself. Generated connectors (ADR 0011, later milestone) are drafted from documentation that may come from the web. When they are built, this ADR gets an amendment: the draft is untrusted data, checked by code, read only at first, approved on the Dashboard, and never runs code or becomes evidence.

## Sources
docs/research.md, D2 and D6. Threat model in docs/design.md.

## Amendment 2026-12-20: follow-up questions (owner)
"Which of those is best?" could not be answered, because the home agent never sees a web answer. The rule stays. The home agent only marks a web task as a follow-up; code then puts the earlier answers of this conversation (the first and the latest two) before the question, **for the web agent**, which has no connectors, notes or write tools. A new topic or a new conversation drops them. An instruction that held approved personal details is not repeated. What a hostile page can now do: steer a later follow-up's answer, not only its own. Why not give the answer to the home agent: it can read the owner's apps and start web tasks, so a planted line could send data out without any confirmation, and taint would block every later web task.
