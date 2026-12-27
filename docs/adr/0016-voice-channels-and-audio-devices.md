# 0016. Voice channels and audio devices are plug-ins; the browser Talk page comes first

Status: accepted by the owner, 2026-12-19 (fourth draft). Amends ADR 0013 (spoken replies and the half-duplex rule). Replaces the plan in the third draft that Home Assistant Assist with a Voice PE satellite is the voice path.

## Context
The third draft made Home Assistant the only voice path. That excludes everyone who does not run Home Assistant and ties the first voice test to buying a speaker. The owner decided that the browser Talk page is the first voice interface, before any speaker hardware, and that microphones and speakers should be connected and chosen on the Dashboard, per room.

## Decision
**Plug-in interfaces** (pseudo-TypeScript, shape only):

```
AudioInput  { id, machine, room, kind, localWakeWord, echoCancel,
              start() -> utterances with timestamps }
AudioOutput { id, machine, room, kind, latencyMs (measured), reportsPlaybackEnd,
              play(audio or url) -> { startedAt, endedAt? } }
SpeechToText, TextToSpeech   // separate providers: browser, local, cloud
```

A **room** pairs inputs with the outputs they can hear. A confirmation binds to the room it was asked in (ADR 0013).

**Self-hearing rule.** Ignore that room's input from playback start until playback end plus the measured delay plus a quiet gap. An output that does not report the end of playback gets a longer gap. AirPlay streams for realtime use have about 2 seconds of delay (reported in the research for this draft, not re-opened). The Rooms and audio page measures the delay by calibration (ADR 0012).

**Voice front ends, in order of build:**
1. **Browser or phone Talk page**, push-to-talk. `getUserMedia` works only in a secure context: a page on `localhost` (same machine) or HTTPS. On a phone that means HTTPS through Tailscale Serve (research D24). The browser's `SpeechRecognition` and `speechSynthesis` cost nothing, but `SpeechRecognition` may send audio to a server; the browser decides, and the page says so. Fallback: speech to text on the core.
2. **Our own satellite program** on any Mac, PC or Pi with a USB microphone and speaker. Local wake word (openWakeWord or microWakeWord), authenticated websocket to the core. We do not build on `wyoming-satellite`, which is archived (27 January 2026, "replaced by Linux Voice Assistant"), or on Linux Voice Assistant, which speaks ESPHome to Home Assistant. The Wyoming protocol itself remains fine for calling local speech services.
3. **Home Assistant Assist with a Voice PE** becomes one channel plug-in for people who already run Home Assistant. It is no longer the voice path.
4. **HomePod: output only**, over AirPlay (pyatv or OwnTone; fragile and experimental). There is no third-party microphone access. A Siri Shortcut as input is clumsy, experimental and trusts the iPhone with no room identity. Never the main path.
5. **Cast, Sonos and Bluetooth outputs** as plug-ins later.

**Speech engines.** The owner picks one on the Rooms and audio page with a plain line on privacy and cost. Options recorded: cloud `gpt-4o-mini-transcribe` at about 0.003 dollars per minute; local whisper.cpp (base about 388 MB RAM, small about 852 MB); Piper text to speech at `OHF-Voice/piper1-gpl` is GPL-3.0, which matters if we ever bundle it. Real latency of every option on our hardware is unmeasured.

**Amendment to ADR 0013.** A spoken reply counts only if it comes from the same room, after playback end plus delay plus gap. The tiers, the action phrases and the half-duplex rule stay.

## Amendment, 2026-12-27: the speech engine is on the server
Firefox, which the owner uses, has no `SpeechRecognition` that works by default (caniuse: "disabled by default" through Firefox 165; research.md D26). So the Talk page does not use the browser's speech recognition. It records while the button is held, makes a 16 kHz mono WAV in the browser and sends it to the core, which gives it to a `SpeechToText` adapter (the speech container: faster-whisper base.en, measured on the NAS in research.md M8, M9). Audio never leaves the home network. Answers are still spoken by the browser's own voice first (`speechSynthesis`); a NAS voice (Piper) comes later. The self-hearing rule and the tiers above are unchanged.

### Voice timing on the Talk page (2026-12-27)
A voice confirmation counts when the words were spoken (`speechStartedAt`), not when their text arrived. On the Talk page the button is disabled while an answer plays, and the page reports the quiet gap since its last answer ended (it counts 0.4 s after the browser's "ended" as still playing); the core never accepts a playback end earlier than the moment the confirmation was shown. The page is the owner's own logged-in page, so this is weaker than a device that reports real playback times; hands-free room speakers must report them (docs/voice-review.md 4.3).

## Alternatives
- **Home Assistant only.** Keeps the work small, but needs Home Assistant and a speaker to test anything.
- **Wyoming satellite as our base.** Archived, so we would own a fork.
- **HomePod as microphone through Siri.** No stable path, and it trusts the phone.
- **One cloud voice provider built in.** Simple, but sends all audio to one company and costs money per minute.

## Consequences
- Voice work splits in the roadmap: browser voice first, then the Home Assistant channel, then our satellite, then HomePod, Cast and Sonos outputs.
- The first voice slice needs a phone or a laptop and no speaker. Half-duplex is still needed on the Talk page when the speaker is next to the microphone, and the Rooms and audio page calibration covers it.
- Action-phrase accuracy in browser speech recognition is a spike (S1).
- Windows and Mac have echo cancellation in the browser's `getUserMedia` constraints (not checked in this draft); a bad speaker position can still defeat it, so the rule above does not rely on it.

## Sources
docs/research.md, D24 and D25.

**Amendment 2026-12-27 (server voice):** answers are read aloud by Piper with the public-domain voice `en_US-ljspeech-high` in its own container (`tts/`, compose profile `voice`, no way out of the computer). The Talk page fetches one sentence at a time from `/talk/say` and falls back to the browser's voice when the container is down. Piper is GPL, so it stays a separate program that the core only calls over HTTP. Open: the build pulls the voice from Hugging Face without a pinned revision and does not pin Piper's own pip dependencies; pin both when the image is published.
