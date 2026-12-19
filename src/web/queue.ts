export type QueueResult = { ok: true } | { ok: false; error: string };

export interface WebTaskQueue {
  /** Hold one instruction for the core to run after the current reply. */
  add(instruction: string): QueueResult;
  /** The waiting instruction, if any. Taking it empties the queue. */
  take(): string | undefined;
}

/** One waiting web task, and a cap on how many may start per local day (they cost more than a normal request). */
export function createWebTaskQueue(options: { dailyCap: number; now?: () => number }): WebTaskQueue {
  const now = options.now ?? Date.now;
  let waiting: string | undefined;
  let day = "";
  let count = 0;
  return {
    add(instruction) {
      if (waiting !== undefined) return { ok: false, error: "A web task is already waiting. Do not start another." };
      const today = new Date(now()).toDateString();
      if (today !== day) {
        day = today;
        count = 0;
      }
      if (count >= options.dailyCap) return { ok: false, error: "The limit for web tasks today is used up. It starts again tomorrow." };
      count += 1;
      waiting = instruction;
      return { ok: true };
    },
    take() {
      const task = waiting;
      waiting = undefined;
      return task;
    },
  };
}
