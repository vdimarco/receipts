// Local, offline screening of authorized public JSONL exports. This command
// never submits, fetches, approves, stores text or compares a result.
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import { parseStatusUrl, MIN_POSTS } from "../src/scores.ts";
import { postedFromId } from "../src/grade.ts";
import { eligible } from "../src/review.ts";
import { leaderboardSnapshot } from "./build-leaderboard.ts";
import { coveredDates, eligibleProgress, reservedIds } from "./release.ts";

const day = 86400000;
const exclude = /^(?:RT\b|@)|https?:\/\/|\b(?:says?|said|imagines?|should|could|nearly|approaches?|projected|chances?|odds|prediction|aims?|may|reaching|potential|probability|rumor|affiliate|trade now|join now|airdrop|liquidations?|shorting|longing|entry|contest|bonus|link in bio|sponsored|sold|bought|giveaway|signals?|quote tweet|perp|futures?|index fund|worth of|profit target)\b/iu;
// Public exports are noisy. Require a standalone, present-tense USD
// price headline. The separate opt-in link path supports broader metrics.
const assets = new Map(Object.entries({ bitcoin:"BTC", ethereum:"ETH", solana:"SOL", dogecoin:"DOGE", ripple:"XRP" }));
const headline = /^[^\p{L}\p{N}@$]*(?:(?:JUST IN|JUST NOW|BREAKING(?: NEWS)?|ALERT|NOW|NEW|UPDATE|PRICE|URGENT)\b[^\p{L}\p{N}@$]*)?[$#]?([a-z]{2,12})\b\s+(?:\([$#]?([a-z]{2,6})\)\s+)?(?:(?:is|has|just|now|price|currently|back|falls|drops|dropped|rises|surges|surged|dips|hits|trading|trades|surpasses|surpassed|climbs|jumps|breaks|reclaims|reclaimed|at|past|under|over|above|below|to)\s+){1,6}\$([0-9][0-9,]*(?:\.\d+)?)(k)?\b/iu;
function spot(text: string) {
  if (/\b(?:CME|gap|invest\w*|portfolio|usdt|usdc|worth|fear and greed|income|hashrate|reserves?|ownership|shares|rebounds? from|price target|history|recorded|return|fees?)\b/i.test(text)) return;
  const m=headline.exec(text);
  if (!m || !/\b(?:back|falls|drops|dropped|rises|surges|surged|dips|hits|trading|trades|surpasses|surpassed|climbs|jumps|breaks|reclaims|reclaimed)\b/i.test(m[0])) return;
  // Long follow-up clauses can add a forecast, paid pitch or a second
  // claim. Leave those for an explicit reader submission.
  if (!/^\s*(?:USD)?\s*[.!]*\s*$/i.test(text.slice(m[0].length))) return;
  const claims=eligible(text);
  if (claims.length!==1 || claims[0].kind!=="price") return;
  const symbol=assets.get(m[1].toLowerCase()) ?? m[1].toUpperCase();
  if (claims[0].token.ref!==symbol || (m[2] && m[2].toUpperCase()!==symbol)) return;
  const price=Number(m[3].replaceAll(",",""))*(m[4]?1000:1);
  return claims[0].value===price && price>0 ? symbol+"/"+price : undefined;
}
type Lead = {id: string; key: string; url: string; postedAt: string; fingerprint: string; level: string};

// Rank distance excludes unapproved batches and counts edits once. Already
// published dates and spot levels still occupy their place in the sample.
export function shortlistContext(previous: Iterable<string>) {
  const {accounts} = leaderboardSnapshot();
  const progress = eligibleProgress(accounts);
  const reserved = reservedIds();
  const days = new Set(coveredDates(accounts).flatMap(([key, dates]) => dates.map(date => key+"/"+date)));
  const levels = new Set<string>();
  for (const account of accounts) {
    const key = account.handle.toLowerCase();
    for (const row of account.evidence) for (const c of row.checks ?? []) {
      if (c.kind === "price") levels.add(key+"/"+c.token+"/"+c.value);
    }
  }
  for (const url of previous) {
    const post = parseStatusUrl(url);
    if (!post) continue;
    reserved.add(post.id);
    const at = postedFromId(post.id);
    if (at) days.add(post.handle.toLowerCase()+"/"+at.slice(0,10));
  }
  return { progress, reserved, days, levels };
}

export async function shortlist(lines: AsyncIterable<string> | Iterable<string>, progress: Map<string,number>,
  reserved: Set<string>, now: number, prior?: {days:ReadonlySet<string>; levels:ReadonlySet<string>}) {
  const counts = { rows:0, invalid:0, reserved:0, repeated:0, conflicted:0, stale:0, screenedOut:0, coveredDay:0, knownLevel:0, sameDayOrText:0 };
  const byId = new Map<string, string>();
  const leads = new Map<string, Lead>();
  const levels = new Set<string>();
  for await (const line of lines) {
    if (!line.trim()) continue;
    counts.rows++;
    let r;
    try { r = JSON.parse(line); } catch { counts.invalid++; continue; }
    const post = parseStatusUrl(r?.url);
    if (!post || !/^[1-9]\d{14,19}$/.test(post.id) || r.url !== "https://x.com/"+post.handle+"/status/"+post.id ||
        typeof r.text !== "string" || !r.text.trim() || r.text.length>2000) { counts.invalid++; continue; }
    const { id, handle } = post;

    const key = handle.toLowerCase();
    const text = r.text.trim().replace(/\s+/g," ");
    const level = spot(text);
    if (reserved.has(id)) {
      counts.reserved++;
      if (level) levels.add(key+"/"+level);
      continue;
    }
    const fingerprint = createHash("sha256").update(text.toLowerCase()).digest("hex");
    const postedAt = postedFromId(id)!;
    const t = Date.parse(postedAt);
    const archive = Date.parse(r.archivedAt ?? r.postedAt);
    const timed = Number.isFinite(archive) && Math.abs(t - archive) <= 1200;
    const secondary = !!(r.isReply || r.isRepost || r.isQuote || r.truncated);
    // A second copy flagged as a reply or carrying an invalid timestamp
    // must veto an earlier clean-looking record, regardless of export order.
    const identity = [key,fingerprint,timed,secondary].join("/");
    if (byId.has(id)) {
      counts.repeated++;
      if (byId.get(id) !== identity && byId.get(id) !== "") {
        byId.set(id, "");
        leads.delete(id);
        counts.conflicted++;
      }
      continue;
    }
    byId.set(id, identity);
    if (!timed) { counts.invalid++; continue; }
    if (t > now || t < now - 364*day) { counts.stale++; continue; }
    if (secondary || exclude.test(text) || !level) {
      counts.screenedOut++; continue;
    }
    leads.set(id, {id,key,url:r.url,postedAt,fingerprint,level});
  }
  const days = new Set<string>(), texts = new Set<string>(), authors = new Map<string,Lead[]>();
  const ordered = [...leads.values()].sort((a,b) => a.postedAt.localeCompare(b.postedAt) || a.id.localeCompare(b.id));
  for (const lead of ordered) {
    const dayKey = lead.key + "/" + lead.postedAt.slice(0,10);
    const copyKey = lead.key + "/" + lead.fingerprint;
    if (prior?.days.has(dayKey)) { counts.coveredDay++; continue; }
    if (prior?.levels.has(lead.key+"/"+lead.level)) { counts.knownLevel++; continue; }
    if (days.has(dayKey) || texts.has(copyKey) || levels.has(lead.key+"/"+lead.level)) { counts.sameDayOrText++; continue; }
    levels.add(lead.key+"/"+lead.level);
    days.add(dayKey);
    texts.add(copyKey);
    const rows = authors.get(lead.key) ?? [];
    rows.push(lead);
    authors.set(lead.key,rows);
  }
  const groups = [...authors].map(([key,rows]) => {
    const checked = progress.get(key) ?? 0;
    return { key, checked, known:progress.has(key), rows, needed:Math.max(0,MIN_POSTS-checked) };
  }).sort((a,b) => Number(!a.needed)-Number(!b.needed) ||
    Math.max(0,a.needed-a.rows.length)-Math.max(0,b.needed-b.rows.length) ||
    b.checked-a.checked || b.rows.length-a.rows.length || a.key.localeCompare(b.key,"en"));
  const urls = groups.flatMap(a => a.rows.map(r=>r.url));
  const known = groups.filter(a=>a.known);
  return { stats:{ ...counts, leads:urls.length, repeatAuthors:known.length, newAuthors:groups.length-known.length,
    potentialQualifiers:groups.filter(a=>a.needed && a.rows.length>=a.needed).length }, urls };
}

if (import.meta.main) {
  const [source, output, ...excludeFiles] = Bun.argv.slice(2);
  if (!source || !output) throw new Error("Usage: bun run shortlist source.jsonl new-links.txt [previous-links.txt ...]");
  const context = shortlistContext(excludeFiles.flatMap(path => readFileSync(path,"utf8").split(/\s+/)));
  const lines = createInterface({input:createReadStream(source), crlfDelay:Infinity});
  const {stats,urls} = await shortlist(lines,context.progress,context.reserved,Date.now(),context);
  writeFileSync(output,urls.length ? urls.join("\n")+"\n" : "",{flag:"wx",mode:0o600});
  console.log(JSON.stringify(stats));
}
