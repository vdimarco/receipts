// A "figure" is a number plus the exact data it came from.
// Every number the memo prints is a Fig, so nothing can be shown without sources.

export type Ref =
  | { kind: "call"; call: number; field: string; path: string }
  | { kind: "policy"; key: string };

export interface Fig {
  label: string;
  v: number;
  refs: Ref[];
  /** Human-readable arithmetic for derived figures. */
  formula?: string;
}

export function refKey(r: Ref): string {
  return r.kind === "call" ? `call:${r.call}:${r.path}` : `policy:${r.key}`;
}

export function fig(label: string, v: number, refs: Ref[], formula?: string): Fig {
  return { label, v, refs: dedupe(refs), formula };
}

export function derive(label: string, v: number, inputs: Fig[], formula: string): Fig {
  return fig(label, v, inputs.flatMap((i) => i.refs), formula);
}

function dedupe(refs: Ref[]): Ref[] {
  const seen = new Set<string>();
  const out: Ref[] = [];
  for (const r of refs) {
    const k = refKey(r);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(r);
    }
  }
  return out;
}

export function sum(label: string, parts: Fig[], formula: string): Fig {
  return derive(label, parts.reduce((a, p) => a + p.v, 0), parts, formula);
}

// ---- number formatting (plain text, no sources) ----

export function fmtUsd(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? "-$" : "$";
  // Very small prices keep 2 significant digits instead of rounding to zero.
  if (abs !== 0 && abs < 0.0001) return sign + abs.toPrecision(2);
  const digits = abs !== 0 && abs < 0.01 ? 6 : abs < 1 ? 4 : 2;
  return sign + abs.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtAmount(v: number): string {
  return v.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

export function fmtPct(v: number): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";
}

export function fmtMonths(v: number): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " months";
}

export function shortMint(m: string): string {
  return m.length > 12 ? `${m.slice(0, 4)}…${m.slice(-4)}` : m;
}
