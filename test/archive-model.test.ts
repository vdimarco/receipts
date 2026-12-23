import { expect, test } from "bun:test";
import { eligible } from "../src/review.ts";
import "../site/archive-model.js";
import "../site/archive-index.js";
import { eligibleProgress, reservedIds } from "../scripts/release.ts";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";

declare const receiptsArchiveIndex: { minimum: number; ids: string[]; counts: [string, number][]; days: [string, string[]][] };

test("archive screening reserves all published dates and IDs but counts only eligible originals", () => {
  const { minimum, accounts } = leaderboardSnapshot();
  const days = new Map(receiptsArchiveIndex.days);
  for (const account of accounts) {
    const actual = days.get(account.handle.toLowerCase()) ?? [];
    const dates = account.evidence.filter(p => p.held || p.off).map(p => {
      if (!p.date) throw new Error("Missing date on checked evidence " + p.key);
      return p.date;
    });
    expect(actual).toEqual([...new Set(dates)].sort());
  }
  expect(receiptsArchiveIndex.minimum).toBe(minimum);
  expect(receiptsArchiveIndex.ids).toEqual([...reservedIds()].sort());
  expect(receiptsArchiveIndex.counts).toEqual([...eligibleProgress(accounts)]);
});

declare const ReceiptsArchive: {
  screen(source: string, handle: string, now: number, excluded?: string[] | Set<string>, sampledDays?: string[]): {
    stats: { total: number; excluded: number; repeated: number; unsuitable: number; chosen: number };
    posts: { id: string; url: string; postedAt: string; text: string }[];
  };
};
const { screen } = ReceiptsArchive;
const day = 86400000;
const now = Date.parse("2026-12-17T18:00:00.000Z");
const date = Date.parse("2026-12-12T06:30:00.456Z");
const id = (ms: number) => String((BigInt(ms) - 1288834974657n) << 22n);
function row(ms = date, text = "$BTC is trading at $45,000", data = {}) {
  return { tweet: { id: id(ms), id_str: id(ms), created_at: new Date(ms).toISOString(), full_text: text, ...data } };
}
const read = (a: unknown[], excluded?: string[]) => screen(JSON.stringify(a), "@Public_1", now, excluded);

test("YTD multipart and raw tweet arrays preserve exact strings without exposing unrelated metadata", () => {
  const entry = row(date, undefined, {created_at: "Sat Dec 12 06:30:00 +0000 2026", truncated: "false", retweeted: false,
    source: "<script>ignore()</script>", user: {screen_name:"PUBLIC_1",protected:false},
    edit_info: {initial: {editTweetIds: [id(date)]}}, entities: {symbols:[{text:"BTC"}],urls:[],user_mentions:[]} });
  const text = JSON.stringify([entry]);
  for (const source of [text, text + ";", "window.YTD.tweets.part0 = " + text, "\uFEFFwindow.YTD.tweets.part12 =\n" + text + "; "]) {
    expect(screen(source, "Public_1", now, new Set())).toEqual({
      stats:{total:1, excluded:0, repeated:0, unsuitable:0, chosen:1},
      posts:[{ id:id(date), url:"https://x.com/Public_1/status/" + id(date), postedAt:new Date(date).toISOString(), text:entry.tweet.full_text }],
    });
  }
});

test("X hashtag metadata must agree with the complete asset headline", () => {
  for (const [text, tag, indices, ticker] of [
    ["#Bitcoin falls below $45,000", "Bitcoin", ["0","8"], "BTC"],
    ["#Solana trades at $50", "Solana", [0,7], "SOL"],
    ["Bitcoin (#BTC) trades at $45,000", "BTC", [9,13], "BTC"],
    ["🚨 JUST IN: #BTC trades at $55,000", "BTC", [11,15], "BTC"],
    ["🚨 JUST IN: #BTC trades at $55,000", "BTC", ["12","16"], "BTC"],
  ] as const) {
    const entities = { hashtags:[{text:tag, indices}], urls:[], symbols:[], user_mentions:[] };
    expect(read([row(date, text, {entities})]).posts.map(p => p.text), text).toEqual([text]);
    expect(eligible(text).map(c => c.token.ref)).toEqual([ticker]);
  }
  const tag = {text:"BTC",indices:["0","4"]};
  for (const hashtags of [[tag,tag], [{...tag,text:"ETH"}], [{...tag,indices:[1,5]}],
    [{...tag,indices:[0,"4.0"]}], [{...tag,expanded_url:"x"}], [null], [true], tag]) {
    expect(read([row(date,"#BTC is $49,000",{entities:{hashtags}})]).posts).toEqual([]);
  }
  const entities = {hashtags:[tag]};
  for (const text of ["BTC is $49,000","#BTC is $49,000 #ad","#BTC hits $50k if SOL holds","#BTC is $40,000, ETH $2,000"]) {
    expect(read([row(date,text,{entities})]).posts).toEqual([]);
  }
  for (const extra of [{media:[{}]}, {urls:[{}]}, {user_mentions:[{}]}]) {
    expect(read([row(date,"#BTC is $49,000",{entities:{...entities,...extra}})]).posts).toEqual([]);
  }
});

test("fractional asset prices and scaled caps keep their units through preflight", () => {
  for (const [text, value] of [["XRP is $1.432",1.432], ["SUI is $1.268",1.268],
    ["SOL market cap is $2.355B",2355000000], ["ETH market cap is $215.345B",215345000000]] as const) {
    expect(read([row(date,text)]).posts, text).toHaveLength(1);
    expect(eligible(text).map(c => c.value), text).toEqual([value]);
  }
  for (const text of ["ETH is $2.345","Bitcoin is $62.000","SUI market cap is $123.456"]) {
    expect(read([row(date,text)]).posts, text).toEqual([]);
  }
});

test("reject executable, unrelated and malformed input without evaluating or quoting it", () => {
  const marker = "globalThis.archiveSecret = true";
  const text = JSON.stringify([row()]);
  for (const value of ["", "{}", "[null]", "[{}]", "[1]", '[{"dm":{}}]', '[{"tweet":{},"other":{}}]', text+";"+marker,
    "["+marker+"]", marker+";"+text, "window.YTD.deleted_tweets.part0 = "+text, "window.YTD.tweet.part0 = "+text,
    "window.YTD.tweets.part0 = ("+text+")", "window.YTD.tweets.part0 = "+text+";;"]) {
    expect(() => screen(value, "Owner", now)).toThrow(/^Expected an X tweets/);
  }
  expect(read([row(date, marker)]).posts).toEqual([]);
  expect("archiveSecret" in globalThis).toBe(false);
  for (const handle of ["", "i","@search","a/b","a.com","@@user","a".repeat(16),"evil\nname"]) {
    expect(() => screen(text, handle, now)).toThrow();
  }
});

test("require exact IDs, recent date, unambiguous owner and complete unrestricted original", () => {
  for (const data of [
    {id:Number(id(date))}, {id_str:Number(id(date))}, {id_str:id(date + 1)}, {id:"0"+id(date),id_str:undefined},
    {created_at:"Fri Dec 12 06:30:00 +0000 2026"}, {created_at:"Sat Dec 12 06:30:00 -0500 2026"},
    {created_at:new Date(date+1201).toISOString()}, {created_at:undefined}, {user:{screen_name:"different"}},
    {author:{username:"different"}}, {author_handle:"other"}, {protected:true}, {user:{screen_name:"public_1",protected:true}},
    {author:{username:"public_1",withheld:{}}}, {in_reply_to_status_id_str:"1"}, {in_reply_to_user_id:"1"},
    {is_quote_status:true}, {quoted_status_id_str:"1"}, {retweeted:true}, {retweeted_status:{}}, {truncated:true},
    {entities:{media:[{}]}}, {entities:{urls:[{}]}}, {extended_entities:{media:[{type:"photo"}]}},
    {attachments:{media_keys:["xyz"]}}, {promoted_content:true}, {edit_info:{initial:{editTweetIds:[id(date),"x"]}}},
    {display_text_range:["0","4"]}, {display_text_range:[0,{toString:null}]}, {photos:[{}]}, {links:["x"]}, {text:"different"},
  ]) expect(read([row(date,undefined,data)]).stats.unsuitable,JSON.stringify(data)).toBe(1);
  expect(read([row(now+1), row(now-364*day-1)]).stats.unsuitable).toBe(2);
  expect(read([row(date,undefined,{id:undefined,created_at:new Date(date-1200).toISOString()})]).posts.length).toBe(1);
});

test("screen literal spot and cap headlines compatible with the worker, never a conditional prefix", () => {
  for (const text of ["BTC is $48,000", "Bitcoin (BTC) trades at $49K", "ETH at $2,400.56 USD",
    "🚨 JUST IN: $SOL is now trading at $124!", "$btc price: $45,000", "$BNB is above $640", "SOL market cap is $99 billion",
    "$BTC market cap: $1.9T", "ETH drops to $2,345", "XRP is $0.61"]) {
    expect(read([row(date,text)]).posts.length,text).toBe(1);
    expect(eligible(text),text).toHaveLength(1);
  }
  for (const text of ["RT @source: BTC is $10", "BTC is $56k https://t.co/aaa", "$BTC is $50k…", "Bitcoin (ETH) is $40",
    "BTC $500k", "Bitcoin $76", "BTC price could go above $10k", "BTC is $12,34", "BTC is $12.000", "BTC is $1.23.4", "SOL is $0", "BTC at $10 or $11", "BTC market cap is $1.2T?",
    "BTC is $30k CAD", "BTC is C$20", "BTC is €1", "BTC is $500 USDT", "ETH is $3k, buy now", "BTC was $50,000",
    "BTC briefly hits $50K","BTC is $50k if SOL holds", "BTC to $100k", "BTC crosses $50k", "BTC hits $50k tomorrow",
    "BTC is $50k 🚀 JOIN", "#ad BTC now $40k", "UNKNOWN trades at $1", "BAT trading at $1"]) {
    expect(read([row(date,text)]).stats.unsuitable,text).toBe(1);
  }
});

test("choose the earliest distinct report by UTC day independent of file order and market outcome", () => {
  const first = row(date, "BTC is $1");
  const next = row(date+day, "ETH is $4,002");
  const rows = [row(date+1000), first, first, next, row(date+2*day, "$ETH trades at $4,002.00"),
    row(date+3*day,"BTC is $10"), row(date+3*day,"BTC is $20"), row(date+4*day, "ETH is $3,500")];
  const excluded = [id(date+4*day)];
  const result = read(rows, excluded);
  expect(result.stats).toEqual({total:8, excluded:1,repeated:3,unsuitable:2,chosen:2});
  expect(result.posts.map(p=>p.id)).toEqual([first.tweet.id,next.tweet.id]);
  expect(read(rows.reverse(),excluded)).toEqual(result);
  // The user's export may lack the original post that is already counted for this date.
  expect(screen(JSON.stringify([first, next]), "Public_1", now, [], ["2026-12-12"]).posts.map(p => p.id))
    .toEqual([next.tweet.id]);
  expect(read([first,row(date+1),row(date+day,"$BTC is $1.00")],[id(date)]).posts).toHaveLength(0);
  expect(read([first,row(date,first.tweet.full_text,{protected:true})]).posts).toHaveLength(0);
});

test("large reversed input is bounded by day and non-overlapping with a prior selection", () => {
  const rows = Array.from({length:20000},(_,i)=>row(now - i*15*60000, "BTC trades at $" + (40000+i))).reverse();
  const all = read(rows);
  expect(all.posts).toHaveLength(209);
  expect(all.stats.repeated).toBe(rows.length-all.posts.length);
  expect(read(rows,all.posts.map(p=>p.id)).posts).toHaveLength(0);
});

test("directional headlines remain compatible with the verifier and targets stay out", () => {
  for (const [cmp, phrases] of Object.entries({
    gte: ["is back above", "surpasses", "reclaims", "breaks", "just broke above", "price is over"],
    lte: ["dips below", "falls under", "drops below", "is now under", "breaks below"],
    eq: ["surges to", "just hit"],
  })) for (const phrase of phrases) {
    const text = "Bitcoin " + phrase + " $78,000!";
    expect(read([row(date,text)]).posts,text).toHaveLength(1);
    expect(eligible(text).map(c => [c.token.ref, c.kind, c.cmp, c.value]),text).toEqual([["BTC","price",cmp,78000]]);
  }
});
