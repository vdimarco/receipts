import { expect, test } from "bun:test";
import "../extension/radar-directory.js";

declare const ReceiptsDirectory: {
  read(text: string, now?: number): {
    rows: Array<{handle:string; collection:string; followers:number; measured:string; lastPost:string;
      profile:string; credit:string}>;
    stats: {total:number; accepted:number; duplicate:number; conflict:number; stale:number; invalid:number};
  };
};
const { read } = ReceiptsDirectory;
const now = Date.parse("2026-12-20T12:34:56.123Z");
const day = 86400000;
const stamp = (age: number) => new Date(now - age).toISOString();
const header = "handle,collection,followers,measured,lastPost,postsPerWeek,niches,profile,manualSearch,credit,source";
const source = "Data: TopKOLs, https://topkols.com";
const csv = (value: string) => /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
const make = (handle = "Sample_Feed", changes: Record<string, string> = {}) => {
  const profile = "https://topkols.com/kol/" + handle.toLowerCase();
  const row = {handle, collection:"priority", followers:"100000", measured:stamp(day), lastPost:stamp(2*day),
    postsPerWeek:"21.3", niches:"bitcoin trading", profile, manualSearch:"https://example.invalid/",
    credit:"Data: TopKOLs, " + profile, source, ...changes};
  return Object.values(row).map(csv).join(",");
};
const file = (...rows: string[]) => [header, ...rows].join("\r\n") + "\r\n";

test("quoted directory data retains order and profile attribution without carrying supplied search URLs", () => {
  const manualSearch = 'javascript:alert("do not run")\r\nnext field, still quoted';
  const raw = "\uFEFF" + file(make("Zed", {manualSearch}), make("News_1", {
    lastPost:"2026-12-20T12:34:56Z", followers:"482003", collection:"explore", niches:"", postsPerWeek:"",
  }), make("Second"));
  const {rows,stats} = read(raw,now);
  expect(stats).toEqual({total:3,accepted:3,invalid:0,duplicate:0,conflict:0,stale:0});
  expect(rows.map(a=>a.handle)).toEqual(["Zed","News_1","Second"]);
  expect(rows[0]).toEqual({handle:"Zed",collection:"priority",followers:100000,measured:stamp(day),
    lastPost:stamp(2*day),profile:"https://topkols.com/kol/zed",credit:"Data: TopKOLs, https://topkols.com/kol/zed"});
  expect(rows[1].lastPost).toBe("2026-12-20T12:34:56.000Z");
  expect(JSON.stringify(rows)).not.toMatch(/javascript|manualSearch|example\.invalid|niches|postsPerWeek/);
  expect(read(raw.replaceAll("\r\n","\n").trimEnd(),now).rows).toEqual(rows);
});

test("a conflicting byline removes all copies and identical leads only count once, independent of order", () => {
  const rows = [make("Same"),make("Second"),make("sAmE",{manualSearch:"ignored"}),
    make("Unclear"),make("unclear",{followers:"99999"}),make("UNCLEAR"),
    make("Stale"),make("stale",{measured:stamp(day*31)}),
    make("Mixed"),make("mixed",{credit:"missing"})];
  for (const input of [rows, [...rows].reverse()]) {
    const result = read(file(...input),now);
    expect(result.rows.map(a=>a.handle.toLowerCase()).sort()).toEqual(["same","second"]);
    expect(result.stats).toEqual({total:10,accepted:2,conflict:7,duplicate:1,stale:0,invalid:0});
  }
  expect(read(file(...rows),now).rows[0].handle).toBe("Same");
});

test("both timestamps must be valid UTC and within the previous 30 days inclusive", () => {
  const age = 30 * day;
  const result = read(file(make("Fresh",{measured:stamp(age), lastPost:stamp(0)}),
    make("Expired",{measured:stamp(age+1)}),make("Inactive",{lastPost:stamp(age+1)}),
    make("Future",{measured:stamp(-1)}),make("FuturePost",{lastPost:stamp(-1)}),
    make("Invalid",{measured:"2026-11-31T00:00:00Z"}),make("Unknown",{lastPost:"2026-11-29"})),now);
  expect(result.rows.map(r=>r.handle)).toEqual(["Fresh"]);
  expect(result.stats).toEqual({total:7,accepted:1,conflict:0,duplicate:0,stale:4,invalid:2});
  expect(()=>read(file(),NaN)).toThrow("reference time");
});

test("rejects malformed, unsafe, rounded and misattributed records without disturbing valid rows", () => {
  const invalid = ["", "@abc","no/path","a".repeat(16),"HoMe","explore","i","javascript:foo","user name",
    "=SUM(A1)","A\nB","abc\u0000"].map(h=>make(h));
  for (const [i,followers] of ["99999","00100000","1e6","1M","100,000","500000.00","9007199254740992"].entries()) {
    invalid.push(make("Bad" + i,{followers}));
  }
  invalid.push(make("WrongOrigin",{source:source+"/"}), make("Uncredited",{credit:""}),
    make("Tampered",{credit:source+"/kol/tampered",profile:"https://topkols.com/kol/other"}),
    make("Unknown",{collection:"ranked"}), make("Injected",{niches:"<script>"}),
    make("BadProfile",{profile:"https://topkols.com@fake.invalid/kol/badprofile"}),
    make("BadStat",{postsPerWeek:"NaN"}));
  const data = read(file(...invalid,make()),now);
  expect(data.rows.map(a=>a.handle)).toEqual(["Sample_Feed"]);
  expect(data.stats.invalid).toBe(invalid.length);
});

test("rejects structural errors and extra columns instead of partially importing a file", () => {
  for (const input of ["", "handle,credit", header.replace("followers","views"), header + ",",
    file(make(),"broken"), file(make(),make()+",extra"), file(make(),'"never closed'),
    file(make(),make().replace("priority",'"priority"trailing')),
    file(make().replace("priority",'pri"ority'))]) {
    expect(()=>read(input,now)).toThrow("Account-prospects.csv");
  }
  expect(read(header,now).stats.total).toBe(0);
});

test("limits count data records and UTF-8 bytes, including quoted content", () => {
  const records = Array.from({length:5000},(_,i)=>make("p"+i));
  expect(read(file(...records),now).rows).toHaveLength(5000);
  expect(()=>read(file(...records,make()),now)).toThrow("5,000");
  const overhead = file(make("one",{manualSearch:""})).length;
  const search = "x".repeat(2*1024*1024-overhead);
  expect(read(file(make("one",{manualSearch:search})),now).rows).toHaveLength(1);
  expect(()=>read(file(make("one",{manualSearch:search.slice(1)+"é"})),now)).toThrow("2 MiB");
});
