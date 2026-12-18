# Research log

Every choice is compared with at least two alternatives and backed by a source. Items marked unverified were reported by a research agent and still need a hand check.

## Agent base (see ADR 0001)
- Agent SDK with a Claude plan: https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan
- Legal and compliance: https://code.claude.com/docs/en/legal-and-compliance
- Permissions (deny rules, hooks): https://code.claude.com/docs/en/agent-sdk/permissions
- OpenClaw advisories: https://github.com/openclaw/openclaw/security/advisories

## Browser
- Playwright MCP, run in its own container: https://github.com/microsoft/playwright-mcp
- Its origin filters are not a security boundary, so network rules do the isolation.

## Voice (later phase)
- Voice PE and wake words: https://www.home-assistant.io/voice-pe/
- Wake word engines: https://www.home-assistant.io/voice_control/about_wake_word/
- microWakeWord (on device, no NAS RAM): https://github.com/kahrendt/microWakeWord
- Custom words on Voice PE need our own ESPHome firmware. Unverified: extra delay of about 0.5 s was reported.
- Webhook Conversation add-on: https://github.com/EuleMitKeule/webhook-conversation (one maintainer, small project)
- Porcupine is out: its free tier reportedly ended 2026-06-30 (forum post, unverified).

## NAS memory
- UGREEN lists 8 GB DDR5 fitted, expandable to 16 GB: https://ai.ugreen.com/products/ugreen-nasync-dxp2800-nas-storage
- 16 GB module prices were not confirmed. Check Digitec/Galaxus and Brack live. Decide after measuring real use.
- Measured 2026-12-18: containers use about 1.7 GB, 5.1 GB of 7.5 GB used in total, 2.6 GB available.
