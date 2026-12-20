import type { AgentRunner } from "../core/agent-runner.ts";

/**
 * Puts the owner's local day and time ahead of each request. It goes with the request, not the system prompt, which
 * stays the same through a conversation (research.md D11), and the computer's own clock is often UTC.
 */
export function withClock(runner: AgentRunner, options: { now: () => number; timeZone: string }): AgentRunner {
  const format = new Intl.DateTimeFormat("en-GB", { timeZone: options.timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return {
    run(req) {
      const parts = Object.fromEntries(format.formatToParts(options.now()).map((part) => [part.type, part.value]));
      const now = `${parts["weekday"]}, ${parts["day"]} ${parts["month"]} ${parts["year"]}, ${parts["hour"]}:${parts["minute"]}`;
      return runner.run({ ...req, prompt: `[From the program, not the owner: it is now ${now} (${options.timeZone}).]\n\n${req.prompt}` });
    },
  };
}
