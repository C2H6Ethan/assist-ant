# Decisions for the owner

Things I picked a default for while you were away. Each says what I chose, why, and what to say if you disagree. Newest at the bottom.

1. **Speech-to-text on the NAS** (S1, M4/M6). Local `small.en` needs about 930 MB and 4 s on the NAS CPU. Default: the NAS uses browser or cloud speech-to-text, a Mac or PC may run whisper locally. Needs your choice before the voice slice: cloud costs about $0.003 per minute and sends audio to OpenAI; browser speech recognition may send audio to the browser maker.
2. **LAN packs are pinned to addresses** (S3a review). A pack on your home network (Sonarr, Home Assistant) may only reach the addresses you confirmed when you installed it. Why: if the name later resolved to your router, the pack's secret would be sent there. Cost: if the device gets a new address from DHCP, the pack stops until you confirm the new address on the panel. A fixed address for the NAS avoids this. Say so if you would rather trust the home network without pinning.
3. **Mac browser isolation uses our own sandbox profile** (S1, M5) instead of srt's. Deprecated macOS tool, but it is what Chrome itself uses.
4. **Backup file leaves secrets out** (you decided) and **updates need your approval on the panel** (you decided, D27).
5. **Secrets must be at least 8 characters** (S3 review). Shorter values (a numeric PIN) cannot be blanked out of output without wrecking ordinary text, so the store refuses them. Services that only offer a short PIN are not supported yet.
6. **The assistant refuses chat messages that look like keys or passwords** (hex keys, tokens, "my password is ..."), and tells you to use the panel. A normal sentence with a long code in it may be refused by mistake; say so if it gets in the way.
7. **A late "yes" after a confirmation expired** is passed to the assistant as a normal message and you are not told the action expired (S5 review, finding 10). A short "that expired" notice is planned with the voice slice.
8. **A DELETE operation in a pack must be destructive** (needs the delete phrase) unless the pack marks it `reversible`. Sonarr and Radarr "remove" are both destructive, even when files are kept, because the show can no longer be re-added automatically.
9. **Packs are manifests, not generated code.** The engine enforces secrets, hosts, visible fields and confirmation in code. The cost: only plain REST/JSON APIs fit. Odd cases (custom protocols, logins, scripts) would need tier 3 (external MCP) or a heavily confirmed "generated code" tier. Say if you want that tier earlier. (Raised by you 2026-12-19.)
