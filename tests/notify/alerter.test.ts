import { describe, expect, it } from "vitest";
import { createAlerter } from "../../src/notify/alerter.ts";

const rig = (sent: boolean, connected = true) => {
  const kept: string[] = [];
  const alert = createAlerter({
    ways: { list: () => (connected ? [{ id: "a", name: "A" }] : []), send: async () => (sent ? { ok: true, via: "a", name: "A" } : { ok: false, error: "down" }) },
    keep: (text) => void kept.push(text),
    isKept: (text) => kept.includes(text),
  });
  return { alert, kept };
};

describe("an alert", () => {
  it("is sent and a copy kept", async () => {
    const { alert, kept } = rig(true);
    await alert("freezer");
    expect(kept).toEqual(["freezer"]);
  });

  it("that cannot be sent is still kept, once, and reported so it is tried again", async () => {
    const { alert, kept } = rig(false);
    await expect(alert("freezer")).rejects.toThrow("down");
    await expect(alert("freezer")).rejects.toThrow("down");
    expect(kept).toEqual(["freezer"]);
  });

  it("is at least kept when nothing is connected", async () => {
    const { alert, kept } = rig(false, false);
    await alert("freezer");
    expect(kept).toEqual(["freezer"]);
  });
});
