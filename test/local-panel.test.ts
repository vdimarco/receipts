import { expect, test } from "bun:test";
import { localPort, validateWeights, localVotes } from "../scripts/local-panel.ts";
import { assertPanel, decisionsHash, HOLD_TRAPS, PASS_TRAPS, type QaItem } from "../src/qa-panel.ts";
import { localDigests, localModels, weights } from "../src/local-models.ts";
import { runPanel } from "../scripts/qa-panel.ts";

test("private inference needs a cloud-disabled loopback listener and the exact two local model digests", () => {
  const log = 'msg="Ollama cloud disabled: true"\nmsg="Listening on 127.0.0.1:55634 (version test)"';
  expect(localPort(log)).toBe(55634);
  for (const s of ["", log.replace("true","false"),log.replace("127.0.0.1","0.0.0.0"),log.replace("55634","65536")])
    expect(localPort(s)).toBeUndefined();
  expect(() => validateWeights({ models: weights })).not.toThrow();
  for (const models of [[], weights.slice(1), [...weights, weights[0]],
    [{...weights[0],digest:weights[1].digest},weights[1]], [{...weights[0],remote_host:"cloud"},weights[1]]])
    expect(() => validateWeights({models})).toThrow("local weights");
});

test("local vote jobs never mix post contexts or call tools and reject wrong, long or incomplete responses", async () => {
  const model = localModels[0];
  const prompt = JSON.stringify({items:[{id:"a", text:"one"},{id:"b", text:"two"}]});
  const reply = (id:string) => ({model:weights[0].name,done:true,done_reason:"stop",
    message: {content:JSON.stringify({id, decision:"include",reason:"ok"})}});
  const ids: string[] = [];
  const out = await localVotes(model, prompt, async (body:any) => {
    expect(body.tools).toBeUndefined();
    expect(body.messages).toHaveLength(2);
    const row = JSON.parse(body.messages[1].content);
    expect(Object.keys(row)).toEqual(["id","text"]);
    ids.push(row.id);
    return reply(row.id);
  });
  expect(ids).toEqual(["a","b"]);
  expect(out.votes).toHaveLength(2);
  for (const result of [reply("b"),{...reply("a"),done:false},{...reply("a"),done_reason:"length"},
    {...reply("a"),model:weights[1].name},{...reply("a"),message:{...reply("a").message,tool_calls:[{}]}}])
    await expect(localVotes(model,prompt,async()=>result)).rejects.toThrow();
  await expect(localVotes("ollama:unknown",prompt,async()=>reply("a"))).rejects.toThrow("Unknown");
  await expect(localVotes(model,prompt.replace("one","x".repeat(2400)),async()=>reply("a"))).rejects.toThrow("long");
});

test("each local model sees the blind controls, panel objections hold the post and staging rechecks the weights", async () => {
  const control = new Map([...PASS_TRAPS,...HOLD_TRAPS].map(t=>[t.text,t.expect]));
  const candidate: QaItem = { url:"u", handle:"sample",postedAt:"t",text:"price",claims:[] };
  const called: string[] = [];
  const panel = await runPanel([candidate],localModels,"salt",async (model,prompt) =>
    localVotes(model,prompt,async (body:any) => {
      called.push(model);
      const {id,text} = JSON.parse(body.messages[1].content);
      const decision = control.get(text) ?? (model === localModels[0] ? "include" : "hold");
      return {done:true,done_reason:"stop",model:body.model,message:{content:JSON.stringify({id,decision,
        reason:decision==="include" ? "ok" : "unclear"})}};
    }));
  expect(called).toEqual(localModels.flatMap(m => Array(4).fill(m)));
  expect(panel.errors).toEqual([]);
  expect(panel.results[0].outcome).toBe("hold");
  const text = JSON.stringify([{url:"u",decision:"include"}]);
  const report = {models:localModels,decisionsSha256:decisionsHash(text),weights:localDigests,
    results:[{url:"u",outcome:"pass",votes:Object.fromEntries(localModels.map(m=>[m,"include"]))}]};
  expect(() => assertPanel(report,text)).not.toThrow();
  for (const pins of [null,undefined,{}, {...localDigests,[localModels[0]]:"changed"}])
    expect(() => assertPanel({...report,weights:pins},text)).toThrow("pinned");
  expect(() => assertPanel({...report,models:["a","b"]},text)).toThrow("pinned");
});
