import { expect, test } from "bun:test";
import { publicPost } from "../src/public-post.ts";

const id = "2032167177365100000";
const url = "https://x.com/CryptoReport/status/" + id;
const profile = "https://x.com/CryptoReport";
const paragraph = '<a href="https://x.com/search?q=%24SOL&amp;src=ctag">$SOL</a> at $108.50<br>&#x1F4C8; A &amp; B&#39;s 24h change &gt; 5%';
function embed(body = paragraph) {
  return {
    url, type: "rich", author_url: profile, provider_name: "X", provider_url: "https://x.com",
    html: '<blockquote class="twitter-tweet" data-dnt="true"><p lang="en" dir="ltr">' + body +
      '</p>&mdash; Crypto Report (@CryptoReport) <a href="' + url + '?ref_src=twsrc%5Etfw">March 12, 2026</a></blockquote>\n',
  };
}
const fixture = (value: unknown) => async () => Response.json(value);

test("canonical public X URL is the only request and only author text survives", async () => {
  const calls: string[] = [];
  const read = (async (resource: string, init: RequestInit) => {
    const target = new URL(resource);
    calls.push(target.origin + target.pathname);
    expect(target.searchParams.get("url")).toBe(url.toLowerCase());
    expect(target.searchParams.get("hide_thread")).toBe("true");
    expect(target.searchParams.get("omit_script")).toBe("true");
    expect(target.searchParams.get("dnt")).toBe("true");
    expect(init).toMatchObject({ method: "GET", credentials: "omit", redirect: "error" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    return Response.json(embed());
  });
  const post = await publicPost("  https://mobile.twitter.com/cryptoreport/status/" + id + "?s=20#fragment  ", read);
  expect(calls).toEqual(["https://publish.x.com/oembed"]);
  expect(post).toEqual({
    id, url, handle: "CryptoReport", postedAt: "2026-03-12T18:49:45.581Z",
    text: "$SOL at $108.50\n📈 A & B's 24h change > 5%",
  });
});

test("invalid status links never make an upstream call", async () => {
  let called = 0;
  const read = (async () => { called++; return Response.json(embed()); });
  for (const input of ["", profile, "https://x.com/i/status/" + id, profile + "/status/12345", url + "/status/" + id,
    url + "/extra", url.replace("x.com", "other.test"), url.replace("https:", "http:"), url + " text",
    profile + "/status/9999999999999999999", profile + "/status/0" + id,
  ]) await expect(publicPost(input, read)).rejects.toThrow("Paste a public X post link");
  expect(called).toBe(0);
});

test("post ID, URL, profile, display handle and linked attribution must all agree", async () => {
  const html = embed().html;
  for (const mismatch of [
    { url: url.replace(id, "2032167177365100999") }, { author_url: "https://x.com/SomeoneElse" },
    { author_url: profile + "/extra" }, { url: url.replace("CryptoReport", "SomeoneElse") },
    { html: html.replace("(@CryptoReport)", "(@SomeoneElse)") },
    { html: html.replace(url, "https://x.com/SomeoneElse/status/" + id) },
    { html: html.replace(id, "2032167177365100999") }, { provider_name: "unknown" }, { type: "video" },
  ]) await expect(publicPost(url, fixture({ ...embed(), ...mismatch }))).rejects.toThrow("could verify");
});

test("truncated, nested, quoted, generic HTML and incomplete bodies are never checked", async () => {
  for (const body of ["", "…", "Sample&hellip;", "Half...", "RT @someone: $BTC at $1",
    "Hi</p><p>$BTC at $1", "<blockquote>$SOL at $1</blockquote>", "<span>$SOL at $1</span>",
    '<a href="https://t.co/demo">https://t.co/demo</a>', '<a href="' + url + '">$BTC</a>',
    "$SOL at $1… <a href=\"https://t.co/test\">pic.twitter.com/test</a>", "123".repeat(701),
    "&#x110000;", "&unexpected;",
  ]) await expect(publicPost(url, fixture(embed(body)))).rejects.toThrow("incomplete or ambiguous");
});

test("provider failures expose clean messages without response or request details", async () => {
  for (const read of [
    (async () => { throw new Error("upstream internals"); }),
    (async () => new Response("not a JSON response")),
    (async () => new Response("upstream details", { status: 403 })),
    fixture(null),
  ]) await expect(publicPost(url, read)).rejects.toThrow("X did not return a public post that we could verify.");
  await expect(publicPost(url, (async () => new Response(null, { status: 429 })))).rejects.toThrow("try again later");
});
