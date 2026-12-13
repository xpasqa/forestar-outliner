import { describe, expect, it } from "vitest";
import { parseReply } from "./homeActions";

describe("parseReply", () => {
  it("cuts ACTION lines out and validates them", () => {
    const raw = [
      "Kerjakan laporan dulu.",
      'ACTION: {"type":"add_todos","trunk":"Kampus","items":[{"text":"Kirim laporan","due":"2026-12-14","priority":1},{"text":"","due":"x"},{"text":"Baca bab 2","due":"besok","priority":9}]}',
      "Semangat!",
    ].join("\n");
    const { text, actions } = parseReply(raw);
    expect(text).toBe("Kerjakan laporan dulu.\nSemangat!");
    expect(actions).toEqual([
      { type: "add_todos", trunk: "Kampus", items: [{ text: "Kirim laporan", due: "2026-12-14", priority: 1 }, { text: "Baca bab 2" }] },
    ]);
  });

  it("hides a half-streamed ACTION line and ignores broken JSON", () => {
    expect(parseReply('Oke.\nACTION: {"type":"add_to').text).toBe("Oke.");
    expect(parseReply('ACTION: {"type":"add_todos","items":[]}').actions).toEqual([]);
  });
});
