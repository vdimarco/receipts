// Captured edits share one original even if the last version was never
// hydrated. These histories cover the pilot and expansion responses only.
import histories from "../examples/edit-histories.json";

export function indexVersions(chains: string[][]) {
  const versions = new Map<string, string>();
  for (const chain of chains) {
    if (!Array.isArray(chain) || chain.length < 2) throw new Error("Invalid edit history");
    for (const [i, id] of chain.entries()) {
      if (typeof id !== "string" || !/^[1-9]\d{14,19}$/.test(id) || versions.has(id) ||
          (i > 0 && BigInt(id) <= BigInt(chain[i-1])))
        throw new Error("Invalid, overlapping or unordered edit history");
      versions.set(id, chain.at(-1)!);
    }
  }
  return versions;
}

export const knownVersions = indexVersions(histories);

export function originalProgress(accounts: {handle: string; checked: number; evidence: {key: string; held?: number; off?: number}[]}[]) {
  const owners = new Map<string,string>();
  return new Map(accounts.map(account => {
    const handle = account.handle.toLowerCase();
    let n = account.checked;
    const seen = new Set<string>();
    for (const row of account.evidence) {
      const last = knownVersions.get(row.key);
      if (!last) continue;
      if (owners.has(last) && owners.get(last) !== handle) throw new Error("Inconsistent author across edits");
      owners.set(last, handle);
      if (!row.held && !row.off) continue;
      if (seen.has(last)) n--;
      seen.add(last);
    }
    if (n < 0) throw new Error("Edit history exceeds the checked count");
    return [handle, n];
  }));
}
