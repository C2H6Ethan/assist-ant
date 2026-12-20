import { describe, expect, it } from "vitest";
import { createWebTaskQueue } from "../../src/web/queue.ts";

describe("web task queue", () => {
  it("holds one instruction until the core takes it", () => {
    const queue = createWebTaskQueue();
    expect(queue.take()).toBeUndefined();
    expect(queue.add({ instruction: "find sushi", followUp: false })).toEqual({ ok: true });
    expect(queue.take()).toEqual({ instruction: "find sushi", followUp: false });
    expect(queue.take()).toBeUndefined();
  });

  it("refuses a second task while one waits", () => {
    const queue = createWebTaskQueue();
    queue.add({ instruction: "one", followUp: false });
    expect(queue.add({ instruction: "two", followUp: false }).ok).toBe(false);
  });

  it("takes any number of tasks, one after another", () => {
    const queue = createWebTaskQueue();
    for (let i = 0; i < 50; i++) {
      expect(queue.add({ instruction: `${i}`, followUp: false }).ok).toBe(true);
      queue.take();
    }
  });

  it("keeps the tasks of a request and of a confirmed action apart", () => {
    const queue = createWebTaskQueue();
    expect(queue.add({ instruction: "from the agent", followUp: false }, "turn").ok).toBe(true);
    expect(queue.add({ instruction: "from a confirmed action", followUp: false }, "confirmed").ok).toBe(true);
    expect(queue.take("confirmed")).toEqual({ instruction: "from a confirmed action", followUp: false });
    expect(queue.take("turn")).toEqual({ instruction: "from the agent", followUp: false });
  });
});

