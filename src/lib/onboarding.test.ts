import { describe, expect, it } from "vitest";
import { seed } from "../store";
import { parseInline } from "./parse";

describe("onboarding outline", () => {
  const { nodes } = seed();
  const texts = Object.values(nodes).map((n) => n.text);

  it("never names the old product", () => {
    expect(texts.join("\n")).not.toMatch(/bulet/i);
  });

  it("explanation lines survive editing: their quoted tokens are not parsed", () => {
    for (const t of texts) {
      expect(parseInline(t, false), t).toBeNull();
      expect(parseInline(t, true), t).toBeNull();
    }
  });

  it("the syntax it teaches works when typed for real", () => {
    expect(parseInline("# Buy milk", true)?.patch).toMatchObject({ todo: true });
    const combo = parseInline("# Send the report !1 @fri", true);
    expect(combo?.text).toBe("Send the report");
    expect(combo?.patch).toMatchObject({ todo: true, priority: 1 });
    expect(combo?.patch.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const d of ["@today", "@tom", "@weekend", "@nextweek", "@nextmonth", "@mon", "@20/12", "@2026-12-20", "@+3"]) {
      expect(parseInline(`Call ${d}`, true)?.patch.due, d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
