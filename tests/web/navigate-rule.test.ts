import { describe, expect, it } from "vitest";
import { onlyWebAddresses } from "../../src/web/navigate-rule.ts";

describe("browser address rule", () => {
  it("lets ordinary web addresses through", () => {
    expect(onlyWebAddresses({ url: "https://example.com/menu?x=1" })).toBeUndefined();
    expect(onlyWebAddresses({ url: "http://example.com" })).toBeUndefined();
  });

  it("refuses every other kind of address", () => {
    for (const url of ["file:///etc/passwd", "chrome://version", "about:blank", "javascript:alert(1)", "data:text/html,hi", "view-source:https://example.com", "ftp://example.com", "//example.com", "example.com", "", "https://", "  file:///x"]) {
      expect(onlyWebAddresses({ url }), url).toBeTypeOf("string");
    }
    expect(onlyWebAddresses(undefined)).toBeTypeOf("string");
    expect(onlyWebAddresses({ url: 5 })).toBeTypeOf("string");
  });
});
