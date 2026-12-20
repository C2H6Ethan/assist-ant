export type QueueResult = { ok: true } | { ok: false; error: string };

/** "turn": left by the agent during a request. "confirmed": left by an action the owner approved (sharing personal details). They never mix, so one request cannot run the other's task. */
export type Lane = "turn" | "confirmed";

export interface WebTask {
  instruction: string;
  /** About an earlier web answer of this conversation, which the core then hands to the web agent. */
  followUp: boolean;
  /** The way the owner asked to get the answer by, besides the chat. */
  sendVia?: string;
}

export interface WebTaskQueue {
  /** Hold one task in a lane for the core to run after the current reply. */
  add(task: WebTask, lane?: Lane): QueueResult;
  /** The waiting task of a lane, if any. Taking it empties the lane. */
  take(lane?: Lane): WebTask | undefined;
}

/** One waiting web task, and a cap on how many may start per local day (they cost more than a normal request). */
export function createWebTaskQueue(options: { dailyCap: number; now?: () => number }): WebTaskQueue {
  const now = options.now ?? Date.now;
  const waiting: Record<Lane, WebTask | undefined> = { turn: undefined, confirmed: undefined };
  let day = "";
  let count = 0;
  return {
    add(task, lane = "turn") {
      if (waiting[lane] !== undefined) return { ok: false, error: "A web task is already waiting. Do not start another." };
      const today = new Date(now()).toDateString();
      if (today !== day) {
        day = today;
        count = 0;
      }
      if (count >= options.dailyCap) return { ok: false, error: "The limit for web tasks today is used up. It starts again tomorrow." };
      count += 1;
      waiting[lane] = task;
      return { ok: true };
    },
    take(lane = "turn") {
      const task = waiting[lane];
      waiting[lane] = undefined;
      return task;
    },
  };
}
