// Optional offline QA panel. Use only preinstalled weights in a new local
// server, never the operator's running server, cloud account or agent tools.
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { SCHEMA, SYSTEM } from "../src/qa-panel.ts";
import { weights } from "../src/local-models.ts";

export function validateWeights(tags: unknown) {
  const models = (tags as {models?: unknown})?.models;
  if (!Array.isArray(models)) throw new Error("No local models");
  for (const w of weights) {
    const found = models.filter(m => m?.name === w.name);
    if (found.length !== 1 || found[0].digest !== w.digest || found[0].remote_host || found[0].remote_model)
      throw new Error("Missing or unexpected local weights for " + w.name + ". No download or fallback.");
  }
}

export function localPort(log: string) {
  const port = Number(/Listening on 127\.0\.0\.1:(\d+)\b/.exec(log)?.[1]);
  if (port > 0 && port <= 65535 && /Ollama cloud disabled: true\b/.test(log)) return port;
}

// A new context per post keeps even the hidden controls independent of any
// instructions in other rows. The panel still validates the entire vote set.
export async function localVotes(model: string, prompt: string, chat: (body: object) => Promise<unknown>) {
  const name = weights.find(w => "ollama:" + w.name === model)?.name;
  if (!name) throw new Error("Unknown local model");
  const votes = [];
  for (const item of JSON.parse(prompt).items) {
    const input = JSON.stringify(item);
    if (Buffer.byteLength(input) > 2400) throw new Error("Item too long for offline QA");
    const reply = await chat({
      model: name, stream: false, ...(name === "qwen3.8:27b" ? { think: false } : {}),
      format: SCHEMA.properties.votes.items, options: { temperature: 0, num_ctx: 4096, num_predict: 192 },
      messages: [
        { role: "system", content: SYSTEM + "\nReview this individual record. Check the token, exact level, sign and comparator independently against the text. Output exactly one JSON vote with the same id, decision and reason." },
        { role: "user", content: input },
      ],
    }) as { model: string; done: boolean; done_reason: string; message?: { content: string; tool_calls?: unknown } };
    if (reply?.model !== name || reply.done !== true || reply.done_reason !== "stop" ||
        typeof reply.message?.content !== "string" || reply.message.tool_calls)
      throw new Error("Incomplete local reply");
    let vote;
    try { vote = JSON.parse(reply.message.content); } catch { throw new Error("Invalid local reply"); }
    if (vote?.id !== item.id) throw new Error("Vote does not match its individual post");
    votes.push(vote);
  }
  return { votes };
}

function loopback(port: number, body?: object): Promise<unknown> {
  // Direct socket, no HTTP proxy, redirect, authorization header or pull API.
  return new Promise((resolve, reject) => {
    const req = request({
      host: "127.0.0.1", port, agent: false, method: body ? "POST" : "GET",
      path: body ? "/api/chat" : "/api/tags", signal: AbortSignal.timeout(300_000),
      headers: { "Content-Type": "application/json" },
    }, res => {
      let data = "";
      res.setEncoding("utf8");
      res.on("error", reject);
      res.on("data", s => {
        data += s;
        if (data.length > 2_000_000) res.destroy(new Error("Oversized local response"));
      });
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(new Error("Offline QA HTTP " + res.statusCode));
        try { resolve(JSON.parse(data)); } catch { reject(new Error("Invalid offline response")); }
      });
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

export async function withLocalPanel<T>(run: (ask: (model: string, prompt: string) => Promise<unknown>) => Promise<T>) {
  const dir = mkdtempSync(join(tmpdir(), "receipts-local-"));
  const log = join(dir, "server.log");
  const fd = openSync(log, "wx", 0o600);
  let server: ReturnType<typeof Bun.spawn> | undefined;
  const stop = () => {
    if (server?.exitCode === null) server.kill("SIGTERM");
    rmSync(dir, { recursive: true, force: true });
  };
  const interrupted = () => { stop(); process.exit(130); };
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  try {
    server = Bun.spawn(["ollama", "serve"], {
      cwd: dir, stdin: "ignore", stdout: "ignore", stderr: fd,
      env: {
        PATH: process.env.PATH, HOME: dir, OLLAMA_NO_CLOUD: "1", OLLAMA_HOST: "127.0.0.1:0",
        OLLAMA_MODELS: join(homedir(), ".ollama/models"), OLLAMA_NOPRUNE: "1",
        OLLAMA_MAX_LOADED_MODELS: "1", OLLAMA_NUM_PARALLEL: "1",
      },
    });
    let port;
    for (let i = 0; i < 150 && server.exitCode === null; i++) {
      port = localPort(readFileSync(log, "utf8"));
      if (port) break;
      await Bun.sleep(100);
    }
    if (!port) throw new Error("Could not confirm a private Ollama server with cloud disabled.");
    const endpoint = port;
    validateWeights(await loopback(endpoint));
    return await run((model, prompt) => localVotes(model, prompt, body => {
      if (server?.exitCode !== null) throw new Error("Local model server stopped");
      return loopback(endpoint, body);
    }));
  } finally {
    process.off("SIGTERM", interrupted);
    process.off("SIGINT", interrupted);
    closeSync(fd);
    stop();
    if (server) await server.exited;
  }
}
