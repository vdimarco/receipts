// X's public oEmbed response is a post excerpt, not an authenticated user record.
// Never render provider HTML, visit links in the post, or use these handles as numeric author IDs.
import { postedFromId } from "./grade.ts";
import { parseStatusUrl } from "./scores.ts";

const missing = "X did not return a public post that we could verify.";
const ambiguous = "This embed is incomplete or ambiguous. Try a different public post.";
const badLink = "Paste a public X post link with the account name and status ID.";
const endpoint = "https://publish.x.com/oembed";

function statusLink(value: unknown) {
  if (typeof value !== "string" || value.length > 2048 || /\s/.test(value)) return;
  const status = parseStatusUrl(value);
  if (!status || !/^[1-9]\d{14,19}$/.test(status.id)) return;
  const path = value.slice(value.indexOf("/", "https://".length)).split(/[?#]/, 1)[0];
  if (path.replace(/\/$/, "") === "/" + status.handle + "/status/" + status.id) return status;
}

function entities(s: string) {
  const named = new Map(Object.entries({
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–",
  }));
  return s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (_, key: string) => {
    const value = named.get(key);
    if (value !== undefined) return value;
    if (!key.startsWith("#")) throw new Error(ambiguous);
    const n = /^#x/i.test(key) ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    if (n < 32 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new Error(ambiguous);
    return String.fromCodePoint(n);
  });
}

// Only use the single author paragraph. Reject other markup instead of flattening
// nested quotes or accidentally treating a link's URL as another market figure.
function postText(body: string) {
  const clean = body.replace(/<br\s*\/?>/gi, "\n")
    .replace(/<a href="([^"<>]+)">([^<>]*)<\/a>/gi, (_, href: string, label: string) => {
      if (/^https:\/\/(?:x|twitter)\.com\//i.test(href) && !/\/status\//i.test(href) &&
          /^[@#$][\p{L}\p{N}_]+$/u.test(label)) return label;
      // A media thumbnail has no text to check. Other shortened links can conceal a quote.
      if (/^https:\/\/t\.co\/\w+$/i.test(href) && /^pic\.(?:twitter|x)\.com\/\w+$/i.test(label)) return " ";
      throw new Error(ambiguous);
    });
  if (/[<>]/.test(clean)) throw new Error(ambiguous);
  const text = entities(clean).trim();
  if (!text || text.length > 2000 || /(?:…|\.\.\.)$/.test(text) || /^RT\s+@/i.test(text)) throw new Error(ambiguous);
  return text;
}

type Read = (url: string, init: RequestInit) => Promise<Response>;

export async function publicPost(url: string, request: Read = fetch) {
  const input = typeof url === "string" ? url.trim() : "";
  const status = statusLink(input);
  if (!status) throw new Error(badLink);
  const { id, handle } = status;
  const postedAt = postedFromId(id);
  if (!postedAt || Date.parse(postedAt) > Date.now()) throw new Error(badLink);
  const canonical = "https://x.com/" + handle + "/status/" + id;
  const query = new URLSearchParams({ url: canonical, omit_script: "true", hide_thread: "true", dnt: "true" });
  const signal = AbortSignal.timeout(8000);
  const fail = () => new Error(signal.aborted ? "X took too long to respond. Please try again." : missing);
  const response = await request(endpoint + "?" + query, {
    method: "GET", redirect: "error", credentials: "omit", signal, headers: { accept: "application/json" },
  }).catch(() => { throw fail(); });
  if (!response.ok || response.redirected || Number(response.headers.get("content-length")) > 65536) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 429) throw new Error("X is busy. Please try again later.");
    throw new Error(missing);
  }
  const data = await response.json().catch(() => { throw fail(); }) as Record<string, unknown> | null;
  const returned = statusLink(data?.url);
  const author = typeof data?.author_url === "string" && /^https:\/\/(?:twitter|x)\.com\/(\w{1,15})\/?$/i.exec(data.author_url)?.[1];
  if (data?.type !== "rich" || (data.provider_name !== "X" && data.provider_name !== "Twitter") ||
      typeof data.html !== "string" || data.html.length > 32768 || !author || returned?.id !== id ||
      [handle, returned.handle].some(h => h.toLowerCase() !== author.toLowerCase())) throw new Error(missing);

  const markup = /^\s*<blockquote\s+[^<>]*\bclass="twitter-tweet"[^<>]*>\s*<p(?:\s[^<>]*)?>([\s\S]*?)<\/p>\s*(?:&mdash;|—)\s*[^<>]*?\(@(\w{1,15})\)\s*<a href="([^"<>]+)">[^<>]+<\/a>\s*<\/blockquote>\s*$/i.exec(data.html);
  if (!markup) throw new Error(ambiguous);
  const attribution = statusLink(markup[3]);
  if (attribution?.id !== id || [attribution.handle, markup[2]].some(h => h.toLowerCase() !== author.toLowerCase()))
    throw new Error(missing);
  return { id, handle: author, text: postText(markup[1]), postedAt, url: "https://x.com/" + author + "/status/" + id };
}
