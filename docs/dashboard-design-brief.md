# Dashboard design brief (setup pages and Talk page)

Status: draft for the owner, 2026-12-19. Goal of ADR 0012's "look and feel" step: clean, professional, plain. Decision log: research D28. Mockups come next (list at the end), before any code.

## 1. Users
- **Owner.** Technical. Sets up once, then checks approvals, connectors, updates, backup now and then.
- **Sibling.** Not technical. Wants to talk to the assistant and see that it heard right. Never sees a token, a port or a JSON file. If a screen needs the words "container", "API" or "bearer", the screen is wrong.

## 2. Principles
1. **One task per page**, one main button (GOV.UK question pages: "Asking just one question per question page", button "Continue") [6].
2. **Sensible defaults, few settings.** Apple: "Minimize the number of settings you offer"; ask for nothing that can be detected [1].
3. **Always show state** in words and shape, never colour alone (Nielsen heuristic 1; HIG: "more than color alone") [1][5].
4. **Say what will happen before it happens.** Confirmation text, exact action phrase, what a secret field does with the value.
5. **Secrets are write-only.** After saving: last 4 characters and "Replace".
6. **Calm.** No decoration that carries no meaning. Plain system look, one accent.
7. **Setup pages stay script-free** (ADR 0012); only Talk uses JavaScript. Design must work with plain forms: full page loads, no spinners that need script.

## 3. Information architecture
Left list on desktop, a plain menu page on phone. Order = importance (ADR 0012):
1. **Connect Claude** (first, until connected). 2. **Integrations** (connectors, gallery, secrets). 3. **Devices** (mics, speakers, rooms, speech engine, sandbox self-test). 4. **Talk**. 5. **Approvals** (badge with count). 6. **Backup**. 7. **Updates**.
Facts, skills, audit and usage sit under "Activity" (view and remove) inside Backup & Activity; not top level. Strict mode lives on Approvals.
Home = a status page: Claude connected, connectors ok, devices online, approvals waiting, update available. Each line is a link.

## 4. First run (6 steps)
Pattern across Home Assistant (account, home, finish; many things set automatically; sharing off by default) [7], Immich (first user becomes admin; the rest is optional) [8], Tailscale (sign in, add a device, "Take me home") [9] and Plex (name, link, add a library) [10]: **few required steps, rest later, a clear end.**
1. **Claim.** Enter the one-time code from the tray helper or log. ("Enter the code shown on your computer.")
2. **Connect Claude.** Two options with a recommendation; paste, save, test call shows "Connected".
3. **Check the computer.** Microphone and speaker found, test sound (skippable on a NAS).
4. **Try it.** Talk page, one sample sentence ("What is on my watchlist?").
5. **Add an integration** (optional, skippable). Connector gallery, one connector, its keys.
6. **Done.** Summary of what is connected and what is not; "Back up now" and "Open Talk".
Rules: step counter ("Step 2 of 6"), Back link on every page, Skip only where truly optional, a finished step is not asked again. Steps 3 to 5 are reachable later from the menu.

## 5. Components and states
Every component has these states drawn: **empty** (what will appear, how to add), **loading** (a full-page load or "Checking..." line; no skeletons without script), **error** (what failed, how to fix), **connected/ok**.
- **Status row:** label + icon shape + word ("Connected", "Not connected", "Needs attention", "Checking"). Colour only supports.
- **Secret field:** write-only, `autocomplete=off`, label, hint of where to get it, after save "Saved, ends in 4f2a" + Replace. Never prefilled.
- **Connector card:** name, what it does in one line, trust tier word, permission summary as a plain list ("Can read your library. Can add shows after you confirm."). Install = tier 3 pending.
- **Approval item:** the exact confirmation sentence, kind, age, expiry, Approve and Deny (tied to the action ID). Deny is as large as Approve. Empty: "Nothing is waiting for you."
- **Device row:** name, machine, room, online word, test sound, mic level (level meter has a number).
- **Banner:** notice (update available), warning (backup is old), error (assistant offline). Text first, icon second.
- **Confirm page** (not modal) for tier 3: says the effect, a single button naming the action ("Install Sonarr connector"), Cancel link.
- **Talk button and transcript** (section 8).
- **Focus ring** always visible, 2 px, 3:1 against its surroundings [3].

## 6. Typography and colour
**Type.** System font stack: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`; mono only for codes and `claude setup-token`. Reasons: no download, no layout shift, native look, supports the OS text size; Apple's guidance is to build hierarchy from 2 to 3 styles before adding fonts [2]. Scale: body 17 px (1.0625rem) line 1.5, small 14 px, page title 28 px semibold, section 20 px semibold; only sizes and weights, no italic, no all-caps. Wrap, do not truncate; layout must survive 200% text size (use rem).
**Colour.** One accent (blue); neutral greys; status colours (green, amber, red) only for state, always with a word. Light and dark both follow `prefers-color-scheme`; no toggle. Ratios computed for this brief (WCAG relative luminance, 2026-12-19):

| Use | Light | Ratio | Dark | Ratio |
|---|---|---|---|---|
| Text on page | #1C1C1E on #FAFAF8 | 16.3 | #F2F2F4 on #141416 | 16.5 |
| Muted text | #5C5C63 | 6.4 | #A3A3AB | 7.4 |
| Accent link text | #0B58C9 | 6.2 | #7AAEFF | 8.2 |
| Button label on accent | #FFF on #0B58C9 | 6.5 | #0A1A33 on #7AAEFF | 7.7 |
| Input border and focus ring (needs 3:1) | #8C8C94 | 3.2 | #7A7A83 | 4.3 |
| OK / error / warning text | #1A6B33 / #B3261E / #8A5200 | 6.3 / 6.3 / 6.1 | #5CCB7F / #FF8A80 / #F0B35A | 9.0 / 8.1 / 9.9 |

Needs: text 4.5:1 (WCAG 1.4.3), borders and icons 3:1 (1.4.11) [3]. Re-check after real screenshots. **Targets:** at least 44 px high on touch (Apple 44 pt default) [2]; WCAG minimum is 24 px with spacing [3]. Hold button 96 px or larger. Spacing scale 4/8/16/24/40 px; content column max 40rem; one column on phone.

## 7. Copy rules
Voice: short, direct, second person, no blame. Read it aloud. Lead with the why. Cut "simply", "easily", "just". Same button word everywhere ("Continue", not "Next"). Errors say what went wrong and how to fix it; no "Oops", "Sorry", "please", "invalid", "forbidden" [4][6]. Keep the typed value after an error. A word list: assistant (not agent), integration (not connector, in sibling-facing text), key (not token, except the one `setup-token` step), "ask you to confirm" (not tier).
Examples:
1. "Connect Claude" (title). "Paste the key here. The assistant never sees it."
2. "Run `claude setup-token` on a computer with Claude Code, then paste the result here."
3. "Saved. Ends in 4f2a." Button: "Replace key".
4. "Connected. Last checked 2 minutes ago."
5. "Claude did not accept this key. Check that you copied all of it, then try again."
6. "Nothing is waiting for you."
7. "I will delete Severance and its 61 GB of files. Say 'delete it' to confirm." (confirmation, code-built)
8. "Waiting for your OK on the Approvals page. Expires in 9 minutes."
9. "No microphone found. Plug one in or use your phone."
10. "Version 1.4 is available. Back up first, then install." Buttons: "Back up now", "Install version 1.4".

## 8. Talk page
Patterns: Home Assistant starts listening on a wake word and shows Assist in the dashboard; its pages say nothing on state display, so the states below are our design, not copied [11]. Finish the action on release, with a way to cancel before it (WCAG 2.5.2) [3].
- **Big hold button**, centre, at least 96 px, works with pointer, touch and the Space key (hold). Also a "tap to start, tap to stop" option for people who cannot hold (WCAG 2.5.1 gives a path without holding; not opened, unverified).
- **State line above the button, in words and shape:** "Ready", "Listening...", "Thinking...", "Speaking". Distinct icon shape per state, button label changes ("Hold to talk" / "Release to send"). Announced to screen readers with `aria-live="polite"`, never `assertive` [12].
- **Transcript:** what was heard, shown in plain text before it is sent when the browser allows, then as a chat list (you / assistant). Lets the owner catch "updated" for "update it".
- **Confirmation and phrase** for tier 1 and 2: a highlighted block with the exact sentence and the phrase in bold quotes, a countdown ("Say 'delete it' within 30 seconds"), and a Cancel button. While the assistant speaks the button is disabled and says "Speaking" (half-duplex, ADR 0013).
- **Privacy line:** "Your browser may send audio to its speech service." (ADR 0016); a link to Devices to change engine.
- **Errors:** microphone blocked ("Allow the microphone in your browser, then reload"), not secure context (the page shows both ways to a secure address: localhost on the computer itself, or Tailscale Serve for other devices), nothing heard ("I did not hear anything. Hold the button and speak").
- Typed fallback field under the transcript; same path as spoken text.

## 9. Avoid (generic-AI look)
Purple or blue-to-purple gradients and glow; emoji as icons or bullets; glass blur cards on everything; a card with shadow around every element; huge hero titles on a settings page; centred marketing copy; "Welcome back!" greetings; sparkle icons; fake chat bubbles for setup; decorative illustrations; rainbow status colours; pill buttons in three colours; toggles used for actions; unlabeled icon-only buttons; gradient text; animated backgrounds; placeholder text as the only label; every label in grey 12 px; modals for ordinary steps; toasts for important results (they vanish).
Prefer: thin dividers, lists over cards, real words on buttons, a single accent, generous white space, a table or definition list for facts.

## 10. Mockups to draw next (low fidelity, phone and desktop)
1. First-run step 1: setup login.
2. Connect Claude: two options, recommended one first, empty and connected states.
3. Connect Claude error: key refused.
4. Home status page with one warning.
5. Integrations: gallery list, empty state.
6. Connector detail: permission summary and Install confirm page.
7. Secret entry: empty, saved (ends in 4 chars), replace.
8. Approvals: one waiting item, and empty.
9. Devices: list with test sound, mic level, room picker, calibration result.
10. Talk: ready, listening, thinking, speaking.
11. Talk: tier 2 confirmation with phrase and countdown.
12. Talk: microphone blocked and no-HTTPS errors.
13. Backup: button and done message.
14. Updates: notice, backup-first, installing, failed and rolled back.
15. Dark mode of 2, 8 and 10.

## Sources
[1] Apple HIG: Settings, Onboarding, Feedback, Accessibility, Color, Text fields (corpus `~/.claude/skills/hig`, from developer.apple.com/design/human-interface-guidelines). [2] Same corpus, Accessibility (control sizes table) and the `typography` skill. [3] WCAG 2.2 https://www.w3.org/TR/WCAG22/ ; https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html ; https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation.html [4] `ux-writing` skill (Apple WWDC sessions). [5] https://www.nngroup.com/articles/ten-usability-heuristics/ [6] https://design-system.service.gov.uk/patterns/question-pages/ ; https://design-system.service.gov.uk/components/error-message/ [7] https://www.home-assistant.io/getting-started/onboarding/ [8] https://docs.immich.app/install/post-install [9] https://tailscale.com/kb/1017/install [10] https://support.plex.tv/articles/200288896-basic-setup-wizard/ (only seen in a search summary; page not opened) [11] https://www.home-assistant.io/voice_control/ [12] https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-live
**Unverified:** Uptime Kuma's first-run and status UI (its README has no UI description); Plex's wizard beyond the search summary; Tailscale's connected-status indicator; WCAG 2.5.1 and 3.3.7/3.3.8 text (not read); contrast ratios are my calculation, not a tool's; the Talk state design is not tested with users.
