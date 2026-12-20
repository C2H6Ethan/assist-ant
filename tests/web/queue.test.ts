import { describe, expect, it } from "vitest";
import { createWebTaskQueue } from "../../src/web/queue.ts";

const at = (y: number, m: number, d: number) => new Date(y, m, d, 12).getTime();

describe("web task queue", () => {
  it("holds one instruction until the core takes it", () => {
    const queue = createWebTaskQueue({ dailyCap: 5 });
    expect(queue.take()).toBeUndefined();
    expect(queue.add({ instruction: "find sushi", followUp: false })).toEqual({ ok: true });
    expect(queue.take()).toEqual({ instruction: "find sushi", followUp: false });
    expect(queue.take()).toBeUndefined();
  });

  it("refuses a second task while one waits", () => {
    const queue = createWebTaskQueue({ dailyCap: 5 });
    queue.add({ instruction: "one", followUp: false });
    expect(queue.add({ instruction: "two", followUp: false }).ok).toBe(false);
  });

  it("counts tasks per local day and starts again tomorrow", () => {
    let now = at(2026, 11, 19);
    const queue = createWebTaskQueue({ dailyCap: 2, now: () => now });
    for (const text of ["a", "b"]) {
      expect(queue.add({ instruction: text, followUp: false }).ok).toBe(true);
      queue.take();
    }
    expect(queue.add({ instruction: "c", followUp: false })).toEqual({ ok: false, error: "The limit for web tasks today is used up. It starts again tomorrow." });
    now = at(2026, 11, 20);
    expect(queue.add({ instruction: "c", followUp: false }).ok).toBe(true);
  });

  it("does not count a task that was refused", () => {
    const queue = createWebTaskQueue({ dailyCap: 1 });
    queue.add({ instruction: "one", followUp: false });
    queue.add({ instruction: "two", followUp: false }); // refused: one waits
    queue.take();
    expect(queue.add({ instruction: "three", followUp: false }).ok).toBe(false); // the first one used the cap
  });

  it("keeps the tasks of a request and of a confirmed action apart, under one daily cap", () => {
    const queue = createWebTaskQueue({ dailyCap: 2 });
    expect(queue.add({ instruction: "from the agent", followUp: false }, "turn").ok).toBe(true);
    expect(queue.add({ instruction: "from a confirmed action", followUp: false }, "confirmed").ok).toBe(true);
    expect(queue.take("confirmed")).toEqual({ instruction: "from a confirmed action", followUp: false });
    expect(queue.take("turn")).toEqual({ instruction: "from the agent", followUp: false });
    expect(queue.add({ instruction: "third", followUp: false }).ok).toBe(false); // the cap counts both
  });
});

