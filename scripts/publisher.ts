// Private, offline discovery from deliberately saved public Telegram pages.
// Cached previews can suggest URLs. They cannot authenticate a post or score it.
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { postedFromId } from "../src/grade.ts";
import { eligible } from "../src/review.ts";
import { parseStatusUrl, validHandle } from "../src/scores.ts";
import { leaderboardSnapshot } from "./build-leaderboard.ts";
import { reservedIds } from "./release.ts";

const hash = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const plain = (s: string) => s.replace(/&#0*36;/g, "$").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  .replace(/\s+/gu, " ").trim();
function blank(post: string) {
  return { post, owner:"", date:"", time:"", link:"", preview:"", text:"", title:"", description:"", meta:"", invalid:false };
}
type Message = ReturnType<typeof blank>;

// HTMLRewriter parses inert markup, including split text, highlights and emoji.
// Reject duplicate fields and nested messages instead of joining adjacent cards.
function messages(html: string) {
  const rows: Message[] = [];
  let current: Message | undefined;
  const parser = new HTMLRewriter().on("div.tgme_widget_message[data-post]", { element(el) {
    if (current) { current.invalid = true; return; }
    current = blank(el.getAttribute("data-post")!);
    el.onEndTag(() => { if (current) rows.push(current); current = undefined; });
  }});
  for (const [selector, key] of [
    ["a.tgme_widget_message_owner_name","owner"], ["a.tgme_widget_message_date","date"],
    ["a.tgme_widget_message_date time","time"], [".tgme_widget_message_text a","link"],
    ["a.tgme_widget_message_link_preview","preview"],
  ] as const) parser.on(selector, { element(el) {
    if (!current) return;
    const value = el.getAttribute(key === "time" ? "datetime" : "href");
    if (!value || current[key]) current.invalid = true;
    else current[key] = value;
  }});
  for (const [selector, key] of [
    [".tgme_widget_message_text","text"], ["a.tgme_widget_message_link_preview .link_preview_title","title"],
    ["a.tgme_widget_message_link_preview .link_preview_description","description"], [".tgme_widget_message_meta","meta"],
  ] as const) {
    parser.on(selector, {
      element() { if (current?.[key]) current.invalid = true; },
      text(t) { if (current) current[key] += t.text; },
    }).on(selector+" br", { element() { if (current) current[key] += " "; } });
  }
  for (const selector of [".tgme_widget_message_forwarded_from",".tgme_widget_message_reply",".tgme_widget_message_photo_wrap",
    ".tgme_widget_message_video_player","blockquote","script","style","del","s","[hidden]"]) {
    parser.on(selector, { element() { if (current) current.invalid = true; } });
  }
  parser.transform(html);
  return rows;
}

// A narrow grammar independent of the claim parser. Require agreement on
// instrument, price and direction. No targets, recaps, digests or brief prints.
const spot = /^(?:(?:JUST IN:|BREAKING:|UPDATE:|GM ☕|🚨) )?[$#]?(Bitcoin|BTC|Ethereum|ETH|Solana|SOL|XRP|BNB|DOGE|HYPE|SUI|LINK|AVAX) (?:(?:(?:falls|drops|rises|climbs)(?: back)? )?(above|below) )?\$((?:[1-9]\d{0,2}(?:,\d{3})+|0|[1-9]\d*)(?:\.\d+)?)\s*[📈🔥🚀🐂]?$/iu;
function level(text: string) {
  const m = spot.exec(text);
  if (!m || /\b(?:(?:falls|drops)(?: back)? above|(?:rises|climbs)(?: back)? below)\b/i.test(text)) return;
  const ref = ({BITCOIN:"BTC",ETHEREUM:"ETH",SOLANA:"SOL"} as Record<string,string>)[m[1].toUpperCase()] ?? m[1].toUpperCase();
  const value = Number(m[3].replaceAll(",",""));
  const cmp = m[2] ? (m[2].toLowerCase() === "above" ? "gte" : "lte") : "eq";
  const claims = eligible(text);
  const c = claims[0];
  if (claims.length === 1 && c.kind === "price" && c.token.ref === ref && c.value === value && value > 0 && c.cmp === cmp)
    return ref + "/" + value;
}

type Known = { ids:Set<string>; days:Set<string>; levels:Set<string> };
type Page = { html:string; sha256:string };
export function screenPages(channel:string, handle:string, pages:Iterable<Page>, now:number,
  known:Known = {ids:new Set(), days:new Set(), levels:new Set()}) {
  if (!/^[a-z0-9_]{5,32}$/i.test(channel) || !validHandle(handle)) throw new Error("Invalid channel or handle");
  const owner = "https://t.me/" + channel;
  const days = new Set(known.days), levels = new Set(known.levels);
  const leads = new Map<string, {url:string; source:string; postedAt:string; sharedAt:string; pageSha256:string; textSha256:string; level:string}>();
  const identities = new Map<string,string>(), conflicts = new Set<string>();
  const stats = { messages:0, links:0, conflicts:0, reserved:0, repeatedDayOrLevel:0, selected:0 };
  for (const page of pages) for (const r of messages(page.html)) {
    stats.messages++;
    const link = plain(r.link), status = parseStatusUrl(link);
    if (!status || !/^https:\/\/x\.com\/\w{1,15}\/status\/[1-9]\d{18}(?:\?[a-z0-9_=&-]+)?$/i.test(link)) continue;
    const {id} = status;
    const body = plain(r.text), text = plain(r.description);
    const identity = status.handle.toLowerCase() + "/" + hash(body.replace(link,"").trim());
    if (identities.has(id) && identities.get(id) !== identity) conflicts.add(id);
    identities.set(id, identity);
    if (status.handle.toLowerCase() !== handle.toLowerCase()) continue;
    const source = "https://t.me/" + r.post;
    if (r.invalid || /\bedited\b/i.test(r.meta) || r.owner !== owner || r.date !== source ||
        r.post.split("/")[0] !== channel || !/^\w+\/[1-9]\d*$/.test(r.post)) continue;
    if (plain(r.preview) !== link || !body.endsWith(" "+link) || r.title.split("@").length !== 2 ||
        !plain(r.title).toLowerCase().endsWith(" (@"+handle.toLowerCase()+") on x")) continue;
    if (body.slice(0,-link.length-1) !== text) { conflicts.add(id); continue; }
    const postedAt = postedFromId(id)!, posted = Date.parse(postedAt), shared = Date.parse(r.time);
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|\+00:00)$/.test(r.time) || !Number.isFinite(shared) ||
        shared < posted || shared >= posted+60000 || shared > now || posted < now-364*86400000) continue;
    const price = level(text);
    if (!price || leads.has(id)) continue;
    leads.set(id,{url:"https://x.com/"+handle+"/status/"+id, source, postedAt, sharedAt:new Date(shared).toISOString(),
      pageSha256:page.sha256, textSha256:hash(text), level:price});
  }
  stats.links = identities.size;
  stats.conflicts = conflicts.size;
  const rows = [];
  for (const [id,row] of leads) if (known.ids.has(id)) levels.add(row.level);
  for (const id of [...leads.keys()].sort()) {
    const row = leads.get(id)!, day = row.postedAt.slice(0,10);
    if (conflicts.has(id)) continue;
    if (known.ids.has(id)) { stats.reserved++; continue; }
    if (days.has(day) || levels.has(row.level)) { stats.repeatedDayOrLevel++; continue; }
    days.add(day);
    levels.add(row.level);
    rows.push(row);
  }
  stats.selected = rows.length;
  return { stats, rows };
}

function prior(path:string, handle:string) {
  const ids = reservedIds(), levels = new Set<string>();
  const account = leaderboardSnapshot().accounts.find(a=>a.handle.toLowerCase()===handle.toLowerCase());
  const days = new Set(account?.evidence.flatMap(e=>e.date ? [e.date] : []));
  for (const row of account?.evidence ?? []) for (const c of row.checks ?? []) {
    if (c.kind === "price") levels.add(c.token+"/"+c.value);
  }
  const db = new Database(path,{readonly:true,strict:true});
  try {
    for (const row of db.query<{id:string;handle:string|null;evidence:string|null},[]>(
      "SELECT s.id,s.handle,p.evidence FROM suggestions s LEFT JOIN preflight p ON s.id=p.id AND s.received=p.received").all()) {
      ids.add(row.id);
      if (row.handle?.toLowerCase() !== handle.toLowerCase()) continue;
      days.add(postedFromId(row.id)!.slice(0,10));
      for (const c of JSON.parse(row.evidence ?? "[]")) if (c.kind === "price") levels.add(c.token+"/"+c.value);
    }
  } finally { db.close(); }
  return { ids, days, levels };
}

if (import.meta.main) {
  const [channel,handle,db,dir,...files] = Bun.argv.slice(2);
  if (!files.length || files.length > 100) throw new Error("Usage: bun run publisher channel handle inbox.sqlite new-private-directory page.html [...]");
  function* pages() {
    for (const path of files) {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > 8*1024*1024) throw new Error("Expected a saved HTML page up to 8 MiB");
      const raw = readFileSync(path);
      yield {html:raw.toString("utf8"), sha256:hash(raw)};
    }
  }
  const {stats,rows} = screenPages(channel,handle,pages(),Date.now(),prior(db,handle));
  mkdirSync(dir,{mode:0o700});
  const save = (file:string, content:string) => writeFileSync(join(dir,file),content,{mode:0o600,flag:"wx"});
  save("leads.json",JSON.stringify({status:"unverified",channel,handle,stats,rows}, null, 2)+"\n");
  save("links.txt",rows.map(r=>r.url+"\n").join(""));
  console.log(JSON.stringify(stats));
}
