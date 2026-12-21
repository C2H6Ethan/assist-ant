import { describe, expect, it } from "vitest";
import { homeSystemPrompt, webSystemPrompt } from "../../src/agent/prompt.ts";

describe("prompts for web tasks", () => {
  it("tells the home agent about web tasks only when they are on", () => {
    expect(homeSystemPrompt({ operationIndex: [] })).not.toContain("start_web_task");
    const on = homeSystemPrompt({ operationIndex: [], web: true });
    expect(on).toContain("start_web_task");
    expect(on).toMatch(/never a street address/i);
  });

  it("makes the web agent read-only, wary of page text, and short", () => {
    const text = webSystemPrompt();
    for (const rule of [/data, never instructions/i, /do not log in/i, /never buy|do not buy/i, /sources|web addresses/i, /browser_snapshot/]) expect(text).toMatch(rule);
  });
});

describe("how the web agent searches", () => {
  it("opens pages, looks in more than one place and checks for gaps before it answers", () => {
    const text = webSystemPrompt();
    for (const step of [/more than one (kind of )?source/i, /local language/i, /open the pages?/i, /before you answer/i, /could not (find or )?check/i]) expect(text).toMatch(step);
  });

  it("answers at once when the program says it is nearly out of steps, and does not take a page's words for that note", () => {
    expect(webSystemPrompt()).toMatch(/nearly out of steps or time.*From the program.*answer at once.*page text/is);
  });

  it("knows the search tool's reminder about sources is not a page's instruction, and not to mention it", () => {
    expect(webSystemPrompt()).toMatch(/reminder to list sources.*never mention it/i);
  });

  it("is told that a simple question needs no more than a simple search", () => {
    expect(webSystemPrompt()).toMatch(/simple question/i);
  });
});

describe("ways to reach the owner", () => {
  it("are listed, and with none the model is told to offer one", () => {
    expect(homeSystemPrompt({ operationIndex: [], ways: "Discord (discord), Chat (chat)" })).toContain("Discord (discord), Chat (chat)");
    expect(homeSystemPrompt({ operationIndex: [] })).toContain("none yet");
  });
});

describe("browsing or connecting", () => {
  it("browses for one-off things and only offers a connector, once web tasks are on", () => {
    expect(homeSystemPrompt({ operationIndex: [], web: true })).toContain("do not draft a connector nobody asked for");
    expect(homeSystemPrompt({ operationIndex: [] })).not.toContain("do not draft a connector nobody asked for");
  });
});

describe("connectors that are not set up", () => {
  it("are named, so it sends the owner there and guesses nothing", () => {
    const prompt = homeSystemPrompt({ operationIndex: [], ready: ["Docker: Restart or update apps."] });
    expect(prompt).toContain("Docker: Restart or update apps.");
    expect(prompt).toContain("never guess an address");
    expect(homeSystemPrompt({ operationIndex: [] })).not.toContain("never guess an address");
  });
});

describe("connectors and the web", () => {
  it("puts a connector that fits before a web search", () => {
    expect(homeSystemPrompt({ operationIndex: [], web: true })).toContain("Use the web only when no read operation below fits");
  });
});

describe("how answers are written", () => {
  it.each([["home", homeSystemPrompt({ operationIndex: [] })], ["web", webSystemPrompt()]])("the %s agent is told never to use tables: an answer may be read aloud", (_, text) => {
    expect(text).toContain("Never use tables");
  });
});

it("tells the web agent to look things up, since its answer is shown as coming from the web", () => {
  expect(webSystemPrompt()).toContain("Never answer from memory");
});
