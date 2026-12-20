/* global document, window, location, history, DOMParser, FormData, URLSearchParams, fetch, setTimeout, clearTimeout */
// The only script of the Dashboard: the chat updates in place, stays at the bottom and is never reloaded.
// Everything it puts on the page was written and escaped by the server.
(() => {
  const chat = () => document.getElementById("chat");
  if (!chat()) return;
  const toEnd = () => window.scrollTo(0, document.documentElement.scrollHeight);
  const atEnd = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
  let timer;

  const show = (html, follow) => {
    const fresh = new DOMParser().parseFromString(html, "text/html").getElementById("chat");
    if (!fresh) return location.assign("/talk"); // logged out, or something else came back
    if (fresh.innerHTML !== chat().innerHTML) {
      const stick = follow || atEnd();
      chat().innerHTML = fresh.innerHTML;
      chat().dataset.busy = fresh.dataset.busy;
      if (stick) toEnd();
    }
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
    const box = form.querySelector("input[name=text]");
    clearTimeout(timer);
    // What was typed is cleared only once it arrived; if not, it stays in the box to send again.
    fetch(form.action, { method: "POST", body }).then(async (r) => {
      if (!r.ok) return wait();
      if (box && box.value === body.get("text")) box.value = "";
      show(await r.text(), true);
      document.querySelector("input[name=text]")?.focus();
    }).catch(wait);
  });

  history.scrollRestoration = "manual";
  toEnd();
  wait();
})();
