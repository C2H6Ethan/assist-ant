# Decisions for the owner

Things I picked a default for while you were away. Each says what I chose, why, and what to say if you disagree. Newest at the bottom.

1. **Speech-to-text on the NAS** (S1, M4/M6). Local `small.en` needs about 930 MB and 4 s on the NAS CPU. Default: the NAS uses browser or cloud speech-to-text, a Mac or PC may run whisper locally. Needs your choice before the voice slice: cloud costs about $0.003 per minute and sends audio to OpenAI; browser speech recognition may send audio to the browser maker.
2. **LAN packs are pinned to addresses** (S3a review). A pack on your home network (Sonarr, Home Assistant) may only reach the addresses you confirmed when you installed it. Why: if the name later resolved to your router, the pack's secret would be sent there. Cost: if the device gets a new address from DHCP, the pack stops until you confirm the new address on the panel. A fixed address for the NAS avoids this. Say so if you would rather trust the home network without pinning.
3. **Mac browser isolation uses our own sandbox profile** (S1, M5) instead of srt's. Deprecated macOS tool, but it is what Chrome itself uses.
4. **Backup file leaves secrets out** (you decided) and **updates need your approval on the panel** (you decided, D27).
