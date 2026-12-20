// Approved, preinstalled local model tags and digests. Never select by alias.
export const weights = [
  { name: "qwen2.5:7b-instruct-q8_0", digest: "2d9500c948416525a044cc51a47a1ef93deb045aebf2f61e8d6b3ac3a3cf2290" },
  { name: "qwen3.8:27b", digest: "aaee06c39dcf2437cde036998d960e1fc1494b8191be7cc9657d01e509097813" },
];
export const localModels = weights.map(m => "ollama:" + m.name);
export const localDigests = Object.fromEntries(weights.map(m => ["ollama:" + m.name, m.digest]));

export function assertLocalPanel(models: string[], pins: unknown) {
  if (pins === undefined && !models.some(m => m.startsWith("ollama:"))) return;
  const given = pins as Record<string,unknown> | undefined;
  if (!given || Object.keys(given).length !== localModels.length || models.length !== localModels.length ||
      localModels.some(m => !models.includes(m) || given[m] !== localDigests[m]))
    throw new Error("Offline review requires both pinned local models");
}
