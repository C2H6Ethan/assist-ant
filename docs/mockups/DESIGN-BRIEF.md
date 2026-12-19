# Settings panel: design brief (round 3)

2026-12-19. Replaces the look of rounds 1 and 2, which the owner rejected as "AI slop": a grid of rounded cards, coloured status dots, a teal accent, left colour bars on notices. The content and flows stay; the look changes. Sources were opened on this date; numbers in brackets point to the list at the end.

## What the good examples share

- **Sonarr (the owner's reference).** Left sidebar 220 px wide; page padding 32 px, 16 px on small screens; breakpoints 768 / 992 / 1200 px [1]. In the current frontend the field label sits **above** the input (13 px, weight 500, 6 px gap), help text sits **below** it (13 px, muted, max 65ch) [2][3]. Settings are a list of sections in the sidebar; one save action per page; login is a plain "Forms (Login Page)" with username and password, the default in v5 [4].
- **Home Assistant.** First run creates the owner account with Name, Username, Password, Confirm password and one button, "Create account" [5]. No codes, no second channel.
- **macOS System Settings.** Categories in a sidebar, the chosen category's options on the right, related options grouped together [6]. HIG: keep the number of settings small, choose good defaults, do not ask for what can be detected [7].
- **Tailscale admin console.** Device state is a word pair, "Connected" / "Not connected", plus "Last seen" time [8]. No traffic-light dots needed.
- **GitHub Primer.** Default to vertically stacked fields; labels of at most about three words; placeholder is never a label; size fields to their value; **one save button per form, bottom left**, Cancel to its right; do not disable the save button; no toasts, use an inline message or a banner after a page load [9][10].
- **Vercel Geist.** Two text families of roles: single-line *labels* (14 most common, 13 secondary) and multi-line *copy* (14 most common, 16 for roomy views) [11]. Hierarchy from weight and size, not colour.
- **Linear redesign.** Reduce visual noise, keep alignment, limit chrome colour for "a more neutral and timeless appearance" [12].

## Rules for this panel

**Structure: rows, not cards.** NN/g: cards are "less scannable than lists" and a poor fit when items are similar or compared; borders and shadows add weight without value [13]. HIG: "Prefer displaying text in a list or table" [14]. So every page is a column of **sections**: a sentence-case heading, then rows divided by 1 px hairlines. A row is a grid: label column (fixed width) | value | action. GOV.UK's summary list is the model: key, value, one action link named for the row [15]. No box around a section.

**Layout.** Sidebar 240 px on wide screens, a top bar with a Menu button below 900 px (CSS only, checkbox). Main column max 56rem (896 px), centred in the space next to the sidebar, 60rem above 1800 px wide; padding 56 px desktop, 20 px phone. Prose inside rows stays under 65ch: the 45 to 90 character range [16]. Forms are narrower: inputs 24rem max (Primer: size to the value).

**Type.** System font stack (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`). On Apple devices this gives SF with automatic optical sizes, so no manual tracking except a slight tightening on the page title [17][18]. Sizes in rem so browser text size works.

| Role | Size / line height | Weight | Colour |
|---|---|---|---|
| Page title | 28 / 34 px | 600 | text |
| Section heading | 17 / 24 px | 600 | text |
| Row label, body | 16 / 24 px | 400 (label 500) | text |
| Secondary line, helper | 14 / 20 px | 400 | secondary |
| Mockup notes only | 13 px | 400 | secondary |

Three sizes do the work (28, 16, 14); 17 only for section headings. No italics, no all-caps, no light weights (HIG: avoid Ultralight, Thin, Light) [18].

**Spacing scale.** 4, 8, 12, 16, 24, 32, 48, 64 px. Row padding 16 px top and bottom (rows at least 56 px high); 48 px between sections; 24 px between a heading and its first row; 24 px between form fields; label to field 8 px; field to helper 8 px. **Every text run is its own block or grid cell with a gap.** No two text runs on one line without a gap; no inline spans glued together.

**Colour.** White page, a light grey sidebar (#F5F5F7), near-black text, one secondary grey. **One accent, an ink blue (#2456C2), used only for links and the one primary button per page.** Status and error colours appear only as text colour, and only for problems. Contrast computed for this brief (WCAG formula): text 16.8:1, secondary 6.0:1, accent 6.6:1, input border 3.4:1, error text 6.5:1, warning text 6.8:1; dark theme all above 4:1 for borders and 6:1 for text. Dark follows `prefers-color-scheme`; page 15 forces it.

**Status without dots.** HIG: never colour alone; show status quietly, near the item [19]. Status is a **word** in the row's value column, with a secondary line under it:
- Working → normal text colour. "Working" / "Last checked 2 min ago".
- Off, Not connected → secondary colour.
- Needs a fix → error colour, weight 500, and the fix in the line under it ("Key missing" / "Add the key to turn it on").
- Needs you soon, nothing broken → warning colour, weight 500 ("12 days ago", "1 waiting").
Green is not used: a working thing needs no colour.

**Buttons.** One primary (filled accent) per page or form, bottom left of its form. Others are plain bordered buttons or text links. Radius 6 px. At least 44 px high (HIG hit target) [20]. A destructive or rare action is a secondary button, never primary.

**Forms.** Fields stacked, one column. Label above (15 px, 500), then the hint, then the input, so the hint is read before typing (GOV.UK order; Sonarr puts it below). An error message takes the hint's place, in error colour, and the typed value is kept (except passwords and keys). Password fields are always masked; "Repeat password" is checked before submit.

**Notices.** Used rarely (an error after submit, a finished backup). A light grey fill, 8 px radius, a bold first line, no icon, no coloured side bar. Errors put the colour on the first line only.

**Words** (ux-writing skill, PACE, the four small edits). Title and buttons alone tell the page's job. Lead with why, cut "simply", "just", "please". Same button words everywhere: "Create login", "Connect" and "Continue" in first run, "Save" on settings, "Turn on", "Back up now". Status words: Working, Off, Not connected, Connected, Online, Offline, Saved. Each recurring thing says what it is in one secondary line: "From the project" connectors ship with AssistAnt and are checked by its makers; "Added by you" are made at your request. Product words (GLOSSARY.md): AssistAnt, Dashboard, connector, skill, confirmation, Needs your OK, room speaker, wake word ("Hey Jarvis"). No "the assistant tells you in the chat", no Claude usage anywhere.

## Avoid

Card grids; boxes around every section; rounded containers bigger than an input; coloured status dots or rings; badge pills (the waiting count is a plain number); left colour bars on callouts; icon blobs and decorative icons; gradients, shadows, glass; emoji; colour that carries no meaning; all-caps labels; two primary buttons side by side; centred body text; placeholder text as label; disabled primary buttons as the only hint of what to do.

## What makes it read as professional rather than generic

Alignment to one left edge per column; a fixed label column so values line up down the page; real hierarchy from size and weight with two greys only; generous, regular vertical rhythm; words that name things exactly ("Last checked 2 min ago", "/srv/assistant/backups"); fewer elements, each doing one job.

## Sources (opened 2026-12-19)

1. Sonarr `frontend/src/Styles/Variables/variables.css` and `dimensions.ts`, github.com/Sonarr/Sonarr (develop)
2. Sonarr `frontend/src/Components/Form/FormLabel.module.css`
3. Sonarr `frontend/src/Components/Form/FormInputHelpText.module.css`
4. wiki.servarr.com/sonarr/settings (Security, Authentication)
5. home-assistant.io/getting-started/onboarding/
6. support.apple.com/guide/mac-help/change-system-settings-mh15217/mac
7. Apple HIG, Settings (local copy, `hig` skill: settings.md)
8. tailscale.com/kb/1176/filters (Last seen: currently connected / not currently connected)
9. primer.style/product/ui-patterns/forms/
10. primer.style/product/ui-patterns/saving/
11. vercel.com/geist/typography
12. linear.app/now/how-we-redesigned-the-linear-ui
13. nngroup.com/articles/cards-component/
14. Apple HIG, Lists and tables (lists-and-tables.md)
15. design-system.service.gov.uk/components/summary-list/
16. practicaltypography.com/line-length.html
17. `typography` skill (SF optical sizes between 17 and 28 pt, tracking left to the system)
18. Apple HIG, Typography (typography.md: default and minimum sizes, avoid light weights)
19. Apple HIG, Color and Feedback (color.md, feedback.md)
20. Apple HIG, Buttons (buttons.md: 44x44 pt hit region, one or two prominent buttons per view)
