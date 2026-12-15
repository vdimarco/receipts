import { expect, test } from "bun:test";
import { importPosts, maxCost } from "../src/x-import.ts";

function pages(requests: number[]) {
  return (async (url: string) => {
    const size = Number(new URL(url).searchParams.get("max_results"));
    requests.push(size);
    return Response.json({
      data: Array.from({ length: size }, (_, i) => ({ id: String(i), text: "Now Bitcoin is at $42k" })),
      meta: { next_token: "more" },
    });
  }) as typeof fetch;
}

test("charge the whole minimum search page even for a short requested sample", async () => {
  const requests: number[] = [];
  const run = await importPosts(["first", "second"], {
    token: "example", perAccount: 3, budgetUsd: 0.08, fetch: pages(requests), sleep: async () => {},
  });
  expect(requests).toEqual([10]);
  expect(run.costUsd).toBe(maxCost(1, 3));
  expect(run.posts).toHaveLength(3);
  expect(run.accounts[0].read).toBe(10);
  expect(run.nextHandle).toBe("second");
});

test("split a long search without rounding up the last page", async () => {
  const requests: number[] = [];
  const run = await importPosts(["first"], {
    token: "example", perAccount: 501, budgetUsd: 2.505, fetch: pages(requests), sleep: async () => {},
  });
  expect(requests).toEqual([491, 10]);
  expect(run.costUsd).toBe(2.505);
  expect(run.stoppedAtBudget).toBe(false);
});

test("reject invalid budget before requesting a page", async () => {
  const requests: number[] = [];
  await expect(importPosts(["first"], { token: "example", budgetUsd: NaN, fetch: pages(requests) })).rejects.toThrow("budget");
  expect(requests).toHaveLength(0);
});

for (const mode of ["search", "timeline"] as const) {
  test(`${mode}: retain earlier pages and stop at the unfinished account on timeout`, async () => {
    const fetchPage = (async (input: string) => {
      const url = new URL(input);
      if (url.pathname.includes("/by/username/")) return Response.json({ data: { id: "42" } });
      if (url.searchParams.has(mode === "search" ? "next_token" : "pagination_token")) throw new DOMException("Timeout", "TimeoutError");
      return Response.json({ data: [{ id: "100001", text: "$SOL at $240" }], meta: { next_token: "page2" } });
    }) as typeof fetch;
    const run = await importPosts(["first", "second"], { mode, token: "example", fetch: fetchPage, sleep: async () => {} });
    expect(run.nextHandle).toBe("first");
    expect(run.accounts).toHaveLength(1);
    expect(run.accounts[0].error).toContain("timed out");
    expect(run.posts.map((p) => p.url)).toEqual(["https://x.com/first/status/100001"]);
    expect(run.costUsd).toBe(mode === "search" ? 0.005 : 0.015);
  });

  test(`${mode}: stop on empty and repeated pagination cursors`, async () => {
    for (const empty of [true, false]) {
      let page = 0;
      const fetchPage = (async (input: string) => {
        if (input.includes("/by/username/")) return Response.json({ data: { id: "42" } });
        page++;
        const data = empty ? [] : [{ id: String(100000 + page), text: "$SOL at $240" }];
        return Response.json({ data, meta: { next_token: page < 4 ? "repeated" : undefined } });
      }) as typeof fetch;
      const run = await importPosts(["first", "second"], { mode, token: "example", fetch: fetchPage, sleep: async () => {} });
      expect(page).toBe(empty ? 1 : 2);
      expect(run.nextHandle).toBe("first");
      expect(run.accounts[0].error).toContain("Pagination stalled");
    }
  });
}

test("unreadable responses stop the import without losing previous results", async () => {
  const fetchPage = (async (input: string) => {
    if (new URL(input).searchParams.get("query")?.startsWith("from:first ")) {
      return Response.json({ data: [{ id: "100001", text: "Bitcoin at $42k" }] });
    }
    return new Response("broken");
  }) as typeof fetch;
  const run = await importPosts(["first", "second", "third"], { token: "example", fetch: fetchPage, sleep: async () => {} });
  expect(run.nextHandle).toBe("second");
  expect(run.posts).toHaveLength(1);
  expect(run.requests).toBe(2);
});

test("a budget-limited partial page identifies the unfinished handle", async () => {
  const requests: number[] = [];
  const run = await importPosts(["first", "second"], {
    token: "example", perAccount: 20, budgetUsd: 0.095, fetch: pages(requests), sleep: async () => {},
  });
  expect(requests).toEqual([19]);
  expect(run.stoppedAtBudget).toBe(true);
  expect(run.nextHandle).toBe("first");
  expect(run.posts).toHaveLength(19);
});
