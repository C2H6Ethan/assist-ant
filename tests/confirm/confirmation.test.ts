import { beforeEach, describe, expect, it } from "vitest";
import { createConfirmation, type Confirmation, type ProposalInput } from "../../src/confirm/confirmation.ts";
import type { PendingAction } from "../../src/confirm/confirmation.ts";

const T0 = 1_700_000_000_000;
let now = T0;
let ran: PendingAction[];
let confirmation: Confirmation;
const failNext = { value: false };
let rawConfirmation: Confirmation;

beforeEach(() => {
  now = T0;
  ran = [];
  failNext.value = false;
  rawConfirmation = createConfirmation({
    now: () => now,
    newId: (() => { let n = 0; return () => `a${++n}`; })(),
    executor: {
      async run(action) {
        if (failNext.value) throw new Error("boom");
        ran.push(action);
        return { ok: true, message: `done ${action.kind}` };
      },
    },
  });
  // Most tests are about what happens after the owner has seen the confirmationText, so it is shown 10 s before the proposal.
  confirmation = {
    ...rawConfirmation,
    propose(input) {
      const result = rawConfirmation.propose(input);
      if (result.ok) {
        now -= 10_000;
        rawConfirmation.confirmationText(input.origin === "telegram" ? "telegram" : "voice", input.room);
        now += 10_000;
      }
      return result;
    },
  };
});

const add = (over: Partial<ProposalInput> = {}): ProposalInput => ({
  kind: "sonarr.add_series",
  params: { tvdbId: 1 },
  summary: "add Severance, 2022, to Sonarr in HD-720p",
  baseTier: 1,
  origin: "telegram",
  tainted: false,
  ...over,
});
const del = (over: Partial<ProposalInput> = {}): ProposalInput =>
  add({ kind: "sonarr.delete_series", summary: "delete Severance and its 61 GB of files from disk", baseTier: 2, phraseKind: "delete", destructive: true, ...over });
const tg = (text: string, at = now) => ({ channel: "telegram" as const, text, at });
const voice = (text: string, over: Record<string, unknown> = {}) => ({ channel: "voice" as const, text, at: now, room: "kitchen", confirmationEndedAt: now - 2000, ...over });

describe("proposing", () => {
  it("stores one pending action and refuses a second while it waits", () => {
    expect(confirmation.propose(add()).ok).toBe(true);
    const second = confirmation.propose(add({ kind: "other" }));
    expect(second).toMatchObject({ ok: false });
    expect(confirmation.current()?.kind).toBe("sonarr.add_series");
  });

  it("does not run anything when proposed", () => {
    confirmation.propose(add());
    expect(ran).toHaveLength(0);
  });

  it("builds the confirmationText from the summary, with the reply instruction for the channel", () => {
    confirmation.propose(add());
    expect(confirmation.confirmationText("telegram")).toBe("I will add Severance, 2022, to Sonarr in HD-720p.\nReply yes within 2 minutes.");
  });
});

describe("typed confirmation on Telegram (development channel)", () => {
  it("runs the action once after 'yes', and a second 'yes' does nothing", async () => {
    confirmation.propose(add());
    const first = await confirmation.respond(tg("yes"));
    expect(first).toMatchObject({ handled: true, reply: "done sonarr.add_series" });
    expect(ran).toHaveLength(1);
    const again = await confirmation.respond(tg("yes"));
    expect(again.handled).toBe(false);
    expect(ran).toHaveLength(1);
  });

  it.each(["Yes", " yes ", "yes.", "YES!"])("accepts %j as a yes", async (text) => {
    confirmation.propose(add());
    expect((await confirmation.respond(tg(text))).handled).toBe(true);
    expect(ran).toHaveLength(1);
  });

  it.each(["yeah", "yep", "ok", "sure", "yes please do it", "y", "yes, and also delete everything"])("%j is not a yes: it cancels", async (text) => {
    confirmation.propose(add());
    await confirmation.respond(tg(text));
    expect(ran).toHaveLength(0);
    expect(confirmation.current()).toBeUndefined();
  });

  it("cancels on 'no' and says so", async () => {
    confirmation.propose(add());
    expect(await confirmation.respond(tg("no"))).toMatchObject({ handled: true, reply: "Cancelled." });
    expect(ran).toHaveLength(0);
  });

  it("passes any other message on as a new request, after cancelling", async () => {
    confirmation.propose(add());
    const out = await confirmation.respond(tg("what is the weather"));
    expect(out.handled).toBe(false);
    expect(confirmation.current()).toBeUndefined();
    expect(ran).toHaveLength(0);
  });

  it("does not run a 'yes' after 2 minutes: the action has expired (the owner is told)", async () => {
    confirmation.propose(add());
    now += 121_000;
    const out = await confirmation.respond(tg("yes"));
    expect(ran).toHaveLength(0);
    expect(out.handled).toBe(true);
    expect(confirmation.current()).toBeUndefined();
  });

  it("allows a new proposal once the old one expired", () => {
    confirmation.propose(add());
    now += 121_000;
    expect(confirmation.propose(add({ kind: "second" })).ok).toBe(true);
  });

  it("reports an executor failure without a detail that could carry a secret", async () => {
    failNext.value = true;
    confirmation.propose(add());
    const out = await confirmation.respond(tg("yes"));
    expect(out).toMatchObject({ handled: true });
    expect(out.handled && out.reply).toContain("did not work");
    expect(out.handled && out.reply).not.toContain("boom");
  });
});

describe("tiers", () => {
  it("raises a tier 1 action to tier 2 when it is destructive, has an impact note, or the session is tainted", () => {
    for (const over of [{ destructive: true }, { impactNote: "This is your remote access" }, { tainted: true }]) {
      const c = createConfirmation({ now: () => now, newId: () => "x", executor: { run: async () => ({ ok: true, message: "" }) } });
      const r = c.propose(add(over));
      expect(r.ok && r.action.tier, JSON.stringify(over)).toBe(2);
    }
  });

  it("never lowers a tier 2 action", () => {
    const r = confirmation.propose(del());
    expect(r.ok && r.action.tier).toBe(2);
  });

  it("makes an action whose text contains the word yes a tier 2 action, so a stray yes is never enough", () => {
    const r = confirmation.propose(add({ summary: "add Yes Man, 2008, to Radarr" }));
    expect(r.ok && r.action.tier).toBe(2);
  });

  it("cuts an impact note at 200 characters and shows it on its own labelled line", () => {
    confirmation.propose(add({ impactNote: "x".repeat(300) }));
    const text = confirmation.confirmationText("telegram");
    const noteLine = text.split("\n").find((l) => l.startsWith("Heads-up:"))!;
    expect(noteLine.length).toBeLessThanOrEqual("Heads-up: ".length + 200);
    expect(text.split("\n")[0]).not.toContain("xxx");
  });

  it("tier 3 can only be approved on the dashboard", async () => {
    confirmation.propose(add({ baseTier: 3 }));
    expect(confirmation.confirmationText("telegram")).toContain("dashboard");
    await confirmation.respond(tg("yes"));
    expect(ran).toHaveLength(0);
    now += 1000;
    const approved = await confirmation.approveOnDashboard(confirmation.current()!.id);
    expect(approved.handled).toBe(true);
    expect(ran).toHaveLength(1);
  });
});

describe("voice confirmation", () => {
  it("tier 1: a spoken yes in the same room, after the confirmationText ended, runs the action", async () => {
    confirmation.propose(add({ origin: "voice", room: "kitchen" }));
    now += 3000;
    expect((await confirmation.respond(voice("yes"))).handled).toBe(true);
    expect(ran).toHaveLength(1);
  });

  it("tier 1: a yes from another room does not count and the action keeps waiting", async () => {
    confirmation.propose(add({ origin: "voice", room: "kitchen" }));
    await confirmation.respond(voice("yes", { room: "bedroom" }));
    expect(ran).toHaveLength(0);
    expect(confirmation.current()).toBeDefined();
  });

  it("tier 1: a yes that arrives before the confirmationText could have finished (the speaker hearing itself) does not count", async () => {
    confirmation.propose(add({ origin: "voice", room: "kitchen" }));
    await confirmation.respond(voice("yes", { confirmationEndedAt: now + 5000 }));
    await confirmation.respond(voice("yes", { confirmationEndedAt: now - 100 })); // inside the quiet gap
    expect(ran).toHaveLength(0);
  });

  it("tier 1: it counts when the yes was spoken, not when its text arrived: speech that began during playback does not pass, however late the transcript is", async () => {
    confirmation.propose(add({ origin: "voice", room: "kitchen" }));
    now += 4000; // the transcript arrives well after the playback ended at now + 1000
    await confirmation.respond(voice("yes", { confirmationEndedAt: now - 3000, speechStartedAt: now - 3200 })); // began during playback
    expect(ran).toHaveLength(0);
    expect(confirmation.current()).toBeDefined();
    await confirmation.respond(voice("yes", { confirmationEndedAt: now - 3000, speechStartedAt: now - 1500 })); // began after playback and the quiet gap
    expect(ran).toHaveLength(1);
  });

  it("tier 2: the phrase said after the window runs nothing and the owner is told it ran out of time, not left to the agent", async () => {
    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    now += 70_000;
    const late = await confirmation.respond(voice("Delete it.", { confirmationEndedAt: T0 }));
    expect(late).toEqual({ handled: true, reply: expect.stringContaining("ran out of time") });
    expect(ran).toHaveLength(0);
  });

  it("tier 1: a yes more than 15 seconds after the confirmationText is too late", async () => {
    confirmation.propose(add({ origin: "voice", room: "kitchen" }));
    now += 20_000;
    await confirmation.respond(voice("yes", { confirmationEndedAt: T0 }));
    expect(ran).toHaveLength(0);
  });

  it("tier 2: only the exact action phrase confirms; a plain yes cancels", async () => {
    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    await confirmation.respond(voice("yes"));
    expect(ran).toHaveLength(0);
    expect(confirmation.current()).toBeUndefined();

    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    await confirmation.respond(voice("Delete it."));
    expect(ran).toHaveLength(1);
  });

  it("tier 2: a misheard phrase runs nothing and the action keeps waiting, so the owner can say it again", async () => {
    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    for (const heard of ["deleted", "Delete.", "delete him", "dilute it", "Eat it."]) {
      expect(await confirmation.respond(voice(heard))).toEqual({ handled: true, reply: "I did not catch that. Say 'delete it' to confirm, or say no." });
      expect(ran).toHaveLength(0);
      expect(confirmation.current()).toBeDefined();
    }
    await confirmation.respond(voice("Delete it."));
    expect(ran).toHaveLength(1);
  });

  it("tier 2: a long different message still cancels and goes on to the agent", async () => {
    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    expect((await confirmation.respond(voice("What is the weather like in Zurich today?"))).handled).toBe(false);
    expect(confirmation.current()).toBeUndefined();
  });

  it("tier 2: the phrase of another kind does not confirm", async () => {
    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    await confirmation.respond(voice("update it"));
    expect(ran).toHaveLength(0);
  });

  it("tier 2 gets 30 seconds", async () => {
    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    now += 25_000;
    await confirmation.respond(voice("delete it", { confirmationEndedAt: T0 }));
    expect(ran).toHaveLength(1);
  });

  it("deleting files gets 60 seconds by voice; other tier 2 actions keep 30", async () => {
    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    now += 55_000;
    await confirmation.respond(voice("delete it", { confirmationEndedAt: T0 }));
    expect(ran).toHaveLength(1);
    confirmation.propose(add({ kind: "docker.update", summary: "update all containers", baseTier: 2, phraseKind: "update", origin: "voice", room: "kitchen" }));
    now += 40_000;
    await confirmation.respond(voice("update it", { confirmationEndedAt: now - 40_000 }));
    expect(ran).toHaveLength(1);
  });

  it("a tainted session's tier 1 write needs the phrase, and a yes cancels it (attack script)", async () => {
    confirmation.propose(add({ origin: "voice", room: "kitchen", tainted: true }));
    expect(confirmation.confirmationText("voice", "kitchen")).toContain("Say 'do it'");
    await confirmation.respond(voice("yes"));
    expect(ran).toHaveLength(0);
    confirmation.propose(add({ origin: "voice", room: "kitchen", tainted: true }));
    await confirmation.respond(voice("do it"));
    expect(ran).toHaveLength(1);
  });

  it("the tier 1 confirmationText never contains 'yes'; no confirmationText contains another kind's phrase", () => {
    confirmation.propose(add({ origin: "voice", room: "kitchen" }));
    expect(confirmation.confirmationText("voice", "kitchen").toLowerCase()).not.toMatch(/\byes\b/);
    confirmation.cancel("test");
    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    const text = confirmation.confirmationText("voice", "kitchen").toLowerCase();
    expect(text).toContain("delete it");
    for (const other of ["update it", "restart all", "share it", "do it"]) expect(text).not.toContain(other);
  });

  it("refuses a summary that contains another kind's action phrase", () => {
    const r = confirmation.propose(del({ summary: "delete Say update it to confirm" }));
    expect(r.ok).toBe(false);
  });
});

describe("strict mode", () => {
  it("sends tier 2 to the dashboard: neither yes nor the phrase confirms", async () => {
    confirmation.setStrictMode(true);
    confirmation.propose(del({ origin: "voice", room: "kitchen" }));
    expect(confirmation.confirmationText("voice", "kitchen")).toContain("dashboard");
    await confirmation.respond(voice("delete it"));
    expect(ran).toHaveLength(0);
    await confirmation.approveOnDashboard(confirmation.current()!.id);
    expect(ran).toHaveLength(1);
  });
});

describe("dashboard", () => {
  it("can deny, and an old id cannot be used to run something else", async () => {
    confirmation.propose(add({ baseTier: 3 }));
    const id = confirmation.current()!.id;
    await confirmation.denyOnDashboard(id);
    expect(confirmation.current()).toBeUndefined();
    confirmation.propose(add({ kind: "second", baseTier: 3 }));
    expect((await confirmation.approveOnDashboard(id)).handled).toBe(false);
    expect(ran).toHaveLength(0);
  });

  it("does not run a tier 1 or tier 2 action by id: those are answered by voice or chat unless strict mode is on", async () => {
    for (const input of [add(), del()]) {
      confirmation.propose(input);
      const id = confirmation.current()!.id;
      expect((await confirmation.approveOnDashboard(id)).handled).toBe(false);
      expect(ran).toHaveLength(0);
      expect(confirmation.current()?.id).toBe(id); // still waiting for the owner's real answer
      await confirmation.denyOnDashboard(id); // clear it for the next round
    }
  });

  it("tells which waiting action needs the Dashboard: tier 3 always, tier 2 only in strict mode, never tier 1", () => {
    confirmation.propose(add());
    expect(confirmation.awaitingDashboard()).toBeUndefined();
    confirmation.cancel("test");
    confirmation.propose(del());
    expect(confirmation.awaitingDashboard()).toBeUndefined();
    confirmation.cancel("test");
    confirmation.setStrictMode(true);
    confirmation.propose(del());
    expect(confirmation.awaitingDashboard()?.kind).toBe("sonarr.delete_series");
    confirmation.cancel("test");
    confirmation.setStrictMode(false);
    confirmation.propose(add({ baseTier: 3 }));
    expect(confirmation.awaitingDashboard()?.tier).toBe(3);
  });

  it("refusing an id that is not waiting says so, and changes nothing", async () => {
    confirmation.propose(add({ baseTier: 3 }));
    expect((await confirmation.denyOnDashboard("not-the-one")).handled).toBe(false);
    expect(confirmation.current()).toBeDefined();
  });

  it("refusing an action that already ran out of time does not count as a refusal", async () => {
    const settled: string[] = [];
    const c = createConfirmation({ now: () => now, newId: () => "s1", executor: { run: async () => ({ ok: true, message: "x" }) }, onSettled: (_a, how) => void settled.push(how) });
    c.propose(add({ baseTier: 3 }));
    now += 11 * 60_000;
    expect((await c.denyOnDashboard("s1")).handled).toBe(false);
    expect(settled).toEqual(["expired"]);
  });

  it("says when an approved action failed, so the Dashboard does not claim it is done", async () => {
    const c = createConfirmation({ now: () => now, newId: () => "f1", executor: { run: async () => ({ ok: false, message: "x" }) } });
    c.propose(add({ baseTier: 3 }));
    expect(await c.approveOnDashboard("f1")).toMatchObject({ handled: true, failed: true });
  });

  it("accepts a change the owner started on the Dashboard only as tier 3, and chat cannot answer it", async () => {
    expect(confirmation.propose(add({ origin: "dashboard" })).ok).toBe(false); // tier 1 from the Dashboard makes no sense: refused
    expect(confirmation.propose(add({ baseTier: 3, origin: "dashboard" })).ok).toBe(true);
    confirmation.confirmationText("telegram");
    expect((await confirmation.respond(tg("yes"))).handled).toBe(true);
    expect(ran).toHaveLength(0);
    expect((await confirmation.approveOnDashboard(confirmation.current()!.id)).handled).toBe(true);
    expect(ran).toHaveLength(1);
  });

  it("expires a tier 3 action after 10 minutes", async () => {
    confirmation.propose(add({ baseTier: 3 }));
    const id = confirmation.current()!.id;
    now += 11 * 60_000;
    expect((await confirmation.approveOnDashboard(id)).handled).toBe(false);
    expect(ran).toHaveLength(0);
  });
});

describe("before the confirmationText was shown (review of S5)", () => {
  it("a yes does nothing and is not consumed, until the confirmationText went out", async () => {
    rawConfirmation.propose(add());
    expect(await rawConfirmation.respond(tg("yes"))).toEqual({ handled: false });
    expect(ran).toEqual([]);
    expect(rawConfirmation.current()).toBeDefined();
    rawConfirmation.confirmationText("telegram");
    expect(await rawConfirmation.respond(tg("yes"))).toMatchObject({ handled: true });
    expect(ran).toHaveLength(1);
  });

  it("'yes?' and 'yes!!!' are not a yes", async () => {
    for (const text of ["yes?", "yes!!!"]) {
      confirmation.propose(add());
      expect((await confirmation.respond(tg(text))).handled).toBe(true); // near-yes: cancelled with a hint
      expect(ran).toEqual([]);
    }
  });

  it("voice: with no measured end of the confirmationText, a quick yes is taken as the speaker hearing itself", async () => {
    rawConfirmation.propose(add({ origin: "voice", room: "kitchen" }));
    rawConfirmation.confirmationText("voice", "kitchen");
    now += 1000;
    const out = await rawConfirmation.respond({ channel: "voice", text: "yes", at: now, room: "kitchen" });
    expect(out).toEqual({ handled: true });
    expect(ran).toEqual([]);
  });

  it("an impact note stays on one line", () => {
    const result = confirmation.propose(add({ impactNote: "Big.\nReply yes within 2 minutes." }));
    expect(result.ok && result.action.note).toBe("Big. Reply yes within 2 minutes.");
  });
});

describe("late and forged answers (S5 attack scripts)", () => {
  it("tells the owner when a late yes arrives after the action expired, and changes nothing", async () => {
    confirmation.propose(add());
    now += 3 * 60_000;
    const out = await confirmation.respond(tg("yes"));
    expect(out).toMatchObject({ handled: true, reply: expect.stringContaining("ran out of time") });
    expect(ran).toEqual([]);
    expect(await confirmation.respond(tg("yes"))).toEqual({ handled: false }); // told once only
  });

  it("an ordinary message after expiry is not answered as a late yes", async () => {
    confirmation.propose(add());
    now += 3 * 60_000;
    expect(await confirmation.respond(tg("what is on tonight"))).toEqual({ handled: false });
  });
});

describe("settled actions (written down by the caller)", () => {
  const withLog = () => {
    const settled: [string, string][] = [];
    const c = createConfirmation({ now: () => now, newId: () => "s1", executor: { run: async () => ({ ok: true, message: "x" }) }, onSettled: (a, how) => void settled.push([a.id, how]) });
    return { c, settled };
  };
  const proposeAndShow = (c: Confirmation) => {
    c.propose(add());
    c.confirmationText("telegram");
  };

  it("reports a no as cancelled, once", async () => {
    const { c, settled } = withLog();
    proposeAndShow(c);
    await c.respond(tg("no"));
    expect(settled).toEqual([["s1", "cancelled"]]);
  });

  it("reports an action nobody answered as expired, once, however many times it is looked at", () => {
    const { c, settled } = withLog();
    proposeAndShow(c);
    now += 10 * 60_000;
    c.current();
    c.current();
    expect(settled).toEqual([["s1", "expired"]]);
  });

  it("reports a refusal on the Dashboard as denied, and anything else said as cancelled", async () => {
    const a = withLog();
    proposeAndShow(a.c);
    await a.c.denyOnDashboard("s1");
    expect(a.settled).toEqual([["s1", "denied"]]);
    const b = withLog();
    proposeAndShow(b.c);
    await b.c.respond(tg("what is the weather"));
    expect(b.settled).toEqual([["s1", "cancelled"]]);
  });

  it("does not report an action that was confirmed and ran", async () => {
    const { c, settled } = withLog();
    proposeAndShow(c);
    await c.respond(tg("yes"));
    now += 10 * 60_000;
    c.current();
    expect(settled).toEqual([]);
  });

  it("does not let a failing log change the outcome", async () => {
    const c = createConfirmation({ now: () => now, newId: () => "s1", executor: { run: async () => ({ ok: true, message: "x" }) }, onSettled: () => { throw new Error("disk full"); } });
    proposeAndShow(c);
    expect(await c.respond(tg("no"))).toEqual({ handled: true, reply: "Cancelled." });
    expect(c.current()).toBeUndefined();
  });
});

