import { expect, test } from "bun:test";
import { planStreamRules, streamPosts, type StreamPost } from "../src/x-stream.ts";
import { SEARCH_FILTER } from "../src/x-import.ts";

const stamp = "2025-11-21T15:30:00.000Z";
const postId = String((BigInt(Date.parse(stamp)) - 1288834974657n) << 22n);
const text = "📈 $SOL is $245";
const handles = ["ReceiptsDemo"];
const rule = { id: "42", ...planStreamRules(handles)[0] };
const matching = [{ id: rule.id, tag: rule.tag }];
const users = [{ id: "999", username: "NotThisOne" }, { id: "23", username: "ReceiptsDemo" }];
const data = { id: postId, text, created_at: stamp, author_id: "23" };
const post = { data, matching_rules: matching, includes: { users } };
const line = JSON.stringify(post);
const expected = { id: postId, text, handle: "ReceiptsDemo", authorId: "23", url: "https://x.com/ReceiptsDemo/status/" + postId, postedAt: stamp };

function mock(responses: Response[], maxEvents = 1) {
  const calls: URL[] = [], events: string[] = [], waits: number[] = [];
  const controller = new AbortController();
  const network = (async (url: string, init: RequestInit) => {
    calls.push(new URL(url));
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("error");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture");
    return responses.shift()!;
  }) as typeof fetch;
  const opts = { fetch: network, signal: controller.signal, handles, token: "fixture", maxEvents,
    onEvent(kind: string) { events.push(kind); }, sleep: async (ms: number) => { waits.push(ms); } };
  return { opts, events, waits, calls, controller };
}

async function read(opts: Parameters<typeof streamPosts>[0]) {
  const out: StreamPost[] = [];
  for await (const p of streamPosts(opts)) out.push(p);
  return out;
}
const rules = () => Response.json({ data: [rule] });

test("planner normalizes watchlists, packs whole terms and never emits a broad fallback", () => {
  const names = Array.from({ length: 1000 }, (_, i) => "name_" + String(i).padStart(10, "0"));
  const plan = planStreamRules(names);
  expect(planStreamRules([...names].reverse().concat(" @NAME_0000000001 "))).toEqual(plan);
  expect(new Set(plan.map(r => r.tag)).size).toBe(plan.length);
  expect(plan.length).toBeGreaterThan(1);
  expect(plan.every(r => r.value.length <= 1024 && r.value.endsWith(") " + SEARCH_FILTER))).toBe(true);
  expect(plan.flatMap(r => Array.from(r.value.matchAll(/from:(\w+)/g), m => m[1]))).toEqual(names);
  expect(() => planStreamRules([])).toThrow();
  expect(() => planStreamRules(["valid", "foo OR sol"])).toThrow();
  expect(() => planStreamRules(["way_too_long_handle"])).toThrow();
  expect(() => planStreamRules(Array.from({ length: 40_000 }, (_, i) => "h" + String(i).padStart(14, "0")))).toThrow("1000");
});

test("invalid limits, blank credentials and cancelled calls never reach X", async () => {
  const { opts, calls, controller } = mock([]);
  for (const maxEvents of [0, -1, 1.5, NaN, Infinity]) await expect(read({ ...opts, maxEvents })).rejects.toThrow("maxEvents");
  await expect(read({ ...opts, token: " " })).rejects.toThrow("token");
  controller.abort();
  expect(await read(opts)).toEqual([]);
  expect(calls).toHaveLength(0);
});

test("only exact active rules can open a stream, including order-independent checks on tags", async () => {
  for (const body of [
    {}, { data: [] }, { data: [rule, { ...rule, id: "2" }] },
    { data: [{ ...rule, tag: "other" }] }, { data: [{ ...rule, value: "bitcoin" }] },
    { data: [rule], errors: [{ message: "partial results" }] }, { data: [rule], meta: { next_token: "more" } },
    { data: [rule], meta: { result_count: 4 } },
  ]) {
    const { opts, calls } = mock([Response.json(body)]);
    await expect(read(opts)).rejects.toThrow("exactly match");
    expect(calls).toHaveLength(1);
    expect(calls[0].pathname).toBe("/2/tweets/search/stream/rules");
  }
  const many = [...handles, ...Array.from({ length: 55 }, (_, i) => "Other_User_" + i)];
  const list = planStreamRules(many).map((r, i) => ({ id: String(i + 1), ...r }));
  expect(list.length).toBeGreaterThan(1);
  const last = list.at(-1)!;
  const { opts } = mock([Response.json({ data: list.reverse() }), new Response(JSON.stringify({ ...post, matching_rules: [last] }))]);
  expect(await read({ ...opts, handles: many })).toEqual([expected]);
});

test("CRLF heartbeats, split UTF-8, author expansion, long posts and immediate close on final event", async () => {
  const long = { ...post, data: { ...data, text: "short", note_tweet: { text } } };
  const bytes = new TextEncoder().encode("\r\n\r\n" + JSON.stringify(long) + "\r\n" + line + "\n");
  const split = bytes.indexOf(0xf0) + 1;
  let stopped = false;
  const body = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(bytes.slice(0, split)); c.enqueue(bytes.slice(split)); },
    cancel() { stopped = true; },
  });
  const { opts, events, calls } = mock([rules(), new Response(body)]);
  const stream = streamPosts(opts);
  expect((await stream.next()).value).toEqual(expected);
  expect(stopped).toBe(true);
  expect((await stream.next()).done).toBe(true);
  expect(events).toEqual(["connected", "event", "limit"]);
  expect(calls).toHaveLength(2);
  expect(calls[1].pathname).toBe("/2/tweets/search/stream");
  expect(calls[1].searchParams.get("expansions")).toBe("author_id");
  expect(calls[1].searchParams.get("tweet.fields")).toContain("created_at");
  expect(calls[1].searchParams.get("user.fields")).toContain("username");
});

test("reject missing or ambiguous authors, invalid dates, reposts and replies while counting every nonblank frame", async () => {
  const bad = [
    { ...post, includes: undefined }, { ...post, includes: { users: [users[1], users[1]] } },
    ...[
      { author_id: "999" }, { created_at: "yesterday" }, { created_at: "2024-11-21T15:30:00Z" },
      { edit_history_tweet_ids: ["123", postId] }, { edit_history_tweet_ids: ["123"] },
      { id: 123 }, { text: "" }, { text: "RT @Bob: $SOL is $420" },
      { referenced_tweets: [{ type: "retweeted" }] }, { referenced_tweets: [{ type: "replied_to" }] },
    ].map(fields => ({ ...post, data: { ...data, ...fields } })),
  ];
  const quote = { ...post, data: { ...data, referenced_tweets: [{ type: "quoted" }] } };
  const chunks = ["bad json", "null", ...bad.map(b => JSON.stringify(b)), JSON.stringify(quote), line, line];
  const { opts, events } = mock([rules(), new Response(chunks.join("\n"))], chunks.length - 1);
  expect(await read(opts)).toEqual([expected, expected]);
  expect(events.filter(e => e === "event")).toHaveLength(chunks.length - 1);
  expect(events.filter(e => e === "skipped")).toHaveLength(chunks.length - 3);
});

test("an unexpected matching rule or provider error stops the run without echoing the response", async () => {
  for (const body of [{ ...post, matching_rules: [{ id: "new" }] }, { errors: [{ detail: "private" }] }]) {
    const { opts, calls } = mock([rules(), Response.json(body)]);
    await expect(read(opts)).rejects.toThrow(/^X stream (rules changed during the run|returned an error frame)$/);
    expect(calls).toHaveLength(2);
  }
});

test("retryable errors preflight each reconnect, obey rate limits, and keep one cap across sockets", async () => {
  const drop = JSON.stringify({ errors: [{ title: "operational-disconnect" }] });
  const { opts, calls, events, waits } = mock([
    rules(), new Response(line + "\r\n" + drop + "\r\n"),
    new Response(null, { status: 429, headers: { "retry-after": "126" } }),
    rules(), new Response(line + "\n" + line + "\n"),
  ], 3);
  expect(await read(opts)).toEqual([expected, expected]);
  expect(waits).toEqual([250, 126_000]);
  expect(calls.filter(u => u.pathname.endsWith("/rules"))).toHaveLength(3);
  expect(events.filter(e => e === "event")).toHaveLength(3);
});

test("fail fast on authentication or credit problems, cap retries on service errors", async () => {
  for (const status of [401, 402, 403]) {
    const { opts, waits } = mock([new Response("provider response", { status })]);
    await expect(read(opts)).rejects.toThrow("HTTP " + status);
    expect(waits).toHaveLength(0);
  }
  const { opts, waits } = mock(Array.from({ length: 4 }, () => new Response(null, { status: 503 })));
  await expect(read(opts)).rejects.toThrow("503");
  expect(waits).toEqual([5000, 10_000, 20_000]);
});

test("abort cancels an idle body without reconnecting", async () => {
  let cancelled = false;
  const pending = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
  const { opts, controller, waits } = mock([rules(), new Response(pending)]);
  opts.onEvent = k => { if (k === "connected") queueMicrotask(() => controller.abort()); };
  expect(await read(opts)).toEqual([]);
  expect(cancelled).toBe(true);
  expect(waits).toHaveLength(0);
});

test("an idle connection can close and discover rule drift before opening another stream", async () => {
  const { opts, waits, calls } = mock([rules(), new Response("\r\n"), Response.json({ data: [] })]);
  await expect(read(opts)).rejects.toThrow("exactly match");
  expect(waits).toEqual([250]);
  expect(calls.filter(url => url.pathname.endsWith("/stream"))).toHaveLength(1);
});

test("cancellation stops a rate-limit wait without opening another connection", async () => {
  const { opts, controller, calls } = mock([new Response(null, { status: 429 })]);
  const { sleep, ...realSleep } = opts;
  realSleep.onEvent = k => { if (k === "reconnect") queueMicrotask(() => controller.abort()); };
  expect(await read(realSleep)).toEqual([]);
  expect(calls).toHaveLength(1);
});

test("reject oversized input without a newline or any reconnect", async () => {
  const { opts, waits } = mock([rules(), new Response("x".repeat(1_000_001))]);
  await expect(read(opts)).rejects.toThrow("Oversized");
  expect(waits).toHaveLength(0);
});
