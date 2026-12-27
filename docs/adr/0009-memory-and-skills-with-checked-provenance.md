# 0009. Owner facts and skills, written only from checked sources, loaded by our own code

Status: accepted, 2026-12-18. Replaces the read-only notes file of the first draft. Amended 2026-12-18 (third draft) by ADR 0011 and ADR 0013.

## Context
The owner wants the assistant to remember facts about them (location, tastes, defaults) and to learn know-how about their own NAS, without a setup wizard or a hand-edited notes file. Anything the assistant writes for itself and reads later is a path for prompt injection to persist (memory poisoning). The design runs the SDK with `tools: []` and `settingSources: []`.

## Decision
- **Owner facts** live in a small human-readable file. `save_fact` and `forget_fact` take an exact quote, and code checks that it appears in the owner's current message. Facts are capped in number and size, saved silently, shown with `/memory`, and listed in the weekly digest.
- **Skills** are short SKILL.md-style files with `origin: learned` or `origin: authored`. Authored skills (developer or owner) are read only. Learned skills are written automatically, only from the owner's own messages and structured tool data (IDs, names, statuses, errors), never from free text such as TVDB or TMDB overviews. Code checks the evidence: references to evidence tool results issued in the same session, or owner quotes; a session that read an overview cannot write skills. A nightly reflection job on Haiku cites audit entries of the same kinds, never sees overviews or model replies, has three skill tools only, and has a change cap and a budget cap. Skill files go into one folder that only our code writes and that holds nothing else.
- **Loading** is our own thin loader: code renders an index of names and descriptions into the system prompt at session start, and an in-process `read_skill` tool returns a body. The SDK's skills feature stays off.
- **Safety:** skills are guidance only. The frontmatter schema refuses unknown keys. Every change is versioned, listed in the weekly digest and undoable with `/undo`.

## Alternatives
- **SDK skills (`settingSources` plus the `Skill` tool).** Needs the project or user setting source, which also loads settings files, hooks and CLAUDE.md. Claude Code honours `allowed-tools`, `hooks` and `` !`command` `` in SKILL.md, so a learned file with those fields could grant tools or run shell commands unless every field is stripped first. No hook point for our evidence check.
- **SDK plugins option pointing at a skills folder.** Loads skills without `settingSources`, but a plugin can also carry hooks, agents and MCP servers. Same problem, larger surface.
- **Anthropic's memory tool or Claude Code auto memory.** Free-form file writes chosen by the model, with no tie to the source of the text. Auto memory also needs the `Write` and `Edit` tools.
- **No learning, authored skills only.** Safest, but the owner asked for learning.

## Consequences
- About 150 lines of loader and store code that we test ourselves.
- A fact or skill changed during a session takes effect in the next session, which keeps the cached prompt prefix stable.
- The model may write fact or skill text that goes beyond its evidence. Caps, the digest and `/undo` make that visible and reversible; no text can change code-held rules.
- The skill format stays compatible with SKILL.md (`name`, `description`), so authored skills could move to the SDK feature later if it gains a safe mode.

## Amendment 2026-12-18 (third draft)
- **Taint is general.** ~~A session that read an overview cannot write skills.~~ Superseded: any connector field declared untrusted (the arr overview is the first) taints the session, and a tainted session cannot write owner facts or skills. The refusal tells the owner to say it again in a new conversation.
- **Evidence.** Structured fields of built-in and catalogue connector read operations count as evidence, like `arr_get` did. Data from generated connectors never counts, and untrusted fields never count.
- **Connector skill text.** A connector may carry skill text. It is loaded as an authored skill (read only) under the connector's name and removed with the connector. Built-in and catalogue skill text is reviewed; generated connectors carry none.
- **Facts by voice.** A satellite cannot tell who is speaking, so on the voice channel the owner quote proves only that the words were heard. Saving or forgetting a fact by voice is therefore a approval tier 1 action (a spoken yes, ADR 0013). On Telegram the silent save stays.

## Sources
docs/research.md, D11, D15 and D18.

**Amendment, 2026-12-19 (owner):** after the conversation has read outside text, `save_fact` still works. A second model with no tools, which sees the owner's message and the wording but never the outside text, must agree that the message says it (and that a fact of the same name is out of date). If it does not, code saves the owner's whole sentence letter for letter under a new name, so nothing is replaced. Either way the fact is never shareable and has no review date. Skills, forgetting and undo stay refused. This replaces "a tainted session cannot write owner facts" here and in ADR 0011 and design.md.

## Amendment 2026-12-20: no weekly digest, no learning messages

The owner asked for learning to be seamless. The weekly digest, the "I learned" messages in the chat and `/digest` are gone. The same visibility is on the Dashboard: "What it knows" marks what is new (seven days), flags facts due for a check and nearly full lists, and removes a fact or learned skill; History lists every change. This replaces every mention of the digest above.

## Amendment 2026-12-20: a rewording is judged by the second model (owner)

"i moved to Uster" said as "Lives in Uster" shares too few words with the quote, so it was refused, or saved beside the old home as the raw sentence. Now the second model also judges such a wording, with or without outside text, when at least half of its long words come from the quote. A wording that passes only this way is never shareable. Below half, nothing reaches the second model: a line written to steer it is mostly other words. Each word counts once, so repeating a quoted word makes no room.

**Amendment 2026-12-27 (facts built over a few spoken messages):** while no outside text was read in the conversation, a fact may be built from the owner's last four messages, not only the current one: the quote may come from any of them, and the second model sees all of them. Reason: a speech engine writes a name differently each time ("Yoda Viden", "Jonah Weigen"), so the owner spells or corrects it over several messages, and the strict single-message rule left voice users unable to save it at all. After outside text was read nothing changes: only the current message counts and the wording falls back to the owner's sentence as typed. Messages written by injected text cannot appear among the owner's; the owner still hears the exact wording and says yes (tier 1) on voice before anything is saved.
