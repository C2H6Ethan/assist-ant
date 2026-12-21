const NOTE =
  "[From the program: you are nearly out of steps or time. Answer now with what you found. Do not search or open more pages. Say which parts you could not check, so the owner can ask you to keep looking.]";

export interface WrapUpLimits {
  /** After this many tool calls the note is given. */
  afterSteps: number;
  /** After this long since the start the note is given. */
  afterMs: number;
  now?: () => number;
}

/**
 * A search that runs out of steps or time ends with nothing to show. Called after every tool call, this gives back
 * a note while there is still room, asking the search to answer with what it has.
 */
export function createWrapUp({ afterSteps, afterMs, now = Date.now }: WrapUpLimits): () => string | undefined {
  const start = now();
  let steps = 0;
  return () => {
    steps += 1;
    return steps >= afterSteps || now() - start >= afterMs ? NOTE : undefined;
  };
}
