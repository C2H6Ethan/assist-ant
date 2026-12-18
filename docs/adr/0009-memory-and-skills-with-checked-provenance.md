# 0009. Owner facts and skills, written only from checked sources, loaded by our own code

Status: accepted, 2026-12-18. Replaces the read-only notes file of the first draft.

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

## Sources
docs/research.md, D11.
