import { describe, expect, test } from "bun:test";
import { runPanel } from "../scripts/qa-panel.ts";
import { assertPanel, consensus, decisionsHash, HOLD_TRAPS, PASS_TRAPS, readVotes, requests, type QaItem, type Vote } from "../src/qa-panel.ts";

const item = (n: number): QaItem => ({ url: "https://x.com/fixture/status/" + n, handle: "fixture", postedAt: "2026-12-01T00:00:00.000Z",
  text: "JUST IN: Bitcoin falls below $" + (50000 + n), claims: [{ token: "BTC", kind: "price", cmp: "lte", value: 50000 + n }] });
const items = Array.from({ length: 20 }, (_, i) => item(i + 1));
const traps = new Map([...HOLD_TRAPS, ...PASS_TRAPS].map(t => [t.text, t.expect]));
// Answers every trap correctly and includes every post except those listed.
const careful = (held: number[] = []) => async (_m: string, prompt: string) => ({ votes: JSON.parse(prompt).items.map((i: any) => {
  const decision = traps.get(i.text) ?? (held.includes(i.claims[0].value - 50000) ? "hold" : "include");
  return { id: i.id, decision, reason: decision === "include" ? "ok" : "forecast" };
}) });

describe("multi-model QA panel", () => {
  test("requests hide traps and never reveal links, outcomes or expected answers", () => {
    const sets = requests(items, "salt", 15);
    expect(sets.map(s => [s.ids.size, s.traps.size])).toEqual([[15, 3], [5, 3]]);
    for (const s of sets) {
      expect([...s.traps.values()].sort()).toEqual(["hold", "hold", "include"]);
      expect(s.prompt).not.toMatch(/status\/|expect|match|actual|trap/);
    }
    expect(requests(items, "salt")[0].prompt).toBe(sets[0].prompt);
    expect(requests(items, "other")[0].prompt).not.toBe(sets[0].prompt);
  });

  test("one objection holds a post and a missing vote leaves it pending", () => {
    const yes: Vote = { id: "a", decision: "include", reason: "ok" }, no: Vote = { id: "a", decision: "hold", reason: "promotion" };
    const panel = new Map([["a", new Map([["1", yes], ["2", yes], ["3", yes]])], ["b", new Map([["1", yes], ["2", no]])]]);
    expect(consensus(["1", "2", "3"], panel).map(r => r.outcome)).toEqual(["pass", "hold", "pending"]);
    expect(() => consensus(["1"], new Map([["a", new Map()]]))).toThrow("two models");
  });

  test("a model that approves everything loses its votes, and one that holds everything blocks everything", async () => {
    const lazy = (decision: string) => async (m: string, prompt: string) => m === "good" ? careful()(m, prompt)
      : { votes: JSON.parse(prompt).items.map((i: any) => ({ id: i.id, decision, reason: "ok" })) };
    const yes = await runPanel(items, ["good", "lazy"], "s", lazy("include"));
    expect(yes.results.every(r => r.outcome === "pending")).toBe(true);
    expect(yes.errors.length).toBe(4);
    const no = await runPanel(items, ["good", "lazy"], "s", lazy("hold"));
    expect(no.results.every(r => r.outcome === "hold")).toBe(true);
    expect(no.warnings.length).toBe(2);
  });

  test("a failing model cannot let posts through, and a careful panel passes and holds", async () => {
    const down = await runPanel(items, ["good", "down"], "s", async (m, p) => { if (m === "down") throw new Error("offline"); return careful()(m, p); });
    expect(down.results.every(r => r.outcome === "pending")).toBe(true);
    const { results, errors } = await runPanel(items, ["a", "b"], "s", async (m, p) => careful(m === "b" ? [4] : [])(m, p));
    expect(errors).toEqual([]);
    expect(results.filter(r => r.outcome !== "pass").map(r => [r.url, r.outcome])).toEqual([[items[3].url, "hold"]]);
  });

  test("staging needs a matching report with every vote for every included post", () => {
    const text = JSON.stringify([{ url: "1", decision: "include" }, { url: "2", decision: "ambiguous" }]);
    const ok = { models: ["a", "b"], decisionsSha256: decisionsHash(text), results: [{ url: "1", outcome: "pass", votes: { a: "include", b: "include" } }] };
    expect(() => assertPanel(ok, text)).not.toThrow();
    expect(() => assertPanel(ok, text + " ")).toThrow("does not match");
    expect(() => assertPanel({ ...ok, models: ["a"] }, text)).toThrow("at least two models");
    expect(() => assertPanel(null, text)).toThrow("at least two models");
    for (const results of [[], [{ ...ok.results[0], outcome: "hold" }], [{ ...ok.results[0], votes: { a: "include" } }]])
      expect(() => assertPanel({ ...ok, results }, text)).toThrow("did not clear 1");
  });

  test("rejects missing, repeated and unknown ids", () => {
    const [set] = requests(items.slice(0, 2), "s");
    const ok = JSON.parse(set.prompt).items.map((i: any) => ({ id: i.id, decision: traps.get(i.text) ?? "include", reason: "ok" }));
    expect(readVotes(set, { votes: ok }).votes?.size).toBe(2);
    for (const bad of [null, {}, { votes: ok.slice(1) }, { votes: [...ok, ok[0]] }, { votes: [{ ...ok[0], id: "zz" }, ...ok.slice(1)] },
      { votes: [{ ...ok[0], decision: "maybe" }, ...ok.slice(1)] }]) expect(readVotes(set, bad).votes).toBeUndefined();
  });
});
