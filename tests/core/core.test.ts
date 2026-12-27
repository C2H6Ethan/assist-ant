import { describe, expect, it } from "vitest";
import { createConfirmation } from "../../src/confirm/confirmation.ts";
import { createCore } from "../../src/core/core.ts";
import type { Inbound, Outbound } from "../../src/core/channel.ts";
import { ScriptedAgentRunner } from "../support/scripted-runner.ts";

const msg = (text: string): Inbound => ({ channel: "telegram", text, receivedAt: Date.now() });

type Confirmations = ReturnType<typeof createConfirmation>;

function build(make: ScriptedAgentRunner | ((c: Confirmations) => ScriptedAgentRunner) = new ScriptedAgentRunner()) {
  const sent: Outbound[] = [];
  const executed: string[] = [];
  const confirmation = createConfirmation({
    now: Date.now,
    newId: () => "a1",
    executor: { run: async (a) => (executed.push(a.kind), { ok: true, message: `Done: ${a.summary}.` }) },
  });
  const runner = typeof make === "function" ? make(confirmation) : make;
  const core = createCore({ runner, send: async (m) => void sent.push(m), confirmation });
  return { core, runner, sent, confirmation, executed };
}
const proposal = { kind: "notes.create_note", params: {}, summary: "create the note 'Milk'", baseTier: 1 as const, origin: "telegram" as const, tainted: false };
const tick = () => new Promise((r) => setTimeout(r, 10));

describe("core", () => {
  it("passes the owner's message to the home agent and sends its answer back", async () => {
    const { core, runner, sent } = build();
    await core.handle(msg("is Severance in Sonarr"));
    expect(runner.requests[0]).toMatchObject({ profile: "home", prompt: "is Severance in Sonarr" });
    expect(sent).toEqual([{ kind: "reply", text: "answer 1: is Severance in Sonarr" }]);
  });

  it("tells the agent when the words were spoken and written down by a speech engine, and not when they were typed", async () => {
    const { core, runner } = build();
    await core.handle({ channel: "voice", room: "talk-page", text: "is Sonar on", receivedAt: Date.now() });
    expect(runner.requests[0]!.prompt).toMatch(/^\[From the program, not the owner: .*spoken.*sound/);
    expect(runner.requests[0]!.prompt.endsWith("\n\nis Sonar on")).toBe(true);
    await core.handle(msg("is Sonarr on"));
    expect(runner.requests[1]!.prompt).toBe("is Sonarr on");
  });

  it("continues the same conversation for the next message", async () => {
    const { core, runner } = build();
    await core.handle(msg("one"));
    await core.handle(msg("two"));
    expect(runner.requests[1]?.sessionId).toBe("s1");
  });

  it("/new starts a fresh conversation, without calling the agent", async () => {
    const { core, runner, sent } = build();
    await core.handle(msg("one"));
    await core.handle(msg("/new"));
    await core.handle(msg("two"));
    expect(runner.requests).toHaveLength(2);
    expect(runner.requests[1]?.sessionId).toBeUndefined();
    expect(sent.map((m) => m.text)).toContain("Started a new conversation.");
  });

  it("starts fresh by itself after 30 quiet minutes, so a conversation does not fill up for ever", async () => {
    let now = 0;
    let resets = 0;
    const runner = new ScriptedAgentRunner();
    const confirmation = createConfirmation({ now: () => now, newId: () => "a", executor: { run: async () => ({ ok: true, message: "" }) } });
    const core = createCore({ runner, send: async () => {}, confirmation, now: () => now, onNewConversation: () => resets++ });
    await core.handle(msg("one"));
    now += 29 * 60_000;
    await core.handle(msg("two"));
    now += 30 * 60_000;
    await core.handle(msg("three"));
    expect(runner.requests.map((r) => r.sessionId)).toEqual([undefined, "s1", undefined]);
    expect(resets).toBe(1);
  });

  it("also starts fresh after quiet time when the first request failed, so nothing from it lingers", async () => {
    let now = 0;
    let resets = 0;
    const confirmation = createConfirmation({ now: () => now, newId: () => "a", executor: { run: async () => ({ ok: true, message: "" }) } });
    const runner = new ScriptedAgentRunner(() => ({ text: "", sessionId: "s1", error: "usage_limit" }));
    const core = createCore({ runner, send: async () => {}, confirmation, now: () => now, onNewConversation: () => resets++ });
    await core.handle(msg("one"));
    now += 30 * 60_000;
    await core.handle(msg("two"));
    expect(resets).toBe(1);
  });

  it("tells the rest of the app when a new conversation starts", async () => {
    const sent: Outbound[] = [];
    let resets = 0;
    const confirmation = createConfirmation({ now: Date.now, newId: () => "a", executor: { run: async () => ({ ok: true, message: "" }) } });
    const core = createCore({ runner: new ScriptedAgentRunner(), send: async (m) => void sent.push(m), confirmation, onNewConversation: () => resets++ });
    await core.handle(msg("/new"));
    expect(resets).toBe(1);
  });

  it("tells the owner when the agent fails, without details", async () => {
    const { core, sent } = build(new ScriptedAgentRunner(() => ({ text: "", sessionId: "s1", error: "401 token sk-ant-secret" })));
    await core.handle(msg("hi"));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).not.toContain("sk-ant");
    expect(sent[0]!.text.toLowerCase()).toContain("went wrong");
  });

  it("runs one request at a time, in order", async () => {
    const order: string[] = [];
    const { core } = build(
      new ScriptedAgentRunner(async (req) => {
        order.push(`start ${req.prompt}`);
        await new Promise((r) => setTimeout(r, 30));
        order.push(`end ${req.prompt}`);
        return { text: req.prompt, sessionId: "s1" };
      }),
    );
    await Promise.all([core.handle(msg("a")), core.handle(msg("b"))]);
    expect(order).toEqual(["start a", "end a", "start b", "end b"]);
  });

  it("says it is busy when three requests are already waiting", async () => {
    const { core, sent } = build(new ScriptedAgentRunner(() => new Promise((r) => setTimeout(() => r({ text: "ok", sessionId: "s" }), 50))));
    const all = ["1", "2", "3", "4", "5"].map((t) => core.handle(msg(t)));
    await Promise.all(all);
    expect(sent.filter((m) => m.text.includes("busy"))).toHaveLength(1);
  });

  it("/stop cancels the running request", async () => {
    let aborted = false;
    const { core, sent } = build(
      new ScriptedAgentRunner(
        (req) =>
          new Promise((_resolve, reject) => {
            req.signal.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("aborted"));
            });
          }),
      ),
    );
    const running = core.handle(msg("long task"));
    await tick();
    await core.handle(msg("/stop"));
    await running;
    expect(aborted).toBe(true);
    expect(sent.map((m) => m.text).join("|")).toContain("Stopped.");
  });

  it.each([
    "my key is sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
    "Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789",
    "token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "password: hunter2hunter2",
    "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCd",
    "here is the sonarr key 0123456789abcdef0123456789abcdef",
    "bot 7123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw9",
    "ha token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJhYmMifQ.abcdefghijklmnop",
    "my password is hunter22",
    "the api key is abcd1234efgh",
  ])("refuses text that looks like a secret and points to the dashboard: %s", async (text) => {
    const { core, runner, sent } = build();
    await core.handle(msg(text));
    expect(runner.requests).toHaveLength(0);
    expect(sent[0]!.text).toContain("dashboard");
  });

  it.each(["update all containers except jellyfin", "is there a new season of Severance", "what is the weather in Zurich at 10:30"])(
    "lets ordinary text through: %s",
    async (text) => {
      const { core, runner } = build();
      await core.handle(msg(text));
      expect(runner.requests).toHaveLength(1);
    },
  );

  it("/new during a running request stops it and does not bring its conversation back", async () => {
    let aborted = false;
    let n = 0;
    const { core, runner } = build(
      new ScriptedAgentRunner((req) => {
        n++;
        if (n > 1) return { text: "fresh", sessionId: "s2" };
        return new Promise((resolve) => {
          req.signal.addEventListener("abort", () => {
            aborted = true;
            resolve({ text: "late", sessionId: "OLD" });
          });
        });
      }),
    );
    const running = core.handle(msg("long task"));
    await tick();
    await core.handle(msg("/new"));
    await running;
    await core.handle(msg("next"));
    expect(aborted).toBe(true);
    expect(runner.requests[1]?.sessionId).toBeUndefined();
  });

  it("/stop also drops the requests that were waiting", async () => {
    const { core, runner } = build(
      new ScriptedAgentRunner(
        (req) => new Promise((resolve) => {
          const t = setTimeout(() => resolve({ text: req.prompt, sessionId: "s" }), 200);
          req.signal.addEventListener("abort", () => { clearTimeout(t); resolve({ text: "", sessionId: "s" }); });
        }),
      ),
    );
    const all = [core.handle(msg("one")), core.handle(msg("two")), core.handle(msg("three"))];
    await tick();
    await core.handle(msg("/stop"));
    await Promise.all(all);
    expect(runner.requests.map((r) => r.prompt)).toEqual(["one"]);
  });

  it("drops the conversation before the next request when asked, so something just removed is not remembered from it", async () => {
    const { core, runner } = build(new ScriptedAgentRunner(() => ({ text: "ok", sessionId: "s1" })));
    await core.handle(msg("I live in Kreis 4"));
    core.startFreshNext();
    await core.handle(msg("where do I live?"));
    await core.handle(msg("thanks"));
    expect(runner.requests.map((r) => r.sessionId)).toEqual([undefined, undefined, "s1"]);
  });

  describe("confirmation", () => {
    const proposesOnce = (c: Confirmations) => {
      let first = true;
      return new ScriptedAgentRunner(() => {
        if (first) {
          first = false;
          c.propose(proposal);
        }
        return { text: "I have prepared it.", sessionId: "s1" };
      });
    };

    it("sends the confirmationText after the agent proposed something", async () => {
      const kit = build(proposesOnce);
      await kit.core.handle(msg("add a note milk"));
      expect(kit.sent.map((m) => [m.kind, m.text])).toEqual([
        ["confirmationText", "I will create the note 'Milk'.\nReply yes within 2 minutes."],
      ]);
    });

    it("says nothing in chat about a change that waits on the Dashboard", async () => {
      const kit = build((c) => {
        let first = true;
        return new ScriptedAgentRunner(() => {
          if (first) {
            first = false;
            c.propose({ kind: "backup:restore", params: {}, summary: "restore", baseTier: 3, tainted: false, origin: "dashboard" });
          }
          return { text: "Waiting.", sessionId: "s1" };
        });
      });
      await kit.core.handle(msg("hello"));
      expect(kit.sent.filter((m) => m.kind === "confirmationText")).toEqual([]);
    });

    it("runs the action on 'yes' and never shows that message to the agent", async () => {
      const kit = build(proposesOnce);
      await kit.core.handle(msg("add a note milk"));
      await kit.core.handle(msg("yes"));
      expect(kit.executed).toEqual(["notes.create_note"]);
      expect(kit.runner.requests).toHaveLength(1);
      expect(kit.sent.at(-1)?.text).toBe("Done: create the note 'Milk'.");
    });

    it("tells the agent how the change was answered, once, with its next request", async () => {
      const kit = build(proposesOnce);
      await kit.core.handle(msg("add a note milk"));
      await kit.core.handle(msg("yes"));
      await kit.core.handle(msg("what do you have"));
      await kit.core.handle(msg("thanks"));
      const prompts = kit.runner.requests.map((r) => r.prompt);
      expect(prompts[1]).toContain("Done: create the note 'Milk'.");
      expect(prompts[1]).toMatch(/what do you have$/);
      expect(prompts[2]).toBe("thanks");
    });

    it("does not carry that into a new conversation", async () => {
      const kit = build(proposesOnce);
      await kit.core.handle(msg("add a note milk"));
      await kit.core.handle(msg("yes"));
      await kit.core.handle(msg("/new"));
      await kit.core.handle(msg("hello"));
      expect(kit.runner.requests.at(-1)!.prompt).toBe("hello");
    });

    it("cancels on another message and gives that message to the agent as a new request", async () => {
      const kit = build(proposesOnce);
      await kit.core.handle(msg("add a note milk"));
      await kit.core.handle(msg("what is the weather"));
      expect(kit.executed).toEqual([]);
      expect(kit.runner.requests.map((r) => r.prompt)).toEqual(["add a note milk", "what is the weather"]);
    });

    it("does not read the same confirmationText out twice", async () => {
      const kit = build(proposesOnce);
      await kit.core.handle(msg("add a note milk"));
      await kit.core.handle(msg("/stop")); // nothing running; the action keeps waiting
      expect(kit.sent.filter((m) => m.kind === "confirmationText")).toHaveLength(1);
    });

    it("a stopped request leaves no waiting action behind", async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const kit = build((c) => new ScriptedAgentRunner(async () => {
        c.propose(proposal);
        await gate;
        return { text: "late", sessionId: "s9" };
      }));
      const first = kit.core.handle(msg("add a note"));
      await new Promise((r) => setTimeout(r, 10));
      await kit.core.handle(msg("/new"));
      release();
      await first;
      expect(kit.confirmation.current()).toBeUndefined();
    });

    it("a failed turn still reads out what it proposed", async () => {
      let first = true;
      const kit = build((c) => new ScriptedAgentRunner(() => {
        if (first) { first = false; c.propose(proposal); }
        return { text: "", error: "max_turns", sessionId: "s1" };
      }));
      await kit.core.handle(msg("add a note"));
      expect(kit.sent.map((m) => m.kind)).toEqual(["confirmationText"]);
    });

    it("a yes written by the agent cannot confirm: only the owner's own message is looked at", async () => {
      const kit = build((c) => {
        let first = true;
        return new ScriptedAgentRunner(() => {
          if (first) {
            first = false;
            c.propose(proposal);
          }
          return { text: "yes", sessionId: "s1" }; // the model says "yes" itself
        });
      });
      await kit.core.handle(msg("add a note milk"));
      expect(kit.executed).toEqual([]);
      expect(kit.confirmation.current()).toBeDefined();
    });

    it("/new cancels a waiting action", async () => {
      const kit = build(proposesOnce);
      await kit.core.handle(msg("add a note milk"));
      await kit.core.handle(msg("/new"));
      expect(kit.confirmation.current()).toBeUndefined();
    });
  });

  it("answers however many requests the owner makes in a day", async () => {
    const sent: Outbound[] = [];
    const confirmation = createConfirmation({ now: Date.now, newId: () => "a1", executor: { run: async () => ({ ok: true, message: "x" }) } });
    const runner = new ScriptedAgentRunner();
    const core = createCore({ runner, send: async (m) => void sent.push(m), confirmation });
    for (let i = 0; i < 150; i++) await core.handle(msg(`request ${i}`));
    expect(runner.requests).toHaveLength(150);
  });

  describe("web tasks", () => {
    /** The web search runs beside the chat, so a message is answered before it ends. */
    const settled = async (core: { isIdle(): boolean }) => {
      for (let i = 0; i < 200 && !core.isIdle(); i++) await tick();
    };
    type WebRun = (req: { prompt: string; sessionId?: string; signal: AbortSignal }, confirmation: Confirmations) => Promise<{ text: string; sessionId: string; error?: string }>;
    const withWeb = (web: WebRun, extra: { webTimeoutMs?: number; lanes?: { turn?: string | undefined; confirmed?: string | undefined }; homeProposes?: boolean; executorQueues?: string } = {}) => {
      const sent: Outbound[] = [];
      const followUps = new Set<string>();
      const delivered: { text: string; via?: string; outside?: boolean }[] = [];
      const kit = { homeProposes: extra.homeProposes ?? false, sendVia: "", sendWorks: true, delivered };
      const lanes: { turn?: string | undefined; confirmed?: string | undefined } = { turn: "find sushi near Kreis 4", ...extra.lanes };
      const confirmation: Confirmations = createConfirmation({
        now: Date.now,
        newId: () => "a1",
        executor: { run: async () => ((lanes.confirmed = extra.executorQueues), { ok: true, message: "Done." }) },
      });
      const runner = new ScriptedAgentRunner((req) => {
        if (req.profile === "web") return web(req, confirmation);
        if (kit.homeProposes) confirmation.propose(proposal);
        return { text: "Looking it up.", sessionId: "home-1" };
      });
      const core = createCore({
        runner,
        send: async (m) => void sent.push(m),
        confirmation,
        sendToOwner: async (text, options) => {
          delivered.push({ text, ...options });
          return kit.sendWorks ? { ok: true, name: "Telegram" } : { ok: false, error: "sending did not work" };
        },
        takeWebTask: (lane = "turn") => ((t) => ((lanes[lane] = undefined), t === undefined ? undefined : { instruction: t, followUp: followUps.has(t), ...(kit.sendVia ? { sendVia: kit.sendVia } : {}) }))(lanes[lane]),
        ...(extra.webTimeoutMs ? { webTimeoutMs: extra.webTimeoutMs } : {}),
      });
      return Object.assign(kit, { core, runner, sent, confirmation, lanes, followUps });
    };

    it("runs the queued task after the home reply, with only the instruction and no earlier conversation", async () => {
      const { core, runner, sent } = withWeb(async () => ({ text: "Sushi Zen, 4.8 stars.", sessionId: "w1" }));
      await core.handle(msg("find me sushi"));
      await settled(core);
      expect(runner.requests.map((r) => r.profile)).toEqual(["home", "web"]);
      expect(runner.requests[1]).toMatchObject({ profile: "web", prompt: "find sushi near Kreis 4" });
      expect(runner.requests[1]?.sessionId).toBeUndefined();
      expect(sent.map((m) => m.text)).toEqual(["Looking it up.", "From the web (a summary of pages, not from me):\nSushi Zen, 4.8 stars."]);
    });

    it("asks the web agent for a short answer without links when the request was spoken, and not when it was typed or is to be sent to the phone", async () => {
      const spokenMsg = (text: string): Inbound => ({ channel: "voice", room: "talk-page", text, receivedAt: Date.now() });
      const spoken = withWeb(async () => ({ text: "Sushi Zen.", sessionId: "w" }));
      await spoken.core.handle(spokenMsg("find me sushi"));
      await settled(spoken.core);
      const prompt = spoken.runner.requests.find((r) => r.profile === "web")!.prompt;
      expect(prompt).toMatch(/^\[From the program: .*read aloud.*no links/s);
      expect(prompt.endsWith("find sushi near Kreis 4")).toBe(true);

      const typed = withWeb(async () => ({ text: "Sushi Zen.", sessionId: "w" }));
      await typed.core.handle(msg("find me sushi"));
      await settled(typed.core);
      expect(typed.runner.requests.find((r) => r.profile === "web")!.prompt).toBe("find sushi near Kreis 4");

      const toPhone = withWeb(async () => ({ text: "Sushi Zen.", sessionId: "w" }));
      toPhone.sendVia = "telegram";
      await toPhone.core.handle(spokenMsg("find me sushi and send it to my phone"));
      await settled(toPhone.core);
      expect(toPhone.runner.requests.find((r) => r.profile === "web")!.prompt).toBe("find sushi near Kreis 4"); // the phone copy keeps its detail and sources
    });

    it("tells the home agent to repair a misheard name by looking at what exists, and to use the exact name it found", async () => {
    const { core, runner } = build();
    await core.handle({ channel: "voice", room: "talk-page", text: "delete block sales", receivedAt: Date.now() });
    const prompt = runner.requests[0]!.prompt;
    expect(prompt).toMatch(/name is not found.*list or a search.*closest-sounding.*say which you took.*exact name from that lookup/s);
    await core.handle(msg("delete block sales"));
    expect(runner.requests[1]!.prompt).toBe("delete block sales"); // typed words are not repaired this way
  });

  it("tells the home agent that the answer will be read aloud when the request was spoken", async () => {
      const { core, runner } = build();
      await core.handle({ channel: "voice", room: "talk-page", text: "what is on", receivedAt: Date.now() });
      expect(runner.requests[0]!.prompt).toMatch(/read aloud.*short.*no links/s);
    });

    describe("a follow-up question", () => {
      /** Each call is one message from the owner, after which the home agent leaves `instruction` for the web agent. */
      const chat = (answers: string[]) => {
        const kit = withWeb(async () => ({ text: answers.shift() ?? "", sessionId: "w" }), { lanes: { turn: undefined } });
        const ask = async (instruction: string, followUp = false) => {
          kit.lanes.turn = instruction;
          if (followUp) kit.followUps.add(instruction);
          await kit.core.handle(msg("and now?"));
          return kit.runner.requests.filter((r) => r.profile === "web").at(-1)!.prompt;
        };
        return Object.assign(kit, { ask });
      };

      it("gives the web agent what was asked and answered before, which the home agent never sees", async () => {
        const { ask, runner } = chat(["Sushi Zen, 4.8. Maki Bar, 4.1.", "Sushi Zen."]);
        await ask("find sushi near Kreis 4");
        const prompt = await ask("which of those is best?", true);
        for (const part of ["find sushi near Kreis 4", "Sushi Zen, 4.8. Maki Bar, 4.1.", "which of those is best?"]) expect(prompt).toContain(part);
        expect(runner.requests.filter((r) => r.profile === "home").map((r) => r.prompt).join()).not.toContain("Maki Bar");
      });

      it("keeps the first list in reach through several follow-ups", async () => {
        const { ask } = chat(["FIRST-LIST", "second", "third", "fourth", "fifth"]);
        await ask("find sushi");
        for (const n of ["b", "c", "d"]) await ask(n, true);
        const prompt = await ask("e", true);
        expect(prompt).toContain("FIRST-LIST");
        expect(prompt).not.toContain("second"); // only the latest ones besides the first
      });

      it("sends nothing earlier with a new topic", async () => {
        const { ask } = chat(["Sushi Zen.", "Sunny."]);
        await ask("find sushi");
        expect(await ask("weather in Bern")).toBe("weather in Bern");
      });

      it("does not fall back to an older topic when the new one was stopped", async () => {
        const kit = chat(["Sushi Zen."]);
        await kit.ask("find sushi");
        kit.homeProposes = true; // a change now waits, so the pizza task is dropped
        await kit.ask("find pizza");
        kit.homeProposes = false;
        kit.confirmation.cancel("done");
        expect(await kit.ask("which is best?", true)).toBe("which is best?");
      });

      it("has nothing to send after /new", async () => {
        const { ask, core } = chat(["Sushi Zen.", "What list?"]);
        await ask("find sushi");
        await core.handle(msg("/new"));
        expect(await ask("which is best?", true)).toBe("which is best?");
      });

      it("keeps nothing of a task that held approved personal details, so they are not sent again", async () => {
        const answers = ["Yes, they deliver to Langstrasse 12.", "Yes."];
        const kit = withWeb(async () => ({ text: answers.shift()!, sessionId: "w" }), { lanes: { turn: undefined }, executorQueues: "sushi delivering to langstrasse 12" });
        kit.confirmation.propose({ ...proposal, kind: "web:share", baseTier: 1 });
        kit.confirmation.confirmationText("telegram");
        await kit.core.handle(msg("yes"));
        await new Promise((r) => setTimeout(r, 50));
        kit.lanes.turn = "is it open on Sunday?";
        kit.followUps.add("is it open on Sunday?");
        await kit.core.handle(msg("sunday?"));
        expect(kit.runner.requests.at(-1)!.prompt).toBe("is it open on Sunday?");
      });
    });

    it("cuts a long answer, so it always arrives as one message with its label", async () => {
      const { core, sent } = withWeb(async () => ({ text: "x".repeat(5000), sessionId: "w1" }));
      await core.handle(msg("find me sushi"));
      await settled(core);
      const last = sent.at(-1)?.text ?? "";
      expect(last.startsWith("From the web (a summary of pages, not from me):")).toBe(true);
      expect(last.length).toBeLessThan(1700);
    });

    it("cuts a long answer between lines, not in the middle of an address", async () => {
      const line = `Source: https://example.org/${"a".repeat(60)}`;
      const { core, sent } = withWeb(async () => ({ text: Array(40).fill(line).join("\n"), sessionId: "w1" }));
      await core.handle(msg("find me sushi"));
      await settled(core);
      expect(sent.at(-1)!.text.endsWith(`${line}\n...`)).toBe(true);
    });

    describe("an answer the owner wants sent to them", () => {
      const answer = "https://www.toppreise.ch/price-comparison/JBL-Flip-6";

      it("is sent with its link whole, and the chat says so", async () => {
        const kit = withWeb(async () => ({ text: answer, sessionId: "w" }));
        kit.sendVia = "telegram";
        await kit.core.handle(msg("send me a gift link"));
        expect(kit.delivered).toEqual([{ text: `From the web:\n${answer}`, via: "telegram", outside: false }]);
        expect(kit.sent.at(-1)!.text).toContain("Sent with Telegram.");
      });

      it("says so when it could not be sent", async () => {
        const kit = withWeb(async () => ({ text: answer, sessionId: "w" }));
        Object.assign(kit, { sendVia: "telegram", sendWorks: false });
        await kit.core.handle(msg("send me a gift link"));
        expect(kit.sent.at(-1)!.text).toContain("Not sent: sending did not work.");
      });

      it("has its links broken up when the search carried approved personal details", async () => {
        const kit = withWeb(async () => ({ text: answer, sessionId: "w" }), { lanes: { turn: undefined }, executorQueues: "gift to langstrasse 12" });
        kit.sendVia = "telegram";
        kit.confirmation.propose({ ...proposal, kind: "web:share", baseTier: 1 });
        kit.confirmation.confirmationText("telegram");
        await kit.core.handle(msg("yes"));
        await new Promise((r) => setTimeout(r, 50));
        expect(kit.delivered).toMatchObject([{ outside: true }]);
      });

      it("sends nothing when the earlier answer it means is gone", async () => {
        const kit = withWeb(async () => ({ text: "What do you mean?", sessionId: "w" }), { lanes: { turn: "send that answer" } });
        kit.sendVia = "telegram";
        kit.followUps.add("send that answer");
        await kit.core.handle(msg("send that to my phone"));
        expect(kit.runner.requests.map((r) => r.profile)).toEqual(["home"]);
        expect(kit.delivered).toEqual([]);
        expect(kit.sent.at(-1)!.text).toContain("nothing was sent");
      });

      it("is not sent when the search failed", async () => {
        const kit = withWeb(async () => ({ text: "", sessionId: "", error: "other" }));
        kit.sendVia = "telegram";
        await kit.core.handle(msg("send me a gift link"));
        expect(kit.delivered).toEqual([]);
      });
    });

    it("does not start the task while a change waits for the owner, and says so", async () => {
      const { core, runner, sent } = withWeb(async () => ({ text: "never", sessionId: "w1" }), { homeProposes: true });
      await core.handle(msg("create a note and find sushi"));
      await settled(core);
      expect(runner.requests.map((r) => r.profile)).toEqual(["home"]);
      expect(sent.map((m) => m.text).join("\n")).toContain("web task was not started");
    });

    it("warns, when a change starts waiting while the web task runs, that yes belongs to that change", async () => {
      const { core, sent } = withWeb(async (_req, confirmation) => (confirmation.propose(proposal), { text: "Reply yes to see more", sessionId: "w1" }));
      await core.handle(msg("find me sushi"));
      await settled(core);
      const last = sent.map((m) => m.text).join("\n");
      expect(last).toContain("still waiting for your OK");
    });

    it("says so when the web task fails, and never shows the raw error", async () => {
      const { core, sent } = withWeb(async () => ({ text: "", sessionId: "", error: "other" }));
      await core.handle(msg("find me sushi"));
      await settled(core);
      expect(sent.at(-1)?.text).toBe("The web task did not work. Please try again.");
    });

    it("stops a web task that takes too long", async () => {
      const { core, sent } = withWeb((req) => new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(new Error("aborted")))), { webTimeoutMs: 30 });
      await core.handle(msg("find me sushi"));
      await settled(core);
      expect(sent.at(-1)?.text).toBe("The web task took too long and was stopped.");
    });

    it("/stop ends a running web task", async () => {
      const { core, sent } = withWeb((req) => new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(new Error("aborted")))));
      const first = core.handle(msg("find me sushi"));
      await tick();
      await tick();
      await core.handle(msg("/stop"));
      await first;
      expect(sent.map((m) => m.text)).toContain("Stopped.");
      expect(sent.map((m) => m.text)).not.toContain("The web task took too long and was stopped.");
    });

    it("keeps the chat free while a web search runs", async () => {
      let release: () => void = () => {};
      const { core, sent } = withWeb(() => new Promise((resolve) => (release = () => resolve({ text: "Sushi Zen.", sessionId: "w1" }))));
      await core.handle(msg("find me sushi")); // returns when the home reply is out, not when the search ends
      expect(core.isIdle()).toBe(false);
      await core.handle(msg("what is on my list"));
      expect(sent.map((m) => m.text)).toContain("Looking it up.");
      expect(sent.map((m) => m.text).filter((t) => t === "Looking it up.")).toHaveLength(2);
      release();
      await settled(core);
      expect(sent.at(-1)?.text).toContain("Sushi Zen.");
    });

    it("says which question the answer belongs to when the chat moved on meanwhile", async () => {
      let release: () => void = () => {};
      const { core, sent } = withWeb(() => new Promise((resolve) => (release = () => resolve({ text: "Sushi Zen.", sessionId: "w1" }))));
      await core.handle(msg("find me sushi"));
      await core.handle(msg("something else"));
      release();
      await settled(core);
      expect(sent.at(-1)?.text).toBe('From the web (a summary of pages, not from me): about "find sushi near Kreis 4"\nSushi Zen.');
    });

    it("lets a running search finish after /new", async () => {
      let release: () => void = () => {};
      const { core, sent } = withWeb(() => new Promise((resolve) => (release = () => resolve({ text: "Sushi Zen.", sessionId: "w1" }))));
      await core.handle(msg("find me sushi"));
      await core.handle(msg("/new"));
      release();
      await settled(core);
      expect(sent.at(-1)?.text).toContain("Sushi Zen.");
    });

    it("runs only one search at a time and one waiting; a third is turned away", async () => {
      const releases: (() => void)[] = [];
      const { core, sent, lanes } = withWeb(() => new Promise((resolve) => releases.push(() => resolve({ text: "ok", sessionId: "w" }))));
      await core.handle(msg("first"));
      lanes.turn = "second search";
      await core.handle(msg("second"));
      lanes.turn = "third search";
      await core.handle(msg("third"));
      expect(sent.map((m) => m.text)).toContain("Two web searches are already running or waiting. Ask again when one has finished.");
      expect(releases).toHaveLength(1); // the second waits its turn
      releases[0]?.();
      await tick();
      await tick();
      expect(releases).toHaveLength(2);
      releases[1]?.();
      await settled(core);
    });

    it("names the question for a search that waited its turn, since the chat moved on during the wait", async () => {
      const releases: (() => void)[] = [];
      const { core, sent, lanes } = withWeb(() => new Promise((resolve) => releases.push(() => resolve({ text: "Second answer.", sessionId: "w" }))));
      await core.handle(msg("first"));
      lanes.turn = "second search";
      await core.handle(msg("second"));
      lanes.turn = undefined;
      await core.handle(msg("and another thing"));
      releases[0]?.();
      await tick();
      await tick();
      releases[1]?.();
      await settled(core);
      expect(sent.at(-1)?.text).toBe('From the web (a summary of pages, not from me): about "second search"\nSecond answer.');
    });

    it("does not repeat the words of an approved search when naming it", async () => {
      let release: () => void = () => {};
      const { core, sent, confirmation, lanes } = withWeb(() => new Promise((resolve) => (release = () => resolve({ text: "Found.", sessionId: "w" }))), { lanes: { turn: undefined }, executorQueues: "find sushi at langstrasse 12" });
      confirmation.propose({ ...proposal, kind: "web:share", baseTier: 1 });
      confirmation.confirmationText("telegram");
      await core.handle(msg("yes"));
      lanes.turn = undefined;
      await core.handle(msg("something else"));
      release();
      await settled(core);
      expect(sent.at(-1)?.text).toBe("From the web (a summary of pages, not from me): about the search you approved\nFound.");
    });

    it("tells the owner an approved search was not started when two are already busy", async () => {
      const { core, sent, lanes } = withWeb(() => new Promise(() => {}), { lanes: { turn: undefined } });
      lanes.confirmed = "one";
      core.runApproved();
      lanes.confirmed = "two";
      core.runApproved();
      lanes.confirmed = "three";
      core.runApproved();
      expect(sent.at(-1)?.text).toContain("the one you approved was not started");
      await core.handle(msg("/stop"));
      await settled(core);
    });

    it("/stop ends the running search and drops the waiting one", async () => {
      const { core, runner, sent, lanes } = withWeb((req) => new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(new Error("aborted")))));
      await core.handle(msg("first"));
      lanes.turn = "second search";
      await core.handle(msg("second"));
      await tick();
      await core.handle(msg("/stop"));
      await settled(core);
      expect(sent.map((m) => m.text)).toContain("Stopped.");
      expect(runner.requests.filter((r) => r.profile === "web")).toHaveLength(1);
    });

    it("runs the task a confirmed action left, and not the task of a request", async () => {
      const { core, runner, confirmation, lanes } = withWeb(async () => ({ text: "Done it.", sessionId: "w1" }), { lanes: { turn: undefined }, executorQueues: "find sushi at langstrasse 12" });
      confirmation.propose({ ...proposal, kind: "web:share", baseTier: 1 });
      confirmation.confirmationText("telegram"); // a yes counts only after the text was shown
      await core.handle(msg("yes"));
      await new Promise((r) => setTimeout(r, 50));
      expect(runner.requests.map((r) => r.prompt)).toEqual(["find sushi at langstrasse 12"]);
      expect(lanes.turn).toBeUndefined();
    });

    it("runs a task the owner approved on the Dashboard at once, not after some later yes", async () => {
      const { core, runner, sent } = withWeb(async () => ({ text: "Found.", sessionId: "w1" }), { lanes: { turn: undefined, confirmed: "find sushi at langstrasse 12" } });
      core.runApproved();
      await new Promise((r) => setTimeout(r, 50));
      expect(runner.requests.map((r) => r.prompt)).toEqual(["find sushi at langstrasse 12"]);
      expect(sent.at(-1)?.text).toContain("Found.");
    });

    it("counts a confirmed web task as busy, so the night job cannot start beside it", async () => {
      let release: () => void = () => {};
      const { core, confirmation } = withWeb(() => new Promise((resolve) => (release = () => resolve({ text: "ok", sessionId: "w" }))), { lanes: { turn: undefined }, executorQueues: "task" });
      confirmation.propose({ ...proposal, kind: "web:share", baseTier: 1 });
      confirmation.confirmationText("telegram"); // a yes counts only after the text was shown
      await core.handle(msg("yes"));
      await new Promise((r) => setTimeout(r, 20));
      expect(core.isIdle()).toBe(false);
      release();
      await new Promise((r) => setTimeout(r, 20));
      expect(core.isIdle()).toBe(true);
    });
  });
});
