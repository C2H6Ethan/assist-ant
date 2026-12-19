import { describe, expect, it } from "vitest";
import { createWebTaskQueue } from "../../src/web/queue.ts";

const at = (y: number, m: number, d: number) => new Date(y, m, d, 12).getTime();

describe("web task queue", () => {
  it("holds one instruction until the core takes it", () => {
    const queue = createWebTaskQueue({ dailyCap: 5 });
    expect(queue.take()).toBeUndefined();
    expect(queue.add("find sushi")).toEqual({ ok: true });
    expect(queue.take()).toBe("find sushi");
    expect(queue.take()).toBeUndefined();
  });

  it("refuses a second task while one waits", () => {
    const queue = createWebTaskQueue({ dailyCap: 5 });
    queue.add("one");
    expect(queue.add("two").ok).toBe(false);
  });

  it("counts tasks per local day and starts again tomorrow", () => {
    let now = at(2026, 11, 19);
    const queue = createWebTaskQueue({ dailyCap: 2, now: () => now });
    for (const text of ["a", "b"]) {
      expect(queue.add(text).ok).toBe(true);
      queue.take();
    }
    expect(queue.add("c")).toEqual({ ok: false, error: "The limit for web tasks today is used up. It starts again tomorrow." });
    now = at(2026, 11, 20);
    expect(queue.add("c").ok).toBe(true);
  });

  it("does not count a task that was refused", () => {
    const queue = createWebTaskQueue({ dailyCap: 1 });
    queue.add("one");
    queue.add("two"); // refused: one waits
    queue.take();
    expect(queue.add("three").ok).toBe(false); // the first one used the cap
  });

  it("keeps the tasks of a request and of a confirmed action apart, under one daily cap", () => {
    const queue = createWebTaskQueue({ dailyCap: 2 });
    expect(queue.add("from the agent", "turn").ok).toBe(true);
    expect(queue.add("from a confirmed action", "confirmed").ok).toBe(true);
    expect(queue.take("confirmed")).toBe("from a confirmed action");
    expect(queue.take("turn")).toBe("from the agent");
    expect(queue.add("third").ok).toBe(false); // the cap counts both
  });
});

