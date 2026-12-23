import { describe, expect, test } from "bun:test";
import { panelItems, runPanel } from "../scripts/qa-panel.ts";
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
  test("normal inputs use the sheet claims and a unique, matching public post", () => {
    const id = (BigInt(Date.parse(items[0].postedAt) - 1288834974657) << 22n).toString();
    const url = "https://x.com/Fixture/status/" + id;
    const post = { ...items[0], url };
    const d = { url, postedAt: post.postedAt, decision: "include", claims: items[1].claims };
    expect(panelItems([post], [d])[0].claims[0].value).toBe(50002);
    expect(panelItems([post])[0].claims[0].value).toBe(50001);
    expect(() => panelItems([post, post], [d])).toThrow("Duplicate");
    expect(() => panelItems([post], [d, { ...d, decision: "ambiguous" }])).toThrow("Duplicate");
    expect(() => panelItems([post, { ...post, url: url.replace("Fixture", "other"), handle: "other" }])).toThrow("Duplicate");
    expect(() => panelItems([{ ...post, handle: "other" }], [d])).toThrow("mismatched");
    expect(() => panelItems([{ ...post, url: url + "?t=123" }])).toThrow("URL");
    expect(() => panelItems([{ ...post, postedAt: "2026-01-01T00:00:00.000Z" }], [d])).toThrow("timestamp");
    expect(() => panelItems([post], [{ ...d, postedAt: "2026-01-01T00:00:00.000Z" }])).toThrow("timestamp");
    expect(() => panelItems([{ ...post, text: "  " }], [d])).toThrow("mismatched");
    expect(() => panelItems([post], [{ ...d, claims: [{ ...d.claims[0], value: "bad" }] }])).toThrow("Invalid claim");
  });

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
    const panel = new Map([["a", new Map([["1", yes], ["2", yes], ["3", yes], ["4", no]])], ["b", new Map([["1", yes], ["2", no]])]]);
    expect(consensus(["1", "2", "3", "4"], panel).map(r => r.outcome)).toEqual(["pass", "hold", "pending", "pending"]);
    expect(() => consensus(["1"], new Map([["a", new Map()]]))).toThrow("two models");
  });

  test("a model that approves everything loses its votes, and one that holds everything blocks everything", async () => {
    const lazy = (decision: string) => async (m: string, prompt: string) => m === "good" ? careful()(m, prompt)
      : { votes: JSON.parse(prompt).items.map((i: any) => ({ id: i.id, decision, reason: decision === "include" ? "ok" : "unclear" })) };
    const yes = await runPanel(items, ["good", "lazy"], "s", lazy("include"));
    expect(yes.results.every(r => r.outcome === "pending")).toBe(true);
    expect(yes.errors.length).toBe(2);
    const no = await runPanel(items, ["good", "lazy"], "s", lazy("hold"));
    expect(no.results.every(r => r.outcome === "hold")).toBe(true);
    expect(no.warnings.length).toBe(2);
  });

  test("a failed control is final but an interrupted call can recover", async () => {
    for (const failure of ["control","transport"]) {
      let calls = 0;
      const panel = await runPanel(items.slice(0,1), ["first","second"], "fixed", async (model, prompt) => {
        if (model === "first" && ++calls === 1) {
          if (failure === "transport") throw new Error("connection closed");
          return { votes: JSON.parse(prompt).items.map(({id}:{id:string}) => ({id,decision:"include",reason:"ok"})) };
        }
        return careful()(model,prompt);
      });
      expect(calls).toBe(failure === "control" ? 1 : 2);
      expect(panel.errors).toHaveLength(1);
      expect(panel.results[0].outcome).toBe(failure === "control" ? "pending" : "pass");
    }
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
    expect(() => assertPanel({ ...ok, results: [{ ...ok.results[0], outcome: "hold" }, ...ok.results] }, text)).toThrow("duplicate");
    expect(() => assertPanel(ok, text + " ")).toThrow("does not match");
    expect(() => assertPanel({ ...ok, models: ["a"] }, text)).toThrow("at least two models");
    expect(() => assertPanel(null, text)).toThrow("at least two models");
    for (const results of [[], [{ ...ok.results[0], outcome: "hold" }], [{ ...ok.results[0], votes: { a: "include" } }]])
      expect(() => assertPanel({ ...ok, results }, text)).toThrow("did not clear 1");
  });

  test("rejects contradictory votes and missing, repeated or unknown ids", async () => {
    const [set] = requests(items.slice(0, 2), "s");
    const ok = (await careful()("fixture", set.prompt)).votes;
    expect(readVotes(set, { votes: ok }).votes?.size).toBe(2);
    for (const [decision, reason] of [["include", "promotion"], ["hold", "ok"]]) {
      const votes = ok.map((v: Vote) => set.ids.has(v.id) ? { ...v, decision, reason } : v);
      expect(readVotes(set, { votes }).error).toBe("contradictory vote");
    }
    for (const bad of [null, {}, { votes: ok.slice(1) }, { votes: [...ok, ok[0]] }, { votes: [{ ...ok[0], id: "zz" }, ...ok.slice(1)] },
      { votes: [{ ...ok[0], decision: "maybe" }, ...ok.slice(1)] }]) expect(readVotes(set, bad).votes).toBeUndefined();
  });
});
