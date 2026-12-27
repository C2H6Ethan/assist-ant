# Voice container: licences

- **Piper** (the engine, `piper-tts` 1.9.2): GPL-3.0-or-later. Source: https://github.com/OHF-Voice/piper1-gpl . It runs as its own program in this container; AssistAnt's core only sends it text over HTTP and gets a sound file back.
- **Voice `en_US-ljspeech-high`**: trained from scratch on the LJ Speech dataset, which is in the public domain (see `MODEL_CARD` next to this file). Source: https://huggingface.co/rhasspy/piper-voices .
- Other voices can be used by changing `VOICE` in the Dockerfile. Only use voices whose training data allows reuse: https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md . Voices built on "lessac" are research-only.
