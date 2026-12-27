# Voice review: front ends, audio pipeline, safety, setup (draft, 2026-12-27)

Uncommitted draft by a review agent (Opus). It covers the whole voice area and proposes changes to ADR 0016 and the S9 slices. Nothing here is decided until the owner says so. Facts carry a source number `[n]` (list at the end). Each one was opened on 2026-12-27 unless marked **unverified**. Numbers from this repo are cited as M4, M6, M8, M9 (`docs/research.md`).

## 0. Short answer

**Recommended architecture.** Keep the browser Talk page (push-to-talk) as the first front end. For hands-free room speakers, **do not build our own satellite program and protocol yet**. Instead, make the core the server side of the **ESPHome voice protocol**, which is the job Home Assistant normally does. Every ready-made voice device in the open ecosystem already speaks that protocol:
- the Home Assistant Voice PE (59 €),
- DIY ESP32 boards running ESPHome,
- **Linux Voice Assistant** (LVA) on a Raspberry Pi or any Linux box.

With this, one adapter in our code serves all three. The wake word runs on the device (microWakeWord "hey jarvis", Apache-2.0). The device sends audio only after the wake word. Voice activity detection, speech-to-text and text-to-speech run on the NAS. Two things make this fit our safety rules:
- the device reports when playback has ended (`VoiceAssistantAnnounceFinished`), which our self-hearing rule needs;
- the link is protected by a per-device pre-shared key (Noise), which gives us pairing and revocation.

Changes on the NAS side:
- Measure **Fluid Speech Pro** (a Parakeet 0.6B fine-tune, CC BY 4.0) against our faster-whisper base.en. Its maintainers report 0.33 s per 3 s command on a Raspberry Pi 5, 2 % WER on short clean commands, and automatic detection of 25 European languages, at about 1 GB RAM [20][21].
- Speak answers with **Piper on the NAS**, using a voice whose training data allows reuse. The voice used in M8 (lessac) is trained on research-only data [25].

**Changes to the current plan:**
- S9c ("own Room speaker program") is replaced by "Room speakers over the ESPHome voice protocol" and moves before the Home Assistant channel.
- The confirmation check must use **the time speech started**, not the time the transcript arrived (§4.3, a real gap in today's code).
- Pairing a room speaker and changing room permissions become tier 3 (Dashboard only).

## 1. Where we are

| Item | State | Source |
|---|---|---|
| Talk page, hold to talk, 16 kHz WAV to the NAS | Built, deployed | M9 |
| Speech container, faster-whisper base.en int8 | About 1.1 s per short command on the N100, 415 MB; time is flat because Whisper pads to 30 s | M8 |
| Piper on the N100 | First audio 0.14 to 0.16 s, 207 MB | M8 |
| Agent first reply (no tools) | 1.4 to 1.8 s on the NAS | M2 |
| Answers spoken | Not built; the code treats "shown" as "ended" (`talk.ts`) | code |
| Voice confirmation rule | Same room, `reply.at >= ended + 500 ms`, 15 s or 30 s window (`confirmation.ts`) | code |

**Gap found in the code.** `reply.at` is set when the core handles the transcript (`core.ts`, `at: now()`). That is after recording and after about 1 s of transcription. So audio captured *during* playback can still pass the "after playback end plus gap" check: the speaker's own echo, a TV, or a reply spoken over the question. On the Talk page a person must hold the button, which hides this. With a hands-free device it is a direct hole. Fix: `Inbound` gets `speechStartedAt`, measured on the core's own clock (the start of the audio stream from a device; for the page, arrival time minus the recording length). The rule compares that value. See §4.3.

## 2. Microphone and speaker front ends

**Answer.** Four front ends are worth supporting, in this order:
1. The browser Talk page (any phone or computer, push-to-talk).
2. ESPHome-protocol room speakers (Voice PE, DIY ESP32, LVA on a Pi or Linux box).
3. Home Assistant Assist as a channel for people who already run it.
4. Network speakers as outputs only.

Our own satellite program, native phone apps, Alexa and HomePod as inputs are not worth building now.

### 2.1 Comparison

| Front end | Hands-free | Echo cancellation | Cost to the user | Work for us | Verdict |
|---|---|---|---|---|---|
| Talk page in a browser | No (push-to-talk) | Browser's own, behaviour per browser untested [31] | 0 | Small, mostly built | **First** |
| Voice PE (ESPHome) | Yes | XMOS XU316 chip: echo cancellation, noise removal, auto gain [9] | $69 / 59 € [9] | Protocol adapter (shared) | **Default purchase** |
| DIY ESP32 with ESPHome (Atom Echo, ReSpeaker Lite + XIAO) | Yes | Atom Echo: none; ReSpeaker Lite: XMOS [37][38] | $13.50 to about $25 | Same adapter | Hobbyists |
| LVA on a Pi or Linux PC (ESPHome protocol) | Yes | PipeWire or PulseAudio WebRTC echo-cancel module, or an XMOS board [1][3] | Pi + mic board | Same adapter | **Pi path** |
| Own satellite program (Mac, PC, Pi) | Yes | Must build per OS | 0 + mic | Large: audio, wake word, packaging ×3 OS | **Not now** |
| Home Assistant Assist (Voice PE adopted by HA) | Yes | Device's | 0 extra for HA users | Conversation webhook | **Channel for HA users** |
| Phone native app | Partly | OS | 0 | Very large, store review | No |
| Phone PWA (home-screen web app) | No | Browser's | 0 | 0 (the Talk page) | Works with the Talk page; iOS standalone has reported microphone bugs [35] |
| HomePod, Sonos, Cast, Bluetooth, AirPlay | Output only | n/a | 0 | Per-protocol output plug-in | **Later, outputs** |
| Alexa or Google speakers as input | Only through their cloud | n/a | n/a | Unofficial API that "Amazon may cut off access at anytime" [45] | No |
| USB speakerphone on a PC or Pi | Yes, with LVA | Jabra Speak2 40: "Acoustic echo cancellation (AEC) Yes", "Full Duplex Yes" [41] | Unchecked price | Same adapter (via LVA) | Good mic+speaker for LVA |
| Bluetooth headset | Personal, not a room | Headset's | 0 | 0 (OS device for the Talk page) | Fine on the Talk page, nothing to build |

### 2.2 Browser Talk page and the secure-address problem

`getUserMedia` works only on HTTPS or `localhost` (D24, verified again in M6 on a LAN address). The options:

| Way to get a secure address | Works on phones | Non-technical setup | Notes |
|---|---|---|---|
| `localhost` | Only on the same machine | Trivial | Fine for a native install on a PC or Mac; useless for a NAS without a screen |
| **Tailscale Serve** | Yes, with the Tailscale app | Medium: an account, an app on the NAS and the phone, one switch in the admin console | Real Let's Encrypt certificate for `machine.tailnet.ts.net`. Machine names appear in the public Certificate Transparency log [32]. Free plan: up to 6 users, unlimited user devices [33] |
| Own domain + reverse proxy with a real certificate (Caddy, DNS-01) | Yes | Hard: buy a domain, DNS API token | Best for experts; no app on the phone |
| Own certificate authority or self-signed (mkcert, Caddy internal) | Only after installing the root certificate on every phone | Hard | iOS: install a profile, then turn on "full trust" under Certificate Trust Settings; "that certificate isn't automatically trusted for SSL" [34]. Each browser differs (**unverified** per browser) |
| NAS vendor proxy with Let's Encrypt | Depends on vendor | Varies | **Unverified** per vendor; usually needs a public name |
| Cloud tunnel (Cloudflare and similar) | Yes | Medium | Puts the panel on the internet; against our design (ADR 0012) |
| Native app shell | Yes | Easy for the user, huge for us | Not now |

**Recommendation.** Tailscale Serve is the one supported way for phones (already in `install.md`). Native installs use `localhost`. The own-domain proxy goes into the docs as an advanced path. We do not document self-signed certificates: too many per-device steps, and users learn to click through warnings.

### 2.3 ESPHome devices, LVA and the Wyoming ecosystem

What was checked:
- **LVA** is "an experimental voice satellite software for Home Assistant". It is Apache-2.0, pushed 2026-12-21, has 813 stars and is an Open Home Foundation project [1]. It "pretends to be an ESPHome device": Home Assistant connects *to* it on TCP 6053. The protocol is protobuf with optional Noise encryption (`Noise_NNpsk0_25519_ChaChaPoly_SHA256`). "Nothing is sent before the wake word." TTS replies are "HTTP media URLs … fetched by LVA" [2]. It supports microWakeWord or openWakeWord, a separate **stop word** active only while it speaks, and WebRTC noise suppression [1]. Requirements: 1 GHz CPU, 512 MB RAM. Docker images for amd64, aarch64 and armv7, plus a ready Pi image (PiCompose). Recommended hardware: Pi Zero 2 W with the Satellite1 HAT, or Pi 3+ with a ReSpeaker Lite [1].
- **Message flow** (from LVA's docs) [2]:
  - device → server: `VoiceAssistantRequest(start)`, then `VoiceAssistantAudio` chunks;
  - server → device: `VoiceAssistantEventResponse` (STT, intent and TTS events, `RUN_END`) and `VoiceAssistantAnnounceRequest` (optionally followed by a conversation);
  - device → server: `VoiceAssistantAnnounceFinished` ("Playback of a reply or announcement has ended").
- **aioesphomeapi** (MIT, "Used by Home Assistant", pushed 2026-12-23) has `subscribe_voice_assistant(handle_start, handle_stop, handle_audio, handle_announcement_finished, …)`. It also has `noise_encryption_set_key` "for initial provisioning of an unprovisioned device" [6].
- **TypeScript option:** `esphome-client` (ISC, zero dependencies, Node 22+, own Noise implementation, a `voiceAssistant` sub-API, used by Homebridge plugins) [11]. One maintainer; voice support not tried.
- **ESPHome API security** [8]:
  - With `encryption:` and no key, "the key may be set at runtime, but encryption will not be used until it is set". The Voice PE firmware ships exactly that ("Uses key set by Home Assistant") [10].
  - `max_connections` defaults to 5 on ESP32.
  - Optional `outgoing_connection` lets the device dial the server; it requires encryption.
- **No known non-HA server** for ESPHome voice devices. A search found none [7]. We would be the first, which is a risk (§11).
- **wyoming-satellite** is archived (27 Jan 2026) and replaced by LVA [4]. The **Wyoming protocol** itself (MIT, active) "has no authentication or encryption, by design" [5]. Fine *between our own containers*, never across the LAN.
- **Voice PE** [9][10]:
  - $69 / 59 €;
  - XMOS chip with echo cancellation;
  - hardware mute switch that "physically cuts power to the microphones";
  - microWakeWord with "Okay Nabu", "Hey Jarvis" and "Hey Mycroft";
  - Wi-Fi setup by Improv over Bluetooth with a button press to authorise, or over USB serial;
  - firmware under the ESPHome License (MIT + GPL parts).

**Why the ESPHome protocol and not our own.**
1. Hardware and firmware already exist, with real echo cancellation chips, LEDs, stop word and mute.
2. It reports playback end, which our rule needs.
3. It has per-device keys.
4. LVA covers Raspberry Pi and Linux PCs, so "our own program" is needed only for Mac and Windows rooms, which are rare.

**Why not:** the protocol belongs to ESPHome and Home Assistant and changes often. We pin versions and keep recorded-session tests.

**Alternatives rejected.**
- Wyoming satellite: archived, no authentication.
- Our own websocket protocol and program: the most work, no hardware.
- Home Assistant as the only path: already rejected in ADR 0016.

**Where the adapter lives.**

| Option | For | Against |
|---|---|---|
| **Python, in the speech container, with aioesphomeapi** | Reference implementation used by HA, so protocol changes land there first; VAD, speech-to-text and TTS are Python already; the core keeps the rules | A second language at the edge (already true) |
| TypeScript in the core with `esphome-client` | One language, no extra hop | One maintainer; voice path untested; audio work inside the core process |

Recommendation: Python. The container reports `{room, speechStartedAt, speechEndedAt, text}` to the core, and the core asks it to `speak {room, text}` and gets back `{startedAt, endedAt}`.

**Network consequences** (for the owner, D8 in §9):
- **Discovery:** devices announce themselves by mDNS, and a Docker bridge network does not see multicast. Either the voice container uses host networking, or the user types the device's IP (with a DHCP reservation). Start with typed IPs plus "scan" on native installs.
- **Replies:** the device *fetches* the reply audio by URL [2]. So the NAS must serve one small port on the LAN: audio files only, under a random token, valid for about 60 s. Today the Dashboard is never opened on the LAN, and that stays true.

### 2.4 Our own satellite program (if it is ever needed)

Only needed for a Mac or Windows "room" without an extra device. Language comparison (judgment, not measured):

| Language | Audio and speech libraries | Packaging | Fit |
|---|---|---|---|
| Python | Best: pymicro-wakeword (Apache) [15], openWakeWord, Silero, sounddevice; LVA is Python | Hard on Mac and Windows (bundlers, signing); easy on Linux (Docker, systemd) | Linux only, and LVA already does it |
| Go | sherpa-onnx has Go bindings, with wake word (keyword spotting), VAD, speech-to-text and TTS [17]; audio through cgo | One binary per OS; cgo cross-builds are fiddly | Good if we ever build it |
| Rust | sherpa-onnx Rust bindings [17]; audio crates; a Tauri tray app | One binary, small | Good, but new to the project |
| Node/TypeScript | sherpa-onnx has a JS binding [17]; microphone access in Node is weak | Electron is heavy | Same language as the core, weakest audio |

If built: Go or Rust with sherpa-onnx, one binary with a tray icon, pairing code from the Dashboard. Not in S9.

A cheaper experiment first: a "room mode" of the Talk page on an old tablet or laptop, with the browser's echo cancellation and an in-browser wake word. Background tabs, screen locks and a permanent recording light make it fragile, so it stays an idea.

### 2.5 Home Assistant channel

For HA users the natural path is a conversation agent that forwards text to our core. The small `webhook-conversation` integration (MIT, 57 stars, one maintainer, pushed 2026-09) sends `conversation_id`, `device_id` and the device name ("Kitchen Voice Satellite"), which can map to a room [46]. Home Assistant's Wyoming page lists only speech-to-text, TTS and wake word services, not conversation handling [47], so Wyoming "handle" is not a documented path.

**Limit:** HA does not tell us when its satellite finished playing. That room counts as an "output without playback-end report": longer gap, and by default no tier 2 by voice (D7).

### 2.6 Outputs only (HomePod, Sonos, Cast, AirPlay, Bluetooth)

- Libraries: pychromecast (MIT), SoCo for Sonos (MIT), pyatv (MIT; "very limited" AirPlay, one stream at a time [43]), OwnTone (GPL-2.0), and Music Assistant (Apache-2.0) as a hub [44].
- None of them reports a reliable playback end to us (**unverified** per device). Calibration (a test tone heard by the room's microphone) gives the delay. The rule then adds a longer gap.
- No third-party microphone access on HomePod or Alexa (D25, [45]).
- Value: louder or nicer output in a room that already has a mic device. Not a front end on its own.

## 3. Audio pipeline for hands-free use

**Answer.**
- On the device: wake word, and the device's own echo cancellation.
- On the NAS: VAD that ends the utterance after about 0.6 to 0.7 s of silence, then speech-to-text on the whole utterance (streaming only if measurements show it is needed), the agent, and Piper speaking sentence by sentence. The device plays the reply and reports the end.
- Barge-in uses the device's local stop word.
- Speaker identification is not used for security.

### 3.1 Wake word

| Engine | Licence | Runs on | Custom word | Notes |
|---|---|---|---|---|
| **microWakeWord** | Code and the models `okay_nabu`, `hey_jarvis`, `hey_mycroft`, `alexa` are Apache-2.0, weights included [13] | ESP32-S3 on the device; Linux via pymicro-wakeword [15] | Training exists, but a custom word "will most likely not be usable" (D30) | **Use: "hey jarvis"** |
| openWakeWord | Code Apache-2.0; **all pretrained models CC BY-NC-SA 4.0** (non-commercial) [12] | CPU; "a single core of a Raspberry Pi 3 can run 15-20 openWakeWord models" [12] | Colab notebook, "<1 hour", quality may be low [12] | Only for custom words a user trains; never ship its models |
| sherpa-onnx keyword spotting | Apache-2.0 code; 3.3M-parameter English model | CPU, many languages | "specify any keywords without re-training" [17] | No published false-alarm rate; worth one test later |
| Porcupine | Proprietary models, needs an access key | Everywhere | Yes, in their console | Free-tier keys reported to stop after 2026-06-30 (forum report [16], not confirmed on Picovoice's pages). Out |

openWakeWord's target is under 0.5 false accepts per hour and under 5 % false rejects [12]. microWakeWord's real false-accept rate with a TV is **unverified**; measure it (§10).

### 3.2 End of speech (VAD)

- **Push-to-talk** (Talk page): releasing the button ends the utterance. No waiting (D26).
- **Hands-free:** Silero VAD (MIT) takes "less than 1ms" per 30 ms chunk on one CPU thread [18]. OHF's speech server ends a command after a set silence, for example 0.7 s, and allows at least one second per command [20].
- Smart Turn v3 (BSD-2, 8 MB int8, 23 languages) predicts whether a sentence is finished [19]. It could cut the silence wait later; not needed first.
- Rule: VAD runs on the NAS, where the device's audio arrives (the device sends audio only after the wake word [2]).

### 3.3 Speech-to-text

| Engine | Licence | Speed on our class of CPU | Accuracy | RAM | Languages |
|---|---|---|---|---|---|
| faster-whisper base.en (now) | MIT | 1.1 s per command on the N100, flat (M8) | 5 of 6 clips (M8); hint lifts action phrases (M4) | 415 MB (M8) | English |
| faster-whisper small.en | MIT | 3.6 s on the N100 (M8) | Not better in M8's 6 clips | 1 GB | English |
| **Fluid Speech Pro** (Parakeet TDT 0.6B v3 fine-tune, int8) via sherpa-onnx | CC BY 4.0 [21] | 0.33 s for a 3 s command on a Raspberry Pi 5 [20]; N100 **unmeasured** | Short commands 2.0 % WER clean, 3.8 % at 0 dB kitchen and café noise (English, maintainers' test) [20] | About 1 GB [20] | 25 European languages, auto-detected [20][21] |
| Moonshine small or medium, streaming | MIT, including streaming models in all languages [22] | Vendor: 165 or 269 ms on "Linux x86" [22]; M8: 0.2 to 2.3 s one-shot | M8: missed "delete it" one-shot; streaming untested | 437 or 747 MB (M8) | English plus 9 [22] |
| Speech-to-Phrase | Apache-2.0 | 150 ms per command on a Pi 5 [23] | Only known sentences | small | 6 languages [23] |
| Vosk | Apache-2.0 | **unverified** | no numbers (D26) | small | about 33 |
| Cloud (`gpt-4o-mini-transcribe`) | paid | network | **unmeasured** | 0 | many |

**Recommendation.**
- Measure Fluid Speech Pro on the NAS first (M-a in §10). If it holds up on the owner's real voice and the RAM fits, make it the default. That makes other languages almost free.
- Catch: it takes no prompt [20], so our M4 hint trick does not apply. Test the confirmation phrases on it, keeping the exact-match rule.
- If it fails or does not fit, keep base.en with the hint only during confirmations (M9).
- Streaming (Moonshine, Kroko) matters only if transcription after the end of speech stays above about 0.5 s.

Where it runs: on the NAS. ESP32 devices cannot run it. A Pi Zero 2 W has 512 MB [40]. Running it on the satellite would also put a model on every device.

### 3.4 Text-to-speech

| Engine | Licence | Speed | Languages | Notes |
|---|---|---|---|---|
| **Piper** | Engine GPL-3.0 [24]; **each voice has its own data licence** | First audio 0.15 s on the N100 (M8) | about 60 | Run as its own container (we do). The M8 voice `en_US-lessac` uses Blizzard 2013 data licensed "exclusively for Research Purposes" [25]. `en_US-ryan` and `hfc_*` are CC BY-NC-SA. Usable: `en_US-joe` (CC0), `en_US-kristin` and `en_US-norman` (public domain), `en_US-libritts_r`, `en_GB-alba` and `en_GB-cori` (CC BY 4.0), `de_DE-thorsten` (CC0) [24] |
| Kokoro-82M | Apache-2.0 | 749 ms first audio, 2.5 GB RAM on an M4 (D26) | 8, no German | Too heavy for the NAS |
| Pocket TTS (Kyutai) | MIT code; voices licensed per voice | "~200ms to get the first audio chunk", "Uses only 2 CPU cores" (M4 Mac) [27] | 7, including German | Voice cloning built in; N100 untested |
| Kitten TTS 2 | Apache-2.0 code [28] | "Faster than realtime on a single smartphone CPU thread" (pico, 4 MB per language) [28] | 8 to 20 | Weight licence and N100 speed not checked |
| Moonshine TTS | MIT [22] | **unverified** | 16 [22] | New |
| Cloud | paid | network | many | §7 |

**Recommendation.**
- Piper with a CC0, public-domain or CC BY voice. The owner picks by ear on the Rooms page; a credit line covers CC BY.
- Speak sentence by sentence as the reply arrives (as HA does since 2025, D26).
- Keep Pocket TTS and Kitten as candidates if Piper's quality disappoints.

### 3.5 Echo cancellation, self-hearing and barge-in

Layers, best first:
1. **Hardware echo cancellation** in the device: Voice PE, ReSpeaker Lite, Satellite1 and Jabra Speak2 40 [9][38][39][41].
2. **Software echo cancellation:** the PipeWire or PulseAudio `echo-cancel` module with `aec_method=webrtc`, as documented for LVA [3]. The browser's `echoCancellation` constraint: MDN describes it in terms of system and remote audio, and does not say it cancels audio the page plays itself [31]. Firefox behaviour is **unverified**.
3. **Half-duplex in code (always on):** the core ignores any utterance whose *speech start* falls before the measured playback end plus the gap. On the Talk page the button is disabled while speaking (mockup 12). Devices do not listen for a follow-up until their reply ends (**unverified** in firmware; check in M-d).

**Barge-in.** Voice PE and LVA run a local **stop word** while speaking [1][10]. The Talk page has a Stop button. Stopping cancels the TTS and the agent run together (D26).

Layer 3 is the safety layer. Layers 1 and 2 only improve comfort, for example a wake word during music.

### 3.6 Latency budget (short command, room speaker)

| Step | Time | Source |
|---|---|---|
| Speaking the command | 1 to 2 s | — |
| End-of-speech silence wait | 0.6 to 0.7 s (tunable) | [20] |
| Speech-to-text | 1.1 s (base.en) or about 0.3 s (Fluid, if the Pi 5 number holds) | M8, [20] |
| Agent to first sentence | 1.4 to 1.8 s with no tools; more with tool calls | M2 |
| TTS first audio | 0.15 s | M8 |
| Device fetches and starts playback | **unmeasured** (guess 0.2 to 0.5 s) | — |
| **After you stop talking** | **about 2.5 to 4 s**, more with tools | sum |

The agent dominates. Cheap levers:
- stream sentences;
- play a short sound at end of speech, so the room knows it was heard;
- confirmations are answered by code, with no model call, so "delete it" costs only VAD plus speech-to-text, about 1 to 2 s.

### 3.7 Speaker identification: do not rely on it

- sherpa-onnx can verify speakers [17], but voice authentication is breakable. A 2023 IEEE S&P paper bypassed security-critical voice authentication with "success rates of up to 99% with only 6 attempts" [49].
- Cloning tools need little audio (several 2024–2026 papers, read only in search snippets, **unverified**).
- openWakeWord's own "custom verifier" models only filter false wake-ups [12].
- Rely on: room binding, per-room maximum tier, fixed action phrases, the Dashboard for tier 3, and strict mode. Speaker ID could at most personalise answers later, never authorise.

### 3.8 TV and media saying "yes"

Covered by ADR 0013: tier 1 is reversible, tier 2 needs the exact phrase in a 30 s window, and tier 3 is never by voice. Ultrasonic commands also exist: DolphinAttack hid commands on carriers above 20 kHz and worked on Siri, Alexa and others [48]. Software cannot filter this once the microphone has demodulated it. The answer is the same as for a TV: what voice may confirm is limited by tier and room.

## 4. Safety design

**Answer.**
- Each room speaker is paired once on the Dashboard. The core creates a 32-byte key and keeps it in the secret store, and the device and core prove the key to each other on every connection (Noise).
- Removal on the Dashboard deletes the key, and the core stops connecting.
- Pairing and room permissions are tier 3.
- Each room gets a maximum tier.
- The confirmation rule uses speech start, on the core's clock.

### 4.1 Pairing, keys, rotation, revocation

1. Rooms page → "Add a room speaker": discovered devices (native install) or a typed IP.
2. Factory Voice PE or ESPHome device: it accepts plaintext until a key is set [8]. The core connects, sets a new key with `noise_encryption_set_key` [6], reconnects encrypted, and shows "Paired: Kitchen (MAC …)". LVA: the Dashboard shows a key to paste into LVA's settings. LVA supports API encryption [1]; whether it accepts a key set at runtime is **unverified**.
3. Rotation: set a new key over the encrypted link. Whether the firmware allows re-keying an already provisioned device is **unverified**.
4. Revocation: "Remove" deletes the key and disconnects. Reusing the device needs a factory reset.
5. HA-adopted devices keep HA's key. They are reached through the HA channel, not paired twice.

**First-connection race** (trust on first use): another LAN host could set the key first. Mitigation: pair right after power-on, show the MAC, and refuse a device whose key we did not set ("already claimed: reset it").

### 4.2 What a hostile device on the LAN can do

| Attack | Possible? | Mitigation |
|---|---|---|
| Listen to device audio | Only before pairing (plaintext) | Pair at once; audio flows only after the wake word [2] |
| Claim a factory device first | Yes, a race | Above; the Dashboard shows "already claimed" |
| Pretend to be a paired room speaker | No: the core dials known devices and checks the key | — |
| Steal the key from a Pi running LVA | If it owns the Pi | That room's maximum tier limits damage; Remove on the Dashboard |
| Fetch reply audio | Only with the random token, within about 60 s; plain HTTP can be sniffed on the LAN | Accept; replies are never secrets (the secret guard already exists); optional HTTPS later |
| Talk to Wyoming or the speech container | No: internal compose network, no published port; Wyoming has no authentication by design [5] | Keep it unpublished |
| Play audio near a microphone (smart TV, phone, ultrasound) | Yes | Tiers, room binding, per-room maximum tier, strict mode |

### 4.3 Confirmation tiers with room speakers

| Case | Rule today | Holds? | Change |
|---|---|---|---|
| Speaker hears its own "say 'delete it'" | Reply time ≥ end + 500 ms | **No** for hands-free: the reply time is the transcript time, so speech captured during playback passes | Compare `speechStartedAt` (core clock: audio stream start, or arrival minus recording length) with playback end + output delay + gap. Test: an utterance starting 200 ms before the end, transcribed 1.2 s later, is refused |
| Playback end | Page: shown time; else shown + 3 s | Guess | Devices: `AnnounceFinished` [2]; page: the `<audio>` `ended` event reported to the core and stamped with the core's time; HA and Cast: no report → assumed length from the TTS duration + measured delay + longer gap (for example 1.5 s) |
| TV "yes" within 15 s | Tier 1 accepted | Accepted risk | none |
| TV or a guest says the phrase | Possible | Accepted (ADR 0013) | Optional per room: the tier 2 phrase also names the item ("delete Severance"). Harder to hit by chance, harder for speech-to-text. Owner choice later |
| Replay of a recording of the owner | Works for the same kind of action | Weak | Same as above; strict mode |
| Ultrasonic or inaudible | Possible in the lab [48] | Weak | Per-room maximum tier; tier 3 never by voice |
| Another room answers | Refused (room check) | Yes | Room = paired device, not a name the device sends |

**Never confirmable by voice (tier 3):**
- everything in ADR 0013's tier 3;
- **pairing or removing a room speaker**;
- **changing a room's maximum tier or strict mode**;
- future door, lock or alarm actions (Google asks for a PIN there; we use the Dashboard);
- payments, and messages to new recipients;
- any change to how confirmations work.

### 4.4 Per-room permissions

| Room kind | Default maximum tier by voice |
|---|---|
| Talk page (logged in) | 2 |
| Paired room speaker in a private room | 2 |
| Room marked "shared or guests" | 1 |
| HA channel rooms, and rooms whose output has no playback-end report | 1 (the owner may raise it) |
| Any room in strict mode | Tier 2 goes to the Dashboard (ADR 0013) |

## 5. Languages

**Answer.** English first. If Fluid Speech Pro passes the NAS test, 25 European languages come at no extra RAM, because one model detects the language [20]. Each extra language then costs:
- one Piper voice (about 200 MB RAM while loaded, M8; for example German `thorsten`, CC0 [24]);
- confirmation phrases translated and fixed in code, with their own tests;
- for answers, the agent replying in the user's language, which the model does already.

Wake words stay English sounds ("hey jarvis"); how well they work with other accents is **unverified**.

Avoid:
- Moonshine's legacy non-English models (non-commercial) [22];
- openWakeWord pretrained models (non-commercial) [12];
- Whisper base for German (5.1 % against 21.8 % WER in OHF's test, Parakeet v3 against base-int8 [20]).

## 6. Setup for non-technical users

**Answer.** The Dashboard does the work: the Rooms and audio page finds or adds a device, pairs it, plays a test sound, checks the microphone, measures delay and sets the room's tier. The install docs only cover the secure address for phones and "what to buy".

### 6.1 What the Dashboard must guide

1. **Talk page microphone:** the secure-address check (mockup 14 exists). On a plain-HTTP address, show the Tailscale steps with the exact URL.
2. **Add a room speaker:** pick from found devices or type an IP; pair; name the room; choose "private" or "shared".
3. **Test:** play a sentence; say "hey jarvis, what time is it"; show the transcript.
4. **Calibration:** only for outputs without a playback-end report (Cast, Sonos, AirPlay, HA). Play a tone and measure the delay with the room's microphone (ADR 0016).
5. **Voice and engines:** choose the voice by ear (licence shown); speech engine "on this computer" (default) or cloud (opt-in, with a cost and privacy line).
6. **Status:** each room online or offline, last heard, firmware version, Remove.

### 6.2 Default path per person

| Person | Default easy path | What to buy (prices checked 2026-12-27) |
|---|---|---|
| (a) NAS and a phone only | Talk page on the phone through Tailscale Serve, push-to-talk; later one Voice PE | Nothing; later a Voice PE, $69 / 59 € [9] |
| (b) PC or Mac user (native install) | Talk page on `localhost`, push-to-talk; for a room, a Voice PE | Nothing; Voice PE |
| (c) Home Assistant user | HA channel: our core as HA's conversation agent, keeping their Voice PE in HA | Nothing |
| (d) Raspberry Pi hobbyist | LVA (PiCompose image or Docker) on a Pi Zero 2 W ($15 [40]) with a Satellite1 HAT ($54.99, core board not included [39]), or a Pi 3 or newer with a ReSpeaker Lite ($22.41 on sale, list $24.90 [38]; LVA notes a problem with the Zero 2 W [1]); pair on the Rooms page | as listed |
| (e) Wants a finished device | Voice PE | $69 / 59 € [9]. M5Stack Atom Echo $13.50 [37] only as a cheap test: no echo cancellation, 0.8 W speaker |

Install docs must say:
- the phone needs the Tailscale app, and the HTTPS switch in Tailscale publishes machine names [32];
- give the room speaker a fixed IP in the router;
- press the button during Wi-Fi setup [10];
- audio stays at home unless a cloud engine is chosen.

## 7. Resources and cost

**Answer.** Wake word: none on the NAS. Speech-to-text plus TTS plus VAD: about 0.7 GB with base.en, about 1.3 GB with Fluid Speech Pro. With about 2 GB free, Fluid fits only if it does not run at the same time as a web task's browser peak (about 0.9 GB, design.md). Measure before choosing.

| Part | NAS RAM | NAS CPU | Source |
|---|---|---|---|
| Wake word | 0 (on the device) | 0 | [2] |
| Silero VAD | small (unmeasured) | under 1 ms per 30 ms chunk, one thread | [18] |
| faster-whisper base.en | 415 MB | 1.1 s per command, 4 threads | M8 |
| Fluid Speech Pro | about 1 GB | about 0.3 s per command on a Pi 5; N100 unmeasured | [20] |
| Piper, one voice | 207 MB | 0.09 × real time | M8 |
| ESPHome bridge (aioesphomeapi) | unmeasured, likely tens of MB | idle except while audio flows | — |

**What must move to the device:** wake word, echo cancellation and mute, always. Speech-to-text stays on the NAS.

**Cloud, opt-in only** [51]:
- `gpt-4o-mini-transcribe` costs $0.003 per minute and `gpt-4o-transcribe` $0.006.
- TTS: `tts-1` $15 per 1M characters; `gpt-4o-mini-tts` $12 per 1M audio output tokens.
- Example: 50 commands a day of about 4 s each is about 100 minutes a month, about $0.30 for speech-to-text. 50 replies of 100 characters is about 150k characters, about $2.25 a month with `tts-1`.
- Cheap, but audio leaves home. Keep the adapter seam; do not build it until someone asks.

## 8. Recommended roadmap (replaces S9a to S9d)

| Slice | Content | Needs hardware? |
|---|---|---|
| **S9a, finish** | (1) Piper on the NAS, a permissive voice, spoken on the Talk page sentence by sentence. (2) `speechStartedAt` and playback end on the core's clock; the confirmation check uses them (§4.3). (3) Tier table on voice for the Talk page room. (4) Button off while speaking, Stop cancels speech and the run. (5) Measurements M-a, M-b, M-c (§10). | No |
| **S9b, room speakers over the ESPHome voice protocol** (was S9c) | Spike first (M-d). Then: the voice bridge in the speech container (aioesphomeapi), pairing and key on the Rooms page, VAD on the NAS, the audio-only LAN port with tokens, `AnnounceFinished` as playback end, rooms with a maximum tier, stop word and barge-in. Works for Voice PE, ESPHome DIY and LVA. Manual: the TV test (M-e). | One Voice PE (59 €) or a Linux laptop running LVA |
| **S9c, Home Assistant channel** (was S9b) | Conversation webhook → core; device → room; no playback end → maximum tier 1 by default | HA install |
| **S9d, outputs** | Cast, Sonos, AirPlay outputs paired to a room's microphone; calibration tone; longer gap | The device |
| Later or maybe | Own satellite program for Mac and Windows (Go or Rust + sherpa-onnx); Talk page "room mode" with an in-browser wake word; custom wake word; cloud engines | — |

**Why this order:**
- S9a needs no purchase and fixes a safety gap.
- S9b reaches all three device families with one adapter and is the owner's end goal (hands-free).
- The HA channel serves only HA users and has a weaker playback rule.

ADR 0016 needs an amendment: front end 2 becomes "ESPHome-protocol room speakers (incl. LVA)", and the own program moves to "later".

## 9. Decisions for the owner

| # | Decision | Recommendation | Why |
|---|---|---|---|
| D1 | Room speakers speak the ESPHome voice protocol; our own satellite program leaves S9 | **Yes** | Ready hardware with echo cancellation, LVA for Pi, playback-end report, per-device keys; far less code |
| D2 | Buy one Voice PE (59 €) as the reference device for the S9b spike | **Yes** (free alternative: LVA on a spare Linux laptop with a USB speakerphone) | Real echo cancellation and firmware; a test before any design is fixed |
| D3 | Try Fluid Speech Pro; switch if it beats base.en on your voice and fits RAM | **Yes, after M-a** | Faster, more accurate, 25 languages in one model; catch: no hint, about 1 GB |
| D4 | Answers spoken by Piper on the NAS (not the browser voice), with a voice whose data licence allows reuse; you choose by ear among `en_US-joe`, `kristin`, `norman`, `libritts_r`, `en_GB-alba`, `cori` | **Yes; drop lessac** | Same voice everywhere, a real playback-end time; lessac data is research-only |
| D5 | Wake word "hey jarvis" through microWakeWord (Apache), not openWakeWord's model (non-commercial) | **Yes** | Licence, and it runs on the devices we recommend |
| D6 | Phones: Tailscale Serve is the only supported way; own-domain proxy as advanced docs; no self-signed guide | **Yes** | The only path a non-technical person can follow that gives a real certificate |
| D7 | Per-room maximum tier (private 2, shared 1, HA and no-playback-end rooms 1); pairing and room permissions are tier 3 | **Yes** | Limits what a TV, a guest or a stolen device key can do |
| D8 | Room speakers need one LAN port on the NAS that serves reply audio only (token, about 60 s), and the voice container needs host networking *or* typed device IPs | **Typed IPs plus the audio port** | Devices fetch replies by URL; Docker cannot see mDNS |
| D9 | Where the ESPHome adapter lives | **Python in the speech container** | Reference library used by HA; Python is already there |
| D10 | Tier 2 phrase names the item ("delete Severance") in addition to the kind | **Not now**; revisit after the TV test | Stronger against replay and TV, but harder for speech-to-text |

## 10. Measurements to do (cheapest first)

| ID | What | Cost | Answers |
|---|---|---|---|
| M-a | Fluid Speech Pro against base.en on the NAS: RAM, time per clip, and 30 clips of **the owner's real voice** on the Talk page (6 action phrases plus commands) at 1 m and 3 m, once with a TV on | Free, about 1 hour | D3; phrase accuracy without a hint |
| M-b | Talk page with Piper: release to first audio, the `ended` event, Firefox and a phone; does the page hear itself through laptop speakers with `echoCancellation` on or off | Free | S9a design; Firefox echo cancellation |
| M-c | `docker stats` with speech-to-text, Piper and a web task running together | Free | RAM fit (§7) |
| M-d | Voice PE spike, a script on the Mac with aioesphomeapi: provision the key, stream audio, wake word to first chunk, `AnnounceFinished` against the real end (phone recording), does the device send audio while it speaks, two clients at once, re-keying | 59 € | D1, D9, §4.1 unknowns |
| M-e | TV test: 1 hour of TV next to the device (false wake-ups per hour); 20 confirmation windows with "yes" and "delete it" in the TV audio | Free once M-d works | Real risk of §3.8 |
| M-f | Output delay of Cast, Sonos and AirPlay by calibration tone | Later | S9d gaps |

## 11. Risks and unknowns

- **First non-HA server for ESPHome voice devices.** No example found [7]. The protocol changes with HA releases. Mitigation: pin aioesphomeapi and firmware; tests from recorded sessions; keep HA as the fallback channel.
- **Firmware updates without HA.** Voice PE updates normally come through HA or ESPHome tools. Our users would need another path (**unverified** how easy it is). Security fixes could lag.
- **Pairing race and plaintext before pairing** (§4.1).
- **RAM on an 8 GB NAS** with Fluid, Piper and a web task together (M-c).
- **Fluid takes no hint.** Confirmation phrase accuracy is unknown until M-a.
- **The agent's latency** (1.4 to 1.8 s plus tools) dominates; hands-free will feel slower than Alexa.
- **Licences:** Piper engine GPL (separate container, give source); voice data licences; openWakeWord models non-commercial; ESPHome firmware MIT + GPL (we do not ship it).
- **Browser echo cancellation** in Firefox and the iOS home-screen microphone are untested [31][35].
- **HA channel** has no playback-end report, so it gets a weaker rule.

**Not verified in this review:**
- microWakeWord false-accept rate;
- LVA runtime key setting and re-keying;
- Voice PE factory reset and update path without HA;
- prices of the Jabra Speak2 40, Raspberry Pi 5 and speakerphones;
- Cast, Sonos and AirPlay delays;
- Kitten TTS weight licence;
- the Moonshine TTS speed;
- voice-cloning numbers beyond [49];
- Apple's voice processing (AEC) API for a Mac program (the docs page did not render).

## Sources

1. LVA README: https://github.com/OHF-Voice/linux-voice-assistant
2. LVA communication doc: https://github.com/OHF-Voice/linux-voice-assistant/blob/main/docs/development/communication.md
3. LVA features, echo cancellation: https://github.com/OHF-Voice/linux-voice-assistant/blob/main/docs/features.md
4. wyoming-satellite (archived): https://github.com/rhasspy/wyoming-satellite
5. Wyoming protocol: https://github.com/OHF-Voice/wyoming
6. aioesphomeapi `client.py` (`subscribe_voice_assistant`, `noise_encryption_set_key`): https://github.com/esphome/aioesphomeapi/blob/main/aioesphomeapi/client.py
7. ESPHome Voice Assistant component: https://esphome.io/components/voice_assistant/ (and a web search for a non-HA server, nothing found)
8. ESPHome native API component (encryption, `max_connections`, `outgoing_connection`): https://esphome.io/components/api/
9. Home Assistant Voice PE: https://www.home-assistant.io/voice-pe/
10. Voice PE firmware (`home-assistant-voice.yaml`, `factory.yaml`, LICENSE): https://github.com/esphome/home-assistant-voice-pe
11. esphome-client (TypeScript): https://github.com/hjdhjd/esphome-client
12. openWakeWord README (licence, performance, training): https://github.com/dscripka/openWakeWord
13. microWakeWord models (Apache-2.0, weights included): https://github.com/esphome/micro-wake-word-models
14. microWakeWord training: https://github.com/OHF-Voice/micro-wake-word (custom-word note from research.md D30)
15. pymicro-wakeword: https://github.com/OHF-Voice/pymicro-wakeword
16. Forum report, Porcupine free tier ending 2026-06-30 (not primary): https://community.home-assistant.io/t/fyi-picovoice-confirmed-free-tier-accesskeys-will-stop-working-after-june-30-2026/1012744
17. sherpa-onnx: https://github.com/k2-fsa/sherpa-onnx and keyword spotting: https://k2-fsa.github.io/sherpa/onnx/kws/index.html
18. Silero VAD: https://github.com/snakers4/silero-vad
19. Smart Turn: https://github.com/pipecat-ai/smart-turn
20. wyoming-faster-whisper README (VAD endpointing, backends, Fluid Speech Pro measurements): https://github.com/OHF-Voice/wyoming-faster-whisper
21. Fluid Speech Pro int8 model card: https://huggingface.co/rhasspy/fluid-speech-pro-onnx-int8
22. Moonshine: https://github.com/moonshine-ai/moonshine and https://moonshine-voice.readthedocs.io/en/latest/moonshine-vs-whisper/
23. Speech-to-Phrase, Voice chapter 9: https://www.home-assistant.io/blog/2025/02/13/voice-chapter-9-speech-to-phrase/
24. Piper: https://github.com/OHF-Voice/piper1-gpl; voice model cards: https://huggingface.co/rhasspy/piper-voices
25. Blizzard 2013 Lessac licence: https://www.cstr.ed.ac.uk/projects/blizzard/2013/lessac_blizzard2013/license.html
26. Kokoro-82M (via research.md D26): https://huggingface.co/hexgrad/Kokoro-82M
27. Pocket TTS: https://github.com/kyutai-labs/pocket-tts
28. Kitten TTS: https://github.com/KittenML/KittenTTS
29. wyoming-piper: https://github.com/OHF-Voice/wyoming-piper
30. MDN getUserMedia (via D24): https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia
31. MDN echoCancellation: https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints/echoCancellation
32. Tailscale HTTPS certificates: https://tailscale.com/kb/1153/enabling-https; Tailscale Serve: https://tailscale.com/kb/1312/serve
33. Tailscale pricing: https://tailscale.com/pricing
34. Apple, trust manually installed certificate profiles: https://support.apple.com/en-us/102390
35. WebKit bug 185448, getUserMedia in home-screen apps (search snippets only): https://bugs.webkit.org/show_bug.cgi?id=185448
36. caniuse Web Speech (via D26): https://caniuse.com/web-speech
37. M5Stack ATOM Echo: https://shop.m5stack.com/products/atom-echo-smart-speaker-dev-kit
38. Seeed ReSpeaker Lite: https://www.seeedstudio.com/ReSpeaker-Lite-p-5928.html
39. FutureProofHomes Satellite1 HAT: https://futureproofhomes.net/products/satellite1-top-microphone-board
40. Raspberry Pi Zero 2 W: https://www.raspberrypi.com/products/raspberry-pi-zero-2-w/
41. Jabra Speak2 40 datasheet (2026-07-14): https://www.jabra.com/_/media/Jabra_VXi_Product-Documentation/Jabra-Speak2-40/Datasheets/RevC/EN-US--Speak2-40-Datasheet-20260714.pdf
43. pyatv supported features (via D25): https://pyatv.dev/documentation/supported_features/
44. pychromecast: https://github.com/home-assistant-libs/pychromecast; SoCo: https://github.com/SoCo/SoCo; Music Assistant: https://github.com/music-assistant/server; OwnTone: https://github.com/owntone/owntone-server
45. alexa_media_player: https://github.com/alandtse/alexa_media_player
46. webhook-conversation: https://github.com/EuleMitKeule/webhook-conversation
47. Home Assistant Wyoming integration: https://www.home-assistant.io/integrations/wyoming/
48. DolphinAttack, arXiv 1708.09537: https://arxiv.org/abs/1708.09537
49. Kassis and Hengartner, "Breaking Security-Critical Voice Authentication", IEEE S&P 2023: https://cs.uwaterloo.ca/~uhengart/publications/oakland23.pdf
50. Alexa versus Alexa, arXiv 2202.08619 (via ADR 0013): https://arxiv.org/abs/2202.08619
51. OpenAI API pricing: https://developers.openai.com/api/docs/pricing
