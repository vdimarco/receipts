import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

// Resolve a symlinked parent before opening any private packet. The caller
// still creates the final path exclusively. Never allow a public destination.
export function privateReviewPath(output: string) {
  const target = resolve(output);
  const parent = realpathSync(dirname(target));
  for (const dir of ["site", "extension"]) {
    const root = resolve(import.meta.dir, "..", dir);
    if (parent === root || parent.startsWith(root + sep)) throw new Error("Choose a private output directory.");
  }
  return join(parent, basename(target));
}
