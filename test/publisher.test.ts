import { expect, test } from "bun:test";
import { screenPages } from "../scripts/publisher.ts";
import { eligible } from "../src/review.ts";

const at = Date.parse("2026-05-17T13:00:00Z"), day = 86400000;
const id = (offset=0) => (BigInt(at+offset-1288834974657)<<22n).toString();
const url = (offset=0) => "https://x.com/MarketDesk/status/"+id(offset);
const channel = "https://t.me/MarketDeskNews";
const headline = "JUST IN: Bitcoin above $77,000";
function message(offset=0, text=headline, delay=20000) {
  const time = new Date(at+offset+delay).toISOString().replace(".000Z","Z");
  const href = url(offset)+"?s=20";
  return '<div data-post="MarketDeskNews/'+id(offset)+'" class="tgme_widget_message">'+
    '<a class="tgme_widget_message_owner_name" href="'+channel+'">News</a>'+
    '<div class="tgme_widget_message_text">'+text.replace("Bitcoin","<mark>Bitcoin</mark>").replace("$","&#036;")+
    '<br><a href="'+href+'">'+href+'</a></div>'+
    '<a class="tgme_widget_message_link_preview" href="'+href+'">'+
    '<div class="link_preview_title">Market Desk (@MarketDesk) on X</div>'+
    '<div class="link_preview_description">'+text+'</div></a>'+
    '<span class="tgme_widget_message_meta"><a class="tgme_widget_message_date" href="'+channel+'/'+id(offset)+
    '"><time datetime="'+time+'">13:00</time></a></span></div>';
}
const page = (html:string) => ({html,sha256:"e".repeat(64)});
const screen = (...html:string[]) => screenPages("MarketDeskNews","MarketDesk",html.map(page),at+8*day).rows;

test("saved messages retain provenance, no text, and choose earliest UTC date and level before prices are consulted",()=>{
  const a = message(0), b = message(60000,"Bitcoin $74,000"), c = message(day);
  const d = message(day*2,"GM ☕<br><br>Bitcoin $76,000📈");
  const rows = screen(d+b,c+a,a);
  expect(rows.map(r=>r.url)).toEqual([url(),url(day*2)]);
  expect(rows[0]).toMatchObject({source:channel+"/"+id(),postedAt:new Date(at).toISOString(),
    sharedAt:new Date(at+20000).toISOString(),level:"BTC/77000",pageSha256:"e".repeat(64)});
  expect(JSON.stringify(rows)).not.toContain(headline);
  expect(screen(a,b,c,d)).toEqual(rows);
  const known = {ids:new Set([id()]),days:new Set(["2026-05-17"]),levels:new Set(["BTC/76000"])};
  expect(screenPages("MarketDeskNews","MarketDesk",[page(a+b+c+d)],at+8*day,known).rows).toEqual([]);
});
test("title, text, status, channel and source date must all agree",()=>{
  const s = message();
  for (const invalid of [s.replace("(@MarketDesk)","(@other)"),s.replace("(@MarketDesk)","(@other) (@MarketDesk)"),
    s.replace("77,000","78,000"),s.replace(url(),url(1)),s.replace(channel,channel+"2"),
    s.replace('data-post="MarketDeskNews/','data-post="Other/'),s.replace("link_preview_title","x"),
    s.replace('message_meta">','message_meta">edited '),s.replace("JUST IN:","<script></script>JUST IN:"),
    s.replace('<br>','<br><a href="x">x</a>'),s.replace('<br>','<br><i class="tgme_widget_message_reply"></i>'),
    message(0,headline,-1000),message(0,headline,60000),message(9*day),message(-365*day)]) {
    expect(screen(invalid)).toEqual([]);
  }
  expect(screen(s,s.replaceAll("77,000","80,000"))).toEqual([]);
  expect(screen(s,s.replaceAll("x.com/MarketDesk","x.com/other"))).toEqual([]);
});
test("do not read predictions, sponsorships, malformed numbers or truncated reports as spot headlines",()=>{
  for(const text of ["BTC above $77K by Friday",headline+"…",headline+" Referral","BTC 77,000",
    "BTC falls above $78,000","Bitcoin crosses $65,000","Bitcoin above $1,2",headline+" ETH $2300"]) {
    expect(screen(message(0,text))).toEqual([]);
  }
});
test("an hourly snapshot cannot establish transient prices, ambiguous crossings or brief cap changes",()=>{
  for (const text of ["Bitcoin above $44000 briefly","Bitcoin briefly falls below $1 trillion market cap",
    "Bitcoin crosses $1 trillion market cap","Bitcoin market cap crossed $1T","Bitcoin touches $50K",
    "Ethereum above $3,500 for a moment","BTC touched $88,888 before falling"]) expect(eligible(text)).toEqual([]);
  expect(eligible("Bitcoin falls below $60,000")[0].cmp).toBe("lte");
});
