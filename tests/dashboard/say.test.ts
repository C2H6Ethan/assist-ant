import { describe, expect, it } from "vitest";
import { forSpeaking, MAX_SPOKEN_CHARS } from "../../src/dashboard/say.ts";

const WEB_ANSWER = `From the web (a summary of pages, not from me):
I'd suggest McDonald's Rapperswil. It should be open at 14:00 today, but I couldn't confirm a rating.

- Address: Fischmarktplatz 7, 8640 Rapperswil.
- Hours today (Sunday): 10:00 to 23:00, according to the official McDonald's Switzerland page.
- Rating: I couldn't confirm one. Tripadvisor reportedly has about 31 reviews.

I found no Burger King in Rapperswil.

Sources:

- McDonald's Switzerland, Rapperswil page (https://www.mcdonalds.com/ch/it-ch/location/rapperswil/rapperswil/fischmarktplatz-7/780059.html)
- Tripadvisor listing (https://www.tripadvisor.com/Restaurant_Review-g199030-d8492840-Reviews-Mcdonald_s_Restaurant-Rapperswil_Canton_of_St_Gallen.html)`;

describe("what is read aloud of an answer", () => {
  it("leaves out the sources and every link, and says where the web answer came from in a few words", () => {
    const said = forSpeaking(WEB_ANSWER);
    expect(said).not.toMatch(/https?:|Sources|tripadvisor\.com/i);
    expect(said.startsWith("From the web.")).toBe(true);
    expect(said).toContain("I found no Burger King in Rapperswil.");
  });

  it("reads lists and emphasis as plain sentences", () => {
    expect(forSpeaking("**Done.**\n- one thing\n- another thing\n1. first\n2) second\n## Heading\nUse `ls`.")).toBe("Done. one thing. another thing. first. second. Heading. Use ls.");
  });

  it("keeps a short answer exactly as it is", () => {
    expect(forSpeaking("Severance is on your watchlist.")).toBe("Severance is on your watchlist.");
  });

  it("cuts a long answer after a whole sentence and points to the screen", () => {
    const long = Array.from({ length: 40 }, (_, i) => `This is sentence number ${i + 1} of a long answer.`).join(" ");
    const said = forSpeaking(long);
    expect(said.length).toBeLessThanOrEqual(MAX_SPOKEN_CHARS + 40);
    expect(said.endsWith("The rest is on the screen.")).toBe(true);
    expect(said).toContain("sentence number 1 of a long answer.");
    expect(said).not.toContain("number 40");
  });

  it("does not turn a bare link into silence: nothing left means nothing is read", () => {
    expect(forSpeaking("https://example.com/a")).toBe("");
  });
});
