import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createWebTools } from "../../src/agent/web-tools.ts";
import { createSession } from "../../src/agent/tools.ts";
import { createAuditLog } from "../../src/audit/log.ts";
import type { ProposalInput } from "../../src/confirm/proposer.ts";
import { createFactStore } from "../../src/memory/facts.ts";
import { createWebTaskQueue } from "../../src/web/queue.ts";
import { createWebExecutor } from "../../src/executor/web-executor.ts";

function rig(over: { enabled?: boolean; tainted?: boolean; waiting?: boolean; ways?: string[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "web-"));
  const facts = createFactStore(join(dir, "facts.md"));
  facts.save({ key: "home_address", text: "Langstrasse 12 in Zurich", label: "sensitive" });
  facts.save({ key: "child_school", text: "Daughter Mia goes to Schulhaus Kornhaus.", label: "sensitive" });
  facts.save({ key: "delivery_area", text: "Kreis 4", label: "shareable" });
  const session = createSession();
  session.tainted = over.tainted ?? false;
  const queue = createWebTaskQueue({ dailyCap: 5 });
  const proposals: ProposalInput[] = [];
  const [start] = createWebTools({
    queue,
    facts,
    session,
    audit: createAuditLog(join(dir, "audit.jsonl")),
    proposer: { propose: (input) => (proposals.push(input), { ok: true, action: {} as never }) },
    origin: () => ({ origin: "telegram" }),
    enabled: () => over.enabled ?? true,
    waiting: () => over.waiting ?? false,
    ways: { list: () => (over.ways ?? ["telegram"]).map((id) => ({ id, name: id })), usual: () => undefined },
  });
  return { start: start!, queue, proposals, session };
}

describe("start_web_task", () => {
  it("queues a plain instruction for the core, with no confirmation", async () => {
    const { start, queue, proposals } = rig();
    const out = await start.handler({ instruction: "Find sushi places that deliver to Kreis 4 and list their menu prices" });
    expect(out.isError).toBe(false);
    expect(queue.take()).toEqual({ instruction: "Find sushi places that deliver to Kreis 4 and list their menu prices", followUp: false });
    expect(proposals).toHaveLength(0);
  });

  it("marks a follow-up, also through the question about personal details", async () => {
    const plain = rig();
    await plain.start.handler({ instruction: "Which of those is best?", followUp: true });
    expect(plain.queue.take()).toEqual({ instruction: "Which of those is best?", followUp: true });

    const asking = rig();
    await asking.start.handler({ instruction: "Does it deliver to Langstrasse 12?", followUp: true });
    expect(asking.proposals[0]?.params).toEqual({ instruction: "Does it deliver to Langstrasse 12?", followUp: true });
    await createWebExecutor(asking.queue).run({ kind: "web:share", params: asking.proposals[0]!.params } as never);
    expect(asking.queue.take("confirmed")).toEqual({ instruction: "Does it deliver to Langstrasse 12?", followUp: true });
  });

  it("notes where to send the answer, also through the question about personal details", async () => {
    const plain = rig();
    await plain.start.handler({ instruction: "Find a gift, give only the link", send: true });
    expect(plain.queue.take()).toMatchObject({ sendVia: "telegram" });

    const asking = rig({ ways: ["telegram", "discord"] });
    await asking.start.handler({ instruction: "Does it deliver to Langstrasse 12?", send: true, via: "discord" });
    await createWebExecutor(asking.queue).run({ kind: "web:share", params: asking.proposals[0]!.params } as never);
    expect(asking.queue.take("confirmed")).toMatchObject({ sendVia: "discord" });
  });

  it("starts nothing when it is not clear where to send the answer", async () => {
    for (const ways of [[], ["telegram", "discord"]]) {
      const { start, queue } = rig({ ways });
      const out = await start.handler({ instruction: "Find a gift", send: true });
      expect(out.isError).toBe(true);
      expect(queue.take()).toBeUndefined();
    }
  });

  it("asks at tier 2 before a saved sensitive fact goes into the instruction, and queues nothing yet", async () => {
    const { start, queue, proposals } = rig();
    const out = await start.handler({ instruction: "Which sushi place delivers to langstrasse 12 in zurich?" });
    expect(out.isError).toBe(false);
    expect(queue.take()).toBeUndefined();
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ kind: "web:share", baseTier: 2, phraseKind: "share", params: { instruction: "Which sushi place delivers to langstrasse 12 in zurich?", followUp: false } });
    expect(proposals[0]?.summary).toContain("langstrasse 12 in zurich");
  });

  it("also asks when only part of a saved address is used, such as the street with its number", async () => {
    const { start, proposals } = rig();
    await start.handler({ instruction: "Which sushi place delivers to Langstrasse, 12?" });
    expect(proposals).toHaveLength(1);
  });

  it("does not ask for a city or a street name on its own, which carry no house number", async () => {
    const { start, queue, proposals } = rig();
    await start.handler({ instruction: "Find sushi in Zurich, near Langstrasse" });
    expect(proposals).toHaveLength(0);
    expect(queue.take()).toBeDefined();
  });

  it("asks when two long words of a saved fact appear together, such as a school name", async () => {
    const { start, proposals } = rig();
    await start.handler({ instruction: "Find after-school clubs near Schulhaus Kornhaus" });
    expect(proposals).toHaveLength(1);
  });

  it("matches without regard to accents, capitals or punctuation", async () => {
    const { start, proposals } = rig();
    await start.handler({ instruction: "restaurants near LÅNGSTRASSE-12 please".replace("Å", "A") });
    expect(proposals).toHaveLength(1);
  });

  it("does not ask for a date or a time", async () => {
    const { start, queue, proposals } = rig();
    await start.handler({ instruction: "Is there a table for two on 2026-12-19 at 18:00 at a sushi place in Kreis 4?" });
    expect(proposals).toHaveLength(0);
    expect(queue.take()).toBeDefined();
  });

  it("refuses while a change is waiting for the owner", async () => {
    const r = rig({ waiting: true });
    expect((await r.start.handler({ instruction: "find sushi" })).isError).toBe(true);
    expect(r.queue.take()).toBeUndefined();
  });

  it("also asks when the instruction holds personal data such as an e-mail or phone number", async () => {
    const { start, proposals } = rig();
    await start.handler({ instruction: "Book a table and use me@example.com as the contact" });
    expect(proposals[0]).toMatchObject({ kind: "web:share", baseTier: 2 });
  });

  it("refuses when web tasks are off, the session read outside text, or the text is empty, long or a key", async () => {
    expect((await rig({ enabled: false }).start.handler({ instruction: "x" })).isError).toBe(true);
    expect((await rig({ tainted: true }).start.handler({ instruction: "find sushi" })).isError).toBe(true);
    const r = rig();
    expect((await r.start.handler({ instruction: "   " })).isError).toBe(true);
    expect((await r.start.handler({ instruction: "a".repeat(1001) })).isError).toBe(true);
    expect((await r.start.handler({ instruction: "use the key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789" })).isError).toBe(true);
    expect(r.queue.take()).toBeUndefined();
  });

  it("refuses a sensitive instruction that is too long to read out", async () => {
    const { start, proposals } = rig();
    const out = await start.handler({ instruction: `langstrasse 12 in zurich ${"x".repeat(400)}` });
    expect(out.isError).toBe(true);
    expect(proposals).toHaveLength(0);
  });

  it("tells the model the daily limit when it is reached", async () => {
    const { start, queue } = rig();
    for (let i = 0; i < 5; i++) {
      await start.handler({ instruction: `task ${i}` });
      queue.take();
    }
    const out = await start.handler({ instruction: "one more" });
    expect(out).toMatchObject({ isError: true });
    expect(out.text).toContain("limit");
  });
});

describe("web executor", () => {
  it("starts the task after the owner shared it", async () => {
    const queue = createWebTaskQueue({ dailyCap: 5 });
    const result = await createWebExecutor(queue).run({ kind: "web:share", params: { instruction: "find sushi at langstrasse 12" } } as never);
    expect(result.ok).toBe(true);
    expect(queue.take("confirmed")).toEqual({ instruction: "find sushi at langstrasse 12", followUp: false });
    expect(queue.take("turn")).toBeUndefined();
  });

  it("refuses odd params", async () => {
    const queue = createWebTaskQueue({ dailyCap: 5 });
    expect((await createWebExecutor(queue).run({ kind: "web:share", params: { instruction: 5 } } as never)).ok).toBe(false);
    expect((await createWebExecutor(queue).run({ kind: "web:other", params: {} } as never)).ok).toBe(false);
  });
});
