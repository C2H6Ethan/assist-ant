import { page, redirect } from "../http.ts";
import { talkPage } from "../pages/talk.ts";
import { MAX_TALK_CHARS, type Talk } from "../talk.ts";
import type { Handler, Routes } from "./context.ts";

/** Typing to the assistant. What is said is never written to the Dashboard's audit lines; the assistant logs its own actions. */
export function talkRoutes(talk: Talk): Routes {
  const show: Handler = (ctx) => page(200, talkPage(talk.messages(), talk.busy(), ctx.chrome!));
  const send: Handler = (ctx) => {
    const text = (ctx.form["text"] ?? "").trim();
    if (talk.say(text) || text === "") return redirect("/talk");
    return page(400, talkPage(talk.messages(), talk.busy(), ctx.chrome!, { typed: text, text: `That is too long. Keep it under ${MAX_TALK_CHARS} characters.` }));
  };
  const stop: Handler = () => {
    talk.say("/stop");
    return redirect("/talk");
  };
  const fresh: Handler = () => {
    talk.say("/new");
    return redirect("/talk");
  };
  return { "POST /talk/new": fresh, "GET /talk": show, "POST /talk": send, "POST /talk/stop": stop };
}
