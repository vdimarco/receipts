// The call ledger: every outbound data request, with the exact request,
// a UTC fetch timestamp, and the raw response. Secrets are never recorded.

import { createHash } from "node:crypto";

export interface CallRecord {
  id: number;
  kind: "solana-rpc" | "coingecko";
  label: string;
  method: "GET" | "POST";
  /** Request URL with any secret-looking query value redacted. For RPC: origin + path only. */
  url: string;
  /** JSON-RPC body for RPC calls (contains no secrets). */
  request?: unknown;
  auth: "none" | "coingecko-pro-key" | "coingecko-demo-key";
  fetchedAt: string;
  durationMs: number;
  status: number;
  ok: boolean;
  responseSha256: string;
  response: unknown;
}

export interface Deps {
  fetch: typeof fetch;
  /** When a response was fetched upstream, including calls served from a local cache. */
  fetchedAt?: (response: Response) => Date | undefined;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
}

export const realDeps: Deps = {
  fetch,
  now: () => new Date(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export const USER_AGENT = "receipts/0.1";

const SECRET_PARAM = /key|token|secret|auth|sig/i;

/** Redact secret-looking query values; mask very long path segments (some RPC vendors put keys in the path). */
export function redactUrl(raw: string, opts: { maskPath?: boolean } = {}): string {
  const u = new URL(raw);
  if (opts.maskPath) {
    u.pathname = u.pathname
      .split("/")
      .map((s) => (s.length >= 20 ? "…" : s))
      .join("/");
  }
  for (const k of [...u.searchParams.keys()]) {
    if (SECRET_PARAM.test(k)) u.searchParams.set(k, "REDACTED");
  }
  return u.toString().replace(/%E2%80%A6/g, "…");
}

export class Ledger {
  calls: CallRecord[] = [];
  constructor(private deps: Deps) {}

  /** Perform a request, record it (including failures), retry on 429. Returns the final record. */
  async request(spec: {
    kind: CallRecord["kind"];
    label: string;
    method: "GET" | "POST";
    url: string;
    maskPath?: boolean;
    headers?: Record<string, string>;
    body?: unknown;
    auth: CallRecord["auth"];
    maxAttempts?: number;
    backoffMs?: number;
  }): Promise<CallRecord> {
    const max = spec.maxAttempts ?? 4;
    const backoff = spec.backoffMs ?? 15_000;
    let rec!: CallRecord;
    for (let attempt = 1; attempt <= max; attempt++) {
      let started = this.deps.now();
      const t0 = performance.now();
      let status = 0;
      let text = "";
      let retryAfter = 0;
      try {
        const res = await this.deps.fetch(spec.url, {
          method: spec.method,
          headers: {
            "user-agent": USER_AGENT,
            accept: "application/json",
            ...(spec.body !== undefined ? { "content-type": "application/json" } : {}),
            ...spec.headers,
          },
          body: spec.body !== undefined ? JSON.stringify(spec.body) : undefined,
          signal: AbortSignal.timeout(30_000),
        });
        started = this.deps.fetchedAt?.(res) ?? started;
        status = res.status;
        text = await res.text();
        retryAfter = Number(res.headers.get("retry-after") ?? 0) * 1000;
      } catch (e) {
        text = JSON.stringify({ network_error: String((e as Error).message ?? e) });
      }
      let response: unknown;
      let ok = status >= 200 && status < 300;
      try {
        response = JSON.parse(text);
        if (!response || typeof response !== "object" || ("error" in response && response.error)) ok = false;
      } catch {
        ok = false;
        response = { non_json_body: text.slice(0, 500) };
      }
      rec = {
        id: this.calls.length + 1,
        kind: spec.kind,
        label: spec.label,
        method: spec.method,
        url: redactUrl(spec.url, { maskPath: spec.maskPath }),
        request: spec.body,
        auth: spec.auth,
        fetchedAt: started.toISOString(),
        durationMs: Math.round(performance.now() - t0),
        status,
        ok,
        responseSha256: createHash("sha256").update(text).digest("hex"),
        response,
      };
      this.calls.push(rec);
      if (status !== 429 || attempt === max) break;
      await this.deps.sleep(Math.max(retryAfter, backoff * attempt));
    }
    return rec;
  }
}
