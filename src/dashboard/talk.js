/* global document, window, location, history, DOMParser, FormData, URLSearchParams, fetch, setTimeout, clearTimeout, navigator, localStorage, Blob, AudioContext, OfflineAudioContext, MediaRecorder, performance, SpeechSynthesisUtterance, Audio, URL */
// The only script of the Dashboard: the chat updates in place, stays at the bottom and is never reloaded,
// and the hold-to-talk button records, turns the sound into a small 16 kHz WAV and sends it for the server to write down.
// Everything it puts on the page was written and escaped by the server.
(() => {
  const chat = () => document.getElementById("chat");
  if (!chat()) return;
  const toEnd = () => window.scrollTo(0, document.documentElement.scrollHeight);
  const atEnd = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
  let timer;
  let afterShow = () => {}; // the voice button follows whether an answer is on its way

  const show = (html, follow) => {
    const fresh = new DOMParser().parseFromString(html, "text/html").getElementById("chat");
    if (!fresh) return location.assign("/talk"); // logged out, or something else came back
    if (fresh.innerHTML !== chat().innerHTML) {
      const stick = follow || atEnd();
      chat().innerHTML = fresh.innerHTML;
      chat().dataset.busy = fresh.dataset.busy;
      if (stick) toEnd();
    }
    afterShow();
    wait();
  };
  const wait = () => {
    clearTimeout(timer);
    const busy = chat().dataset.busy === "true";
    // Also looks now and then when idle, so an alert that arrives shows up by itself.
    timer = setTimeout(() => fetch("/talk").then((r) => r.text()).then((html) => show(html, false), wait), busy ? 1000 : 15000);
  };

  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!form.action.includes("/talk")) return;
    event.preventDefault();
    const body = new URLSearchParams(new FormData(form));
    const box = form.querySelector("[name=text]");
    clearTimeout(timer);
    // What was typed is cleared only once it arrived; if not, it stays in the box to send again.
    fetch(form.action, { method: "POST", body }).then(async (r) => {
      if (!r.ok) return wait();
      if (box && box.value.replace(/\r?\n/g, "\n") === body.get("text").replace(/\r?\n/g, "\n")) {
        box.value = "";
        grow(box);
      }
      show(await r.text(), true);
      document.querySelector("[name=text]")?.focus();
    }).catch(wait);
  });

  // The box grows with what is typed. Enter sends; Shift and Enter make a new line.
  const grow = (box) => {
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + 2}px`;
  };
  document.addEventListener("input", (event) => event.target.name === "text" && grow(event.target));
  document.addEventListener("keydown", (event) => {
    if (event.target.name !== "text" || event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    event.target.form.requestSubmit();
  });

  // ---- hold to talk ----
  const MAX_SECONDS = 29; // the server refuses more than 30
  const toWav = async (blob) => {
    const context = new AudioContext();
    const decoded = await context.decodeAudioData(await blob.arrayBuffer()).finally(() => context.close());
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const samples = (await offline.startRendering()).getChannelData(0);
    const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    text(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 16000, true);
    view.setUint32(28, 32000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, "data");
    view.setUint32(40, samples.length * 2, true);
    new Int16Array(view.buffer, 44).set(samples.map((x) => Math.max(-1, Math.min(1, x)) * 32767));
    return new Blob([view.buffer], { type: "audio/wav" });
  };

  const setupVoice = (box) => {
    const hold = document.getElementById("hold");
    const word = document.getElementById("voice-word");
    const sub = document.getElementById("voice-sub");
    const problem = document.getElementById("voice-problem");
    const reload = document.getElementById("voice-reload");
    const tap = document.getElementById("voice-tap");
    const say = (w, s) => {
      word.textContent = w;
      sub.textContent = s;
    };
    const fail = (text) => {
      problem.textContent = text;
      problem.hidden = false;
    };
    // The button cannot be used here at all: say why, and offer a reload where that can help.
    const unusable = (text, canReload) => {
      hold.disabled = true;
      say("Microphone not available", "You can still type.");
      fail(text);
      reload.hidden = !canReload;
    };
    box.hidden = false;
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      // Say what to do instead of only what is wrong: the controls give way to the two ways to a secure address.
      document.querySelectorAll("[data-port]").forEach((node) => (node.textContent = location.port || "8787"));
      document.getElementById("voice-controls").hidden = true;
      document.getElementById("voice-secure").hidden = false;
      return;
    }
    if (!window.MediaRecorder || !window.AudioContext) return unusable("This browser cannot record sound.", false);
    try {
      tap.checked = localStorage.getItem("voice-tap") === "yes";
    } catch {
      /* no storage: the choice is not kept */
    }

    // One state at a time: idle, starting (waiting for the microphone), listening, sending, speaking (an answer is being read aloud).
    let state = "idle";
    let take = null; // the recording in progress: { stream, recorder, chunks, timer, released, send }
    let blocked = false;
    const synth = window.speechSynthesis;
    const stopButton = document.getElementById("voice-stop");
    // Answers to a spoken request are read once, and never the ones that were already there when the page opened.
    const spokenIds = () => [...chat().querySelectorAll("[data-speak]")].map((li) => Number(li.dataset.speak));
    let lastSpoken = Math.max(0, ...spokenIds());
    let lastEnded; // when the last answer stopped playing, for the quiet gap before a spoken "yes"
    const QUIET_BEFORE_TALKING_MS = 1000; // longer than the tail below plus the server's quiet gap (0.5 s)
    const OUTPUT_TAIL_MS = 400; // the browser says "ended" a little before the speaker is silent (buffers, Bluetooth, room)
    let batch = 0; // each reading aloud has its own number, so late "ended" events of a stopped one cannot end the next
    let stopSpeaking = () => {};
    // The voice container reads the sentences one after another, the next one fetched while one plays. If it cannot start, the browser's own voice takes over.
    const serverVoice = box.dataset.tts === "yes";
    const fromServer = (parts, finished, fallback) => {
      let stopped = false;
      let audio = null;
      let release = () => {}; // ends the wait for the sentence that is playing, so Stop does not leave the loop hanging
      const fetchPart = (part) =>
        fetch("/talk/say", { method: "POST", headers: { "content-type": "text/plain", "x-csrf-token": box.dataset.csrf }, body: part })
          .then((reply) => {
            if (!reply.ok) throw new Error("voice");
            return reply.blob();
          })
          .then((blob) => URL.createObjectURL(blob));
      (async () => {
        let started = false;
        const failed = () => (stopped ? undefined : started ? finished() : fallback());
        let upcoming = fetchPart(parts[0]);
        for (let i = 0; i < parts.length && !stopped; i++) {
          let url;
          try {
            url = await upcoming;
          } catch {
            return failed();
          }
          if (stopped) return URL.revokeObjectURL(url);
          upcoming = i + 1 < parts.length ? fetchPart(parts[i + 1]) : null;
          if (upcoming) upcoming.catch(() => {}); // a failure is handled when it is its turn
          audio = new Audio(url);
          try {
            await new Promise((resolve, reject) => {
              release = resolve;
              audio.onended = resolve;
              audio.onerror = reject;
              audio.play().then(() => (started = true), reject);
            });
          } catch {
            URL.revokeObjectURL(url);
            return failed();
          }
          URL.revokeObjectURL(url);
        }
        if (stopped && upcoming) upcoming.then(URL.revokeObjectURL, () => {}); // fetched but never played
        if (!stopped) finished();
      })();
      return () => {
        stopped = true;
        if (audio) audio.pause();
        release();
      };
    };
    const sentences = (text) => (text.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]*\s*/g) || []).filter((part) => part.trim());
    const speakNew = () => {
      if ((!synth && !serverVoice) || state !== "idle") return;
      const ids = spokenIds();
      if (ids.length > 0 && Math.max(...ids) < lastSpoken) lastSpoken = 0; // the server restarted and numbers again from 1
      const fresh = [...chat().querySelectorAll("[data-speak]")].filter((li) => Number(li.dataset.speak) > lastSpoken);
      if (fresh.length === 0) return;
      lastSpoken = Math.max(...fresh.map((li) => Number(li.dataset.speak)));
      // The server decides what is said: no links or sources, and not too long (the full answer stays on the page).
      const parts = fresh.flatMap((li) => sentences(li.dataset.say || ""));
      if (parts.length === 0) return;
      const mine = (batch += 1);
      state = "speaking";
      hold.disabled = true;
      stopButton.hidden = false;
      say("Speaking", "You can talk again when it finishes.");
      let watchdog;
      let stopVoice = () => {};
      const finished = () => {
        if (mine !== batch || state !== "speaking") return;
        clearTimeout(watchdog);
        lastEnded = performance.now();
        stopButton.hidden = true;
        // A spoken "yes" counts only after the speaker has been quiet for a moment: wait that long, so a quick press is never thrown away.
        setTimeout(() => mine === batch && state === "speaking" && ready(), QUIET_BEFORE_TALKING_MS);
      };
      stopSpeaking = () => {
        stopVoice();
        finished();
      };
      // Some browsers never say "ended" (no voice installed, a blocked start): do not stay silent and locked for ever.
      watchdog = setTimeout(stopSpeaking, 15000 + parts.join("").length * 100);
      const inBrowser = () => {
        if (!synth) return finished();
        let left = parts.length;
        stopVoice = () => {
          left = 0;
          synth.cancel();
        };
        parts.forEach((part) => {
          const utterance = new SpeechSynthesisUtterance(part);
          utterance.lang = "en";
          utterance.onend = utterance.onerror = () => (left -= 1) <= 0 && finished();
          synth.speak(utterance);
        });
      };
      if (serverVoice) stopVoice = fromServer(parts, finished, inBrowser);
      else inBrowser();
    };
    stopButton.addEventListener("click", () => stopSpeaking());
    const free = (mine) => {
      clearTimeout(mine.timer);
      if (mine.stream) mine.stream.getTracks().forEach((track) => track.stop()); // the browser's recording light goes out
    };
    const ready = () => {
      state = "idle";
      take = null;
      hold.classList.remove("down");
      hold.textContent = "Hold to talk";
      hold.disabled = blocked || chat().dataset.busy === "true";
      if (!blocked) say(hold.disabled ? "Thinking" : "Ready", hold.disabled ? "You can talk again when it has answered." : "Hold the button while you talk, then let go.");
      speakNew();
    };
    afterShow = () => state === "idle" && ready();
    window.addEventListener("pagehide", () => take && free(take));

    // A recording that could not start: free the microphone, go back to ready, then say why.
    const giveUp = (mine, say_why) => {
      free(mine);
      ready();
      say_why();
    };
    const begin = async () => {
      if (state !== "idle" || hold.disabled) return;
      state = "starting";
      const mine = (take = { chunks: [], released: false, send: true, quietMs: lastEnded === undefined ? undefined : Math.max(0, Math.round(performance.now() - lastEnded - OUTPUT_TAIL_MS)) });
      problem.hidden = true;
      reload.hidden = true;
      try {
        mine.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
        mine.recorder = new MediaRecorder(mine.stream);
      } catch (error) {
        blocked = Boolean(error) && error.name !== "NotFoundError" && error.name !== "NotReadableError";
        return giveUp(mine, () => unusableOrFail(error));
      }
      mine.recorder.ondataavailable = (event) => event.data.size && mine.chunks.push(event.data);
      mine.recorder.onerror = () => finish(mine, false);
      if (take !== mine || mine.released) {
        free(mine); // let go before the microphone was handed over: nothing was said
        return ready();
      }
      try {
        mine.recorder.start();
      } catch {
        return giveUp(mine, () => fail("The microphone could not start. Try again, or check that no other program is using it."));
      }
      mine.timer = setTimeout(() => finish(mine, true), MAX_SECONDS * 1000);
      state = "listening";
      hold.classList.add("down");
      hold.textContent = tap.checked ? "Tap to send" : "Release to send";
      say("Listening", tap.checked ? "Tap again to send." : "Let go to send. Move off the button, or press Escape, to cancel.");
    };
    const unusableOrFail = (error) => {
      if (blocked) return unusable("AssistAnt can’t use the microphone. Your browser blocked it for this page. Click the icon left of the address, allow the microphone, then reload. You can still type.", true);
      fail(error && error.name === "NotReadableError" ? "The microphone is being used by another program." : "No microphone was found.");
    };
    // Let go (send) or cancel. Only the first call for a recording counts, so a late release cannot send it twice.
    const finish = (mine, send) => {
      if (take !== mine) return;
      if (state === "starting") {
        mine.released = true;
        mine.send = send;
        return;
      }
      if (state !== "listening") return;
      state = "sending";
      clearTimeout(mine.timer);
      mine.recorder.onstop = () => upload(mine, send);
      if (mine.recorder.state === "recording") mine.recorder.stop();
      else upload(mine, false);
    };
    const upload = async (mine, send) => {
      free(mine);
      if (!send || mine.chunks.length === 0) return ready();
      hold.classList.remove("down");
      hold.disabled = true;
      hold.textContent = "Hold to talk";
      say("Writing it down", "This takes a moment.");
      let wav;
      try {
        wav = await toWav(new Blob(mine.chunks, { type: mine.recorder.mimeType }));
      } catch {
        fail("Nothing heard. Hold the button the whole time you speak, and talk close to the microphone.");
        return ready();
      }
      try {
        const reply = await fetch("/talk/voice", { method: "POST", headers: { "content-type": "audio/wav", "x-csrf-token": box.dataset.csrf, ...(mine.quietMs === undefined ? {} : { "x-quiet-before-ms": String(mine.quietMs) }) }, body: wav });
        const data = await reply.json().catch(() => null);
        if (data && data.ok) {
          clearTimeout(timer);
          show(await fetch("/talk").then((r) => r.text()), true);
        } else fail((data && data.message) || "The microphone could not be used right now. You can still type.");
      } catch {
        fail("Can’t reach AssistAnt. Check the connection and try again.");
      }
      ready();
    };
    const inside = (event) => {
      const rect = hold.getBoundingClientRect();
      return event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    };
    hold.addEventListener("pointerdown", (event) => {
      if (tap.checked || event.button > 0) return;
      try {
        hold.setPointerCapture(event.pointerId); // so letting go anywhere is noticed
      } catch {
        /* not a real pointer: carry on */
      }
      begin();
    });
    hold.addEventListener("pointerup", (event) => take && !tap.checked && finish(take, inside(event)));
    hold.addEventListener("pointercancel", () => take && finish(take, false));
    hold.addEventListener("contextmenu", (event) => event.preventDefault());
    hold.addEventListener("click", () => tap.checked && (take ? finish(take, true) : begin()));
    hold.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && take) return finish(take, false);
      if (tap.checked || event.repeat || (event.key !== " " && event.key !== "Enter")) return;
      event.preventDefault();
      begin();
    });
    hold.addEventListener("keyup", (event) => {
      if (tap.checked || !take || (event.key !== " " && event.key !== "Enter")) return;
      event.preventDefault();
      finish(take, true);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (take) finish(take, false);
      else if (state === "speaking") stopSpeaking();
    });
    tap.addEventListener("change", () => {
      try {
        localStorage.setItem("voice-tap", tap.checked ? "yes" : "no");
      } catch {
        /* the choice is not kept */
      }
    });
    ready();
  };
  const voice = document.getElementById("voice");
  if (voice) setupVoice(voice);

  history.scrollRestoration = "manual";
  toEnd();
  wait();
})();
