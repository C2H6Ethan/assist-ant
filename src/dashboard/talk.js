/* global document, window, location, history, DOMParser, FormData, URLSearchParams, fetch, setTimeout, clearTimeout, navigator, localStorage, Blob, AudioContext, OfflineAudioContext, MediaRecorder */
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
    const heard = await context.decodeAudioData(await blob.arrayBuffer()).finally(() => context.close());
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(heard.duration * 16000)), 16000);
    const source = offline.createBufferSource();
    source.buffer = heard;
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
    const tap = document.getElementById("voice-tap");
    const say = (w, s) => {
      word.textContent = w;
      sub.textContent = s;
    };
    const fail = (text) => {
      problem.textContent = text;
      problem.hidden = false;
    };
    box.hidden = false;
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      hold.disabled = true;
      say("Microphone not available", "You can still type.");
      return fail("The microphone only works on a secure address. Open the Dashboard from this computer as localhost, or through its https:// address.");
    }
    if (!window.MediaRecorder || !window.AudioContext) {
      hold.disabled = true;
      say("Microphone not available", "You can still type.");
      return fail("This browser cannot record sound. You can still type.");
    }
    try {
      tap.checked = localStorage.getItem("voice-tap") === "yes";
    } catch {
      /* no storage: the choice is not kept */
    }
    let current = null; // the recording in progress (or about to start)
    let working = false;
    const ready = () => {
      working = false;
      current = null;
      hold.classList.remove("down");
      hold.textContent = "Hold to talk";
      hold.disabled = chat().dataset.busy === "true";
      say(hold.disabled ? "Thinking" : "Ready", hold.disabled ? "You can talk again when it has answered." : "Hold the button while you talk, then let go.");
    };
    afterShow = () => !current && !working && ready();

    const start = async () => {
      if (current || working || hold.disabled) return;
      const mine = { released: false, send: true };
      current = mine;
      problem.hidden = true;
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      } catch (error) {
        current = null;
        return fail(error && error.name === "NotFoundError" ? "No microphone was found." : "AssistAnt can’t use the microphone. Your browser blocked it for this page. Click the icon left of the address, allow the microphone, then reload. You can still type.");
      }
      mine.stream = stream;
      mine.chunks = [];
      mine.recorder = new MediaRecorder(stream);
      mine.recorder.ondataavailable = (event) => event.data.size && mine.chunks.push(event.data);
      if (mine.released) return stop(mine); // let go before the browser handed over the microphone
      mine.recorder.start();
      mine.limit = setTimeout(() => stop(mine), MAX_SECONDS * 1000);
      hold.classList.add("down");
      hold.textContent = tap.checked ? "Tap to send" : "Release to send";
      say("Listening", tap.checked ? "Tap again to send." : "Let go to send. Move off the button to cancel.");
    };
    const stop = (mine) => {
      if (!mine || current !== mine) return;
      mine.released = true;
      if (!mine.recorder) return; // still waiting for the microphone; start() carries on from here
      clearTimeout(mine.limit);
      mine.recorder.onstop = async () => {
        mine.stream.getTracks().forEach((track) => track.stop());
        if (!mine.send || mine.chunks.length === 0) return ready();
        working = true;
        hold.classList.remove("down");
        hold.disabled = true;
        hold.textContent = "Hold to talk";
        say("Writing it down", "This takes a moment.");
        try {
          const wav = await toWav(new Blob(mine.chunks, { type: mine.recorder.mimeType }));
          const reply = await fetch("/talk/voice", { method: "POST", headers: { "content-type": "audio/wav", "x-csrf-token": box.dataset.csrf }, body: wav });
          const data = await reply.json().catch(() => null);
          if (data && data.ok) {
            clearTimeout(timer);
            show(await fetch("/talk").then((r) => r.text()), true);
          } else fail((data && data.message) || "The microphone could not be used right now. You can still type.");
        } catch {
          fail("Nothing heard. Hold the button the whole time you speak, and talk close to the microphone.");
        }
        ready();
      };
      if (mine.recorder.state === "inactive") return mine.recorder.onstop();
      mine.recorder.stop();
    };
    const inside = (event) => {
      const box = hold.getBoundingClientRect();
      return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    };
    hold.addEventListener("pointerdown", (event) => {
      if (tap.checked || event.button > 0) return;
      try {
        hold.setPointerCapture(event.pointerId); // so letting go anywhere is noticed
      } catch {
        /* not a real pointer: carry on */
      }
      start();
    });
    hold.addEventListener("pointerup", (event) => {
      if (tap.checked || !current) return;
      current.send = inside(event);
      stop(current);
    });
    hold.addEventListener("pointercancel", () => current && ((current.send = false), stop(current)));
    hold.addEventListener("contextmenu", (event) => event.preventDefault());
    hold.addEventListener("click", () => tap.checked && (current ? stop(current) : start()));
    hold.addEventListener("keydown", (event) => {
      if (tap.checked || event.repeat || (event.key !== " " && event.key !== "Enter")) return;
      event.preventDefault();
      start();
    });
    hold.addEventListener("keyup", (event) => {
      if (tap.checked || !current || (event.key !== " " && event.key !== "Enter")) return;
      event.preventDefault();
      stop(current);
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
