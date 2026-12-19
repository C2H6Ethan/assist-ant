export type QueueResult = { ok: true } | { ok: false; error: string };

/** "turn": left by the agent during a request. "confirmed": left by an action the owner approved (sharing personal details). They never mix, so one request cannot run the other's task. */
export type Lane = "turn" | "confirmed";

export interface WebTaskQueue {
  /** Hold one instruction in a lane for the core to run after the current reply. */
  add(instruction: string, lane?: Lane): QueueResult;
  /** The waiting instruction of a lane, if any. Taking it empties the lane. */
  take(lane?: Lane): string | undefined;
}

/** One waiting web task, and a cap on how many may start per local day (they cost more than a normal request). */
export function createWebTaskQueue(options: { dailyCap: number; now?: () => number }): WebTaskQueue {
  const now = options.now ?? Date.now;
  const waiting: Record<Lane, string | undefined> = { turn: undefined, confirmed: undefined };
  let day = "";
  let count = 0;
  return {
    add(instruction, lane = "turn") {
      if (waiting[lane] !== undefined) return { ok: false, error: "A web task is already waiting. Do not start another." };
      const today = new Date(now()).toDateString();
      if (today !== day) {
        day = today;
        count = 0;
      }
      if (count >= options.dailyCap) return { ok: false, error: "The limit for web tasks today is used up. It starts again tomorrow." };
      count += 1;
      waiting[lane] = instruction;
      return { ok: true };
    },
    take(lane = "turn") {
      const task = waiting[lane];
      waiting[lane] = undefined;
      return task;
    },
  };
}
